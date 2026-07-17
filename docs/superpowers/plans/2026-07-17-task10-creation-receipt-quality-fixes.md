# Task10 Creation Receipt Quality Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make template-clone creation receipts safely replay stable failures, use MySQL as the lease clock, clean both receipt tables atomically, and enforce an independent creation-response budget.

**Architecture:** The application owns stable-error classification and canonical first/replay response bytes; the repository owns DB-time lease and retention calculations plus fenced terminal transitions. Cleanup remains one Store operation inside the caller's transaction and consumes one shared batch budget in creation-before-command order.

**Tech Stack:** Go, `database/sql`, MySQL 8.4/InnoDB, `net/http`, table-driven unit tests, tmpfs Docker integration tests.

---

### Task 1: Stable failed clone receipts

**Files:**
- Modify: `backend/internal/builderapp/templates.go`
- Modify: `backend/internal/builderapp/template_clone_idempotency.go`
- Modify: `backend/internal/builderapp/templates_test.go`
- Modify: `backend/internal/builderapi/handler.go`
- Modify: `backend/internal/builderapi/handler_test.go`

- [x] Add failing tests for the explicit stable-error allowlist, unknown/persistence non-terminal behavior, token takeover fencing, original request ID persistence, no ETag, and byte-identical first/replay HTTP responses.
- [x] Run focused builderapp/builderapi tests and record the expected missing failed receipt/503 replay behavior.
- [x] Add `RequestID` outside the fingerprint, return `ResponseRecord` alongside stable errors, and terminalize only after the clone body/transaction returns.
- [x] Strictly validate and raw-write the same failed response record for first delivery and replay.
- [x] Re-run focused tests until green.

### Task 2: MySQL clock authority

**Files:**
- Modify: `backend/internal/builderapp/records.go`
- Modify: `backend/internal/builderapp/template_clone_idempotency.go`
- Modify: `backend/internal/storage/builder_mysql_versions.go`
- Modify: `backend/internal/storage/builder_mysql_integration_test.go`

- [x] Add failing duration-boundary and real MySQL clock-skew tests where application time differs from DB time by more than one lease.
- [x] Add positive, bounded, microsecond-safe `ProcessingLease` and `Retention` inputs to creation reservations while preserving absolute fields as DB-returned facts.
- [x] Use `UTC_TIMESTAMP(6)` and `TIMESTAMPADD(MICROSECOND, ?, ...)` for insert, takeover, completion, and retention; lock-read the DB values after reserve/takeover.
- [x] Re-run focused unit and MySQL tests until green.

### Task 3: Atomic two-table cleanup

**Files:**
- Modify: `backend/internal/builderapp/ports.go`
- Modify: `backend/internal/storage/builder_mysql_receipts.go`
- Modify: `backend/internal/storage/builder_mysql_integration_test.go`
- Modify: `docs/builder-persistence-runbook.md`

- [x] Add failing tests for creation-first ordering, shared remaining limit, active processing preservation, doubly-expired abandoned processing deletion, DB-now authority, and rollback when command cleanup fails.
- [x] Change the Store operation to `DeleteExpiredReceipts(ctx, limit)` and issue two ordered deletes in one caller transaction.
- [x] Define terminal eligibility as `expires_at <= UTC_TIMESTAMP(6)` and processing eligibility as both lease and receipt expiry elapsed by DB time.
- [x] Update the runbook with the exact predicate, batch order, and rollback semantics.
- [x] Re-run focused tests until green.

### Task 4: Creation response budget

**Files:**
- Modify: `backend/internal/builderapp/limits.go`
- Modify: `backend/internal/builderapp/service.go`
- Modify: `backend/internal/builderapp/template_clone_idempotency.go`
- Modify: `backend/internal/builderapp/templates_test.go`
- Modify: `backend/internal/storage/builder_mysql.go`
- Modify: `backend/internal/storage/builder_mysql_versions.go`

- [x] Add failing below/equal/above response tests, zero-side-effect oversize test, repository completion defense, persisted oversize replay rejection, and max-legal exact replay.
- [x] Add independent `MaxCreationResponseJSONBytes` defaulting to 12 MiB and validate it at service/repository construction.
- [x] Enforce the budget after canonical marshal and before project/document creation, and again at repository completion/read.
- [x] Re-run focused tests until green without changing `MaxSnapshotJSONBytes` behavior.

### Task 5: Verification and delivery

**Files:**
- Modify only Task10 files identified by the preceding tasks.

- [x] Run the fresh generator/builderapp/builderapi/storage/server/migrate matrix, race tests, vet, shell syntax/contract, formatting, and diff checks.
- [x] Start a new MySQL 8.4 container with `--rm`, tmpfs `/var/lib/mysql`, no volumes, and one dedicated `yk_test_builder_*` DSN.
- [x] Run real stable-failure, clock-skew, cleanup, response-budget, concurrency, migration-roundtrip, and full storage integration tests.
- [x] Stop the container, verify it is absent from `docker ps -a`, and scan for temporary credentials/ports/names.
- [x] Commit all Task10 changes with a focused fix message and report RED/GREEN evidence plus the clean worktree hash.
