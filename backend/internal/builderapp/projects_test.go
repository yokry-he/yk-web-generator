package builderapp

import (
	"context"
	"encoding/base64"
	"errors"
	"testing"
	"time"
)

type siteIndexFixture struct {
	ReadStore
	owner string
	page  PageRequest
	rows  []SiteProject
}

func (s *siteIndexFixture) ListSiteProjects(_ context.Context, owner string, page PageRequest) ([]SiteProject, error) {
	s.owner, s.page = owner, page
	return s.rows, nil
}

func TestSiteProjectListScopesByActorAndContinuesAfterLastVisibleDocument(t *testing.T) {
	stamp := time.UnixMicro(1731234567890123).UTC()
	index := &siteIndexFixture{rows: []SiteProject{
		{DocumentID: "doc_b", UpdatedAt: stamp}, {DocumentID: "doc_a", UpdatedAt: stamp},
	}}
	service := &Service{read: index, limits: DefaultLimits()}
	page, err := service.ListSiteProjects(t.Context(), NewActor("owner_1", nil), PageRequest{Limit: 1})
	if err != nil || len(page.Projects) != 1 || index.owner != "owner_1" || index.page.Limit != 1 {
		t.Fatalf("page=%#v owner=%q err=%v", page, index.owner, err)
	}
	cursor, err := base64.RawURLEncoding.DecodeString(page.NextCursor)
	if err != nil || string(cursor) != "1731234567890123:doc_b" {
		t.Fatalf("unexpected continuation %q", cursor)
	}
	index.rows = index.rows[1:]
	last, err := service.ListSiteProjects(t.Context(), NewActor("owner_1", nil), PageRequest{Cursor: page.NextCursor, Limit: 1})
	if err != nil || last.NextCursor != "" || index.page.Cursor != page.NextCursor {
		t.Fatalf("last page %#v err=%v", last, err)
	}
	if _, err := service.ListSiteProjects(t.Context(), NewActor("", nil), PageRequest{Limit: 1}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("missing actor accepted: %v", err)
	}
}
