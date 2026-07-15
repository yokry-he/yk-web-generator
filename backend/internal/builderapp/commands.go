package builderapp

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"yk-web-generator/backend/internal/builder"
)

type commandScope struct {
	Global  bool
	PageID  string
	Restore bool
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
	var result commandScope
	for _, command := range commands {
		var commandPage string
		switch command.Type {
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
		case builder.CommandRemoveNode, builder.CommandDuplicateNode, builder.CommandUpdateProps, builder.CommandUpdateResponsiveValue, builder.CommandBindDataSource:
			pageID, err := pageFor(command.NodeID)
			if err != nil {
				return commandScope{}, err
			}
			commandPage = pageID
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
		case builder.CommandRestoreProps, builder.CommandRestoreResponsiveProperty, builder.CommandRestoreBindingProperty, builder.CommandUnwrapNodes:
			return commandScope{}, fmt.Errorf("inverse builder command is not public: %w", ErrCommandScope)
		default:
			return commandScope{}, fmt.Errorf("unsupported public builder command %q: %w", command.Type, ErrCommandScope)
		}
		if commandPage != "" {
			if result.Global || result.PageID != "" && result.PageID != commandPage {
				return commandScope{}, fmt.Errorf("mixed or cross-page command batch: %w", ErrCommandScope)
			}
			result.PageID = commandPage
		} else if result.PageID != "" {
			return commandScope{}, fmt.Errorf("mixed global and page command batch: %w", ErrCommandScope)
		}
	}
	return result, nil
}

func validateClaimedCommandScope(batch CommandBatch, scope commandScope) error {
	if scope.Global {
		if scope.PageID != "" || batch.PageID != "" || batch.BasePageRevision != nil {
			return fmt.Errorf("global command batch cannot claim a page: %w", ErrCommandScope)
		}
		return nil
	}
	if scope.PageID == "" || batch.PageID != scope.PageID || batch.BasePageRevision == nil {
		return fmt.Errorf("page command batch claim is inconsistent: %w", ErrCommandScope)
	}
	return nil
}

// ApplyCommandBatch executes a public batch against the latest locked
// aggregate. Idempotency reservation and replay are intentionally Task 8.
func (service *Service) ApplyCommandBatch(ctx context.Context, actor Actor, request CommandBatch) (CommandBatchResult, error) {
	if service == nil || strings.TrimSpace(actor.ID) == "" || !ValidRepositoryID(request.DocumentID) {
		return CommandBatchResult{}, fmt.Errorf("builder command batch arguments: %w", ErrInvalidArgument)
	}
	if len(request.Commands) < 1 || len(request.Commands) > service.limits.MaxCommands || len(request.Commands) > 100 {
		return CommandBatchResult{}, fmt.Errorf("builder command count is outside 1..100: %w", ErrLimitExceeded)
	}
	if request.BaseRevision > MaxJavaScriptSafeInteger || request.BasePageRevision != nil && *request.BasePageRevision > MaxJavaScriptSafeInteger {
		return CommandBatchResult{}, ErrRevisionOutOfRange
	}
	batch, err := request.Clone()
	if err != nil {
		return CommandBatchResult{}, err
	}
	var result CommandBatchResult
	err = service.transactions.WithinTransaction(ctx, func(store Store) error {
		current, err := store.GetDocument(ctx, batch.DocumentID, LockUpdate)
		if err != nil {
			if errors.Is(err, ErrNotFound) {
				return ErrNotFound
			}
			return err
		}
		project, err := store.GetProject(ctx, current.Document.ProjectID, LockUpdate)
		if err != nil {
			if errors.Is(err, ErrNotFound) {
				return ErrNotFound
			}
			return err
		}
		if !service.actorCanAccessProject(actor, project) {
			return ErrNotFound
		}
		expectedBuilderRevision, err := BuilderRevision(current.Revision)
		if err != nil || current.Document.Revision != expectedBuilderRevision {
			return ErrRevisionOutOfRange
		}
		for _, pageRevision := range current.PageRevisions {
			if pageRevision > MaxJavaScriptSafeInteger {
				return ErrRevisionOutOfRange
			}
		}
		scope, err := classifyCommandScope(current.Document, batch.Commands)
		if err != nil {
			return err
		}
		if err := validateClaimedCommandScope(batch, scope); err != nil {
			return err
		}
		if scope.Global {
			if current.Revision != batch.BaseRevision {
				return ErrDocumentConflict
			}
		} else {
			pageRevision, ok := current.PageRevisions[scope.PageID]
			if !ok {
				return ErrNotFound
			}
			if pageRevision != *batch.BasePageRevision {
				return ErrPageConflict
			}
			if pageRevision >= MaxJavaScriptSafeInteger {
				return ErrRevisionOutOfRange
			}
		}
		if current.Revision >= MaxJavaScriptSafeInteger {
			return ErrRevisionOutOfRange
		}
		registry, err := service.registry.RegistryFor(current.Document.TemplatePackageID)
		if err != nil {
			return err
		}
		working := current.Document
		for _, command := range batch.Commands {
			next, _, err := builder.ApplyCommand(working, registry, command)
			if err != nil {
				return fmt.Errorf("apply builder command %s: %w: %v", command.Type, ErrValidation, err)
			}
			working = next
		}
		working.ID = current.Document.ID
		working.ProjectID = current.Document.ProjectID
		working.TemplatePackageID = current.Document.TemplatePackageID
		working.Revision = expectedBuilderRevision + 1
		if problems := builder.ValidateDocument(working, registry); len(problems) != 0 {
			return fmt.Errorf("validate builder command result %s at %s: %w", problems[0].Code, problems[0].Path, ErrValidation)
		}
		if err := validateCreateDocumentPageCount(working, service.limits); err != nil {
			return err
		}
		if err := validatePersistentDocumentPages(working); err != nil {
			return err
		}
		if err := validateCanonicalPageSizes(working, service.limits); err != nil {
			return err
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
						return ErrRevisionOutOfRange
					}
					revisions[page.ID] = prior + 1
				} else {
					revisions[page.ID] = 0
				}
			}
			next.PageRevisions = revisions
			save.Pages = PageWriteReplaceAll
		} else if !scope.Global {
			next.PageRevisions = cloneRevisionMap(current.PageRevisions)
			next.PageRevisions[scope.PageID]++
			save.Pages = PageWriteChanged
			save.ChangedPageIDs = []string{scope.PageID}
		}
		if err := store.SaveDocument(ctx, next, save); err != nil {
			return err
		}
		owned, err := next.Clone()
		if err != nil {
			return err
		}
		result = CommandBatchResult{Document: owned.Document, Revision: owned.Revision, PageRevisions: owned.PageRevisions}
		return nil
	})
	if err != nil {
		return CommandBatchResult{}, err
	}
	return result.Clone()
}
