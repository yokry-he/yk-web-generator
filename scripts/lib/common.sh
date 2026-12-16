#!/usr/bin/env bash

# Shared helpers for YK Web Generator startup scripts.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RUN_DIR="${ROOT_DIR}/.run"
PID_FILE="${RUN_DIR}/dev.pids"

export PORT="${PORT:-8090}"
export FRONTEND_PORT="${FRONTEND_PORT:-5173}"

require_command() {
  local name="$1"
  if ! command -v "$name" >/dev/null 2>&1; then
    echo "错误: 未找到命令 '${name}'，请先安装后再试。" >&2
    exit 1
  fi
}

ensure_frontend_deps() {
  if [[ ! -d "${ROOT_DIR}/frontend/node_modules" ]]; then
    echo "正在安装前端依赖..."
    npm install --prefix "${ROOT_DIR}/frontend"
  fi
}

build_visitor_runtime() {
  require_command npm
  ensure_frontend_deps
  npm --prefix "${ROOT_DIR}/frontend" run build:visitor
}

wait_for_api() {
  local url="http://127.0.0.1:${PORT}/api/health"
  local attempts=30

  echo "等待 API 就绪: ${url}"
  for ((i = 1; i <= attempts; i++)); do
    if curl -fsS "${url}" >/dev/null 2>&1; then
      echo "API 已就绪。"
      return 0
    fi
    sleep 1
  done

  echo "错误: API 在 ${attempts}s 内未启动成功。" >&2
  return 1
}

write_pid_file() {
  mkdir -p "${RUN_DIR}"
  cat >"${PID_FILE}" <<EOF
API_PID=${1}
FRONTEND_PID=${2}
PORT=${PORT}
FRONTEND_PORT=${FRONTEND_PORT}
EOF
}

stop_dev_processes() {
  if [[ ! -f "${PID_FILE}" ]]; then
    echo "未发现运行中的开发服务（${PID_FILE} 不存在）。"
    return 0
  fi

  # shellcheck disable=SC1090
  source "${PID_FILE}"

  for label_pid in "API:${API_PID:-}" "Frontend:${FRONTEND_PID:-}"; do
    local label="${label_pid%%:*}"
    local pid="${label_pid##*:}"
    if [[ -n "${pid}" ]] && kill -0 "${pid}" >/dev/null 2>&1; then
      echo "停止 ${label} (PID ${pid})..."
      # go run / npm 会把真正的工作进程派生为子进程，只杀包装进程会遗留
      # 编译产物或 Vite 占用端口；先杀子进程树再杀包装进程。
      pkill -P "${pid}" >/dev/null 2>&1 || true
      kill "${pid}" >/dev/null 2>&1 || true
    fi
  done

  rm -f "${PID_FILE}"
  echo "开发服务已停止。"
}
