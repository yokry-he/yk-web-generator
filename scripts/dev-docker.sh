#!/usr/bin/env bash

# Start the full local stack: Docker MySQL + migrations + seeded admin + Go API + Vue frontend.
#
# Usage:
#   npm run dev                 # 根目录一键启动（默认前端 5173）
#   npm run dev -- --port 7100  # 额外参数透传给 Vite（例如 Kimi Work 预览卡片）
#   ./scripts/dev-docker.sh [--port ...]
#
# 停止：Ctrl+C（如在前台运行）或 ./scripts/stop.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

DEPLOY_DIR="${ROOT_DIR}/deployments"
ENV_FILE="${DEPLOY_DIR}/private.env"
ENV_EXAMPLE="${DEPLOY_DIR}/private.env.example"

cd "${ROOT_DIR}"

require_command go
require_command npm
require_command curl
require_command docker

if ! docker compose version >/dev/null 2>&1; then
  echo "错误: 需要 Docker Compose v2（docker compose）。" >&2
  exit 1
fi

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

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "未找到 ${ENV_FILE}，正在从示例文件创建..."
  cp "${ENV_EXAMPLE}" "${ENV_FILE}"
fi

env_value() {
  local key="$1" fallback="$2" value
  value="$(grep -E "^${key}=" "${ENV_FILE}" | tail -n 1 | cut -d '=' -f 2- | tr -d '"' || true)"
  if [[ -n "${value}" ]]; then printf '%s' "${value}"; else printf '%s' "${fallback}"; fi
}

# 首次启动时若仍是示例默认口令，自动生成强密码并回写 private.env。
if [[ "$(env_value PLATFORM_ADMIN_PASSWORD admin123)" == "admin123" ]]; then
  GENERATED_PW="Yk$(head -c 18 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9' | head -c 14)#"
  if [[ "$(uname)" == "Darwin" ]]; then
    sed -i '' "s|^PLATFORM_ADMIN_PASSWORD=.*|PLATFORM_ADMIN_PASSWORD=${GENERATED_PW}|" "${ENV_FILE}"
  else
    sed -i "s|^PLATFORM_ADMIN_PASSWORD=.*|PLATFORM_ADMIN_PASSWORD=${GENERATED_PW}|" "${ENV_FILE}"
  fi
  echo "已生成新的平台管理员密码并写入 ${ENV_FILE}（仅此提示一次，请妥善保存）。"
fi

# 数据库密码保持示例默认值时自动生成，避免弱口令进入数据卷。
if [[ "$(env_value MYSQL_PASSWORD change-me)" == "change-me" ]]; then
  NEW_MYSQL_PW="$(head -c 24 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9' | head -c 24)"
  NEW_ROOT_PW="$(head -c 24 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9' | head -c 24)"
  if [[ "$(uname)" == "Darwin" ]]; then
    sed -i '' -e "s|^MYSQL_PASSWORD=.*|MYSQL_PASSWORD=${NEW_MYSQL_PW}|" -e "s|^MYSQL_ROOT_PASSWORD=.*|MYSQL_ROOT_PASSWORD=${NEW_ROOT_PW}|" "${ENV_FILE}"
  else
    sed -i -e "s|^MYSQL_PASSWORD=.*|MYSQL_PASSWORD=${NEW_MYSQL_PW}|" -e "s|^MYSQL_ROOT_PASSWORD=.*|MYSQL_ROOT_PASSWORD=${NEW_ROOT_PW}|" "${ENV_FILE}"
  fi
  echo "已生成新的 MySQL 密码并写入 ${ENV_FILE}。"
fi

export MYSQL_HOST="127.0.0.1"
export MYSQL_PORT="$(env_value MYSQL_PORT 3306)"
export MYSQL_DATABASE="$(env_value MYSQL_DATABASE yk_web_generator)"
export MYSQL_USER="$(env_value MYSQL_USER yk_admin)"
export MYSQL_PASSWORD="$(env_value MYSQL_PASSWORD change-me)"
export MYSQL_ROOT_PASSWORD="$(env_value MYSQL_ROOT_PASSWORD root-change-me)"
export PLATFORM_ADMIN_EMAIL="$(env_value PLATFORM_ADMIN_EMAIL admin@example.local)"
export PLATFORM_ADMIN_NAME="$(env_value PLATFORM_ADMIN_NAME 'Platform Admin')"
export PLATFORM_ADMIN_PASSWORD="$(env_value PLATFORM_ADMIN_PASSWORD '')"
export AUTH_ALLOW_INSECURE_LOOPBACK="$(env_value AUTH_ALLOW_INSECURE_LOOPBACK true)"
export ALLOW_PRIVATE_DB_MIGRATION="false"
export BUILDER_PERSISTENCE_ENABLED="false"

# 若调用方显式传入 --port（如 Kimi Work 预览卡片），前端端口与浏览器可见源
# 以传入值为准，保证同源/CSRF 校验与实际访问地址一致。
PREV_ARG=""
for arg in "$@"; do
  if [[ "${PREV_ARG}" == "--port" ]]; then
    FRONTEND_PORT="${arg}"
  fi
  case "${arg}" in
    --port=*) FRONTEND_PORT="${arg#--port=}" ;;
  esac
  PREV_ARG="${arg}"
done
export AUTH_PUBLIC_ORIGIN="$(env_value AUTH_PUBLIC_ORIGIN "http://localhost:${FRONTEND_PORT}")"
if [[ "${AUTH_PUBLIC_ORIGIN}" == "http://localhost:5173" && "${FRONTEND_PORT}" != "5173" ]]; then
  export AUTH_PUBLIC_ORIGIN="http://localhost:${FRONTEND_PORT}"
fi

compose_mysql() {
  (
    cd "${DEPLOY_DIR}"
    docker compose -f docker-compose.private.yml --env-file private.env exec -T mysql \
      mysqladmin ping -h 127.0.0.1 -u root -p"${MYSQL_ROOT_PASSWORD}" --silent
  ) >/dev/null 2>&1
}

start_docker_mysql() {
  if compose_mysql; then
    echo "Docker MySQL 已在运行并可连接，跳过重复启动。"
    return 0
  fi
  echo "启动 Docker MySQL (端口 ${MYSQL_PORT})..."
  (
    cd "${DEPLOY_DIR}"
    MYSQL_PORT="${MYSQL_PORT}" \
      MYSQL_DATABASE="${MYSQL_DATABASE}" \
      MYSQL_USER="${MYSQL_USER}" \
      MYSQL_PASSWORD="${MYSQL_PASSWORD}" \
      MYSQL_ROOT_PASSWORD="${MYSQL_ROOT_PASSWORD}" \
      docker compose -f docker-compose.private.yml --env-file private.env up -d mysql
  )
}

wait_for_docker_mysql() {
  echo "等待 Docker MySQL 就绪..."
  for ((i = 1; i <= 60; i++)); do
    if compose_mysql; then
      echo "Docker MySQL 已就绪。"
      return 0
    fi
    sleep 1
  done
  echo "错误: Docker MySQL 在 60s 内未就绪。" >&2
  exit 1
}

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

start_docker_mysql
wait_for_docker_mysql

echo "应用并验证迁移 (target 005)..."
go run ./backend/cmd/migrate up --to 005
go run ./backend/cmd/migrate verify --to 005

echo "引导/刷新平台管理员 (${PLATFORM_ADMIN_EMAIL})..."
go run ./backend/cmd/seed-admin

export BUILDER_PERSISTENCE_ENABLED="true"

ensure_frontend_deps

echo "启动 API (端口 ${PORT})..."
go run ./backend/cmd/server &
API_PID=$!

wait_for_api

echo "启动前端 (端口 ${FRONTEND_PORT})..."
npm run dev --prefix frontend -- --port "${FRONTEND_PORT}" "$@" &
FRONTEND_PID=$!

write_pid_file "${API_PID}" "${FRONTEND_PID}"

echo
echo "YK Web Generator 开发环境已启动:"
echo "  前端: http://localhost:${FRONTEND_PORT}"
echo "  API:  http://localhost:${PORT}/api/health"
echo "  登录: ${PLATFORM_ADMIN_EMAIL}（密码见 ${ENV_FILE} 的 PLATFORM_ADMIN_PASSWORD）"
echo
echo "按 Ctrl+C 停止所有服务（MySQL 容器由 Docker 管理，保持运行）。"

wait "${API_PID}" "${FRONTEND_PID}"
