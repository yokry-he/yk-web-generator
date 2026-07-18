package builderapp

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/personalsite"
)

const officialSyncActor = PackageAssetOwner

var (
	officialPackageVersionPattern = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`)
	officialSlugPattern           = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
	packageAssetObjectPattern     = regexp.MustCompile(`^personal-site/v[1-9][0-9]*/assets/[a-z0-9]+(?:-[a-z0-9]+)*\.svg$`)
)

type OfficialSyncOptions struct{ DryRun bool }

type OfficialSyncResult struct {
	Created   []string
	Updated   []string
	Unchanged []string
	Rejected  map[string]string
}

type OfficialTemplateSynchronizer struct {
	transactions Transactions
	clock        Clock
	audit        AuditSink
}

type discardAuditSink struct{}

func (discardAuditSink) Record(context.Context, AuditEvent) error { return nil }

func NewOfficialTemplateSynchronizer(transactions Transactions, clock Clock, audit AuditSink) (*OfficialTemplateSynchronizer, error) {
	if transactions == nil || clock == nil {
		return nil, ErrInvalidArgument
	}
	if audit == nil {
		audit = discardAuditSink{}
	}
	return &OfficialTemplateSynchronizer{transactions: transactions, clock: clock, audit: audit}, nil
}

func (syncer *OfficialTemplateSynchronizer) Sync(ctx context.Context, catalog personalsite.Catalog, options OfficialSyncOptions) (OfficialSyncResult, error) {
	result := OfficialSyncResult{Rejected: map[string]string{}}
	if syncer == nil || syncer.transactions == nil || syncer.clock == nil || ctx == nil {
		return result, ErrInvalidArgument
	}
	if err := validateOfficialCatalog(catalog); err != nil {
		return result, err
	}
	if err := ctx.Err(); err != nil {
		return result, err
	}
	now := syncer.clock.Now().UTC().Truncate(time.Microsecond)
	for _, asset := range catalog.Assets {
		expected, _ := packageAssetRecord(asset, now)
		state, err := syncer.syncAsset(ctx, expected, asset, options.DryRun)
		if err != nil {
			if contextError(err) {
				return result, err
			}
			result.Rejected[expected.ID] = Code(err)
			if !options.DryRun {
				syncer.recordAudit(ctx, auditPackageAssetSynced, expected.ID, AuditOutcomeRejected, "rejected", err)
			}
			continue
		}
		if !options.DryRun && state == "created" {
			syncer.recordAudit(ctx, auditPackageAssetSynced, expected.ID, AuditOutcomeSuccess, state, nil)
		}
	}
	if len(result.Rejected) != 0 {
		return normalizeOfficialSyncResult(result), nil
	}
	for _, template := range catalog.Templates {
		state, err := syncer.syncTemplate(ctx, catalog, template, now, options.DryRun)
		if err != nil {
			if contextError(err) {
				return result, err
			}
			result.Rejected[template.ID] = Code(err)
			if !options.DryRun {
				syncer.recordAudit(ctx, auditOfficialTemplateSynced, template.ID, AuditOutcomeRejected, "rejected", err)
			}
			continue
		}
		switch state {
		case "created":
			result.Created = append(result.Created, template.ID)
		case "updated":
			result.Updated = append(result.Updated, template.ID)
		case "unchanged":
			result.Unchanged = append(result.Unchanged, template.ID)
		}
		if !options.DryRun && state != "unchanged" {
			syncer.recordAudit(ctx, auditOfficialTemplateSynced, template.ID, AuditOutcomeSuccess, state, nil)
		}
	}
	return normalizeOfficialSyncResult(result), nil
}

func (syncer *OfficialTemplateSynchronizer) syncAsset(ctx context.Context, expected PackageAssetRecord, source personalsite.PackageAsset, dryRun bool) (string, error) {
	if !validPackageAssetBytes(expected, source) {
		return "", ErrValidation
	}
	for attempt := 0; attempt < 3; attempt++ {
		state, err := syncer.syncAssetOnce(ctx, expected, dryRun)
		if !errors.Is(err, ErrRepositoryConflict) || dryRun {
			return state, err
		}
	}
	return "", ErrRepositoryConflict
}

func (syncer *OfficialTemplateSynchronizer) syncAssetOnce(ctx context.Context, expected PackageAssetRecord, dryRun bool) (string, error) {
	state := ""
	err := syncer.transactions.WithinTransaction(ctx, func(store Store) error {
		existing, err := store.GetPackageAsset(ctx, expected.ID)
		switch {
		case errors.Is(err, ErrNotFound):
			state = "created"
			if dryRun {
				return errDryRunRollback
			}
			return store.CreatePackageAsset(ctx, expected)
		case err != nil:
			return err
		case ValidatePackageAssetRecord(existing) != nil || !packageAssetImmutableEqual(existing, expected):
			return ErrTemplateImmutable
		default:
			state = "unchanged"
			return nil
		}
	})
	if dryRun && errors.Is(err, errDryRunRollback) {
		return state, nil
	}
	return state, err
}

var errDryRunRollback = errors.New("official sync dry run rollback")

func (syncer *OfficialTemplateSynchronizer) syncTemplate(ctx context.Context, catalog personalsite.Catalog, item personalsite.Template, now time.Time, dryRun bool) (string, error) {
	documentJSON, err := json.Marshal(item.Document)
	if err != nil {
		return "", ErrValidation
	}
	metadata, canonical, err := builder.InspectRawDocumentJSON(documentJSON)
	if err != nil || metadata.TemplatePackageID != catalog.PackageID || metadata.SchemaVersion != item.Document.SchemaVersion || !bytes.Equal(documentJSON, canonical) {
		return "", ErrValidation
	}
	digest := sha256.Sum256(canonical)
	hash := hex.EncodeToString(digest[:])
	release := officialReleaseMarker(catalog.PackageVersion)
	for attempt := 0; attempt < 3; attempt++ {
		state, syncErr := syncer.syncTemplateOnce(ctx, catalog, item, now, dryRun, canonical, hash, release)
		if !errors.Is(syncErr, ErrRepositoryConflict) || dryRun {
			return state, syncErr
		}
	}
	return "", ErrRepositoryConflict
}

func (syncer *OfficialTemplateSynchronizer) syncTemplateOnce(ctx context.Context, catalog personalsite.Catalog, item personalsite.Template, now time.Time, dryRun bool, canonical json.RawMessage, hash, release string) (string, error) {
	state := ""
	err := syncer.transactions.WithinTransaction(ctx, func(store Store) error {
		current, getErr := store.GetTemplateVersionForUpdate(ctx, item.ID, nil)
		versionNumber := uint64(1)
		createdAt := now
		switch {
		case errors.Is(getErr, ErrNotFound):
			if item.TemplateVersion != 1 {
				return ErrValidation
			}
			state = "created"
		case getErr != nil:
			return getErr
		default:
			if validateStoredTemplateVersion(current, item.ID) != nil || validateTemplateSummary(current.Template) != nil ||
				current.Template.ID != item.ID || current.Template.TemplatePackageID != catalog.PackageID || current.Template.Kind != TemplateOfficial || current.Template.OwnerID != "" ||
				current.Template.Slug != item.Slug || current.Template.Name != item.Name || current.Template.Description != item.Description || current.Template.Status != TemplatePublished ||
				current.Template.CurrentVersionNumber == nil || *current.Template.CurrentVersionNumber != current.VersionNumber {
				return ErrTemplateImmutable
			}
			// The repository has a unique (template_id, content_sha256) key. A
			// package-only release cannot create a duplicate immutable snapshot;
			// the release marker advances only with the next content change.
			if current.ContentSHA256 == hash {
				if uint64(item.TemplateVersion) != current.VersionNumber {
					return ErrValidation
				}
				state = "unchanged"
				return nil
			}
			if current.VersionNumber >= MaxJavaScriptSafeInteger {
				return ErrRevisionOutOfRange
			}
			if uint64(item.TemplateVersion) != current.VersionNumber+1 {
				return ErrValidation
			}
			state, versionNumber, createdAt = "updated", uint64(item.TemplateVersion), current.Template.CreatedAt
		}
		if dryRun {
			return errDryRunRollback
		}
		currentNumber := versionNumber
		packageVersion := item.Document.TemplatePackageVersion
		summary := TemplateSummary{ID: item.ID, TemplatePackageID: catalog.PackageID, TemplatePackageVersion: packageVersion, OwnerID: "", Kind: TemplateOfficial, Name: item.Name, Slug: item.Slug, Description: item.Description, Status: TemplatePublished, CurrentVersionNumber: &currentNumber, CreatedAt: createdAt, UpdatedAt: now}
		version := StoredTemplateVersion{Template: summary, ID: officialVersionID(item.ID, versionNumber), TemplateID: item.ID, TemplatePackageVersion: packageVersion, VersionNumber: versionNumber, SchemaVersion: item.Document.SchemaVersion, DocumentJSON: canonical, ContentSHA256: hash, ReleaseNotes: release, CreatedBy: officialSyncActor, CreatedAt: now}
		return store.CreateTemplateVersion(ctx, StoredTemplate{TemplateSummary: summary}, version)
	})
	if dryRun && errors.Is(err, errDryRunRollback) {
		return state, nil
	}
	return state, err
}

func officialReleaseMarker(packageVersion string) string { return "personal-site@" + packageVersion }
func officialVersionID(templateID string, version uint64) string {
	return templateID + "-v" + strconv.FormatUint(version, 10)
}

func validateOfficialCatalog(catalog personalsite.Catalog) error {
	if catalog.PackageID != "personal-site" || !officialPackageVersionPattern.MatchString(catalog.PackageVersion) || len(catalog.Templates) != 6 || len(catalog.Assets) != 8 {
		return ErrValidation
	}
	ids, slugs := map[string]bool{}, map[string]bool{}
	assetBytes := 0
	for _, asset := range catalog.Assets {
		if asset.ByteSize <= 0 || asset.ByteSize > personalsite.MaxAssetBytes || asset.Width <= 0 || asset.Width > personalsite.MaxAssetDimension || asset.Height <= 0 || asset.Height > personalsite.MaxAssetDimension || asset.MIMEType != "image/svg+xml" || !packageAssetObjectPattern.MatchString(asset.StorageKey) || asset.Path != "/"+asset.StorageKey {
			return ErrValidation
		}
		assetBytes += asset.ByteSize
		if assetBytes > personalsite.MaxAssetTotal {
			return ErrValidation
		}
		now := time.Unix(1, 0).UTC()
		record, err := packageAssetRecord(asset, now)
		if err != nil || ValidatePackageAssetRecord(record) != nil || !validPackageAssetBytes(record, asset) || ids[record.ID] {
			return ErrValidation
		}
		ids[record.ID] = true
	}
	for _, template := range catalog.Templates {
		if !ValidRepositoryID(template.ID) || template.PackageID != catalog.PackageID || template.PackageVersion != catalog.PackageVersion || template.TemplateVersion <= 0 || uint64(template.TemplateVersion) > MaxJavaScriptSafeInteger || strings.TrimSpace(template.Name) == "" || !officialSlugPattern.MatchString(template.Slug) || ids[template.ID] || slugs[template.Slug] {
			return ErrValidation
		}
		if problems := builder.ValidateDocument(template.Document, builder.PersonalSiteRegistry()); len(problems) != 0 {
			return ErrValidation
		}
		raw, err := json.Marshal(template.Document)
		if err != nil || len(raw) > personalsite.MaxTemplateBytes {
			return ErrValidation
		}
		slugs[template.Slug] = true
		ids[template.ID] = true
	}
	return nil
}

func contextError(err error) bool {
	return errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)
}

func (syncer *OfficialTemplateSynchronizer) recordAudit(ctx context.Context, action, target string, outcome AuditOutcome, state string, operationErr error) {
	metadata := map[string]string{"state": state}
	if operationErr != nil {
		metadata["errorCode"] = Code(operationErr)
	}
	event := AuditEvent{ActorID: officialSyncActor, Action: action, TargetID: target, Outcome: outcome, OccurredAt: syncer.clock.Now().UTC().Truncate(time.Microsecond), Metadata: metadata}
	if err := syncer.audit.Record(ctx, event); err != nil {
		slog.ErrorContext(ctx, "official template sync audit delivery failed", "action", action, "target_id", target, "outcome", outcome, "code", "audit_sink_unavailable")
	}
}

func normalizeOfficialSyncResult(result OfficialSyncResult) OfficialSyncResult {
	if result.Rejected == nil {
		result.Rejected = map[string]string{}
	}
	for _, values := range [][]string{result.Created, result.Updated, result.Unchanged} {
		sort.Strings(values)
	}
	return result
}
