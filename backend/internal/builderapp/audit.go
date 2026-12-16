package builderapp

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
)

const (
	auditDocumentCreated        = "builder.document.created"
	auditCommandsApplied        = "builder.commands.applied"
	auditVersionPublished       = "builder.version.published"
	auditVersionCreated         = "builder.version.created"
	auditVersionRestored        = "builder.version.restored"
	auditTemplateSaved          = "builder.template.saved"
	auditTemplateCloned         = "builder.template.cloned"
	auditOfficialTemplateSynced = "builder.official_template.synced"
	auditPackageAssetSynced     = "builder.package_asset.synced"
	auditConflict               = "builder.conflict"
)

// recordBestEffortAudit reports a post-commit governance event. The current
// in-process platform sink cannot fail, but alternate sinks may. A sink outage
// is logged without turning an already committed mutation into a misleading
// 503 response; durable delivery requires a future transactional outbox.
func (service *Service) recordBestEffortAudit(ctx context.Context, actor Actor, action, targetID string, outcome AuditOutcome, metadata map[string]string) {
	event := AuditEvent{ActorID: actor.ID, Action: action, TargetID: targetID, Outcome: outcome, OccurredAt: service.clock.Now().UTC(), Metadata: metadata}.Clone()
	if err := service.audit.Record(ctx, event); err != nil {
		slog.ErrorContext(ctx, "builder audit delivery failed", "action", action, "target_id", targetID, "outcome", outcome, "code", "audit_sink_unavailable")
	}
}

func (service *Service) withConflictAudit(ctx context.Context, actor Actor, targetID string, operationErr error) error {
	if !auditableConflict(operationErr) {
		return operationErr
	}
	service.recordBestEffortAudit(ctx, actor, auditConflict, targetID, AuditOutcomeRejected, map[string]string{"errorCode": Code(operationErr)})
	return operationErr
}

func auditableConflict(err error) bool {
	return errors.Is(err, ErrPublicationConflict) || errors.Is(err, ErrDocumentConflict) || errors.Is(err, ErrPageConflict) || errors.Is(err, ErrIdempotencyReuse) || errors.Is(err, ErrRequestInProgress) || errors.Is(err, ErrProcessingTokenLost) || errors.Is(err, ErrProjectBuilderExists) || errors.Is(err, ErrTemplateImmutable) || errors.Is(err, ErrRepositoryConflict)
}

func auditRevision(revision uint64) string { return strconv.FormatUint(revision, 10) }
