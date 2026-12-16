package builderapp

import (
	"context"
	"encoding/base64"
	"fmt"
	"time"
)

// SiteProject is the lightweight project index. Listing it never loads editable
// page content or a version snapshot.
type SiteProject struct {
	ProjectID     string    `json:"projectId"`
	DocumentID    string    `json:"documentId"`
	Name          string    `json:"name"`
	TemplateName  string    `json:"templateName,omitempty"`
	PageCount     int       `json:"pageCount"`
	LatestVersion uint64    `json:"latestVersion"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

type SiteProjectPage struct {
	Projects   []SiteProject `json:"projects"`
	NextCursor string        `json:"nextCursor,omitempty"`
}

func (service *Service) ListSiteProjects(ctx context.Context, actor Actor, page PageRequest) (SiteProjectPage, error) {
	if !ValidRepositoryID(actor.ID) || page.Limit < 1 || page.Limit > service.limits.MaxPageSize {
		return SiteProjectPage{}, ErrInvalidArgument
	}
	projects, err := service.read.ListSiteProjects(ctx, actor.ID, page)
	if err != nil {
		return SiteProjectPage{}, err
	}
	result := SiteProjectPage{Projects: projects}
	if len(projects) > page.Limit {
		last := projects[page.Limit-1]
		result.NextCursor = base64.RawURLEncoding.EncodeToString([]byte(fmt.Sprintf("%d:%s", last.UpdatedAt.UnixMicro(), last.DocumentID)))
		result.Projects = projects[:page.Limit]
	}
	return result, nil
}
