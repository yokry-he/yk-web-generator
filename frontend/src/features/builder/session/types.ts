import type { BuilderDocumentEnvelope, CommandBatchPayload } from '../api/types'
import type { BuilderCommand } from '../core/commands'
import type { BuilderDocument } from '../core/types'

export type SaveStatus = 'saved' | 'saving' | 'retrying' | 'conflict' | 'error'

export type BuilderSessionErrorCode =
  | 'builder_session_invalid_initial'
  | 'builder_session_invalid_command'
  | 'builder_session_id_generation_failed'
  | 'builder_session_invalid_response'
  | 'builder_session_rebase_failed'
  | 'session_disposed'

const builderSessionErrorMessages: Record<BuilderSessionErrorCode, string> = {
  builder_session_invalid_initial: 'Builder session initial state is invalid.',
  builder_session_invalid_command: 'Builder session command is invalid.',
  builder_session_id_generation_failed: 'Secure crypto generated duplicate or invalid builder session identifiers.',
  builder_session_invalid_response: 'Builder session received an invalid acknowledgement.',
  builder_session_rebase_failed: 'Builder session could not rebase pending commands.',
  session_disposed: 'Builder session is disposed.',
}

export class BuilderSessionError extends Error {
  readonly cause = undefined

  constructor(readonly code: BuilderSessionErrorCode) {
    super(builderSessionErrorMessages[code])
    this.name = 'BuilderSessionError'
  }
}

export class BuilderSessionTransportError extends Error {
  readonly cause = undefined

  constructor(
    readonly status: number,
    readonly code: string,
    readonly requestId: string,
  ) {
    super('Builder session save request failed.')
    this.name = 'BuilderSessionTransportError'
  }
}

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
  rebaseBlocked: boolean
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
