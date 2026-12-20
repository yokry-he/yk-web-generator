// Command migrate 提供显式、可审计的 MySQL 迁移入口。
// 服务进程不会自动执行迁移；破坏性 down 还要求精确环境变量确认目标版本。
package main

import (
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	"yk-web-generator/backend/internal/storage"
)

type openDatabase func(context.Context, storage.MySQLConfig) (*sql.DB, error)

type migrationCommands interface {
	Status(context.Context) ([]storage.MigrationStatus, error)
	RecoveryPlan(context.Context) ([]storage.MigrationRecoveryObject, error)
	Verify(context.Context, string) error
	Up(context.Context, string) error
	Down(context.Context, string) error
}

func main() {
	os.Exit(runCLI(context.Background(), os.Args[1:], os.Getenv, os.Stdout, os.Stderr, storage.OpenMySQL))
}

// runCLI 将参数解析、确认策略与执行编排集中在可单测函数中；main 只桥接进程输入输出。
// 所有错误均避免打印 MySQLConfig.DSN，以免密码进入终端历史和 CI 日志。
func runCLI(ctx context.Context, args []string, getenv func(string) string, stdout, stderr io.Writer, open openDatabase) int {
	return runCLIWithRunner(ctx, args, getenv, stdout, stderr, open, func(db *sql.DB) migrationCommands {
		return &storage.MigrationRunner{DB: db, Migrations: storage.DefaultMigrations()}
	})
}

func runCLIWithRunner(ctx context.Context, args []string, getenv func(string) string, stdout, stderr io.Writer, open openDatabase, makeRunner func(*sql.DB) migrationCommands) int {
	if len(args) == 0 {
		writeUsage(stderr)
		return 2
	}
	command := args[0]
	target := ""
	switch command {
	case "status", "recovery-plan":
		fs := flag.NewFlagSet(command, flag.ContinueOnError)
		fs.SetOutput(stderr)
		if err := fs.Parse(args[1:]); err != nil || fs.NArg() != 0 {
			writeUsage(stderr)
			return 2
		}
	case "verify", "up", "down":
		fs := flag.NewFlagSet(command, flag.ContinueOnError)
		fs.SetOutput(stderr)
		fs.StringVar(&target, "to", "", "目标迁移版本")
		if err := fs.Parse(args[1:]); err != nil || fs.NArg() != 0 || strings.TrimSpace(target) == "" {
			fmt.Fprintln(stderr, command+" requires exactly --to VERSION")
			writeUsage(stderr)
			return 2
		}
		if target == "000" {
			fmt.Fprintln(stderr, "target 000 is forbidden; migration ledger and 001 baseline are never dropped")
			return 2
		}
	default:
		fmt.Fprintf(stderr, "unknown migrate command %q\n", command)
		writeUsage(stderr)
		return 2
	}

	if command == "down" {
		confirmVersion := latestMigrationVersion()
		if getenv("CONFIRM_DESTRUCTIVE_MIGRATION") != confirmVersion {
			fmt.Fprintf(stderr, "down requires CONFIRM_DESTRUCTIVE_MIGRATION=%s\n", confirmVersion)
			return 2
		}
	}
	if open == nil {
		fmt.Fprintln(stderr, "database opener is not configured")
		return 1
	}
	db, err := open(ctx, storage.MySQLConfigFromEnv(getenv))
	if err != nil {
		fmt.Fprintf(stderr, "connect to MySQL: %v\n", err)
		return 1
	}
	defer db.Close()
	if makeRunner == nil {
		fmt.Fprintln(stderr, "migration runner is not configured")
		return 1
	}
	runner := makeRunner(db)
	if runner == nil {
		fmt.Fprintln(stderr, "migration runner is not configured")
		return 1
	}
	switch command {
	case "recovery-plan":
		plan, planErr := runner.RecoveryPlan(ctx)
		if planErr != nil {
			return printMigrationError(stderr, planErr)
		}
		for _, object := range plan {
			fields := []string{object.Version, object.Kind, object.Table, object.Name, string(object.State)}
			for _, field := range fields {
				if strings.TrimSpace(field) == "" || strings.ContainsAny(field, "\t\r\n") {
					fmt.Fprintln(stderr, "migration_failed: invalid recovery plan field")
					return 1
				}
			}
			if object.State != storage.MigrationRecoveryObjectOwned && object.State != storage.MigrationRecoveryObjectMissing {
				fmt.Fprintln(stderr, "migration_failed: invalid recovery plan state")
				return 1
			}
		}
		fmt.Fprintln(stdout, "RECOVERY_PLAN_V1\tVERSION\tKIND\tTABLE\tNAME\tSTATE")
		for _, object := range plan {
			fmt.Fprintf(stdout, "%s\t%s\t%s\t%s\t%s\n", object.Version, object.Kind, object.Table, object.Name, object.State)
		}
		return 0
	case "status":
		statuses, statusErr := runner.Status(ctx)
		if statusErr != nil {
			return printMigrationError(stderr, statusErr)
		}
		fmt.Fprintln(stdout, "VERSION\tNAME\tSTATE\tCHECKSUM")
		for _, status := range statuses {
			state := "pending"
			if status.Applied {
				state = "applied"
			}
			fmt.Fprintf(stdout, "%s\t%s\t%s\t%s\n", status.Version, status.Name, state, status.Checksum)
		}
		return 0
	case "up":
		err = runner.Up(ctx, target)
	case "verify":
		err = runner.Verify(ctx, target)
	case "down":
		err = runner.Down(ctx, target)
	}
	if err != nil {
		return printMigrationError(stderr, err)
	}
	if command == "verify" {
		fmt.Fprintf(stdout, "verified migration target %s\n", target)
	} else {
		fmt.Fprintf(stdout, "%s migration target %s completed\n", command, target)
	}
	return 0
}

func printMigrationError(stderr io.Writer, err error) int {
	code := "migration_failed"
	switch {
	case errors.Is(err, storage.ErrMigrationChecksumMismatch):
		code = "migration_checksum_mismatch"
	case errors.Is(err, storage.ErrMigrationLockUnavailable):
		code = "migration_lock_unavailable"
	case errors.Is(err, storage.ErrBaselineSchemaIncomplete):
		code = "baseline_schema_incomplete"
	case errors.Is(err, storage.ErrMigrationTargetNotApplied):
		code = "migration_target_not_applied"
	case errors.Is(err, storage.ErrMigrationSchemaMismatch):
		code = "migration_schema_mismatch"
	case errors.Is(err, storage.ErrUnknownMigrationTarget):
		code = "unknown_migration_target"
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		code = "migration_cancelled"
	}
	fmt.Fprintf(stderr, "%s: %v\n", code, err)
	return 1
}

// 帮助和破坏性确认共用当前二进制的迁移目录，旧版确认值不能授权新增的降级操作。
func latestMigrationVersion() string {
	catalog := storage.DefaultMigrations()
	return catalog[len(catalog)-1].Version
}

func writeUsage(w io.Writer) {
	latest := latestMigrationVersion()
	fmt.Fprintln(w, "usage:")
	fmt.Fprintln(w, "  migrate status")
	fmt.Fprintln(w, "  migrate recovery-plan")
	fmt.Fprintf(w, "  migrate up --to %s\n", latest)
	fmt.Fprintf(w, "  migrate verify --to %s\n", latest)
	fmt.Fprintln(w, "  警告：以下示例会回退 001 之后的所有已应用迁移，包括删除 Studio 项目表和全部修订历史。仅限已备份的隔离演练库。")
	fmt.Fprintf(w, "  CONFIRM_DESTRUCTIVE_MIGRATION=%s migrate down --to 001\n", latest)
}
