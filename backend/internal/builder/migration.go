package builder

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
)

const CurrentSchemaVersion = BuilderSchemaVersion

type Migration func(input map[string]any) (map[string]any, error)
type migrationStep struct {
	to      int
	migrate Migration
}

// MigrationRegistry is instance-scoped so tests and future template families
// cannot contaminate process-global migration state. Every step must advance
// exactly one version; missing links are rejected at execution time.
type MigrationRegistry struct{ steps map[int]migrationStep }

func NewMigrationRegistry() *MigrationRegistry {
	return &MigrationRegistry{steps: map[int]migrationStep{}}
}
func (r *MigrationRegistry) Register(from, to int, m Migration) error {
	if r == nil {
		return fmt.Errorf("migration registry is nil")
	}
	if r.steps == nil {
		r.steps = map[int]migrationStep{}
	}
	if from <= 0 || to <= 0 || from > maxSafeInteger || to > maxSafeInteger {
		return fmt.Errorf("migration versions must be positive integers")
	}
	if to != from+1 {
		return fmt.Errorf("builder migrations must be contiguous; received %d -> %d", from, to)
	}
	if m == nil {
		return fmt.Errorf("builder migration must be a function")
	}
	if _, ok := r.steps[from]; ok {
		return fmt.Errorf("duplicate builder migration from schema version %d", from)
	}
	r.steps[from] = migrationStep{to, m}
	return nil
}
func schemaVersion(v map[string]any) (int, error) {
	raw, ok := v["schemaVersion"]
	if !ok {
		return 0, fmt.Errorf("invalid builder schemaVersion: expected a positive integer")
	}
	switch n := raw.(type) {
	case int:
		if n > 0 && n <= maxSafeInteger {
			return n, nil
		}
	case float64:
		if n > 0 && n <= maxSafeInteger && math.Trunc(n) == n {
			return int(n), nil
		}
	case json.Number:
		value, err := n.Int64()
		if err == nil && value > 0 && value <= maxSafeInteger {
			return int(value), nil
		}
	}
	return 0, fmt.Errorf("invalid builder schemaVersion: expected a positive integer")
}

// RawDocumentMetadata contains only stable envelope fields needed before a
// historical document is migrated into the current strong model.
type RawDocumentMetadata struct {
	ID                     string
	TemplatePackageID      string
	TemplatePackageVersion string
	SchemaVersion          int
	Revision               int
}

// InspectRawDocumentJSON performs a strict single-value generic decode with
// json.Number, preserves unknown historical structure, and returns canonical
// bytes plus the stable mirror fields understood across schema generations.
func InspectRawDocumentJSON(input []byte) (RawDocumentMetadata, json.RawMessage, error) {
	value, canonical, err := decodeRawJSONObject(input)
	if err != nil {
		return RawDocumentMetadata{}, nil, err
	}
	id, ok := value["id"].(string)
	if !ok || id == "" {
		return RawDocumentMetadata{}, nil, fmt.Errorf("raw builder document id must be a non-empty string")
	}
	templatePackageID, ok := value["templatePackageId"].(string)
	if !ok || templatePackageID == "" {
		return RawDocumentMetadata{}, nil, fmt.Errorf("raw builder document templatePackageId must be a non-empty string")
	}
	version, err := schemaVersion(value)
	if err != nil {
		return RawDocumentMetadata{}, nil, err
	}
	revision, err := nonNegativeSafeInteger(value["revision"])
	if err != nil {
		return RawDocumentMetadata{}, nil, fmt.Errorf("invalid builder revision: %w", err)
	}
	templatePackageVersion, _ := value["templatePackageVersion"].(string)
	if version >= 2 && templatePackageVersion == "" {
		return RawDocumentMetadata{}, nil, fmt.Errorf("raw builder document templatePackageVersion must be a non-empty string")
	}
	return RawDocumentMetadata{ID: id, TemplatePackageID: templatePackageID, TemplatePackageVersion: templatePackageVersion, SchemaVersion: version, Revision: revision}, canonical, nil
}

// PersonalSiteMigrationRegistry owns the audited legacy package pin. Schema-v1
// personal-site snapshots predate package-version persistence and can only have
// been produced by personal-site@1.0.0; unknown package families remain closed.
func PersonalSiteMigrationRegistry() *MigrationRegistry {
	registry := NewMigrationRegistry()
	_ = registry.Register(1, 2, func(value map[string]any) (map[string]any, error) {
		if value["templatePackageId"] != "personal-site" {
			return nil, fmt.Errorf("legacy package version is unknown")
		}
		if existing, ok := value["templatePackageVersion"]; ok && existing != nil && existing != "" {
			return nil, fmt.Errorf("legacy package version field is ambiguous")
		}
		value["templatePackageVersion"] = "1.0.0"
		value["schemaVersion"] = 2
		return value, nil
	})
	return registry
}

// MigrateRawJSON applies an instance-scoped migration chain to a generically
// decoded object before any current-schema typed decoder sees the payload.
func MigrateRawJSON(input []byte, target int, migrations *MigrationRegistry) (json.RawMessage, error) {
	value, _, err := decodeRawJSONObject(input)
	if err != nil {
		return nil, err
	}
	migrated, err := RunMigrations(value, target, migrations)
	if err != nil {
		return nil, err
	}
	canonical, err := json.Marshal(migrated)
	if err != nil {
		return nil, fmt.Errorf("canonicalize migrated builder JSON: %w", err)
	}
	return canonical, nil
}

// MigrateRawDocumentJSON migrates raw historical JSON first, then strictly
// decodes and validates the resulting current-schema Document.
func MigrateRawDocumentJSON(input []byte, migrations *MigrationRegistry, components *Registry) (Document, error) {
	migrated, err := MigrateRawJSON(input, CurrentSchemaVersion, migrations)
	if err != nil {
		return Document{}, err
	}
	var document Document
	if err := unmarshalJSONUseNumber(migrated, &document); err != nil {
		return Document{}, fmt.Errorf("decode migrated builder document: %w", err)
	}
	if problems := ValidateDocument(document, components); len(problems) != 0 {
		return Document{}, fmt.Errorf("validate migrated builder document: %s at %s", problems[0].Code, problems[0].Path)
	}
	return document, nil
}

func decodeRawJSONObject(input []byte) (map[string]any, json.RawMessage, error) {
	decoder := json.NewDecoder(bytes.NewReader(input))
	decoder.UseNumber()
	var value map[string]any
	if err := decoder.Decode(&value); err != nil {
		return nil, nil, fmt.Errorf("decode raw builder JSON: %w", err)
	}
	if value == nil {
		return nil, nil, fmt.Errorf("raw builder JSON must be an object")
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		if err == nil {
			err = fmt.Errorf("JSON contains a trailing value")
		}
		return nil, nil, fmt.Errorf("decode raw builder JSON: %w", err)
	}
	var canonical bytes.Buffer
	if err := json.Compact(&canonical, input); err != nil {
		return nil, nil, fmt.Errorf("canonicalize raw builder JSON: %w", err)
	}
	return value, append(json.RawMessage(nil), canonical.Bytes()...), nil
}

func nonNegativeSafeInteger(raw any) (int, error) {
	var value float64
	switch number := raw.(type) {
	case int:
		value = float64(number)
	case float64:
		value = number
	case json.Number:
		parsed, err := number.Int64()
		if err != nil || parsed < 0 || parsed > maxSafeInteger {
			return 0, fmt.Errorf("expected a non-negative safe integer")
		}
		return int(parsed), nil
	default:
		return 0, fmt.Errorf("expected a non-negative safe integer")
	}
	if value < 0 || value > maxSafeInteger || math.Trunc(value) != value {
		return 0, fmt.Errorf("expected a non-negative safe integer")
	}
	return int(value), nil
}

// RunMigrations clones both sides of each transition. A failed or malformed
// step therefore cannot mutate caller data or partially advance registry state.
func RunMigrations(input map[string]any, target int, r *MigrationRegistry) (map[string]any, error) {
	if target <= 0 || target > maxSafeInteger {
		return nil, fmt.Errorf("target schema version must be a positive integer")
	}
	current, err := schemaVersion(input)
	if err != nil {
		return nil, err
	}
	if current > target {
		return nil, fmt.Errorf("unsupported builder schema version %d; target is %d", current, target)
	}
	value, err := cloneAnyMap(input)
	if err != nil {
		return nil, err
	}
	for current < target {
		if r == nil {
			return nil, fmt.Errorf("missing migration from schema version %d to %d", current, current+1)
		}
		step, ok := r.steps[current]
		if !ok || step.to != current+1 {
			return nil, fmt.Errorf("missing migration from schema version %d to %d", current, current+1)
		}
		owned, err := cloneAnyMap(value)
		if err != nil {
			return nil, err
		}
		next, err := step.migrate(owned)
		if err != nil {
			return nil, fmt.Errorf("migrate schema %d to %d: %w", current, step.to, err)
		}
		version, e := schemaVersion(next)
		if e != nil || version != step.to {
			return nil, fmt.Errorf("migration from schema version %d expected schema version %d; received invalid version", current, step.to)
		}
		value, err = cloneAnyMap(next)
		if err != nil {
			return nil, err
		}
		current = step.to
	}
	return cloneAnyMap(value)
}

// MigrateDocument returns a validated clone of an already strongly decoded
// current-schema document. Historical persistence paths must instead use
// MigrateRawDocumentJSON so migrations run before current typed decoding.
func MigrateDocument(input Document, components *Registry) (Document, error) {
	if input.SchemaVersion > CurrentSchemaVersion {
		return Document{}, fmt.Errorf("unsupported builder schema version %d; current version is %d", input.SchemaVersion, CurrentSchemaVersion)
	}
	if input.SchemaVersion <= 0 {
		return Document{}, fmt.Errorf("invalid builder schemaVersion: expected a positive integer")
	}
	out, err := cloneDocument(input)
	if err != nil {
		return Document{}, err
	}
	if err = validInput(out, components, "migrated builder document"); err != nil {
		return Document{}, err
	}
	return out, nil
}
