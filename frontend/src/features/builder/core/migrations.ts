import { cloneBuilderValue } from './commands'
import {
  createFixtureRegistry,
  type ComponentRegistry,
} from './registry'
import {
  BUILDER_SCHEMA_VERSION,
  type BuilderDocument,
} from './types'
import { validateBuilderDocument } from './validation'

/** Canonical schema version accepted by the current editor runtime. */
export const CURRENT_SCHEMA_VERSION = BUILDER_SCHEMA_VERSION

export type BuilderMigration = (input: unknown) => unknown

interface RegisteredMigration {
  readonly to: number
  readonly migrate: BuilderMigration
}

function isPositiveSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0
}

function readSchemaVersion(input: unknown): number {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error(
      'Invalid builder schemaVersion: expected a positive safe integer on an object.',
    )
  }
  const descriptor = Object.getOwnPropertyDescriptor(input, 'schemaVersion')
  if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
    throw new Error(
      'Invalid builder schemaVersion: expected an own data property containing a positive safe integer.',
    )
  }
  const schemaVersion = descriptor.value
  if (!isPositiveSafeInteger(schemaVersion)) {
    throw new Error(
      'Invalid builder schemaVersion: expected a positive safe integer.',
    )
  }
  return schemaVersion
}

/**
 * Owns an isolated set of one-way schema transitions.
 *
 * Registries are explicit instances so tests, plugins, and future template
 * families do not have to mutate process-global migration state. The exported
 * convenience registration function still targets a private default registry
 * when callers do not supply one.
 */
export class BuilderMigrationRegistry {
  readonly #steps = new Map<number, RegisteredMigration>()

  register(from: number, to: number, migrate: BuilderMigration): void {
    if (!isPositiveSafeInteger(from) || !isPositiveSafeInteger(to)) {
      throw new Error('Migration versions must be positive safe integers.')
    }
    if (to !== from + 1) {
      throw new Error(
        `Builder migrations must be contiguous; received ${from} -> ${to}.`,
      )
    }
    if (typeof migrate !== 'function') {
      throw new Error('Builder migration must be a function.')
    }
    if (this.#steps.has(from)) {
      throw new Error(`Duplicate builder migration from schema version ${from}.`)
    }

    this.#steps.set(from, { to, migrate })
  }

  get(from: number): RegisteredMigration | undefined {
    const step = this.#steps.get(from)
    // Never expose the Map-owned object: callers may inspect a lookup result,
    // but cannot mutate the transition used by subsequent migration runs.
    return step === undefined ? undefined : Object.freeze({ ...step })
  }
}

const defaultMigrationRegistry = new BuilderMigrationRegistry()
defaultMigrationRegistry.register(1, 2, (input) => {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('Legacy builder document must be an object.')
  }
  const value = input as Record<string, unknown>
  if (value.templatePackageId !== 'personal-site') {
    throw new Error('Legacy template package version is unknown.')
  }
  if (value.templatePackageVersion !== undefined && value.templatePackageVersion !== '') {
    throw new Error('Legacy template package version is ambiguous.')
  }
  return { ...value, schemaVersion: 2, templatePackageVersion: '1.0.0' }
})

/** Registers one exact `from -> from + 1` migration. */
export function registerBuilderMigration(
  from: number,
  to: number,
  migrate: BuilderMigration,
  registry: BuilderMigrationRegistry = defaultMigrationRegistry,
): void {
  registry.register(from, to, migrate)
}

/**
 * Runs a migration chain against independently owned data.
 *
 * This lower-level runner accepts a target version so migration chains can be
 * tested before a future schema becomes the editor's current version. Each
 * step receives a clone and its result is cloned again, preventing either the
 * caller or a migration-owned reference from leaking across the boundary.
 */
export function runBuilderMigrations(
  input: unknown,
  targetVersion: number,
  registry: BuilderMigrationRegistry = defaultMigrationRegistry,
): unknown {
  if (!isPositiveSafeInteger(targetVersion)) {
    throw new Error('Target schema version must be a positive safe integer.')
  }

  const sourceVersion = readSchemaVersion(input)
  if (sourceVersion > targetVersion) {
    throw new Error(
      `Unsupported builder schema version ${sourceVersion}; target is ${targetVersion}.`,
    )
  }

  let currentVersion = sourceVersion
  let current = cloneBuilderValue(input)
  while (currentVersion < targetVersion) {
    const step = registry.get(currentVersion)
    if (step === undefined || step.to !== currentVersion + 1) {
      throw new Error(
        `Missing migration from schema version ${currentVersion} to ${currentVersion + 1}.`,
      )
    }

    const migrated = step.migrate(cloneBuilderValue(current))
    const migratedVersion = (() => {
      try {
        return readSchemaVersion(migrated)
      } catch {
        return undefined
      }
    })()
    if (migratedVersion !== step.to) {
      throw new Error(
        `Migration from schema version ${currentVersion} expected schema version ${step.to}; received ${String(migratedVersion)}.`,
      )
    }

    current = cloneBuilderValue(migrated)
    currentVersion = step.to
  }

  return cloneBuilderValue(current)
}

/**
 * Migrates an unknown persisted payload to the runtime schema and validates it.
 *
 * A component registry may be supplied by the template family. The fixture
 * registry is only the default for the built-in Phase 1 document contract.
 */
export function migrateBuilderDocument(
  input: unknown,
  componentRegistry: ComponentRegistry = createFixtureRegistry(),
  migrationRegistry: BuilderMigrationRegistry = defaultMigrationRegistry,
): BuilderDocument {
  const sourceVersion = readSchemaVersion(input)
  if (sourceVersion > CURRENT_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported builder schema version ${sourceVersion}; current version is ${CURRENT_SCHEMA_VERSION}.`,
    )
  }

  const migrated = runBuilderMigrations(
    input,
    CURRENT_SCHEMA_VERSION,
    migrationRegistry,
  ) as BuilderDocument
  const errors = validateBuilderDocument(migrated, componentRegistry)
  if (errors.length > 0) {
    const first = errors[0]!
    throw new Error(
      `Migrated builder document is invalid (${first.code} at ${first.path}): ${first.message}`,
    )
  }

  return migrated
}
