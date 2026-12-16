#!/usr/bin/env bash

# Start local development: Go API + Vue frontend.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"
export YK_DEV_LOGIN_CATALOG="${ROOT_DIR}/frontend/.cache/login-themes.dev.json"

cd "${ROOT_DIR}"

require_command go
require_command npm
require_command curl

if [[ -f "${PID_FILE}" ]]; then
  # shellcheck disable=SC1090
  source "${PID_FILE}"
  if [[ -n "${API_PID:-}" ]] && kill -0 "${API_PID}" >/dev/null 2>&1; then
    echo "开发服务似乎已在运行（API PID ${API_PID}）。"
    echo "如需重启，请先执行: ./scripts/stop.sh"
    exit 1
  fi
  rm -f "${PID_FILE}"
fi

ensure_frontend_deps

cleanup() {
  local exit_code=$?
  if [[ -n "${API_PID:-}" ]] && kill -0 "${API_PID}" >/dev/null 2>&1; then
    pkill -P "${API_PID}" >/dev/null 2>&1 || true
    kill "${API_PID}" >/dev/null 2>&1 || true
  fi
  if [[ -n "${FRONTEND_PID:-}" ]] && kill -0 "${FRONTEND_PID}" >/dev/null 2>&1; then
    pkill -P "${FRONTEND_PID}" >/dev/null 2>&1 || true
    kill "${FRONTEND_PID}" >/dev/null 2>&1 || true
  fi
  rm -f "${PID_FILE}"
  exit "${exit_code}"
}

trap cleanup EXIT INT TERM

echo "启动 API (端口 ${PORT})..."
node "${ROOT_DIR}/scripts/build-sites.mjs"
go run ./backend/cmd/server &
API_PID=$!

wait_for_api

echo "启动前端 (端口 ${FRONTEND_PORT})..."
npm run dev --prefix frontend -- --port "${FRONTEND_PORT}" &
FRONTEND_PID=$!

write_pid_file "${API_PID}" "${FRONTEND_PID}"

echo
echo "YK Web Generator 开发环境已启动:"
echo "  前端: http://localhost:${FRONTEND_PORT}"
echo "  API:  http://localhost:${PORT}/api/health"
echo
echo "按 Ctrl+C 停止所有服务。"

wait "${API_PID}" "${FRONTEND_PID}"
