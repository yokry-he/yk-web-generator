import { spawn } from "node:child_process";

const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";

function runSetup() {
  return new Promise((resolve, reject) => {
    // 开发入口先完成数据库准备，避免 API 已启动但 Prisma Client、迁移或种子数据缺失。
    const setup = spawn(npmCommand, ["run", "db:setup"], {
      env: process.env,
      stdio: ["inherit", "pipe", "pipe"],
    });

    setup.stdout.on("data", (chunk) => process.stdout.write(`[setup] ${chunk}`));
    setup.stderr.on("data", (chunk) => process.stderr.write(`[setup] ${chunk}`));
    setup.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`db:setup exited with code ${code}`));
    });
  });
}

const commands = [
  {
    name: "api",
    command: npmCommand,
    args: ["run", "dev:api"],
  },
  {
    name: "web",
    command: npmCommand,
    args: ["run", "dev:web"],
  },
];

const children = [];

function startChild({ name, command, args }) {
  const child = spawn(command, args, {
    env: process.env,
    stdio: ["inherit", "pipe", "pipe"],
  });

  child.stdout.on("data", (chunk) => process.stdout.write(`[${name}] ${chunk}`));
  child.stderr.on("data", (chunk) => process.stderr.write(`[${name}] ${chunk}`));
  child.on("exit", (code) => {
    if (code && code !== 0) process.exitCode = code;
  });

  children.push(child);
}

function stopChildren() {
  children.forEach((child) => {
    if (!child.killed) child.kill("SIGTERM");
  });
}

process.on("SIGINT", () => {
  stopChildren();
  process.exit(0);
});

process.on("SIGTERM", () => {
  stopChildren();
  process.exit(0);
});

runSetup()
  .then(() => {
    commands.forEach(startChild);
  })
  .catch((error) => {
    console.error(error);
    stopChildren();
    process.exit(1);
  });
