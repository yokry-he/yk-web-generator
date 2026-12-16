package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"
	"yk-web-generator/backend/internal/builderapp"
)

type builderSQLExecutor interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

// MySQLTransactions owns the database boundary; callback stores are always
// bound to the one sql.Tx created for that callback.
type MySQLTransactions struct {
	db               *sql.DB
	registry         builderapp.RegistryProvider
	limits           builderapp.Limits
	configurationErr error
}

func NewMySQLTransactions(db *sql.DB, registry builderapp.RegistryProvider, limits builderapp.Limits) *MySQLTransactions {
	if limits == (builderapp.Limits{}) {
		limits = builderapp.DefaultLimits()
	}
	_, configurationErr := receiptResponseEnvelopeLimit(limits.MaxSnapshotJSONBytes)
	if configurationErr == nil {
		_, configurationErr = creationResponseReadLimit(limits.MaxCreationResponseJSONBytes)
	}
	return &MySQLTransactions{db: db, registry: registry, limits: limits, configurationErr: configurationErr}
}

func (transactions *MySQLTransactions) WithinTransaction(ctx context.Context, callback func(builderapp.Store) error) error {
	if transactions != nil && transactions.configurationErr != nil {
		return transactions.configurationErr
	}
	if transactions == nil || transactions.db == nil || callback == nil {
		return fmt.Errorf("mysql builder transaction arguments: %w", builderapp.ErrInvalidArgument)
	}
	tx, err := transactions.db.BeginTx(ctx, nil)
	if err != nil {
		return persistenceError("begin builder transaction", err)
	}
	// Rollback is deliberately deferred even on panic. database/sql marks a
	// committed transaction done; otherwise this releases row locks while the
	// original panic continues to propagate.
	defer func() { _ = tx.Rollback() }()
	store := &mySQLBuilderStore{exec: tx, registry: transactions.registry, limits: transactions.limits, transactional: true}
	if err := callback(store); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		if isMySQLTransactionConflict(err) {
			return fmt.Errorf("commit builder transaction: %w", errors.Join(builderapp.ErrRepositoryConflict, err))
		}
		return persistenceError("commit builder transaction", err)
	}
	return nil
}

func (transactions *MySQLTransactions) ReadStore() builderapp.ReadStore {
	return &mySQLBuilderReadStore{db: transactions.db, store: mySQLBuilderStore{exec: transactions.db, registry: transactions.registry, limits: transactions.limits}}
}

type mySQLBuilderStore struct {
	exec          builderSQLExecutor
	registry      builderapp.RegistryProvider
	limits        builderapp.Limits
	transactional bool
}

type mySQLBuilderReadStore struct {
	db    *sql.DB
	store mySQLBuilderStore
}

func (r *mySQLBuilderReadStore) GetProject(ctx context.Context, id string) (builderapp.StoredProject, error) {
	return r.store.GetProject(ctx, id, builderapp.LockNone)
}
func (r *mySQLBuilderReadStore) GetDocument(ctx context.Context, id string) (builderapp.StoredDocument, error) {
	if r == nil || r.db == nil {
		return builderapp.StoredDocument{}, fmt.Errorf("mysql builder read store is unavailable: %w", builderapp.ErrPersistenceUnavailable)
	}
	// The aggregate lives in one document row plus its page rows. Both queries
	// must share a repeatable-read snapshot or a concurrent commit can combine
	// old document metadata with new pages (or the reverse).
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if err != nil {
		return builderapp.StoredDocument{}, persistenceError("begin builder document read snapshot", err)
	}
	defer func() { _ = tx.Rollback() }()
	store := r.store
	store.exec = tx
	document, err := store.GetDocument(ctx, id, builderapp.LockNone)
	if err != nil {
		return builderapp.StoredDocument{}, err
	}
	if err := tx.Commit(); err != nil {
		return builderapp.StoredDocument{}, persistenceError("commit builder document read snapshot", err)
	}
	return document, nil
}
func (r *mySQLBuilderReadStore) GetDocumentProject(ctx context.Context, id string) (builderapp.DocumentProjectAccess, error) {
	return r.store.GetDocumentProject(ctx, id)
}
func (r *mySQLBuilderReadStore) ListVersions(ctx context.Context, id string, page builderapp.PageRequest) ([]builderapp.VersionSummary, error) {
	return r.store.ListVersions(ctx, id, page)
}
func (r *mySQLBuilderReadStore) GetVersion(ctx context.Context, documentID, id string) (builderapp.StoredVersion, error) {
	return r.store.GetVersion(ctx, documentID, id)
}
func (r *mySQLBuilderReadStore) ListTemplates(ctx context.Context, filter builderapp.TemplateFilter) ([]builderapp.TemplateSummary, error) {
	return r.store.ListTemplates(ctx, filter)
}
func (r *mySQLBuilderReadStore) GetTemplateVersion(ctx context.Context, id string, version *uint64) (builderapp.StoredTemplateVersion, error) {
	return r.store.GetTemplateVersion(ctx, id, version)
}

func (s *mySQLBuilderStore) GetProject(ctx context.Context, id string, lock builderapp.LockMode) (builderapp.StoredProject, error) {
	if err := s.checkLock(lock); err != nil {
		return builderapp.StoredProject{}, err
	}
	query := `SELECT id,name,COALESCE(description,''),stack_json,features_json,variables_json,status,COALESCE(created_by,''),created_at,updated_at FROM yk_projects WHERE id=?`
	if lock == builderapp.LockUpdate {
		query += ` FOR UPDATE`
	}
	var project builderapp.StoredProject
	var createdAt, updatedAt sql.NullTime
	err := s.exec.QueryRowContext(ctx, query, id).Scan(&project.ID, &project.Name, &project.Description, &project.StackJSON, &project.FeaturesJSON, &project.VariablesJSON, &project.Status, &project.CreatedBy, &createdAt, &updatedAt)
	if err != nil {
		return builderapp.StoredProject{}, mapQueryError("get builder project", err)
	}
	if !jsonValid(project.StackJSON) || !jsonValid(project.FeaturesJSON) || !jsonValid(project.VariablesJSON) {
		return builderapp.StoredProject{}, validationError("project contains invalid JSON", nil)
	}
	if createdAt.Valid {
		project.CreatedAt = createdAt.Time.UTC()
	}
	if updatedAt.Valid {
		project.UpdatedAt = updatedAt.Time.UTC()
	}
	return project.Clone(), nil
}
func (s *mySQLBuilderStore) CreateProject(ctx context.Context, project builderapp.StoredProject) error {
	if err := s.requireTransaction(); err != nil {
		return err
	}
	if strings.TrimSpace(project.ID) == "" || strings.TrimSpace(project.Name) == "" || !jsonValid(project.StackJSON) || !jsonValid(project.FeaturesJSON) || !jsonValid(project.VariablesJSON) {
		return fmt.Errorf("builder project is invalid: %w", builderapp.ErrValidation)
	}
	_, err := s.exec.ExecContext(ctx, `INSERT INTO yk_projects (id,name,description,template_id,industry_pack_id,stack_json,features_json,variables_json,status,created_by,created_at,updated_at) VALUES (?,?,?,NULL,NULL,?,?,?,?,?,?,?)`, project.ID, project.Name, nullableString(project.Description), project.StackJSON, project.FeaturesJSON, project.VariablesJSON, project.Status, nullableString(project.CreatedBy), utcTime(project.CreatedAt), utcTime(project.UpdatedAt))
	return mapWriteError("create builder project", err, builderapp.ErrRepositoryConflict)
}
func (s *mySQLBuilderStore) GetDocumentProject(ctx context.Context, id string) (builderapp.DocumentProjectAccess, error) {
	if !builderapp.ValidRepositoryID(id) {
		return builderapp.DocumentProjectAccess{}, builderapp.ErrNotFound
	}
	var projection builderapp.DocumentProjectAccess
	var createdBy sql.NullString
	err := s.exec.QueryRowContext(ctx, `SELECT d.id,d.project_id,p.created_by,p.name FROM yk_builder_documents d JOIN yk_projects p ON p.id=d.project_id WHERE d.id=?`, id).Scan(&projection.DocumentID, &projection.ProjectID, &createdBy, &projection.ProjectName)
	if err != nil {
		return builderapp.DocumentProjectAccess{}, mapQueryError("get builder document project", err)
	}
	projection.ProjectCreatedBy = createdBy.String
	return projection, nil
}
func (s *mySQLBuilderStore) GetDocument(ctx context.Context, id string, lock builderapp.LockMode) (builderapp.StoredDocument, error) {
	if err := s.checkLock(lock); err != nil {
		return builderapp.StoredDocument{}, err
	}
	query := `SELECT id,project_id,template_package_id,template_package_version,source_template_id,source_template_version_number,schema_version,revision,status,default_theme_id,global_settings_json,data_sources_json,asset_ids_json,created_by,updated_by,created_at,updated_at FROM yk_builder_documents WHERE id=?`
	if lock == builderapp.LockUpdate {
		query += ` FOR UPDATE`
	}
	row, err := scanDocumentRow(s.exec.QueryRowContext(ctx, query, id))
	if err != nil {
		if errors.Is(err, builderapp.ErrValidation) {
			return builderapp.StoredDocument{}, err
		}
		return builderapp.StoredDocument{}, mapQueryError("get builder document", err)
	}
	if lock == builderapp.LockUpdate {
		// 主键行先确定聚合边界，随后仅按文档外键索引枚举并按页面主键稳定加锁，
		// 避免 route/sort 范围谓词带来的不必要 next-key lock。
		locks, err := s.exec.QueryContext(ctx, `SELECT id FROM yk_builder_pages WHERE document_id=? ORDER BY id FOR UPDATE`, id)
		if err != nil {
			return builderapp.StoredDocument{}, persistenceError("lock builder pages", err)
		}
		for locks.Next() {
			var ignored string
			if err := locks.Scan(&ignored); err != nil {
				_ = locks.Close()
				return builderapp.StoredDocument{}, persistenceError("scan locked builder page", err)
			}
		}
		if err := locks.Close(); err != nil {
			return builderapp.StoredDocument{}, persistenceError("close locked builder pages", err)
		}
		if err := locks.Err(); err != nil {
			return builderapp.StoredDocument{}, persistenceError("iterate locked builder pages", err)
		}
	}
	pageRows, err := s.exec.QueryContext(ctx, `SELECT id,document_id,page_key,route_path,title,sort_order,page_revision,page_json,created_at,updated_at FROM yk_builder_pages WHERE document_id=? ORDER BY sort_order,id`, id)
	if err != nil {
		return builderapp.StoredDocument{}, persistenceError("query builder pages", err)
	}
	defer pageRows.Close()
	pages := []builderPageRow{}
	for pageRows.Next() {
		var page builderPageRow
		if err := pageRows.Scan(&page.id, &page.documentID, &page.pageKey, &page.routePath, &page.title, &page.sortOrder, &page.pageRevision, &page.pageJSON, &page.createdAt, &page.updatedAt); err != nil {
			return builderapp.StoredDocument{}, persistenceError("scan builder page", err)
		}
		pages = append(pages, page)
	}
	if err := pageRows.Err(); err != nil {
		return builderapp.StoredDocument{}, persistenceError("iterate builder pages", err)
	}
	return assembleStoredDocument(row, pages, s.registry, s.limits)
}

func (s *mySQLBuilderStore) checkLock(lock builderapp.LockMode) error {
	if !lock.Valid() || (lock == builderapp.LockUpdate && !s.transactional) {
		return fmt.Errorf("unsupported builder lock mode: %w", builderapp.ErrInvalidArgument)
	}
	return nil
}

func (s *mySQLBuilderStore) requireTransaction() error {
	if !s.transactional {
		return fmt.Errorf("builder mutation requires transaction: %w", builderapp.ErrInvalidArgument)
	}
	return nil
}

func persistenceError(operation string, err error) error {
	return fmt.Errorf("%s: %w", operation, errors.Join(builderapp.ErrPersistenceUnavailable, err))
}

func mapQueryError(operation string, err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%s: %w", operation, builderapp.ErrNotFound)
	}
	if isMySQLTransactionConflict(err) {
		return fmt.Errorf("%s: %w", operation, errors.Join(builderapp.ErrRepositoryConflict, err))
	}
	return persistenceError(operation, err)
}

func mapWriteError(operation string, err error, constraintError error) error {
	if err == nil {
		return nil
	}
	var mysqlError *mysql.MySQLError
	if errors.As(err, &mysqlError) {
		switch mysqlError.Number {
		case 1062:
			return fmt.Errorf("%s: %w", operation, errors.Join(builderapp.ErrRepositoryConflict, err))
		case 1205, 1213:
			return fmt.Errorf("%s: %w", operation, errors.Join(builderapp.ErrRepositoryConflict, err))
		case 1451, 1452, 3819, 4025:
			return fmt.Errorf("%s: %w", operation, errors.Join(constraintError, err))
		}
	}
	return persistenceError(operation, err)
}

func isMySQLTransactionConflict(err error) bool {
	var mysqlError *mysql.MySQLError
	return errors.As(err, &mysqlError) && (mysqlError.Number == 1205 || mysqlError.Number == 1213)
}

func nullableString(value string) any {
	if value == "" {
		return nil
	}
	return value
}

func nullableUint64(value *uint64) any {
	if value == nil {
		return nil
	}
	return *value
}

func utcTime(value time.Time) time.Time { return value.UTC().Truncate(time.Microsecond) }

func jsonValid(value []byte) bool {
	return len(value) != 0 && json.Valid(value)
}

type rowScanner interface{ Scan(...any) error }

func scanDocumentRow(scanner rowScanner) (builderDocumentRow, error) {
	var row builderDocumentRow
	var templatePackageVersion, sourceTemplateID, defaultThemeID, createdBy, updatedBy sql.NullString
	var sourceVersion sql.NullInt64
	if err := scanner.Scan(&row.id, &row.projectID, &row.templatePackageID, &templatePackageVersion, &sourceTemplateID, &sourceVersion, &row.schemaVersion, &row.revision, &row.status, &defaultThemeID, &row.globalSettingsJSON, &row.dataSourcesJSON, &row.assetIDsJSON, &createdBy, &updatedBy, &row.createdAt, &row.updatedAt); err != nil {
		return builderDocumentRow{}, err
	}
	if !templatePackageVersion.Valid || strings.TrimSpace(templatePackageVersion.String) == "" {
		return builderDocumentRow{}, validationError("persistent builder document template package version is missing", nil)
	}
	row.templatePackageVersion = templatePackageVersion.String
	row.sourceTemplateID = sourceTemplateID.String
	row.defaultThemeID = defaultThemeID.String
	row.createdBy = createdBy.String
	row.updatedBy = updatedBy.String
	if sourceVersion.Valid {
		value := uint64(sourceVersion.Int64)
		row.sourceTemplateVersion = &value
	}
	return row, nil
}

var _ builderapp.Transactions = (*MySQLTransactions)(nil)
var _ builderapp.Store = (*mySQLBuilderStore)(nil)
var _ builderapp.ReadStore = (*mySQLBuilderReadStore)(nil)
