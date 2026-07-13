package builder

import (
	"fmt"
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
	}
	return 0, fmt.Errorf("invalid builder schemaVersion: expected a positive integer")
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

// MigrateDocument returns a validated clone for v1. Future versions will first
// use RunMigrations on persisted raw JSON and only then decode the strong model.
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
