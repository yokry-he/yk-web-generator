package builderapp

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"yk-web-generator/backend/internal/builder"
)

// Publication 只记录访客地址当前指向的不可变版本。尚未发布的文档没有此记录。
type Publication struct {
	VersionID     string `json:"versionId"`
	VersionNumber uint64 `json:"versionNumber"`
}

func (publication Publication) Valid() bool {
	return ValidRepositoryID(publication.VersionID) && publication.VersionNumber > 0 && publication.VersionNumber <= MaxJavaScriptSafeInteger
}

func (service *Service) GetPublication(ctx context.Context, actor Actor, documentID string) (*Publication, error) {
	if !actor.HasPermission("builder.read") {
		return nil, ErrForbidden
	}
	if _, err := service.authorizeVersionDocument(ctx, actor, documentID); err != nil {
		return nil, err
	}
	publication, err := service.read.GetPublication(ctx, documentID)
	if errors.Is(err, ErrNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !publication.Valid() {
		return nil, ErrValidation
	}
	return &publication, nil
}

// SetPublicationQueryColumns 在服务启动时注入公开查询的字段契约。发布时只核对元数据。
func (service *Service) SetPublicationQueryColumns(read func(context.Context, string, string) ([]string, error)) {
	service.publicColumns = read
}

// SetPublicationActionCheck 在启动时注入登记操作的项目归属与可用性检查。
func (service *Service) SetPublicationActionCheck(check func(context.Context, string, string) error) {
	service.checkAction = check
}

func (service *Service) checkPublicationQueries(ctx context.Context, document builder.Document) error {
	action, _, err := builder.ProductManagementLayout(document)
	if err != nil {
		return ErrManagementPublication
	}
	if action != "" && (service.checkAction == nil || service.checkAction(ctx, document.ID, action) != nil) {
		return ErrManagementPublication
	}
	required, err := builder.BusinessQueryColumns(builder.PublicSiteDocument(document))
	if err != nil {
		return ErrValidation
	}
	for id, fields := range required {
		if service.publicColumns == nil {
			return ErrBusinessPublication
		}
		columns, err := service.publicColumns(ctx, document.ID, id)
		if err != nil {
			return ErrBusinessPublication
		}
		for _, field := range fields {
			if !slices.Contains(columns, field) {
				return ErrBusinessPublication
			}
		}
	}
	return nil
}

// PublishVersion 通过旧线上版本比较交换，允许以相同目标重试。旧版本仍可显式再次上线。
func (service *Service) PublishVersion(ctx context.Context, actor Actor, documentID, versionID, expectedVersionID string) (Publication, error) {
	if !actor.HasPermission("builder.edit") {
		return Publication{}, ErrForbidden
	}
	projection, err := service.authorizeVersionDocument(ctx, actor, documentID)
	if err != nil {
		return Publication{}, err
	}
	if !ValidRepositoryID(versionID) || (expectedVersionID != "" && !ValidRepositoryID(expectedVersionID)) {
		return Publication{}, ErrInvalidArgument
	}
	// 版本内容不可变。在持有文档写锁前读取并核对元数据，避免在事务内申请第二条数据库连接。
	version, err := service.read.GetVersion(ctx, documentID, versionID)
	if err != nil {
		return Publication{}, err
	}
	snapshot, err := service.decodePublicationSnapshot(version, documentID, versionID, projection.ProjectID)
	if err != nil {
		return Publication{}, err
	}
	if err := service.checkPublicationQueries(ctx, snapshot); err != nil {
		return Publication{}, err
	}
	var result Publication
	changed := false
	err = service.transactions.WithinTransaction(ctx, func(store Store) error {
		// 与创建/恢复版本使用同一项目、文档锁序，首次发布没有指针行时也能串行化。
		draft, err := service.lockVersionDocument(ctx, store, actor, projection)
		if err != nil {
			return err
		}
		if draft.Status != DocumentDraft {
			return ErrValidation
		}
		if !publishablePackage(draft.Document.TemplatePackageID, draft.Document.TemplatePackageVersion) {
			return ErrTemplatePackageUnsupported
		}
		online, err := store.GetPublication(ctx, documentID)
		if err != nil && !errors.Is(err, ErrNotFound) {
			return err
		}
		if err == nil && !online.Valid() {
			return ErrValidation
		}
		if errors.Is(err, ErrNotFound) {
			online = Publication{}
		}
		if online.VersionID != versionID && online.VersionID != expectedVersionID {
			return ErrPublicationConflict
		}
		result = Publication{VersionID: version.ID, VersionNumber: version.VersionNumber}
		if online.VersionID == versionID {
			if online != result {
				return ErrValidation
			}
			return nil
		}
		if err := store.SetPublication(ctx, documentID, version.VersionSummary); err != nil {
			return err
		}
		changed = true
		return nil
	})
	if err != nil {
		return Publication{}, service.withConflictAudit(ctx, actor, documentID, err)
	}
	if changed {
		service.recordBestEffortAudit(ctx, actor, auditVersionPublished, documentID, AuditOutcomeSuccess, map[string]string{"versionId": result.VersionID, "versionNumber": auditRevision(result.VersionNumber)})
	}
	return result, nil
}

// GetPublishedDocument 是访客读取边界。只读取发布指针与该指针选中的不可变版本，
// 并发切换时一次请求获得完整的旧版或新版；草稿及其他历史版本均不参与查询。
func (service *Service) GetPublishedDocument(ctx context.Context, documentID string) (builder.Document, error) {
	if !ValidRepositoryID(documentID) {
		return builder.Document{}, ErrNotFound
	}
	publication, err := service.read.GetPublication(ctx, documentID)
	if err != nil {
		return builder.Document{}, err
	}
	if !publication.Valid() {
		return builder.Document{}, ErrValidation
	}
	version, err := service.read.GetVersion(ctx, documentID, publication.VersionID)
	if err != nil {
		return builder.Document{}, err
	}
	if version.VersionNumber != publication.VersionNumber {
		return builder.Document{}, ErrValidation
	}
	return service.decodePublicationSnapshot(version, documentID, publication.VersionID, "")
}

func publishablePackage(id, version string) bool {
	return id == "personal-site" && version == "1.0.0"
}

func (service *Service) decodePublicationSnapshot(version StoredVersion, documentID, versionID, projectID string) (builder.Document, error) {
	if len(version.DocumentJSON) > service.limits.MaxSnapshotJSONBytes {
		return builder.Document{}, ErrLimitExceeded
	}
	if err := verifyStoredVersionIntegrity(version, documentID); err != nil {
		return builder.Document{}, err
	}
	if version.ID != versionID || version.SchemaVersion != builder.CurrentSchemaVersion {
		return builder.Document{}, ErrValidation
	}
	var compact bytes.Buffer
	if err := json.Compact(&compact, version.DocumentJSON); err != nil || !bytes.Equal(compact.Bytes(), version.DocumentJSON) {
		return builder.Document{}, ErrValidation
	}
	// 直接解码当前 schema 并交给访客渲染，同一次请求不再为提取页面重复解码整份快照。
	var document builder.Document
	if err := json.Unmarshal(version.DocumentJSON, &document); err != nil {
		return builder.Document{}, fmt.Errorf("解码发布快照: %w", ErrValidation)
	}
	revision, err := StorageRevision(document.Revision)
	if err != nil || revision != version.SourceRevision || document.ID != documentID || document.SchemaVersion != version.SchemaVersion ||
		!ValidRepositoryID(document.ProjectID) || (projectID != "" && document.ProjectID != projectID) {
		return builder.Document{}, ErrValidation
	}
	if !publishablePackage(document.TemplatePackageID, document.TemplatePackageVersion) {
		return builder.Document{}, ErrTemplatePackageUnsupported
	}
	registry, err := service.registry.RegistryFor(document.TemplatePackageID, document.TemplatePackageVersion)
	if err != nil {
		return builder.Document{}, err
	}
	if problems := builder.ValidateDocument(document, registry); len(problems) != 0 {
		return builder.Document{}, fmt.Errorf("发布快照在 %s 未通过 %s 校验: %w", problems[0].Path, problems[0].Code, ErrValidation)
	}
	return document, nil
}
