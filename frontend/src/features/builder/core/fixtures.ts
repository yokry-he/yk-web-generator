import canonicalDocumentJson from '../../../../../backend/internal/builder/testdata/document-v1.json'

import { createFixtureRegistry } from './registry'
import {
  BUILDER_SCHEMA_VERSION,
  type BuilderDocument,
} from './types'
import { validateBuilderDocument } from './validation'

/**
 * Narrows the imported JSON only after checking the runtime domain contract.
 * This keeps the canonical JSON—not a second TypeScript literal—as the v1
 * fixture source while still exposing a precise BuilderDocument return type.
 */
function assertBuilderDocument(
  value: unknown,
): asserts value is BuilderDocument {
  const candidate = value as BuilderDocument
  if (candidate.schemaVersion !== BUILDER_SCHEMA_VERSION) {
    throw new Error(
      `Canonical builder fixture must use schema version ${BUILDER_SCHEMA_VERSION}.`,
    )
  }

  const errors = validateBuilderDocument(candidate, createFixtureRegistry())
  if (errors.length > 0) {
    throw new Error(
      `Canonical builder fixture is invalid: ${errors
        .map((error) => `${error.path}: ${error.message}`)
        .join('; ')}`,
    )
  }
}

/**
 * Iteratively clones JSON-compatible state so deeply nested builder trees do
 * not depend on the call stack or structuredClone implementation limits.
 */
function cloneJsonTree<T>(source: T): T {
  if (source === null || typeof source !== 'object') {
    return source
  }

  const root: unknown = Array.isArray(source) ? [] : {}
  const pending: Array<{
    source: Record<string, unknown> | unknown[]
    target: Record<string, unknown> | unknown[]
  }> = [
    {
      source: source as Record<string, unknown> | unknown[],
      target: root as Record<string, unknown> | unknown[],
    },
  ]

  while (pending.length > 0) {
    const current = pending.pop()!
    for (const [key, value] of Object.entries(current.source)) {
      let cloned: unknown = value
      if (value !== null && typeof value === 'object') {
        cloned = Array.isArray(value) ? [] : {}
        pending.push({
          source: value as Record<string, unknown> | unknown[],
          target: cloned as Record<string, unknown> | unknown[],
        })
      }

      Object.defineProperty(current.target, key, {
        value: cloned,
        enumerable: true,
        configurable: true,
        writable: true,
      })
    }
  }

  return root as T
}

assertBuilderDocument(canonicalDocumentJson)
const canonicalDocument: BuilderDocument = canonicalDocumentJson

/** Returns a fresh v1 document cloned from the cross-language fixture. */
export function createBuilderFixture(): BuilderDocument {
  return cloneJsonTree(canonicalDocument)
}
