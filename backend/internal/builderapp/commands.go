package builderapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"yk-web-generator/backend/internal/builder"
)

// maxPlanningWorkBytes bounds the document-sized work performed across a
// command batch. It permits 100 commands for ordinary sub-megabyte documents
// while still allowing a few commands against snapshot-sized documents.
const maxPlanningWorkBytes = 64 << 20

type commandScope struct {
	Global          bool
	PageID          string
	Restore         bool
	PageSetChanged  bool
	MultiplePageIDs bool
	ContentPageIDs  map[string]struct{}
}

func classifyCommandScope(document builder.Document, commands []builder.Command) (commandScope, error) {
	if len(commands) == 0 {
		return commandScope{}, fmt.Errorf("builder command batch is empty: %w", ErrCommandScope)
	}
	nodePages := make(map[string]string)
	for pageIndex := range document.Pages {
		page := &document.Pages[pageIndex]
		stack := []*builder.Node{page.Root}
		for len(stack) != 0 {
			node := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			if node == nil {
				continue
			}
			nodePages[node.ID] = page.ID
			for _, children := range node.Children {
				stack = append(stack, children...)
			}
		}
	}
	pageFor := func(nodeID string) (string, error) {
		pageID, ok := nodePages[nodeID]
		if !ok || strings.TrimSpace(nodeID) == "" {
			return "", fmt.Errorf("builder command node is missing: %w", ErrValidation)
		}
		return pageID, nil
	}
	pageExists := func(pageID string) error {
		for index := range document.Pages {
			if document.Pages[index].ID == pageID {
				return nil
			}
		}
		return fmt.Errorf("builder command page is missing: %w", ErrValidation)
	}
	var result commandScope
	for _, command := range commands {
		var commandPage string
		contentChanged := false
		switch command.Type {
		case builder.CommandAddPage:
			if command.Page == nil || strings.TrimSpace(command.Page.ID) == "" {
				return commandScope{}, fmt.Errorf("add page command is missing page: %w", ErrValidation)
			}
			result.Global, result.PageSetChanged, commandPage = true, true, command.Page.ID
		case builder.CommandMovePage, builder.CommandRemovePage:
			if err := pageExists(command.PageID); err != nil {
				return commandScope{}, err
			}
			result.Global, result.PageSetChanged, commandPage = true, true, command.PageID
		case builder.CommandUpdatePage:
			if err := pageExists(command.PageID); err != nil {
				return commandScope{}, err
			}
			// UpdatePage normalizes every page's sortOrder. If the locked input is
			// noncanonical, persistence necessarily changes the whole page set.
			for pageIndex := range document.Pages {
				if document.Pages[pageIndex].SortOrder != pageIndex {
					result.Global, result.PageSetChanged = true, true
					break
				}
			}
			commandPage = command.PageID
			contentChanged = true
		case builder.CommandSaveProjectComponent:
			result.Global = true
			// 捕获子树同时改写一个页面；定义编辑只写全局记录。
			if command.SourceNodeID != "" {
				id, err := pageFor(command.SourceNodeID)
				if err != nil {
					return commandScope{}, err
				}
				if result.ContentPageIDs == nil {
					result.ContentPageIDs = map[string]struct{}{}
				}
				result.ContentPageIDs[id] = struct{}{}
			}
		case builder.CommandApplyTheme:
			result.Global = true
		case builder.CommandRestoreSnapshot:
			result.Global, result.Restore = true, true
		case builder.CommandInsertNode:
			pageID, err := pageFor(command.ParentID)
			if err != nil {
				return commandScope{}, err
			}
			commandPage = pageID
			contentChanged = true
		case builder.CommandMoveNode:
			source, err := pageFor(command.NodeID)
			if err != nil {
				return commandScope{}, err
			}
			target, err := pageFor(command.ParentID)
			if err != nil {
				return commandScope{}, err
			}
			if source != target {
				return commandScope{}, fmt.Errorf("cross-page move is not public: %w", ErrCommandScope)
			}
			commandPage = source
			contentChanged = true
		case builder.CommandRemoveNode, builder.CommandDuplicateNode, builder.CommandUpdateProps, builder.CommandUpdateResponsiveValue, builder.CommandBindDataSource, builder.CommandUpdateVisibility, builder.CommandUpdateEffects:
			pageID, err := pageFor(command.NodeID)
			if err != nil {
				return commandScope{}, err
			}
			commandPage = pageID
			contentChanged = true
		case builder.CommandWrapNodes:
			parentPage, err := pageFor(command.ParentID)
			if err != nil {
				return commandScope{}, err
			}
			if len(command.NodeIDs) == 0 {
				return commandScope{}, fmt.Errorf("wrap command has no nodes: %w", ErrValidation)
			}
			for _, nodeID := range command.NodeIDs {
				pageID, err := pageFor(nodeID)
				if err != nil {
					return commandScope{}, err
				}
				if pageID != parentPage {
					return commandScope{}, fmt.Errorf("cross-page wrap is not public: %w", ErrCommandScope)
				}
			}
			commandPage = parentPage
			contentChanged = true
		case builder.CommandRestoreProps, builder.CommandRestoreResponsiveProperty, builder.CommandRestoreBindingProperty, builder.CommandUnwrapNodes:
			return commandScope{}, fmt.Errorf("inverse builder command is not public: %w", ErrCommandScope)
		default:
			return commandScope{}, fmt.Errorf("unsupported public builder command %q: %w", command.Type, ErrCommandScope)
		}
		if commandPage != "" {
			if result.Global && !result.PageSetChanged || result.PageID != "" && result.PageID != commandPage {
				return commandScope{}, fmt.Errorf("mixed or cross-page command batch: %w", ErrCommandScope)
			}
			result.PageID = commandPage
			if contentChanged {
				if result.ContentPageIDs == nil {
					result.ContentPageIDs = make(map[string]struct{})
				}
				result.ContentPageIDs[commandPage] = struct{}{}
			}
		} else if result.PageID != "" {
			return commandScope{}, fmt.Errorf("mixed global and page command batch: %w", ErrCommandScope)
		}
	}
	return result, nil
}

func validateClaimedCommandScope(batch CommandBatch, scope commandScope) error {
	if scope.Global {
		if batch.PageID != "" || batch.BasePageRevision != nil {
			return fmt.Errorf("global command batch cannot claim a page: %w", ErrCommandScope)
		}
		return nil
	}
	if scope.PageID == "" || batch.PageID != scope.PageID || batch.BasePageRevision == nil {
		return fmt.Errorf("page command batch claim is inconsistent: %w", ErrCommandScope)
	}
	return nil
}

func mergeCommandScopes(current, next commandScope) (commandScope, error) {
	pageMismatch := current.PageID != "" && next.PageID != "" && current.PageID != next.PageID
	collectionOnly := func(scope commandScope) bool {
		return scope.PageSetChanged && !scope.Restore && len(scope.ContentPageIDs) == 0
	}
	if (current.MultiplePageIDs && !collectionOnly(next)) || (next.MultiplePageIDs && !collectionOnly(current)) {
		return commandScope{}, fmt.Errorf("mixed or cross-page command batch: %w", ErrCommandScope)
	}
	if pageMismatch {
		if !collectionOnly(current) || !collectionOnly(next) {
			return commandScope{}, fmt.Errorf("mixed or cross-page command batch: %w", ErrCommandScope)
		}
		current.MultiplePageIDs, current.PageID = true, ""
	}
	if !current.MultiplePageIDs {
		globalWithPage := current.Global && next.PageID != "" && (!current.PageSetChanged || current.PageID != next.PageID) || next.Global && current.PageID != "" && (!next.PageSetChanged || next.PageID != current.PageID)
		globalWithoutPage := current.Global && current.PageID == "" && next.PageID != "" || next.Global && next.PageID == "" && current.PageID != ""
		if globalWithPage || globalWithoutPage {
			return commandScope{}, fmt.Errorf("mixed or cross-page command batch: %w", ErrCommandScope)
		}
	} else if (current.Global && !current.PageSetChanged) || (next.Global && !next.PageSetChanged) {
		return commandScope{}, fmt.Errorf("mixed or cross-page command batch: %w", ErrCommandScope)
	}
	current.Global = current.Global || next.Global
	current.Restore = current.Restore || next.Restore
	current.PageSetChanged = current.PageSetChanged || next.PageSetChanged
	if len(next.ContentPageIDs) != 0 {
		if current.ContentPageIDs == nil {
			current.ContentPageIDs = make(map[string]struct{}, len(next.ContentPageIDs))
		}
		for pageID := range next.ContentPageIDs {
			current.ContentPageIDs[pageID] = struct{}{}
		}
	}
	if current.PageID == "" && !current.MultiplePageIDs {
		current.PageID = next.PageID
	}
	return current, nil
}

func planCommandBatch(document builder.Document, registry *builder.Registry, commands []builder.Command) (builder.Document, commandScope, error) {
	working, err := cloneBuilderDocument(document)
	if err != nil {
		return builder.Document{}, commandScope{}, err
	}
	var scope commandScope
	retiredPageIDs := make(map[string]struct{})
	budget := planningWorkBudget{remaining: maxPlanningWorkBytes}
	for _, command := range commands {
		if err := budget.consumeDocumentPass(working); err != nil {
			return builder.Document{}, commandScope{}, err
		}
		if command.Type == builder.CommandAddPage && command.Page != nil {
			if _, retired := retiredPageIDs[command.Page.ID]; retired {
				return builder.Document{}, commandScope{}, fmt.Errorf("cannot reuse removed page identity %s in one command batch: %w", command.Page.ID, ErrValidation)
			}
		}
		commandScope, err := classifyCommandScope(working, []builder.Command{command})
		if err != nil {
			return builder.Document{}, commandScope, err
		}
		scope, err = mergeCommandScopes(scope, commandScope)
		if err != nil {
			return builder.Document{}, commandScope, err
		}
		next, _, err := builder.ApplyCommand(working, registry, command)
		if err != nil {
			return builder.Document{}, commandScope, fmt.Errorf("apply builder command %s: %w: %v", command.Type, ErrValidation, err)
		}
		working = next
		if command.Type == builder.CommandRemovePage {
			retiredPageIDs[command.PageID] = struct{}{}
		}
	}
	return working, scope, nil
}

// ApplyCommandBatch reserves a short processing lease before entering the
// aggregate transaction. Public callers cannot bypass idempotency: transport
// validation is defense in depth, not the application boundary.
func (service *Service) ApplyCommandBatch(ctx context.Context, actor Actor, request CommandBatch) (CommandBatchResult, error) {
	if service == nil {
		return CommandBatchResult{}, fmt.Errorf("builder command service is nil: %w", ErrInvalidArgument)
	}
	if err := validatePublicCommandTypes(request.Commands); err != nil {
		return CommandBatchResult{}, err
	}
	if err := validateIdempotencyKey(request.IdempotencyKey); err != nil {
		return CommandBatchResult{}, err
	}
	if err := validateCommandResponseLimit(service.limits.MaxSnapshotJSONBytes); err != nil {
		return CommandBatchResult{}, err
	}
	batch, projection, err := service.prepareCommandBatch(ctx, actor, request)
	if err != nil {
		return CommandBatchResult{}, err
	}
	canonical, fingerprint, err := commandBatchFingerprint(batch)
	if err != nil {
		return CommandBatchResult{}, err
	}
	batch.RequestFingerprint = fingerprint
	reservation, err := service.newReceiptReservation(batch, canonical, fingerprint)
	if err != nil {
		return CommandBatchResult{}, err
	}
	var reserved ReceiptReservationResult
	if err := service.transactions.WithinTransaction(ctx, func(store Store) error {
		var reserveErr error
		reserved, reserveErr = store.ReserveReceipt(ctx, reservation)
		return reserveErr
	}); err != nil {
		return CommandBatchResult{}, service.withConflictAudit(ctx, actor, request.DocumentID, err)
	}
	switch reserved.Disposition {
	case ReceiptReplay:
		return replayCommandReceipt(reserved.Receipt)
	case ReceiptBusy:
		return CommandBatchResult{}, service.withConflictAudit(ctx, actor, request.DocumentID, ErrRequestInProgress)
	case ReceiptReserved:
	default:
		return CommandBatchResult{}, fmt.Errorf("builder receipt disposition is invalid: %w", ErrPersistenceUnavailable)
	}

	var result CommandBatchResult
	var domainErr error
	err = service.transactions.WithinTransaction(ctx, func(store Store) error {
		receipt, err := store.LockReceipt(ctx, batch.DocumentID, batch.IdempotencyKey)
		if err != nil {
			return err
		}
		if receipt.Status != ReceiptProcessing || receipt.RequestFingerprint != fingerprint || receipt.ProcessingToken != reservation.ProcessingToken {
			return ErrProcessingTokenLost
		}
		plan, err := service.planCommandBatchInStore(ctx, actor, projection, batch, store)
		if err != nil {
			if !replayableCommandError(err) {
				return err
			}
			domainErr = err
			response, responseErr := commandFailureResponse(err)
			if responseErr != nil {
				return responseErr
			}
			result = CommandBatchResult{Response: response}
			completedAt := service.clock.Now().UTC()
			receipt.Status = ReceiptFailed
			receipt.ResponseOutcome = response.Outcome
			receipt.ResponseErrorCode = response.ErrorCode
			receipt.ResponseETag = response.ETag
			receipt.ResponseJSON = append([]byte(nil), response.JSON...)
			receipt.ExpiresAt = completedAt.Add(service.limits.ReceiptRetention)
			receipt.CompletedAt = &completedAt
			return store.CompleteReceipt(ctx, receipt)
		}
		result = plan.Result
		response, err := commandSuccessResponse(result, service.limits.MaxSnapshotJSONBytes)
		if err != nil {
			if !errors.Is(err, ErrLimitExceeded) {
				return err
			}
			domainErr = ErrLimitExceeded
			response, err = commandFailureResponse(domainErr)
			if err != nil {
				return err
			}
			result = CommandBatchResult{Response: response}
			completedAt := service.clock.Now().UTC()
			receipt.Status = ReceiptFailed
			receipt.ResponseOutcome = response.Outcome
			receipt.ResponseErrorCode = response.ErrorCode
			receipt.ResponseETag = response.ETag
			receipt.ResponseJSON = append([]byte(nil), response.JSON...)
			receipt.ExpiresAt = completedAt.Add(service.limits.ReceiptRetention)
			receipt.CompletedAt = &completedAt
			return store.CompleteReceipt(ctx, receipt)
		}
		if err := store.SaveDocument(ctx, plan.Document, plan.Save); err != nil {
			return err
		}
		result.Response = response
		completedAt := service.clock.Now().UTC()
		receipt.Status = ReceiptCompleted
		receipt.ResultRevision = cloneUint64Pointer(&result.Revision)
		if receipt.PageID != "" {
			pageRevision, ok := result.PageRevisions[receipt.PageID]
			if !ok {
				return fmt.Errorf("builder command result page revision is missing: %w", ErrValidation)
			}
			receipt.ResultPageRevision = cloneUint64Pointer(&pageRevision)
		}
		receipt.ResponseOutcome = response.Outcome
		receipt.ResponseErrorCode = response.ErrorCode
		receipt.ResponseETag = response.ETag
		receipt.ResponseJSON = append([]byte(nil), response.JSON...)
		receipt.ExpiresAt = completedAt.Add(service.limits.ReceiptRetention)
		receipt.CompletedAt = &completedAt
		return store.CompleteReceipt(ctx, receipt)
	})
	if err != nil {
		return CommandBatchResult{}, service.withConflictAudit(ctx, actor, request.DocumentID, err)
	}
	if domainErr != nil {
		return result, service.withConflictAudit(ctx, actor, request.DocumentID, domainErr)
	}
	owned, err := result.Clone()
	if err != nil {
		return CommandBatchResult{}, err
	}
	metadata := map[string]string{"revision": auditRevision(result.Revision)}
	if request.PageID != "" {
		metadata["pageId"] = request.PageID
	}
	service.recordBestEffortAudit(ctx, actor, auditCommandsApplied, request.DocumentID, AuditOutcomeSuccess, metadata)
	return owned, nil
}

func validatePublicCommandTypes(commands []builder.Command) error {
	for _, command := range commands {
		switch command.Type {
		case builder.CommandSaveProjectComponent, builder.CommandApplyTheme, builder.CommandRestoreSnapshot, builder.CommandInsertNode, builder.CommandMoveNode,
			builder.CommandRemoveNode, builder.CommandDuplicateNode, builder.CommandUpdateProps,
			builder.CommandUpdateResponsiveValue, builder.CommandBindDataSource, builder.CommandWrapNodes,
			builder.CommandAddPage, builder.CommandUpdatePage, builder.CommandMovePage, builder.CommandRemovePage,
			builder.CommandUpdateVisibility, builder.CommandUpdateEffects:
			continue
		default:
			return fmt.Errorf("unsupported public builder command %q: %w", command.Type, ErrCommandScope)
		}
	}
	return nil
}

// applyCommandBatchOnce is the private non-idempotent core harness retained
// for focused command-planning tests. Production entry points use
// ApplyCommandBatch; the idempotent transaction B plans, bounds the response,
// and only then persists the document and terminal receipt atomically.
func (service *Service) applyCommandBatchOnce(ctx context.Context, actor Actor, request CommandBatch) (CommandBatchResult, error) {
	batch, projection, err := service.prepareCommandBatch(ctx, actor, request)
	if err != nil {
		return CommandBatchResult{}, err
	}
	var result CommandBatchResult
	err = service.transactions.WithinTransaction(ctx, func(store Store) error {
		plan, planErr := service.planCommandBatchInStore(ctx, actor, projection, batch, store)
		if planErr != nil {
			return planErr
		}
		if err := store.SaveDocument(ctx, plan.Document, plan.Save); err != nil {
			return err
		}
		result = plan.Result
		return nil
	})
	if err != nil {
		return CommandBatchResult{}, err
	}
	return result.Clone()
}

func (service *Service) prepareCommandBatch(ctx context.Context, actor Actor, request CommandBatch) (CommandBatch, DocumentProjectAccess, error) {
	if service == nil || strings.TrimSpace(actor.ID) == "" || !ValidRepositoryID(request.DocumentID) {
		return CommandBatch{}, DocumentProjectAccess{}, fmt.Errorf("builder command batch arguments: %w", ErrInvalidArgument)
	}
	if len(request.Commands) < 1 || len(request.Commands) > service.limits.MaxCommands || len(request.Commands) > 100 {
		return CommandBatch{}, DocumentProjectAccess{}, fmt.Errorf("builder command count is outside 1..100: %w", ErrLimitExceeded)
	}
	if request.BaseRevision > MaxJavaScriptSafeInteger || request.BasePageRevision != nil && *request.BasePageRevision > MaxJavaScriptSafeInteger {
		return CommandBatch{}, DocumentProjectAccess{}, ErrRevisionOutOfRange
	}
	batch, err := request.Clone()
	if err != nil {
		return CommandBatch{}, DocumentProjectAccess{}, err
	}
	projection, err := service.read.GetDocumentProject(ctx, batch.DocumentID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return CommandBatch{}, DocumentProjectAccess{}, ErrNotFound
		}
		return CommandBatch{}, DocumentProjectAccess{}, err
	}
	if projection.DocumentID != batch.DocumentID || !ValidRepositoryID(projection.ProjectID) || projection.ProjectCreatedBy != actor.ID && !actor.HasPermission(adminPermission) {
		return CommandBatch{}, DocumentProjectAccess{}, ErrNotFound
	}
	return batch, projection, nil
}

type commandBatchPlan struct {
	Result   CommandBatchResult
	Document StoredDocument
	Save     SaveSet
}

func (service *Service) planCommandBatchInStore(ctx context.Context, actor Actor, projection DocumentProjectAccess, batch CommandBatch, store Store) (commandBatchPlan, error) {
	project, err := store.GetProject(ctx, projection.ProjectID, LockUpdate)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return commandBatchPlan{}, ErrNotFound
		}
		return commandBatchPlan{}, err
	}
	if project.ID != projection.ProjectID || !service.actorCanAccessProject(actor, project) {
		return commandBatchPlan{}, ErrNotFound
	}
	current, err := store.GetDocument(ctx, batch.DocumentID, LockUpdate)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return commandBatchPlan{}, ErrNotFound
		}
		return commandBatchPlan{}, err
	}
	if current.Document.ID != projection.DocumentID || current.Document.ProjectID != projection.ProjectID {
		return commandBatchPlan{}, ErrNotFound
	}
	if current.Status != DocumentDraft {
		return commandBatchPlan{}, fmt.Errorf("builder document is not editable: %w", ErrValidation)
	}
	if batch.PageID != "" {
		belongs := false
		for _, page := range current.Document.Pages {
			if page.ID == batch.PageID {
				belongs = true
				break
			}
		}
		if !belongs {
			return commandBatchPlan{}, fmt.Errorf("command page does not belong to locked document: %w", ErrValidation)
		}
	}
	expectedBuilderRevision, err := BuilderRevision(current.Revision)
	if err != nil || current.Document.Revision != expectedBuilderRevision {
		return commandBatchPlan{}, ErrRevisionOutOfRange
	}
	for _, pageRevision := range current.PageRevisions {
		if pageRevision > MaxJavaScriptSafeInteger {
			return commandBatchPlan{}, ErrRevisionOutOfRange
		}
	}
	registry, err := service.registry.RegistryFor(current.Document.TemplatePackageID, current.Document.TemplatePackageVersion)
	if err != nil {
		return commandBatchPlan{}, err
	}
	working, scope, err := planCommandBatch(current.Document, registry, batch.Commands)
	if err != nil {
		return commandBatchPlan{}, err
	}
	if err := validateClaimedCommandScope(batch, scope); err != nil {
		return commandBatchPlan{}, err
	}
	if scope.Global {
		if current.Revision != batch.BaseRevision {
			return commandBatchPlan{}, ErrDocumentConflict
		}
	} else {
		pageRevision, ok := current.PageRevisions[scope.PageID]
		if !ok {
			return commandBatchPlan{}, ErrNotFound
		}
		if pageRevision != *batch.BasePageRevision {
			return commandBatchPlan{}, ErrPageConflict
		}
		if pageRevision >= MaxJavaScriptSafeInteger {
			return commandBatchPlan{}, ErrRevisionOutOfRange
		}
	}
	if current.Revision >= MaxJavaScriptSafeInteger {
		return commandBatchPlan{}, ErrRevisionOutOfRange
	}
	working.ID = current.Document.ID
	working.ProjectID = current.Document.ProjectID
	working.TemplatePackageID = current.Document.TemplatePackageID
	working.Revision = expectedBuilderRevision + 1
	if problems := builder.ValidateDocument(working, registry); len(problems) != 0 {
		return commandBatchPlan{}, fmt.Errorf("validate builder command result %s at %s: %w", problems[0].Code, problems[0].Path, ErrValidation)
	}
	if err := validateCreateDocumentPageCount(working, service.limits); err != nil {
		return commandBatchPlan{}, err
	}
	if err := validatePersistentDocumentPages(working); err != nil {
		return commandBatchPlan{}, err
	}
	if err := validateCanonicalPageSizes(working, service.limits); err != nil {
		return commandBatchPlan{}, err
	}
	next := current
	next.Document = working
	next.Revision++
	next.UpdatedBy = actor.ID
	next.UpdatedAt = service.clock.Now().UTC()
	save := SaveSet{Global: scope.Global, Pages: PageWriteNone}
	if scope.Restore {
		revisions := make(map[string]uint64, len(working.Pages))
		for _, page := range working.Pages {
			if prior, ok := current.PageRevisions[page.ID]; ok {
				if prior >= MaxJavaScriptSafeInteger {
					return commandBatchPlan{}, ErrRevisionOutOfRange
				}
				revisions[page.ID] = prior + 1
			} else {
				revisions[page.ID] = 0
			}
		}
		next.PageRevisions = revisions
		save.Pages = PageWriteReplaceAll
	} else if scope.PageSetChanged {
		revisions := make(map[string]uint64, len(working.Pages))
		for _, page := range working.Pages {
			prior, existed := current.PageRevisions[page.ID]
			if !existed {
				revisions[page.ID] = 0
				continue
			}
			if _, changed := scope.ContentPageIDs[page.ID]; changed {
				if prior >= MaxJavaScriptSafeInteger {
					return commandBatchPlan{}, ErrRevisionOutOfRange
				}
				revisions[page.ID] = prior + 1
			} else {
				revisions[page.ID] = prior
			}
		}
		next.PageRevisions = revisions
		save.Pages = PageWriteReplaceAll
	} else if len(scope.ContentPageIDs) > 0 {
		next.PageRevisions = cloneRevisionMap(current.PageRevisions)
		save.Pages = PageWriteChanged
		for _, page := range working.Pages {
			if _, changed := scope.ContentPageIDs[page.ID]; !changed {
				continue
			}
			if next.PageRevisions[page.ID] >= MaxJavaScriptSafeInteger {
				return commandBatchPlan{}, ErrRevisionOutOfRange
			}
			next.PageRevisions[page.ID]++
			save.ChangedPageIDs = append(save.ChangedPageIDs, page.ID)
		}
	}
	owned, err := next.Clone()
	if err != nil {
		return commandBatchPlan{}, err
	}
	return commandBatchPlan{
		Result:   CommandBatchResult{Document: owned.Document, Revision: owned.Revision, PageRevisions: owned.PageRevisions},
		Document: next,
		Save:     save,
	}, nil
}

// planningWorkBudget measures document-pass equivalents rather than exact CPU
// time. Each canonical JSON sizing pass consumes the size it measures before
// classification and ApplyCommand perform more linear work on that document.
type planningWorkBudget struct {
	remaining int
}

func (budget *planningWorkBudget) consumeDocumentPass(document builder.Document) error {
	if budget == nil || budget.remaining < 0 {
		return fmt.Errorf("builder command planning budget is invalid: %w", ErrLimitExceeded)
	}
	payload, err := json.Marshal(document)
	if err != nil {
		return fmt.Errorf("marshal builder planning budget: %v: %w", err, ErrValidation)
	}
	// Comparing before subtraction is overflow-safe and never permits a
	// negative remaining budget.
	if len(payload) > budget.remaining {
		return fmt.Errorf("builder command planning work exceeds %d bytes: %w", maxPlanningWorkBytes, ErrLimitExceeded)
	}
	budget.remaining -= len(payload)
	return nil
}
