import type { ComponentRegistry } from './registry'
import type { BuilderDocument } from './types'
import {
  cloneBuilderValue,
  executeBuilderCommand,
  type BuilderCommand,
} from './commands'

interface HistoryEntry {
  undo: BuilderCommand
  redo: BuilderCommand
}

/** Bounded, synchronous command history for one builder document session. */
export class BuilderHistory {
  #document: BuilderDocument
  readonly #registry: ComponentRegistry
  readonly #maximumEntries: number
  readonly #undoEntries: HistoryEntry[] = []
  readonly #redoEntries: HistoryEntry[] = []

  constructor(document: BuilderDocument, registry: ComponentRegistry, maximumEntries = 100) {
    if (!Number.isSafeInteger(maximumEntries) || maximumEntries <= 0) {
      throw new Error('History maximum must be a positive safe integer')
    }
    this.#document = cloneBuilderValue(document)
    this.#registry = registry
    this.#maximumEntries = maximumEntries
  }

  get document(): BuilderDocument {
    return cloneBuilderValue(this.#document)
  }

  get canUndo(): boolean {
    return this.#undoEntries.length > 0
  }

  get canRedo(): boolean {
    return this.#redoEntries.length > 0
  }

  apply(command: BuilderCommand): BuilderDocument {
    const result = executeBuilderCommand(this.#document, this.#registry, command)
    this.#document = result.document
    // History owns replay payloads; editor controls may reuse and mutate their
    // local command objects after dispatch without changing a future redo.
    this.#undoEntries.push({
      undo: result.inverse,
      redo: cloneBuilderValue(command),
    })
    if (this.#undoEntries.length > this.#maximumEntries) this.#undoEntries.shift()
    this.#redoEntries.length = 0
    return cloneBuilderValue(this.#document)
  }

  undo(): BuilderDocument {
    const entry = this.#undoEntries.at(-1)
    if (entry === undefined) return cloneBuilderValue(this.#document)
    const result = executeBuilderCommand(this.#document, this.#registry, entry.undo)
    this.#undoEntries.pop()
    this.#document = result.document
    this.#redoEntries.push({ undo: result.inverse, redo: entry.redo })
    return cloneBuilderValue(this.#document)
  }

  redo(): BuilderDocument {
    const entry = this.#redoEntries.at(-1)
    if (entry === undefined) return cloneBuilderValue(this.#document)
    const result = executeBuilderCommand(this.#document, this.#registry, entry.redo)
    this.#redoEntries.pop()
    this.#document = result.document
    this.#undoEntries.push({ undo: result.inverse, redo: entry.redo })
    return cloneBuilderValue(this.#document)
  }
}
