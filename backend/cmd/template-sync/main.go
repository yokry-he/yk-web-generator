// Command template-sync explicitly reconciles the embedded personal-site
// package with immutable media records and official Builder template versions.
// It never runs migrations and never writes unless the operator chooses apply.
package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"sort"
	"strings"
	"syscall"
	"time"

	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/personalsite"
	"yk-web-generator/backend/internal/storage"
)

type syncCatalogLoader func() (personalsite.Catalog, error)
type syncOperation func(context.Context, personalsite.Catalog, bool) (builderapp.OfficialSyncResult, error)
type syncDatabaseOpener func(context.Context, storage.MySQLConfig) (*sql.DB, error)

type systemClock struct{}

func (systemClock) Now() time.Time { return time.Now() }

type personalSiteRegistryProvider struct{}

func (personalSiteRegistryProvider) RegistryFor(packageID, packageVersion string) (*builder.Registry, error) {
	if packageID != "personal-site" || packageVersion != "1.0.0" {
		return nil, builderapp.ErrTemplatePackageUnsupported
	}
	return builder.PersonalSiteRegistry(), nil
}

func main() {
	os.Exit(runMain())
}

func runMain() int {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return runCLI(ctx, os.Args[1:], os.Getenv, os.Stdout, os.Stderr, storage.OpenMySQL)
}

func runCLI(ctx context.Context, args []string, getenv func(string) string, stdout, stderr io.Writer, open syncDatabaseOpener) int {
	return runCLIWithSync(ctx, args, stdout, stderr, personalsite.LoadCatalog, func(ctx context.Context, catalog personalsite.Catalog, dryRun bool) (builderapp.OfficialSyncResult, error) {
		if open == nil {
			return builderapp.OfficialSyncResult{}, builderapp.ErrPersistenceUnavailable
		}
		db, err := open(ctx, storage.MySQLConfigFromEnv(getenv))
		if err != nil {
			return builderapp.OfficialSyncResult{}, builderapp.ErrPersistenceUnavailable
		}
		defer db.Close()
		transactions := storage.NewMySQLTransactions(db, personalSiteRegistryProvider{}, builderapp.DefaultLimits())
		syncer, err := builderapp.NewOfficialTemplateSynchronizer(transactions, systemClock{}, nil)
		if err != nil {
			return builderapp.OfficialSyncResult{}, err
		}
		return syncer.Sync(ctx, catalog, builderapp.OfficialSyncOptions{DryRun: dryRun})
	})
}

func runCLIWithSync(ctx context.Context, args []string, stdout, stderr io.Writer, load syncCatalogLoader, sync syncOperation) int {
	dryRun, ok := parseSyncCommand(args, stderr)
	if !ok {
		return 2
	}
	if ctx == nil || load == nil || sync == nil {
		fmt.Fprintln(stderr, "template_sync_unavailable")
		return 1
	}
	catalog, err := load()
	if err != nil {
		fmt.Fprintln(stderr, "catalog_invalid")
		return 1
	}
	if err := ctx.Err(); err != nil {
		fmt.Fprintln(stderr, "template_sync_cancelled")
		return 1
	}
	result, err := sync(ctx, catalog, dryRun)
	if err != nil {
		fmt.Fprintln(stderr, stableSyncError(err))
		return 1
	}
	writeSyncResult(stdout, result, dryRun)
	if len(result.Rejected) != 0 {
		return 1
	}
	return 0
}

func parseSyncCommand(args []string, stderr io.Writer) (bool, bool) {
	if len(args) == 1 && args[0] == "status" {
		return true, true
	}
	if len(args) == 3 && args[0] == "apply" && args[1] == "--package" && args[2] == "personal-site" {
		return false, true
	}
	if len(args) == 4 && args[0] == "apply" && args[1] == "--package" && args[2] == "personal-site" && args[3] == "--dry-run" {
		return true, true
	}
	writeSyncUsage(stderr)
	return false, false
}

func stableSyncError(err error) string {
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return "template_sync_cancelled"
	}
	if ctxCode := builderapp.Code(err); ctxCode != "internal_error" {
		return ctxCode
	}
	return "template_sync_failed"
}

func writeSyncResult(output io.Writer, result builderapp.OfficialSyncResult, dryRun bool) {
	mode := "apply"
	if dryRun {
		mode = "dry-run"
	}
	fmt.Fprintf(output, "package\tpersonal-site\t%s\n", mode)
	writeIDs := func(state string, ids []string) {
		values := append([]string(nil), ids...)
		sort.Strings(values)
		for _, id := range values {
			fmt.Fprintf(output, "%s\t%s\n", state, id)
		}
	}
	writeIDs("created", result.Created)
	writeIDs("updated", result.Updated)
	writeIDs("unchanged", result.Unchanged)
	keys := make([]string, 0, len(result.Rejected))
	for id := range result.Rejected {
		keys = append(keys, id)
	}
	sort.Strings(keys)
	for _, id := range keys {
		code := result.Rejected[id]
		if strings.TrimSpace(code) == "" {
			code = "template_sync_failed"
		}
		fmt.Fprintf(output, "rejected\t%s\t%s\n", id, code)
	}
}

func writeSyncUsage(output io.Writer) {
	fmt.Fprintln(output, "usage:")
	fmt.Fprintln(output, "  template-sync status")
	fmt.Fprintln(output, "  template-sync apply --package personal-site --dry-run")
	fmt.Fprintln(output, "  template-sync apply --package personal-site")
}
