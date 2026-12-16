package storage

import (
	"context"

	"yk-web-generator/backend/internal/builderapp"
)

func (r *mySQLBuilderReadStore) ListSiteProjects(ctx context.Context, ownerID string, page builderapp.PageRequest) ([]builderapp.SiteProject, error) {
	query := `SELECT p.id, d.id, p.name, COALESCE(t.name,''),
		(SELECT COUNT(*) FROM yk_builder_pages pg WHERE pg.document_id=d.id),
		(SELECT COALESCE(MAX(v.version_number),0) FROM yk_builder_versions v WHERE v.document_id=d.id),
		d.updated_at
		FROM yk_projects p JOIN yk_builder_documents d ON d.project_id=p.id
		LEFT JOIN yk_builder_templates t ON t.id=d.source_template_id
		WHERE p.created_by=? AND d.status='draft'`
	args := []any{ownerID}
	if page.Cursor != "" {
		stamp, id, err := decodeTemplateCursor(page.Cursor)
		if err != nil {
			return nil, err
		}
		query += " AND (d.updated_at < ? OR (d.updated_at = ? AND d.id < ?))"
		args = append(args, stamp, stamp, id)
	}
	rows, err := r.store.exec.QueryContext(ctx, query+" ORDER BY d.updated_at DESC, d.id DESC LIMIT ?", append(args, page.Limit+1)...)
	if err != nil {
		return nil, persistenceError("list site projects", err)
	}
	defer rows.Close()
	projects := make([]builderapp.SiteProject, 0)
	for rows.Next() {
		var project builderapp.SiteProject
		if err := rows.Scan(&project.ProjectID, &project.DocumentID, &project.Name, &project.TemplateName, &project.PageCount, &project.LatestVersion, &project.UpdatedAt); err != nil {
			return nil, persistenceError("scan site project", err)
		}
		project.UpdatedAt = project.UpdatedAt.UTC()
		projects = append(projects, project)
	}
	return projects, rows.Err()
}
