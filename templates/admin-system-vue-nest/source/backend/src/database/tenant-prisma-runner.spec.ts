import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

const projectRoot = resolve(import.meta.dirname, "../../..");
const runnerPath = join(projectRoot, "scripts/run-tenant-prisma-scope.mjs");
const signalExitTimeoutMs = Number(process.env.TENANT_SCOPE_RUNNER_SIGNAL_TEST_TIMEOUT_MS || 5_000);
const signalStartupTimeoutMs = Number(process.env.TENANT_SCOPE_RUNNER_SIGNAL_STARTUP_TIMEOUT_MS || 5_000);
const temporaryDirectories: string[] = [];

interface FakeDockerHarness {
  readonly auditPath: string;
  readonly binDirectory: string;
  readonly stateDirectory: string;
  readonly volumeDirectory: string;
  readonly pidDirectory: string;
  readonly processTreeReadyPath: string;
  readonly inspectCountPath: string;
}

function createFakeDockerHarness(): FakeDockerHarness {
  const root = mkdtempSync(join(tmpdir(), "tenant-scope-runner-"));
  temporaryDirectories.push(root);
  const binDirectory = join(root, "bin");
  const stateDirectory = join(root, "containers");
  const volumeDirectory = join(root, "volumes");
  const pidDirectory = join(root, "pids");
  const processTreeReadyPath = join(root, "process-tree.ready");
  const auditPath = join(root, "audit.log");
  const inspectCountPath = join(root, "inspect-count");
  mkdirSync(binDirectory, { recursive: true });
  mkdirSync(stateDirectory, { recursive: true });
  mkdirSync(volumeDirectory, { recursive: true });
  mkdirSync(pidDirectory, { recursive: true });

  const lateCreateWriterPath = join(binDirectory, "fake-late-create-writer.mjs");
  writeFileSync(
    lateCreateWriterPath,
    `import { appendFile, writeFile } from "node:fs/promises";
const [statePath, volumePath, auditPath, name, project, testType, runId, delayMs] = process.argv.slice(2);
await new Promise((resolvePromise) => setTimeout(resolvePromise, Number(delayMs)));
await writeFile(statePath, JSON.stringify({
  "com.admin-bloom.project": project,
  "com.admin-bloom.test": testType,
  "com.admin-bloom.run-id": runId,
}));
await writeFile(volumePath, "");
await appendFile(auditPath, \`LATE_RUN \${name} \${project} \${testType} \${runId} volume-\${name}\\n\`);
`,
  );

  const lateCreateLauncherPath = join(binDirectory, "fake-late-create-launcher.mjs");
  writeFileSync(
    lateCreateLauncherPath,
    `import { spawn } from "node:child_process";
const child = spawn(process.execPath, [${JSON.stringify(lateCreateWriterPath)}, ...process.argv.slice(2)], {
  detached: true,
  stdio: "ignore",
});
child.unref();
`,
  );

  const dockerPath = join(binDirectory, "docker");
  writeFileSync(
    dockerPath,
    `#!/bin/sh
printf 'DOCKER_ARGV %s\n' "$*" >> "$FAKE_DOCKER_AUDIT_PATH"
printf 'DOCKER_SECRET_ENV %s %s\n' "$MYSQL_ROOT_PASSWORD" "$MYSQL_PASSWORD" >> "$FAKE_DOCKER_AUDIT_PATH"
command="$1"
shift
case "$command" in
  run)
    project=""
    test_type=""
    run_id=""
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --name)
          name="$2"
          shift 2
          ;;
        --label)
          case "$2" in
            com.admin-bloom.project=*) project="\${2#*=}" ;;
            com.admin-bloom.test=*) test_type="\${2#*=}" ;;
            com.admin-bloom.run-id=*) run_id="\${2#*=}" ;;
          esac
          shift 2
          ;;
        *) shift ;;
      esac
    done
    if [ "\${FAKE_DOCKER_FOREIGN_OWNER:-0}" = "1" ]; then
      project="foreign-project"
    fi
    if [ -n "\${FAKE_DOCKER_LATE_CREATE_DELAY_MS:-}" ]; then
      "$FAKE_NODE_PATH" "$FAKE_PROCESS_BIN/fake-late-create-launcher.mjs" \
        "$FAKE_DOCKER_STATE_DIR/$name" \
        "$FAKE_DOCKER_VOLUME_DIR/volume-$name" \
        "$FAKE_DOCKER_AUDIT_PATH" \
        "$name" "$project" "$test_type" "$run_id" \
        "$FAKE_DOCKER_LATE_CREATE_DELAY_MS"
      printf 'RUN_DEFERRED %s %s %s %s volume-%s\n' "$name" "$project" "$test_type" "$run_id" "$name" >> "$FAKE_DOCKER_AUDIT_PATH"
      sleep "\${FAKE_DOCKER_RUN_DELAY_SECONDS:-0}"
      exit 0
    fi
    if [ "\${FAKE_DOCKER_SKIP_CREATE:-0}" = "1" ]; then
      printf 'RUN_SKIPPED %s %s %s %s\n' "$name" "$project" "$test_type" "$run_id" >> "$FAKE_DOCKER_AUDIT_PATH"
      exit 0
    fi
    printf '{"com.admin-bloom.project":"%s","com.admin-bloom.test":"%s","com.admin-bloom.run-id":"%s"}' "$project" "$test_type" "$run_id" > "$FAKE_DOCKER_STATE_DIR/$name"
    : > "$FAKE_DOCKER_VOLUME_DIR/volume-$name"
    printf 'RUN %s %s %s %s volume-%s\n' "$name" "$project" "$test_type" "$run_id" "$name" >> "$FAKE_DOCKER_AUDIT_PATH"
    sleep "\${FAKE_DOCKER_RUN_DELAY_SECONDS:-0}"
    ;;
  inspect)
    for name in "$@"; do :; done
    inspect_count=0
    if [ -f "$FAKE_DOCKER_INSPECT_COUNT_PATH" ]; then
      inspect_count="$(cat "$FAKE_DOCKER_INSPECT_COUNT_PATH")"
    fi
    inspect_count=$((inspect_count + 1))
    printf '%s' "$inspect_count" > "$FAKE_DOCKER_INSPECT_COUNT_PATH"
    if [ "\${FAKE_DOCKER_APPEAR_ON_INSPECT_COUNT:-}" = "$inspect_count" ]; then
      run_id="\${name#admin-bloom-tenant-scope-}"
      printf '{"com.admin-bloom.project":"admin-system","com.admin-bloom.test":"tenant-prisma-scope","com.admin-bloom.run-id":"%s"}' "$run_id" > "$FAKE_DOCKER_STATE_DIR/$name"
      : > "$FAKE_DOCKER_VOLUME_DIR/volume-$name"
      printf 'INSPECT_CREATED %s volume-%s\n' "$name" "$name" >> "$FAKE_DOCKER_AUDIT_PATH"
    fi
    printf 'INSPECT %s\n' "$name" >> "$FAKE_DOCKER_AUDIT_PATH"
    if [ -f "$FAKE_DOCKER_STATE_DIR/$name" ]; then
      printf '{"Config":{"Labels":'
      cat "$FAKE_DOCKER_STATE_DIR/$name"
      printf '},"Mounts":[{"Type":"volume","Name":"volume-%s","Destination":"/var/lib/mysql"}]}' "$name"
    else
      printf 'Error: No such container: %s\n' "$name" >&2
      exit 1
    fi
    ;;
  rm)
    remove_volumes=0
    for argument in "$@"; do
      if [ "$argument" = "-v" ]; then
        remove_volumes=1
      else
        name="$argument"
      fi
    done
    live_pids=""
    for pid_file in "$FAKE_PROCESS_PID_DIR"/*.pid; do
      [ -e "$pid_file" ] || continue
      pid="$(cat "$pid_file")"
      if kill -0 "$pid" 2>/dev/null; then
        live_pids="$live_pids $pid"
      fi
    done
    printf 'RM_LIVE_PIDS%s\n' "\${live_pids:- none}" >> "$FAKE_DOCKER_AUDIT_PATH"
    sleep "\${FAKE_DOCKER_RM_DELAY_SECONDS:-0}"
    rm -f "$FAKE_DOCKER_STATE_DIR/$name"
    if [ "$remove_volumes" = "1" ]; then
      rm -f "$FAKE_DOCKER_VOLUME_DIR/volume-$name"
    fi
    printf 'RM %s volumes=%s\n' "$name" "$remove_volumes" >> "$FAKE_DOCKER_AUDIT_PATH"
    ;;
  port)
    printf '127.0.0.1:33060\n'
    ;;
  volume)
    subcommand="$1"
    shift
    for volume_name in "$@"; do :; done
    printf 'VOLUME_%s %s\n' "$subcommand" "$volume_name" >> "$FAKE_DOCKER_AUDIT_PATH"
    if [ "$subcommand" = "inspect" ] && [ -f "$FAKE_DOCKER_VOLUME_DIR/$volume_name" ]; then
      printf '[{"Name":"%s"}]\n' "$volume_name"
    else
      printf 'Error: No such volume: %s\n' "$volume_name" >&2
      exit 1
    fi
    ;;
  exec)
    printf 'HEALTH_START\n' >> "$FAKE_DOCKER_AUDIT_PATH"
    sleep "\${FAKE_DOCKER_HEALTH_DELAY_SECONDS:-0}"
    exit "\${FAKE_DOCKER_HEALTH_EXIT_CODE:-0}"
    ;;
  logs)
    exit 0
    ;;
  *)
    printf 'unexpected fake docker command: %s\n' "$command" >&2
    exit 2
    ;;
esac
`,
  );
  chmodSync(dockerPath, 0o755);

  const grandchildPath = join(binDirectory, "fake-grandchild");
  writeFileSync(
    grandchildPath,
    `#!/bin/sh
trap '' TERM INT
printf '%s\n' "$$" > "$FAKE_PROCESS_PID_DIR/grandchild.pid"
while :; do sleep 1; done
`,
  );
  chmodSync(grandchildPath, 0o755);

  const childPath = join(binDirectory, "fake-child");
  writeFileSync(
    childPath,
    `#!/bin/sh
trap '' TERM INT
printf '%s\n' "$$" > "$FAKE_PROCESS_PID_DIR/child.pid"
"$FAKE_PROCESS_BIN/fake-grandchild" >/dev/null 2>&1 &
grandchild_process_pid="$!"
while :; do
  if [ -s "$FAKE_PROCESS_PID_DIR/grandchild.pid" ]; then
    grandchild_pid="$(cat "$FAKE_PROCESS_PID_DIR/grandchild.pid")"
    if [ -n "$grandchild_pid" ] && kill -0 "$grandchild_pid" 2>/dev/null; then
      break
    fi
  fi
  if ! kill -0 "$grandchild_process_pid" 2>/dev/null; then
    exit 1
  fi
  sleep 0.02
done
ready_tmp="$FAKE_PROCESS_TREE_READY_PATH.$$"
printf 'ready\n' > "$ready_tmp"
mv "$ready_tmp" "$FAKE_PROCESS_TREE_READY_PATH"
wait
`,
  );
  chmodSync(childPath, 0o755);

  const npmPath = join(binDirectory, "npm");
  writeFileSync(
    npmPath,
    `#!/bin/sh
printf 'NPM %s\n' "$*" >> "$FAKE_DOCKER_AUDIT_PATH"
if [ "\${FAKE_NPM_PRINT_DATABASE_URL:-0}" = "1" ]; then
  printf 'failed with DATABASE_URL=%s\n' "$DATABASE_URL" >&2
fi
if [ "\${FAKE_NPM_IGNORE_TERM_TREE:-0}" = "1" ] || [ "\${FAKE_NPM_DESCENDANTS_IGNORE_TERM:-0}" = "1" ]; then
  if [ "\${FAKE_NPM_IGNORE_TERM_TREE:-0}" = "1" ]; then
    trap '' TERM INT
  fi
  printf '%s\n' "$$" > "$FAKE_PROCESS_PID_DIR/external-command.pid"
  "$FAKE_PROCESS_BIN/fake-child" >/dev/null 2>&1 &
  wait
fi
sleep "\${FAKE_NPM_DELAY_SECONDS:-0}"
exit "\${FAKE_NPM_EXIT_CODE:-0}"
`,
  );
  chmodSync(npmPath, 0o755);
  return {
    auditPath,
    binDirectory,
    inspectCountPath,
    pidDirectory,
    processTreeReadyPath,
    stateDirectory,
    volumeDirectory,
  };
}

function runnerEnvironment(harness: FakeDockerHarness, overrides: NodeJS.ProcessEnv = {}) {
  return {
    ...process.env,
    PATH: `${harness.binDirectory}:${process.env.PATH}`,
    FAKE_DOCKER_AUDIT_PATH: harness.auditPath,
    FAKE_DOCKER_STATE_DIR: harness.stateDirectory,
    FAKE_DOCKER_VOLUME_DIR: harness.volumeDirectory,
    FAKE_DOCKER_INSPECT_COUNT_PATH: harness.inspectCountPath,
    FAKE_NODE_PATH: process.execPath,
    FAKE_PROCESS_BIN: harness.binDirectory,
    FAKE_PROCESS_PID_DIR: harness.pidDirectory,
    FAKE_PROCESS_TREE_READY_PATH: harness.processTreeReadyPath,
    TENANT_SCOPE_TEST_CLEANUP_TIMEOUT_MS: "4000",
    TENANT_SCOPE_TEST_COMMAND_TIMEOUT_MS: "3000",
    TENANT_SCOPE_TEST_STARTUP_TIMEOUT_MS: "3000",
    TENANT_SCOPE_TEST_LATE_CREATE_WINDOW_MS: "120",
    ...overrides,
  };
}

function runRunner(harness: FakeDockerHarness, overrides: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [runnerPath], {
    cwd: projectRoot,
    encoding: "utf8",
    timeout: 15_000,
    env: runnerEnvironment(harness, overrides),
  });
}

async function waitForContainer(stateDirectory: string, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (readdirSync(stateDirectory).length > 0) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
  }
  throw new Error(`fake Docker container was not created within ${timeoutMs}ms`);
}

async function waitForAudit(harness: FakeDockerHarness, pattern: RegExp, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const audit = existsSync(harness.auditPath) ? readFileSync(harness.auditPath, "utf8") : "";
    if (pattern.test(audit)) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
  }
  throw new Error(`fake Docker audit did not match ${pattern} within ${timeoutMs}ms`);
}

type RunnerProcess = ReturnType<typeof spawn>;

function currentRunnerExit(child: RunnerProcess) {
  if (child.exitCode == null && child.signalCode == null) return undefined;
  return { code: child.exitCode, signal: child.signalCode };
}

function waitForRunnerExit(child: RunnerProcess, timeoutMs: number, timeoutMessage: string) {
  const currentExit = currentRunnerExit(child);
  if (currentExit) return Promise.resolve(currentExit);

  return new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolvePromise, rejectPromise) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timeout);
      child.off("error", onError);
      child.off("exit", onExit);
    };
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };
    const onError = (error: Error) => finish(() => rejectPromise(error));
    const onExit = (code: number | null, signal: NodeJS.Signals | null) =>
      finish(() => resolvePromise({ code, signal }));
    const timeout = setTimeout(
      () => finish(() => rejectPromise(new Error(timeoutMessage))),
      timeoutMs,
    );
    child.once("error", onError);
    child.once("exit", onExit);

    const exitAfterListenersAttached = currentRunnerExit(child);
    if (exitAfterListenersAttached) {
      finish(() => resolvePromise(exitAfterListenersAttached));
    }
  });
}

function waitForRunnerTermination(child: RunnerProcess, timeoutMs: number) {
  if (currentRunnerExit(child)) return Promise.resolve(true);

  return new Promise<boolean>((resolvePromise) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timeout);
      child.off("error", onStopped);
      child.off("exit", onStopped);
    };
    const finish = (didExit: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolvePromise(didExit);
    };
    const onStopped = () => finish(true);
    const timeout = setTimeout(() => finish(false), timeoutMs);
    child.once("error", onStopped);
    child.once("exit", onStopped);
    if (currentRunnerExit(child)) finish(true);
  });
}

async function terminateRunner(child: RunnerProcess) {
  if (currentRunnerExit(child)) return;

  child.kill("SIGTERM");
  if (await waitForRunnerTermination(child, 1_000)) return;

  if (!currentRunnerExit(child)) child.kill("SIGKILL");
  if (!(await waitForRunnerTermination(child, 2_000))) {
    throw new Error("runner did not exit after SIGKILL");
  }
}

async function waitForProcessTreeReady(harness: FakeDockerHarness, child: RunnerProcess, expectedPids = 3) {
  await new Promise<void>((resolvePromise, rejectPromise) => {
    let settled = false;
    let pollTimeout: NodeJS.Timeout | undefined;
    const cleanup = () => {
      clearTimeout(deadlineTimeout);
      if (pollTimeout) clearTimeout(pollTimeout);
      child.off("error", onError);
      child.off("exit", onExit);
    };
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };
    const onError = (error: Error) => finish(() => rejectPromise(error));
    const onExit = (code: number | null, signal: NodeJS.Signals | null) =>
      finish(() => rejectPromise(
        new Error(`runner exited before the fake process tree was ready (code=${code}, signal=${signal})`),
      ));
    const checkReadyMarker = () => {
      const ready = existsSync(harness.processTreeReadyPath)
        && readFileSync(harness.processTreeReadyPath, "utf8").trim() === "ready";
      if (ready) {
        finish(resolvePromise);
        return;
      }
      pollTimeout = setTimeout(checkReadyMarker, 20);
    };
    const deadlineTimeout = setTimeout(
      () => finish(() => rejectPromise(
        new Error(`fake child process tree was not ready within ${signalStartupTimeoutMs}ms`),
      )),
      signalStartupTimeoutMs,
    );
    child.once("error", onError);
    child.once("exit", onExit);

    const exitAfterListenersAttached = currentRunnerExit(child);
    if (exitAfterListenersAttached) {
      onExit(exitAfterListenersAttached.code, exitAfterListenersAttached.signal);
      return;
    }
    checkReadyMarker();
  });

  const pids = recordedPids(harness);
  expect(pids).toHaveLength(expectedPids);
  expect(pids.every((pid) => Number.isSafeInteger(pid) && pid > 0)).toBe(true);
  expect(new Set(pids).size).toBe(pids.length);
  expect(pids.every(processExists)).toBe(true);
}

async function runRunnerWithSignalsAtStage(
  harness: FakeDockerHarness,
  stage: "docker-run" | "health" | "external-command",
  signals: readonly ("SIGINT" | "SIGTERM")[],
) {
  const stageEnvironment = stage === "docker-run"
    ? { FAKE_DOCKER_RUN_DELAY_SECONDS: "2" }
    : stage === "health"
      ? { FAKE_DOCKER_HEALTH_DELAY_SECONDS: "2" }
      : {
          FAKE_NPM_DELAY_SECONDS: "10",
          FAKE_NPM_DESCENDANTS_IGNORE_TERM: "1",
        };
  const child = spawn(process.execPath, [runnerPath], {
    cwd: projectRoot,
    env: runnerEnvironment(harness, {
      ...stageEnvironment,
      TENANT_SCOPE_TEST_COMMAND_TIMEOUT_MS: String(signalStartupTimeoutMs + 2_000),
      TENANT_SCOPE_TEST_STARTUP_TIMEOUT_MS: String(signalStartupTimeoutMs),
      TENANT_SCOPE_TEST_TERMINATION_GRACE_MS: "100",
    }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += String(chunk)));
  child.stderr.on("data", (chunk) => (output += String(chunk)));

  try {
    if (stage === "docker-run") await waitForContainer(harness.stateDirectory, signalStartupTimeoutMs);
    if (stage === "health") await waitForAudit(harness, /^HEALTH_START$/m, signalStartupTimeoutMs);
    if (stage === "external-command") await waitForProcessTreeReady(harness, child);
    for (const signal of signals) {
      child.kill(signal);
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
    }

    const result = await waitForRunnerExit(
      child,
      signalExitTimeoutMs,
      `${stage} signal runner did not exit promptly`,
    );
    return { code: result.code, output };
  } finally {
    await terminateRunner(child);
  }
}

async function runRunnerWithSignal(harness: FakeDockerHarness, signal: "SIGINT" | "SIGTERM") {
  const child = spawn(process.execPath, [runnerPath], {
    cwd: projectRoot,
    env: runnerEnvironment(harness, {
      FAKE_NPM_DELAY_SECONDS: "10",
      FAKE_NPM_DESCENDANTS_IGNORE_TERM: "1",
      TENANT_SCOPE_TEST_COMMAND_TIMEOUT_MS: String(signalStartupTimeoutMs + 2_000),
      TENANT_SCOPE_TEST_STARTUP_TIMEOUT_MS: String(signalStartupTimeoutMs),
      TENANT_SCOPE_TEST_TERMINATION_GRACE_MS: "100",
    }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += String(chunk)));
  child.stderr.on("data", (chunk) => (output += String(chunk)));
  try {
    await waitForContainer(harness.stateDirectory, signalStartupTimeoutMs);
    await waitForProcessTreeReady(harness, child);
    child.kill(signal);

    const result = await waitForRunnerExit(child, 5_000, `${signal} runner did not exit`);
    return { code: result.code, output };
  } finally {
    await terminateRunner(child);
  }
}

function processExists(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
}

function recordedPids(harness: FakeDockerHarness) {
  return readdirSync(harness.pidDirectory)
    .filter((file) => file.endsWith(".pid"))
    .map((file) => Number(readFileSync(join(harness.pidDirectory, file), "utf8").trim()));
}

async function expectRecordedProcessesGone(harness: FakeDockerHarness) {
  const pids = recordedPids(harness);
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline && pids.some(processExists)) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
  }
  expect(pids.filter(processExists)).toEqual([]);
}

async function runRunnerWithIgnoringTree(harness: FakeDockerHarness) {
  const child = spawn(process.execPath, [runnerPath], {
    cwd: projectRoot,
    env: runnerEnvironment(harness, {
      FAKE_NPM_IGNORE_TERM_TREE: "1",
      TENANT_SCOPE_TEST_COMMAND_TIMEOUT_MS: String(signalStartupTimeoutMs + 1_000),
      TENANT_SCOPE_TEST_STARTUP_TIMEOUT_MS: String(signalStartupTimeoutMs),
      TENANT_SCOPE_TEST_TERMINATION_GRACE_MS: "100",
    }),
    stdio: "ignore",
  });
  try {
    await waitForProcessTreeReady(harness, child);
    const result = await waitForRunnerExit(
      child,
      signalStartupTimeoutMs + 2_000,
      "timeout runner did not exit",
    );
    return result.code;
  } finally {
    await terminateRunner(child);
  }
}

function expectNoOwnedResidue(harness: FakeDockerHarness) {
  expect(readdirSync(harness.stateDirectory)).toEqual([]);
  expect(readdirSync(harness.volumeDirectory)).toEqual([]);
  expect(readFileSync(harness.auditPath, "utf8")).toMatch(
    /VOLUME_inspect volume-admin-bloom-tenant-scope-[a-f0-9]{24}/,
  );
}

function expectCleanupAfterProcessTreeExit(harness: FakeDockerHarness) {
  const audit = readFileSync(harness.auditPath, "utf8");
  expect(audit.match(/^RM_LIVE_PIDS.*$/gm)).toEqual(["RM_LIVE_PIDS none"]);
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    const pidDirectory = join(directory, "pids");
    if (readdirSync(pidDirectory, { encoding: "utf8" }).length > 0) {
      for (const file of readdirSync(pidDirectory)) {
        const pid = Number(readFileSync(join(pidDirectory, file), "utf8").trim());
        try {
          process.kill(pid, "SIGKILL");
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
        }
      }
    }
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("tenant Prisma scope runner cleanup", () => {
  it("fails clearly when the container first appears at the reconciliation deadline", () => {
    const harness = createFakeDockerHarness();
    const result = runRunner(harness, {
      FAKE_DOCKER_APPEAR_ON_INSPECT_COUNT: "2",
      FAKE_DOCKER_SKIP_CREATE: "1",
      TENANT_SCOPE_TEST_LATE_CREATE_WINDOW_MS: "1",
    });

    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain(
      "appeared after the 1ms reconciliation window",
    );
    expectNoOwnedResidue(harness);
  });

  it("reconciles a container created 600ms after the docker run client times out", async () => {
    const harness = createFakeDockerHarness();
    const result = runRunner(harness, {
      FAKE_DOCKER_LATE_CREATE_DELAY_MS: "1200",
      FAKE_DOCKER_RUN_DELAY_SECONDS: "3",
      TENANT_SCOPE_TEST_COMMAND_TIMEOUT_MS: "600",
      TENANT_SCOPE_TEST_LATE_CREATE_WINDOW_MS: "2200",
    });

    // 旧 runner 会在首次 inspect 不存在后立即退出；等待 fake daemon 真正落盘再断言残留。
    await waitForAudit(harness, /^LATE_RUN /m, 6_000);
    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain("timed out after 600ms");
    expectNoOwnedResidue(harness);
  }, 25_000);

  it("removes an owned container when docker run creates it before the CLI times out", () => {
    const harness = createFakeDockerHarness();
    const result = runRunner(harness, {
      FAKE_DOCKER_RUN_DELAY_SECONDS: "3",
      TENANT_SCOPE_TEST_COMMAND_TIMEOUT_MS: "1000",
    });

    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain("timed out after 1000ms");
    expect(`${result.stdout}${result.stderr}`).not.toContain("process-group termination failed");
    expectNoOwnedResidue(harness);
  });

  it("uses an independent cleanup timeout after a child command times out", () => {
    const harness = createFakeDockerHarness();
    const result = runRunner(harness, {
      FAKE_DOCKER_RM_DELAY_SECONDS: "5",
      FAKE_NPM_DELAY_SECONDS: "6",
      TENANT_SCOPE_TEST_CLEANUP_TIMEOUT_MS: "7000",
      TENANT_SCOPE_TEST_COMMAND_TIMEOUT_MS: "4000",
      TENANT_SCOPE_TEST_STARTUP_TIMEOUT_MS: "5000",
    });

    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain("timed out after 4000ms");
    expectNoOwnedResidue(harness);
  }, 20_000);

  it.each([
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ] as const)("cleans the owned container and preserves the %s exit code", async (signal, exitCode) => {
    const harness = createFakeDockerHarness();
    const result = await runRunnerWithSignal(harness, signal);

    expect(result.code).toBe(exitCode);
    expect(result.output.match(/cleaning isolated container/g)).toHaveLength(1);
    expect(result.output).toContain("cleaning isolated container (finally)");
    expectNoOwnedResidue(harness);
    expectCleanupAfterProcessTreeExit(harness);
    await expectRecordedProcessesGone(harness);
  }, 15_000);

  it.each([
    [["SIGINT", "SIGINT"], 130],
    [["SIGTERM", "SIGTERM"], 143],
    [["SIGINT", "SIGTERM"], 130],
  ] as const)("uses the first signal and cleans once for repeated signals %j", async (signals, exitCode) => {
    const harness = createFakeDockerHarness();
    const result = await runRunnerWithSignalsAtStage(harness, "external-command", signals);

    expect(result.code).toBe(exitCode);
    expect(result.output.match(/cleaning isolated container/g)).toHaveLength(1);
    expectNoOwnedResidue(harness);
    expectCleanupAfterProcessTreeExit(harness);
    await expectRecordedProcessesGone(harness);
  }, 15_000);

  it.each([
    ["docker-run", "SIGINT", 130],
    ["docker-run", "SIGTERM", 143],
    ["health", "SIGINT", 130],
    ["health", "SIGTERM", 143],
  ] as const)("responds to %s during %s without owned residue", async (stage, signal, exitCode) => {
    const harness = createFakeDockerHarness();
    const result = await runRunnerWithSignalsAtStage(harness, stage, [signal]);

    expect(result.code).toBe(exitCode);
    expect(result.output.match(/cleaning isolated container/g)).toHaveLength(1);
    expectNoOwnedResidue(harness);
  }, 15_000);

  it("kills an external command and its SIGTERM-ignoring descendants after timeout", async () => {
    const harness = createFakeDockerHarness();
    const exitCode = await runRunnerWithIgnoringTree(harness);

    expect(exitCode).toBe(1);
    expectNoOwnedResidue(harness);
    expectCleanupAfterProcessTreeExit(harness);
    await expectRecordedProcessesGone(harness);
  }, 15_000);

  it("keeps Docker passwords in child env and redacts them from argv and runner output", () => {
    const harness = createFakeDockerHarness();
    const result = runRunner(harness, {
      FAKE_NPM_EXIT_CODE: "7",
      FAKE_NPM_PRINT_DATABASE_URL: "1",
      TENANT_SCOPE_TEST_COMMAND_TIMEOUT_MS: "8000",
      TENANT_SCOPE_TEST_STARTUP_TIMEOUT_MS: "5000",
    });
    const audit = readFileSync(harness.auditPath, "utf8");
    const secretEnvironment = audit.match(/DOCKER_SECRET_ENV ([a-f0-9]+) ([a-f0-9]+)/);

    expect(result.status).toBe(1);
    expect(audit.match(/^DOCKER_ARGV run .*$/m)?.[0]).not.toContain("MYSQL_ROOT_PASSWORD=");
    expect(audit.match(/^DOCKER_ARGV run .*$/m)?.[0]).not.toContain("MYSQL_PASSWORD=");
    expect(secretEnvironment?.[1]).toMatch(/^[a-f0-9]{36}$/);
    expect(secretEnvironment?.[2]).toMatch(/^[a-f0-9]{36}$/);
    expect(`${result.stdout}${result.stderr}`).not.toContain(secretEnvironment?.[1]);
    expect(`${result.stdout}${result.stderr}`).not.toContain(secretEnvironment?.[2]);
    expect(`${result.stdout}${result.stderr}`).toContain("[REDACTED]");
  }, 15_000);

  it("cleans a normal successful run and records randomized owned labels", () => {
    const harness = createFakeDockerHarness();
    const result = runRunner(harness);

    expect(result.status).toBe(0);
    expectNoOwnedResidue(harness);
    const audit = readFileSync(harness.auditPath, "utf8");
    expect(audit).toMatch(
      /RUN admin-bloom-tenant-scope-[a-f0-9]{24} admin-system tenant-prisma-scope [a-f0-9]{24} volume-admin-bloom-tenant-scope-[a-f0-9]{24}/,
    );
    expect(audit).toMatch(/RM admin-bloom-tenant-scope-[a-f0-9]{24} volumes=1/);
    expect(audit.match(/INSPECT admin-bloom-tenant-scope-/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("refuses to delete an exact-name container whose ownership labels do not match", () => {
    const harness = createFakeDockerHarness();
    const result = runRunner(harness, { FAKE_DOCKER_FOREIGN_OWNER: "1" });

    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain("refusing to remove container");
    expect(readdirSync(harness.stateDirectory)).toHaveLength(1);
    expect(readdirSync(harness.volumeDirectory)).toHaveLength(1);
    expect(readFileSync(harness.auditPath, "utf8")).not.toContain("RM ");
  });
});
