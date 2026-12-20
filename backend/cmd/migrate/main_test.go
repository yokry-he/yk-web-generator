package main

import (
	"bytes"
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"strings"
	"sync"
	"testing"

	"yk-web-generator/backend/internal/storage"
)

func TestRunCLIRejectsInvalidSyntaxBeforeOpeningDatabase(t *testing.T) {
	for _, test := range []struct {
		name     string
		args     []string
		contains string
	}{
		{"empty", nil, "usage:"},
		{"unknown", []string{"explode"}, "unknown migrate command"},
		{"unknown_flag", []string{"status", "--wat"}, "usage:"},
		{"extra_status_arg", []string{"status", "extra"}, "usage:"},
		{"missing_target", []string{"up"}, "requires exactly --to"},
		{"missing_verify_target", []string{"verify"}, "requires exactly --to"},
		{"extra_up_arg", []string{"up", "--to", "002", "extra"}, "requires exactly --to"},
		{"forbidden_zero", []string{"down", "--to", "000"}, "target 000 is forbidden"},
	} {
		t.Run(test.name, func(t *testing.T) {
			var stdout, stderr bytes.Buffer
			opened := false
			code := runCLIWithRunner(context.Background(), test.args, func(string) string { return "" }, &stdout, &stderr,
				func(context.Context, storage.MySQLConfig) (*sql.DB, error) {
					opened = true
					return nil, errors.New("must not open")
				}, nil)
			if code != 2 || opened || !strings.Contains(stderr.String(), test.contains) {
				t.Fatalf("code=%d opened=%v stderr=%q", code, opened, stderr.String())
			}
		})
	}
}

func TestUsageAdvertisesLatestStudioRevisionsMigration(t *testing.T) {
	var usage bytes.Buffer
	writeUsage(&usage)
	for _, line := range []string{
		"migrate verify --to 012",
		"migrate up --to 012",
		"删除 Studio 项目表和全部修订历史",
		"CONFIRM_DESTRUCTIVE_MIGRATION=012 migrate down --to 001",
	} {
		if !strings.Contains(usage.String(), line) {
			t.Errorf("usage is missing %q:\n%s", line, usage.String())
		}
	}
	if strings.Contains(usage.String(), "--to 011") || strings.Contains(usage.String(), "MIGRATION=011") {
		t.Fatalf("帮助中仍保留过期的 011 目标或确认值:\n%s", usage.String())
	}
}

func TestRunCLIDownRequiresExactConfirmation(t *testing.T) {
	for _, confirmation := range []string{"", "001", "002", "003", "004", "005", "006", "007", "008", "009", "010", "011", " 012 ", "true"} {
		var stdout, stderr bytes.Buffer
		opened := false
		code := runCLIWithRunner(context.Background(), []string{"down", "--to", "001"}, func(key string) string {
			if key == "CONFIRM_DESTRUCTIVE_MIGRATION" {
				return confirmation
			}
			return ""
		}, &stdout, &stderr,
			func(context.Context, storage.MySQLConfig) (*sql.DB, error) { opened = true; return nil, nil }, nil)
		if code != 2 || opened || !strings.Contains(stderr.String(), "CONFIRM_DESTRUCTIVE_MIGRATION=012") {
			t.Fatalf("confirmation=%q code=%d opened=%v stderr=%q", confirmation, code, opened, stderr.String())
		}
	}
}

func TestRunCLIStatusVerifyUpAndDownCallRunner(t *testing.T) {
	for _, test := range []struct {
		name       string
		args       []string
		confirm    string
		wantCall   string
		wantOutput string
	}{
		{"status", []string{"status"}, "", "status", "001\tprivate_asset_model\tapplied"},
		{"recovery-plan", []string{"recovery-plan"}, "", "recovery-plan", "RECOVERY_PLAN_V1\tVERSION\tKIND\tTABLE\tNAME\tSTATE\n005\tcolumn\tyk_users\tnormalized_email\towned"},
		{"verify", []string{"verify", "--to", "005"}, "", "verify:005", "verified migration target 005"},
		{"up", []string{"up", "--to", "005"}, "", "up:005", "up migration target 005 completed"},
		{"verify-studio", []string{"verify", "--to", "011"}, "", "verify:011", "verified migration target 011"},
		{"up-studio", []string{"up", "--to", "011"}, "", "up:011", "up migration target 011 completed"},
		{"verify-revisions", []string{"verify", "--to", "012"}, "", "verify:012", "verified migration target 012"},
		{"up-revisions", []string{"up", "--to", "012"}, "", "up:012", "up migration target 012 completed"},
		{"down-revisions", []string{"down", "--to", "011"}, "012", "down:011", "down migration target 011 completed"},
		{"down-studio", []string{"down", "--to", "010"}, "012", "down:010", "down migration target 010 completed"},
		{"down", []string{"down", "--to", "001"}, "012", "down:001", "down migration target 001 completed"},
	} {
		t.Run(test.name, func(t *testing.T) {
			db := openNoopDB(t)
			fake := &fakeMigrationCommands{
				statuses:     []storage.MigrationStatus{{Version: "001", Name: "private_asset_model", Checksum: strings.Repeat("a", 64), Applied: true, ChecksumMatch: true}},
				recoveryPlan: []storage.MigrationRecoveryObject{{Version: "005", Kind: "column", Table: "yk_users", Name: "normalized_email", State: storage.MigrationRecoveryObjectOwned}},
			}
			var stdout, stderr bytes.Buffer
			code := runCLIWithRunner(context.Background(), test.args, func(key string) string {
				if key == "CONFIRM_DESTRUCTIVE_MIGRATION" {
					return test.confirm
				}
				if key == "MYSQL_PASSWORD" {
					return "super-secret"
				}
				return ""
			}, &stdout, &stderr,
				func(context.Context, storage.MySQLConfig) (*sql.DB, error) { return db, nil }, func(*sql.DB) migrationCommands { return fake })
			if code != 0 || fake.call != test.wantCall || !strings.Contains(stdout.String(), test.wantOutput) {
				t.Fatalf("code=%d call=%q stdout=%q stderr=%q", code, fake.call, stdout.String(), stderr.String())
			}
			if strings.Contains(stdout.String()+stderr.String(), "super-secret") {
				t.Fatal("CLI leaked MySQL password")
			}
		})
	}
}

func TestRunCLIRecoveryPlanRejectsAmbiguousTSVFields(t *testing.T) {
	db := openNoopDB(t)
	fake := &fakeMigrationCommands{recoveryPlan: []storage.MigrationRecoveryObject{{Version: "005\n004", Kind: "column", Table: "yk_users", Name: "normalized_email", State: storage.MigrationRecoveryObjectOwned}}}
	var stdout, stderr bytes.Buffer
	code := runCLIWithRunner(context.Background(), []string{"recovery-plan"}, func(string) string { return "" }, &stdout, &stderr,
		func(context.Context, storage.MySQLConfig) (*sql.DB, error) { return db, nil }, func(*sql.DB) migrationCommands { return fake })
	if code != 1 || stdout.Len() != 0 || !strings.Contains(stderr.String(), "invalid recovery plan field") {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, stdout.String(), stderr.String())
	}
}

func TestRunCLIDoesNotPrintDSNOrPasswordOnFailure(t *testing.T) {
	var stdout, stderr bytes.Buffer
	code := runCLIWithRunner(context.Background(), []string{"status"}, func(key string) string {
		if key == "MYSQL_PASSWORD" {
			return "super-secret"
		}
		return ""
	}, &stdout, &stderr,
		func(context.Context, storage.MySQLConfig) (*sql.DB, error) {
			return nil, errors.New("connection refused")
		}, nil)
	if code != 1 || strings.Contains(stderr.String(), "super-secret") || strings.Contains(stderr.String(), "@tcp(") {
		t.Fatalf("code=%d stderr=%q", code, stderr.String())
	}
}

type fakeMigrationCommands struct {
	statuses     []storage.MigrationStatus
	recoveryPlan []storage.MigrationRecoveryObject
	err          error
	call         string
}

func (f *fakeMigrationCommands) Status(context.Context) ([]storage.MigrationStatus, error) {
	f.call = "status"
	return f.statuses, f.err
}
func (f *fakeMigrationCommands) RecoveryPlan(context.Context) ([]storage.MigrationRecoveryObject, error) {
	f.call = "recovery-plan"
	return f.recoveryPlan, f.err
}
func (f *fakeMigrationCommands) Verify(_ context.Context, target string) error {
	f.call = "verify:" + target
	return f.err
}
func (f *fakeMigrationCommands) Up(_ context.Context, target string) error {
	f.call = "up:" + target
	return f.err
}
func (f *fakeMigrationCommands) Down(_ context.Context, target string) error {
	f.call = "down:" + target
	return f.err
}

type noopDriver struct{}

func (noopDriver) Open(string) (driver.Conn, error) { return noopConn{}, nil }

type noopConn struct{}

func (noopConn) Prepare(string) (driver.Stmt, error) { return nil, errors.New("not supported") }
func (noopConn) Close() error                        { return nil }
func (noopConn) Begin() (driver.Tx, error)           { return nil, errors.New("not supported") }

type noopRows struct{}

func (noopRows) Columns() []string         { return nil }
func (noopRows) Close() error              { return nil }
func (noopRows) Next([]driver.Value) error { return io.EOF }

var registerNoopDriverOnce sync.Once

func openNoopDB(t *testing.T) *sql.DB {
	t.Helper()
	const driverName = "migrate-cli-noop"
	registerNoopDriverOnce.Do(func() { sql.Register(driverName, noopDriver{}) })
	db, err := sql.Open(driverName, "")
	if err != nil {
		t.Fatal(err)
	}
	return db
}
