package builderapp

import (
	"encoding/json"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/personalsite"
)

type officialCloneRegistry struct {
	personalsite.CustomizationProvider
}

func (officialCloneRegistry) RegistryFor(id, version string) (*builder.Registry, error) {
	if id != "personal-site" || version != "1.0.0" {
		return nil, ErrTemplatePackageUnsupported
	}
	return builder.PersonalSiteRegistry(), nil
}

func TestCloneSyncedPersonalSiteTemplates(t *testing.T) {
	catalog, err := personalsite.LoadCatalog()
	if err != nil {
		t.Fatal(err)
	}
	clock := clockAt{value: time.Now()}
	source := newOfficialSyncTransactions()
	syncer, err := NewOfficialTemplateSynchronizer(source, clock, nil)
	if err != nil {
		t.Fatal(err)
	}
	synced, err := syncer.Sync(t.Context(), catalog, OfficialSyncOptions{})
	if err != nil || len(synced.Created) != len(catalog.Templates) {
		t.Fatalf("sync: %v %v", synced, err)
	}
	for _, version := range source.store.templates {
		t.Run(version.Template.Slug, func(t *testing.T) {
			tx := newServiceTransactionsFake()
			key := serviceTemplateKey(version.TemplateID, version.VersionNumber)
			tx.read.templates[key] = version
			tx.store.templateVersions[key] = version
			service, err := NewService(tx, clock, &prefixSequenceIDGenerator{counts: map[string]int{}}, officialCloneRegistry{}, auditSinkFake{}, DefaultLimits())
			if err != nil {
				t.Fatal(err)
			}
			request := CloneTemplateRequest{
				TemplateID: version.TemplateID, TemplateVersion: &version.VersionNumber,
				PresetID: "indie-maker", ThemeID: "digital-studio", ProjectName: "我的个人站点2",
				StackJSON:    json.RawMessage(`{"frontend":"vue","language":"typescript"}`),
				FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`),
				ProjectStatus: "draft", IdempotencyKey: "clone-official", RequestID: "req_001",
			}
			request.RequestFingerprint, err = CloneTemplateRequestFingerprint(request)
			if err != nil {
				t.Fatal(err)
			}
			result, err := service.CloneTemplate(t.Context(), NewActor("admin", nil), request)
			if err != nil {
				t.Fatal(err)
			}
			if result.Project.Name != request.ProjectName || result.Document.Document.GlobalSettings.DefaultThemeID != request.ThemeID {
				t.Fatal("clone differs from selection")
			}
		})
	}
}
