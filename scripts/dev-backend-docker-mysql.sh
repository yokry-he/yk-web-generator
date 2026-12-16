#!/usr/bin/env bash

# Start the Go API for local development and ensure the Docker MySQL service is running first.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"
export YK_DEV_LOGIN_CATALOG="${ROOT_DIR}/frontend/.cache/login-themes.dev.json"

DEPLOY_DIR="${ROOT_DIR}/deployments"
ENV_FILE="${DEPLOY_DIR}/private.env"
ENV_EXAMPLE="${DEPLOY_DIR}/private.env.example"

cd "${ROOT_DIR}"

require_command docker
require_command go

if ! docker compose version >/dev/null 2>&1; then
  echo "错误: 需要 Docker Compose v2（docker compose）。" >&2
  exit 1
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "未找到 ${ENV_FILE}，正在从示例文件创建..."
  cp "${ENV_EXAMPLE}" "${ENV_FILE}"
  echo "已创建 ${ENV_FILE}，可按需修改数据库密码和管理员账号。"
fi

env_value() {
  local key="$1"
  local fallback="$2"
  local value

  value="$(grep -E "^${key}=" "${ENV_FILE}" | tail -n 1 | cut -d '=' -f 2- || true)"
  if [[ -n "${value}" ]]; then
    printf '%s' "${value}"
  else
    printf '%s' "${fallback}"
  fi
}

export MYSQL_HOST="127.0.0.1"
export MYSQL_PORT="${MYSQL_PORT:-$(env_value MYSQL_PORT 3306)}"
export MYSQL_DATABASE="${MYSQL_DATABASE:-$(env_value MYSQL_DATABASE yk_web_generator)}"
export MYSQL_USER="${MYSQL_USER:-$(env_value MYSQL_USER yk_admin)}"
export MYSQL_PASSWORD="${MYSQL_PASSWORD:-$(env_value MYSQL_PASSWORD change-me)}"
export MYSQL_ROOT_PASSWORD="${MYSQL_ROOT_PASSWORD:-$(env_value MYSQL_ROOT_PASSWORD root-change-me)}"
export ALLOW_PRIVATE_DB_MIGRATION="${ALLOW_PRIVATE_DB_MIGRATION:-$(env_value ALLOW_PRIVATE_DB_MIGRATION false)}"
export BUILDER_PERSISTENCE_ENABLED="false"

compose_mysql() {
  if (
    cd "${DEPLOY_DIR}"
    MYSQL_ROOT_PASSWORD="${MYSQL_ROOT_PASSWORD}" \
      docker compose -f docker-compose.private.yml --env-file private.env exec -T mysql \
        mysqladmin ping -h 127.0.0.1 -u root -p"${MYSQL_ROOT_PASSWORD}" --silent
  ) >/dev/null 2>&1; then
    return 0
  fi
  return 1
}

compose_mysql_running() {
  (
    cd "${DEPLOY_DIR}"
    docker compose -f docker-compose.private.yml --env-file private.env ps --status running --services mysql
  ) | grep -qx "mysql"
}

start_docker_mysql() {
  if compose_mysql; then
    echo "Docker MySQL 已在运行并可连接，跳过重复启动。"
    return 0
  fi

  if compose_mysql_running; then
    echo "Docker MySQL 容器已运行，等待健康检查通过..."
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

  echo "错误: Docker MySQL 在 60s 内未启动成功。" >&2
  echo "可查看日志: cd deployments && docker compose -f docker-compose.private.yml --env-file private.env logs mysql" >&2
  exit 1
}

start_docker_mysql
wait_for_docker_mysql

echo "应用并验证 Builder persistence latest migration 010..."
go run ./backend/cmd/migrate up --to 010
go run ./backend/cmd/migrate verify --to 010
go run ./backend/cmd/migrate status
export BUILDER_PERSISTENCE_ENABLED="true"

echo "启动 API (端口 ${PORT})，数据库 ${MYSQL_USER}@${MYSQL_HOST}:${MYSQL_PORT}/${MYSQL_DATABASE}..."
build_visitor_runtime
exec go run ./backend/cmd/server
