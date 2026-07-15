import type { BuilderDocumentEnvelope, CommandBatchPayload } from '../api/types'
import type { BuilderCommand } from '../core/commands'
import type { BuilderDocument } from '../core/types'

export type SaveStatus = 'saved' | 'saving' | 'retrying' | 'conflict' | 'error'

export interface BuilderConflict {
  code: 'document_revision_conflict' | 'page_revision_conflict'
  requestId: string
  serverRevision: number
  pageId?: string
  nodeId?: string
}

export interface BuilderSessionState {
  acknowledged: BuilderDocument
  optimistic: BuilderDocument
  acknowledgedRevision: number
  pageRevisions: Record<string, number>
  etag: string
  status: SaveStatus
  selectedPageId: string
  selectedNodeId: string | null
  conflict: BuilderConflict | null
}

export type PublicBuilderCommand = Exclude<BuilderCommand,
  | { type: 'RestoreSnapshot'; document: BuilderDocument }
  | { type: 'RestoreProps' }
  | { type: 'RestoreResponsiveProperty' }
  | { type: 'RestoreBindingProperty' }
  | { type: 'UnwrapNodes' }
>

export type BuilderBatchScope =
  | { kind: 'page'; pageId: string }
  | { kind: 'page-set' }
  | { kind: 'theme' }

export interface BuilderLogicalBatch {
  idempotencyKey: string
  scope: BuilderBatchScope
  commands: PublicBuilderCommand[]
  frozen: boolean
  payload?: Omit<CommandBatchPayload, 'commands'> & { commands: PublicBuilderCommand[] }
  etag?: string
}

/** Minimal transport needed by a session; Task 9 may adapt a fetched API envelope to it. */
export interface BuilderSessionApi {
  readonly initial: BuilderDocumentEnvelope
  readonly actorId: string
  applyCommands(
    documentId: string,
    payload: CommandBatchPayload,
    etag: string,
    idempotencyKey: string,
  ): Promise<BuilderDocumentEnvelope>
  getDocument(documentId: string): Promise<BuilderDocumentEnvelope>
}
