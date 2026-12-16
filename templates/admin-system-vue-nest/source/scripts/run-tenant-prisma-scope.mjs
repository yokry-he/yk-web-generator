import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mysqlImage = process.env.TENANT_SCOPE_TEST_MYSQL_IMAGE || "mysql:8.4";
const runId = randomBytes(12).toString("hex");
const containerName = `admin-bloom-tenant-scope-${runId}`;
const ownershipLabels = Object.freeze({
  "com.admin-bloom.project": "admin-system",
  "com.admin-bloom.test": "tenant-prisma-scope",
  "com.admin-bloom.run-id": runId,
});
const databaseName = "admin_bloom_tenant_scope_test";
const databaseUser = "tenant_scope_test";
const databasePassword = randomBytes(18).toString("hex");
const rootPassword = randomBytes(18).toString("hex");
const commandTimeoutMs = Number(process.env.TENANT_SCOPE_TEST_COMMAND_TIMEOUT_MS || 600_000);
const startupTimeoutMs = Number(process.env.TENANT_SCOPE_TEST_STARTUP_TIMEOUT_MS || 300_000);
const cleanupTimeoutMs = Number(process.env.TENANT_SCOPE_TEST_CLEANUP_TIMEOUT_MS || 30_000);
const terminationGraceMs = Number(process.env.TENANT_SCOPE_TEST_TERMINATION_GRACE_MS || 5_000);
const lateCreateWindowMs = Number(
  process.env.TENANT_SCOPE_TEST_LATE_CREATE_WINDOW_MS || 5_000,
);
const dockerEnvironment = {
  ...process.env,
  MYSQL_DATABASE: databaseName,
  MYSQL_PASSWORD: databasePassword,
  MYSQL_ROOT_PASSWORD: rootPassword,
  MYSQL_USER: databaseUser,
};
let activeCommand;
let intendedExitCode;
let intendedSignal;
let shutdownTerminationPromise;
let resolveShutdownRequest;
const shutdownRequest = new Promise((resolvePromise) => {
  resolveShutdownRequest = resolvePromise;
});
const signalHandlers = new Map();

for (const [name, value] of [
  ["TENANT_SCOPE_TEST_COMMAND_TIMEOUT_MS", commandTimeoutMs],
  ["TENANT_SCOPE_TEST_STARTUP_TIMEOUT_MS", startupTimeoutMs],
  ["TENANT_SCOPE_TEST_CLEANUP_TIMEOUT_MS", cleanupTimeoutMs],
  ["TENANT_SCOPE_TEST_TERMINATION_GRACE_MS", terminationGraceMs],
  ["TENANT_SCOPE_TEST_LATE_CREATE_WINDOW_MS", lateCreateWindowMs],
]) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer in milliseconds`);
  }
}

function redactSecrets(value) {
  let redacted = String(value);
  for (const secret of [
    rootPassword,
    databasePassword,
    encodeURIComponent(rootPassword),
    encodeURIComponent(databasePassword),
  ]) {
    if (secret) redacted = redacted.replaceAll(secret, "[REDACTED]");
  }
  return redacted;
}

function processGroupExists(processGroupId) {
  try {
    process.kill(-processGroupId, 0);
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    // Darwin may report EPERM for a detached process group after its leader has been reaped.
    // The initial group signal is still authoritative; treating this post-signal probe as gone
    // avoids manufacturing a termination failure after close has already completed.
    if (error?.code === "EPERM" && process.platform === "darwin") return false;
    throw error;
  }
}

function signalProcessGroup(processGroupId, signal) {
  try {
    process.kill(-processGroupId, signal);
  } catch (error) {
    if (error?.code !== "ESRCH") throw error;
  }
}

async function waitForProcessGroupExit(processGroupId, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (processGroupExists(processGroupId) && Date.now() < deadline) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
  }
  return !processGroupExists(processGroupId);
}

function terminateCommand(command) {
  if (command.terminationPromise) return command.terminationPromise;
  command.terminationPromise = (async () => {
    const processGroupId = command.child.pid;
    if (!processGroupId) {
      await command.closePromise;
      return;
    }

    signalProcessGroup(processGroupId, "SIGTERM");
    if (!(await waitForProcessGroupExit(processGroupId, terminationGraceMs))) {
      signalProcessGroup(processGroupId, "SIGKILL");
    }
    await command.closePromise;
    if (!(await waitForProcessGroupExit(processGroupId, terminationGraceMs))) {
      throw new Error(`process group ${processGroupId} still exists after SIGKILL`);
    }
  })();
  return command.terminationPromise;
}

function requestActiveCommandTermination() {
  if (!activeCommand || activeCommand.cleanup) return Promise.resolve();
  if (!shutdownTerminationPromise) {
    shutdownTerminationPromise = terminateCommand(activeCommand);
  }
  return shutdownTerminationPromise;
}

function installSignalHandlers() {
  for (const signal of ["SIGINT", "SIGTERM"]) {
    const handler = () => {
      if (intendedExitCode == null) {
        intendedSignal = signal;
        intendedExitCode = signal === "SIGINT" ? 130 : 143;
        resolveShutdownRequest();
      }
      // 持续监听可防止第二个信号恢复 Node 默认退出。重复信号只复用同一终止流程，
      // 第一信号决定退出码，容器清理由 main 的唯一 finally 路径执行。
      void requestActiveCommandTermination().catch(() => {
        // main 会在清理前等待并报告同一个 terminationPromise。
      });
    };
    signalHandlers.set(signal, handler);
    process.on(signal, handler);
  }
}

function removeSignalHandlers() {
  for (const [signal, handler] of signalHandlers) {
    process.off(signal, handler);
  }
  signalHandlers.clear();
}

function executeCommand(command, args, options = {}) {
  const {
    allowNonZero = false,
    cleanup = false,
    env = process.env,
    forwardOutput = false,
    timeoutMs = commandTimeoutMs,
  } = options;
  if (!cleanup && intendedExitCode != null) {
    return Promise.reject(new Error(`runner received ${intendedSignal}`));
  }

  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      detached: true,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let settled = false;
    let timedOut = false;
    let timeout;
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => (stdout += String(chunk)));
    child.stderr?.on("data", (chunk) => (stderr += String(chunk)));
    const closePromise = new Promise((resolveClose) => {
      child.once("close", (code, signal) => resolveClose({ code, signal }));
    });
    const commandState = { child, cleanup, closePromise, terminationPromise: undefined };
    activeCommand = commandState;

    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (activeCommand === commandState) activeCommand = undefined;
      if (forwardOutput) {
        if (stdout) process.stdout.write(redactSecrets(stdout));
        if (stderr) process.stderr.write(redactSecrets(stderr));
      }
      callback(value);
    };

    child.once("error", (error) => {
      finish(rejectPromise, new Error(redactSecrets(`${command} spawn failed: ${error.message}`)));
    });

    timeout = setTimeout(() => {
      timedOut = true;
      const timeoutError = new Error(
        redactSecrets(`${command} ${args.join(" ")} timed out after ${timeoutMs}ms`),
      );
      const terminationPromise = terminateCommand(commandState);
      if (!cleanup && !shutdownTerminationPromise) shutdownTerminationPromise = terminationPromise;
      void terminationPromise.then(
        () => finish(rejectPromise, timeoutError),
        (terminationError) => {
          process.stderr.write(
            `[tenant-prisma-scope] process-group termination failed: ${redactSecrets(terminationError)}\n`,
          );
          finish(rejectPromise, timeoutError);
        },
      );
    }, timeoutMs);

    void closePromise.then(async ({ code, signal }) => {
      if (commandState.terminationPromise) {
        try {
          await commandState.terminationPromise;
        } catch (terminationError) {
          if (!timedOut && intendedExitCode == null) {
            finish(rejectPromise, terminationError);
            return;
          }
        }
      }
      if (timedOut || settled) return;
      if (!cleanup && intendedExitCode != null) {
        finish(rejectPromise, new Error(`runner received ${intendedSignal}`));
        return;
      }
      const result = { code, signal, stdout: stdout.trim(), stderr: stderr.trim() };
      if (code === 0 || allowNonZero) {
        finish(resolvePromise, result);
      } else {
        finish(
          rejectPromise,
          new Error(
            redactSecrets(
              `${command} ${args.join(" ")} failed with exit ${code ?? signal}\n${stdout}${stderr}`,
            ),
          ),
        );
      }
    });
  });
}

async function runDocker(args, options = {}) {
  return executeCommand("docker", args, options);
}

async function inspectOwnedContainer() {
  const result = await runDocker(
    ["inspect", "--type", "container", "--format", "{{json .}}", containerName],
    { allowNonZero: true, cleanup: true, timeoutMs: cleanupTimeoutMs },
  );
  const output = `${result.stdout}${result.stderr}`;
  if (result.code !== 0) {
    if (/No such (?:object|container)/i.test(output)) return null;
    throw new Error(`inspect isolated MySQL container failed\n${output}`);
  }

  let details;
  try {
    details = JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(
      `cannot parse inspect result for ${containerName}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const labels = details?.Config?.Labels;
  for (const [key, expected] of Object.entries(ownershipLabels)) {
    if (labels?.[key] !== expected) {
      throw new Error(
        `refusing to remove container ${containerName}: ownership label ${key} does not match this run`,
      );
    }
  }
  const anonymousVolumeNames = [
    ...new Set(
      (Array.isArray(details?.Mounts) ? details.Mounts : [])
        .filter((mount) => mount?.Type === "volume" && typeof mount.Name === "string")
        .map((mount) => mount.Name),
    ),
  ];
  return { anonymousVolumeNames, labels };
}

async function assertAnonymousVolumesRemoved(volumeNames) {
  for (const volumeName of volumeNames) {
    const result = await runDocker(["volume", "inspect", volumeName], {
      allowNonZero: true,
      cleanup: true,
      timeoutMs: cleanupTimeoutMs,
    });
    const output = `${result.stdout}${result.stderr}`;
    if (result.code === 0) {
      throw new Error(`anonymous volume ${volumeName} still exists after container removal`);
    }
    if (!/No such volume/i.test(output)) {
      throw new Error(`verify anonymous volume ${volumeName} removal failed\n${output}`);
    }
  }
}

async function removeOwnedContainer(ownedContainer) {
  process.stdout.write(
    `[tenant-prisma-scope] owned anonymous volumes: ${ownedContainer.anonymousVolumeNames.join(",") || "none"}\n`,
  );
  const result = await runDocker(["rm", "-f", "-v", containerName], {
    allowNonZero: true,
    cleanup: true,
    timeoutMs: cleanupTimeoutMs,
  });
  const output = `${result.stdout}${result.stderr}`;
  if (result.code !== 0 && !/No such container/i.test(output)) {
    throw new Error(`remove isolated MySQL container failed\n${output}`);
  }
  if ((await inspectOwnedContainer()) !== null) {
    throw new Error(`isolated MySQL container ${containerName} still exists after removal`);
  }
  await assertAnonymousVolumesRemoved(ownedContainer.anonymousVolumeNames);
}

async function cleanupContainer(reason) {
  // Docker CLI 终止不代表 daemon 已完成创建。清理在有界窗口内持续按精确名称探测，
  // 每次都先核对三项所有权 label，再删除本次容器及其 inspect 得到的匿名卷。
  process.stdout.write(`[tenant-prisma-scope] cleaning isolated container (${reason})\n`);
  const deadline = Date.now() + lateCreateWindowMs;
  do {
    const ownedContainer = await inspectOwnedContainer();
    if (ownedContainer !== null) {
      await removeOwnedContainer(ownedContainer);
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    // cleanup reconciliation 不参与主 shutdown abort；重复信号不能跳过 late-create 观察。
    await new Promise((resolvePromise) => setTimeout(resolvePromise, Math.min(100, remainingMs)));
  } while (Date.now() <= deadline);

  const lateContainer = await inspectOwnedContainer();
  if (lateContainer !== null) {
    await removeOwnedContainer(lateContainer);
    if ((await inspectOwnedContainer()) !== null) {
      throw new Error(
        `isolated MySQL container ${containerName} still exists after ${lateCreateWindowMs}ms reconciliation window`,
      );
    }
    throw new Error(
      `isolated MySQL container ${containerName} appeared after the ${lateCreateWindowMs}ms reconciliation window; the owned container and volumes were removed`,
    );
  }
  process.stdout.write("[tenant-prisma-scope] PASS isolated container cleanup confirmed\n");
}

async function delayWhileRunning(milliseconds) {
  await Promise.race([
    new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds)),
    shutdownRequest.then(() => {
      throw new Error(`runner received ${intendedSignal}`);
    }),
  ]);
}

async function waitForMysql() {
  const deadline = Date.now() + startupTimeoutMs;
  while (Date.now() < deadline) {
    const remainingMs = Math.max(1, deadline - Date.now());
    const result = await runDocker(
      [
        "exec",
        "-e",
        "MYSQL_PWD",
        containerName,
        "mysqladmin",
        "ping",
        "-h127.0.0.1",
        `-u${databaseUser}`,
        "--silent",
      ],
      {
        allowNonZero: true,
        env: { ...dockerEnvironment, MYSQL_PWD: databasePassword },
        timeoutMs: Math.min(commandTimeoutMs, remainingMs),
      },
    );
    if (result.code === 0) return;
    await delayWhileRunning(Math.min(1_000, Math.max(1, deadline - Date.now())));
  }
  const logs = await runDocker(["logs", containerName]);
  throw new Error(`isolated MySQL did not become healthy\n${logs.stdout}${logs.stderr}`);
}

async function main() {
  installSignalHandlers();
  let primaryError;
  try {
    await runDocker(
      [
        "run",
        "-d",
        "--rm",
        "--name",
        containerName,
        ...Object.entries(ownershipLabels).flatMap(([key, value]) => ["--label", `${key}=${value}`]),
        "-e",
        "MYSQL_ROOT_PASSWORD",
        "-e",
        "MYSQL_DATABASE",
        "-e",
        "MYSQL_USER",
        "-e",
        "MYSQL_PASSWORD",
        "-p",
        "127.0.0.1::3306",
        mysqlImage,
      ],
      { env: dockerEnvironment },
    );
    await waitForMysql();

    const portResult = await runDocker(["port", containerName, "3306/tcp"]);
    const port = portResult.stdout.match(/:(\d+)$/)?.[1];
    if (!port) {
      throw new Error(`cannot determine isolated MySQL port from ${JSON.stringify(portResult.stdout)}`);
    }
    const databaseUrl = `mysql://${databaseUser}:${databasePassword}@127.0.0.1:${port}/${databaseName}`;
    const env = { ...process.env, DATABASE_URL: databaseUrl };

    await executeCommand("npm", ["run", "db:generate"], { env, forwardOutput: true });
    await executeCommand("npm", ["exec", "prisma", "migrate", "deploy"], {
      env,
      forwardOutput: true,
    });
    await executeCommand(
      "npm",
      [
        "exec",
        "tsx",
        "--",
        "--tsconfig",
        "tsconfig.backend.json",
        "scripts/test-tenant-prisma-scope.ts",
      ],
      { env, forwardOutput: true },
    );
  } catch (error) {
    primaryError = error;
  }

  let terminationError;
  if (shutdownTerminationPromise) {
    try {
      await shutdownTerminationPromise;
    } catch (error) {
      terminationError = error;
    }
  }

  let cleanupError;
  try {
    await cleanupContainer("finally");
  } catch (error) {
    cleanupError = error;
  } finally {
    removeSignalHandlers();
  }

  if (intendedExitCode != null) {
    if (terminationError) {
      process.stderr.write(
        `[tenant-prisma-scope] process-group termination after ${intendedSignal} failed: ${redactSecrets(terminationError)}\n`,
      );
    }
    if (cleanupError) {
      process.stderr.write(
        `[tenant-prisma-scope] cleanup after ${intendedSignal} failed: ${redactSecrets(cleanupError)}\n`,
      );
    }
    process.exitCode = intendedExitCode;
    return;
  }

  // 清理失败不能吞掉原始迁移、测试或超时错误；两者并存时保留原始退出原因并补充清理诊断。
  if (primaryError) {
    if (cleanupError) {
      process.stderr.write(
        `[tenant-prisma-scope] cleanup after failure also failed: ${redactSecrets(cleanupError)}\n`,
      );
    }
    throw primaryError;
  }
  if (cleanupError) throw cleanupError;
}

await main();
