package main

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"strings"
	"testing"

	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/personalsite"
	"yk-web-generator/backend/internal/storage"
)

func TestOfficialTemplateSyncCLIExactCommandsAndWritePolicy(t *testing.T) {
	catalog, err := personalsite.LoadCatalog()
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		args     []string
		wantDry  bool
		wantCode int
	}{
		{[]string{"status"}, true, 0},
		{[]string{"apply", "--package", "personal-site", "--dry-run"}, true, 0},
		{[]string{"apply", "--package", "personal-site"}, false, 0},
		{[]string{"apply"}, false, 2},
		{[]string{"apply", "--package", "other"}, false, 2},
		{[]string{"status", "--package", "personal-site"}, false, 2},
		{[]string{"apply", "--package", "personal-site", "--dry-run=false"}, false, 2},
	}
	for _, test := range tests {
		t.Run(strings.Join(test.args, "_"), func(t *testing.T) {
			calls := 0
			var gotDry bool
			var stdout, stderr bytes.Buffer
			code := runCLIWithSync(t.Context(), test.args, &stdout, &stderr, func() (personalsite.Catalog, error) { return catalog, nil }, func(_ context.Context, got personalsite.Catalog, dry bool) (builderapp.OfficialSyncResult, error) {
				calls++
				gotDry = dry
				if got.PackageID != "personal-site" {
					t.Fatalf("package=%q", got.PackageID)
				}
				return builderapp.OfficialSyncResult{Created: []string{"official-template-01-technical-vanguard"}, Rejected: map[string]string{}}, nil
			})
			if code != test.wantCode {
				t.Fatalf("code=%d stderr=%q", code, stderr.String())
			}
			if code == 0 && (calls != 1 || gotDry != test.wantDry) {
				t.Fatalf("calls=%d dry=%v", calls, gotDry)
			}
			if strings.Contains(stdout.String()+stderr.String(), "document") || strings.Contains(stdout.String()+stderr.String(), "mysql://") {
				t.Fatalf("sensitive output=%q", stdout.String()+stderr.String())
			}
		})
	}
}

func TestOfficialTemplateSyncCLIDatabaseErrorsNeverEchoCredentials(t *testing.T) {
	var stdout, stderr bytes.Buffer
	code := runCLI(t.Context(), []string{"status"}, func(string) string { return "" }, &stdout, &stderr, func(context.Context, storage.MySQLConfig) (*sql.DB, error) {
		return nil, errors.New("root:super-secret@tcp(database.internal:3306)/production")
	})
	combined := stdout.String() + stderr.String()
	if code != 1 || strings.Contains(combined, "super-secret") || strings.Contains(combined, "database.internal") || !strings.Contains(combined, "persistence_unavailable") {
		t.Fatalf("code=%d output=%q", code, combined)
	}
}

func TestOfficialTemplateSyncCLILoadsAndValidatesCatalogBeforeDatabaseWork(t *testing.T) {
	called := false
	var stdout, stderr bytes.Buffer
	code := runCLIWithSync(t.Context(), []string{"status"}, &stdout, &stderr, func() (personalsite.Catalog, error) {
		return personalsite.Catalog{}, errors.New("invalid embedded catalog")
	}, func(context.Context, personalsite.Catalog, bool) (builderapp.OfficialSyncResult, error) {
		called = true
		return builderapp.OfficialSyncResult{}, nil
	})
	if code != 1 || called || !strings.Contains(stderr.String(), "catalog_invalid") {
		t.Fatalf("code=%d called=%v stderr=%q", code, called, stderr.String())
	}
}

func TestOfficialTemplateSyncCLIRejectionIsNonzeroAndSanitized(t *testing.T) {
	catalog, _ := personalsite.LoadCatalog()
	var stdout, stderr bytes.Buffer
	code := runCLIWithSync(t.Context(), []string{"apply", "--package", "personal-site"}, &stdout, &stderr, func() (personalsite.Catalog, error) { return catalog, nil }, func(context.Context, personalsite.Catalog, bool) (builderapp.OfficialSyncResult, error) {
		return builderapp.OfficialSyncResult{Rejected: map[string]string{"official-template-01-technical-vanguard": "validation_failed"}}, nil
	})
	if code != 1 || !strings.Contains(stdout.String(), "rejected\tofficial-template-01-technical-vanguard\tvalidation_failed") {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, stdout.String(), stderr.String())
	}
}

func TestOfficialTemplateSyncCLICancelledContextStopsBeforeSync(t *testing.T) {
	catalog, _ := personalsite.LoadCatalog()
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	called := false
	var stdout, stderr bytes.Buffer
	code := runCLIWithSync(ctx, []string{"status"}, &stdout, &stderr, func() (personalsite.Catalog, error) { return catalog, nil }, func(context.Context, personalsite.Catalog, bool) (builderapp.OfficialSyncResult, error) {
		called = true
		return builderapp.OfficialSyncResult{}, nil
	})
	if code != 1 || called || !strings.Contains(stderr.String(), "template_sync_cancelled") {
		t.Fatalf("code=%d called=%v stderr=%q", code, called, stderr.String())
	}
}
