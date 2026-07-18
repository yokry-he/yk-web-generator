package storage

import (
	"database/sql"
	"errors"
	"strings"
	"testing"

	"yk-web-generator/backend/internal/builderapp"
)

func TestScanDocumentRowRejectsNullTemplatePackageVersionAsValidationError(t *testing.T) {
	_, err := scanDocumentRow(nullPackageVersionScanner{positions: map[int]struct{}{3: {}}})
	assertMissingPackageVersionError(t, err, "document")
}

func TestScanTemplateSummaryRejectsNullTemplatePackageVersionAsValidationError(t *testing.T) {
	_, err := scanTemplateSummary(nullPackageVersionScanner{positions: map[int]struct{}{2: {}}})
	assertMissingPackageVersionError(t, err, "template")
}

func TestScanRawTemplateVersionRejectsNullPackageVersionsAsValidationErrors(t *testing.T) {
	store := mySQLBuilderStore{limits: builderapp.DefaultLimits()}
	for name, position := range map[string]int{
		"template":         2,
		"template version": 14,
	} {
		t.Run(name, func(t *testing.T) {
			otherPosition := 2
			if position == otherPosition {
				otherPosition = 14
			}
			_, err := store.scanRawTemplateVersion(nullPackageVersionScanner{
				positions:      map[int]struct{}{position: {}},
				nonNullStrings: map[int]string{otherPosition: "1.0.0"},
			})
			assertMissingPackageVersionError(t, err, name)
		})
	}
}

func TestTemplateListQueryExcludesUnreadableLegacyPackageVersions(t *testing.T) {
	query := strings.ToUpper(templateListSelectSQL)
	for _, predicate := range []string{"TEMPLATE_PACKAGE_VERSION IS NOT NULL", "TRIM(TEMPLATE_PACKAGE_VERSION)<>''"} {
		if !strings.Contains(query, predicate) {
			t.Fatalf("template list query does not exclude unreadable legacy rows with %q: %s", predicate, templateListSelectSQL)
		}
	}
}

func assertMissingPackageVersionError(t *testing.T, err error, record string) {
	t.Helper()
	if !errors.Is(err, builderapp.ErrValidation) {
		t.Fatalf("NULL %s package version error=%v, want validation error", record, err)
	}
	if err == nil || !strings.Contains(err.Error(), "template package version is missing") {
		t.Fatalf("NULL %s package version error is not stable and explicit: %v", record, err)
	}
	if strings.Contains(err.Error(), "converting NULL to string") {
		t.Fatalf("NULL %s package version leaked a database Scan error: %v", record, err)
	}
}

// nullPackageVersionScanner models database/sql's NULL conversion closely
// enough to prove the storage boundary receives nullable migration columns in
// sql.NullString instead of attempting to scan NULL directly into string.
type nullPackageVersionScanner struct {
	positions      map[int]struct{}
	nonNullStrings map[int]string
}

func (scanner nullPackageVersionScanner) Scan(dest ...any) error {
	for position, value := range scanner.nonNullStrings {
		if position >= len(dest) {
			return errors.New("test scanner destination is missing")
		}
		switch target := dest[position].(type) {
		case *sql.NullString:
			*target = sql.NullString{String: value, Valid: true}
		case *string:
			*target = value
		default:
			return errors.New("test scanner received an unexpected destination")
		}
	}
	for position := range scanner.positions {
		if position >= len(dest) {
			return errors.New("test scanner destination is missing")
		}
		switch target := dest[position].(type) {
		case *sql.NullString:
			*target = sql.NullString{}
		case *string:
			return errors.New("converting NULL to string is unsupported")
		default:
			return errors.New("test scanner received an unexpected destination")
		}
	}
	return nil
}
