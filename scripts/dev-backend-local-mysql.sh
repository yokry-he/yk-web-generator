#!/usr/bin/env bash

# Start the Go API for local development and ensure a locally installed MySQL is running first.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"
export YK_DEV_LOGIN_CATALOG="${ROOT_DIR}/frontend/.cache/login-themes.dev.json"

cd "${ROOT_DIR}"

require_command go
require_command mysql
require_command mysqladmin

export MYSQL_HOST="${MYSQL_HOST:-127.0.0.1}"
export MYSQL_PORT="${MYSQL_PORT:-3306}"
export MYSQL_DATABASE="${MYSQL_DATABASE:-yk_web_generator}"
export MYSQL_USER="${MYSQL_USER:-yk_admin}"
export MYSQL_PASSWORD="${MYSQL_PASSWORD:-change-me}"
export MYSQL_ROOT_USER="${MYSQL_ROOT_USER:-root}"
export MYSQL_ROOT_PASSWORD="${MYSQL_ROOT_PASSWORD:-}"
export ALLOW_PRIVATE_DB_MIGRATION="${ALLOW_PRIVATE_DB_MIGRATION:-false}"
export BUILDER_PERSISTENCE_ENABLED="false"

mysql_ping() {
  MYSQL_PWD="${MYSQL_PASSWORD}" mysqladmin ping \
    --host="${MYSQL_HOST}" \
    --port="${MYSQL_PORT}" \
    --user="${MYSQL_USER}" \
    --silent >/dev/null 2>&1
}

mysql_root() {
  if [[ -n "${MYSQL_ROOT_PASSWORD}" ]]; then
    MYSQL_PWD="${MYSQL_ROOT_PASSWORD}" mysql \
      --host="${MYSQL_HOST}" \
      --port="${MYSQL_PORT}" \
      --user="${MYSQL_ROOT_USER}" \
      "$@"
  else
    mysql \
      --host="${MYSQL_HOST}" \
      --port="${MYSQL_PORT}" \
      --user="${MYSQL_ROOT_USER}" \
      "$@"
  fi
}

start_local_mysql() {
  if mysqladmin ping --host="${MYSQL_HOST}" --port="${MYSQL_PORT}" --silent >/dev/null 2>&1; then
    echo "本机 MySQL 已在 ${MYSQL_HOST}:${MYSQL_PORT} 运行。"
    return 0
  fi

  echo "尝试启动本机 MySQL..."
  if command -v brew >/dev/null 2>&1; then
    for service in mysql mysql@8.4 mysql@8.3 mysql@8.0 mysql@5.7; do
      if brew list --formula "${service}" >/dev/null 2>&1; then
        echo "使用 Homebrew 服务启动 ${service}..."
        brew services start "${service}" >/dev/null
        return 0
      fi
    done
  fi

  if command -v mysql.server >/dev/null 2>&1; then
    echo "使用 mysql.server 启动 MySQL..."
    mysql.server start >/dev/null
    return 0
  fi

  echo "错误: 未能自动启动本机 MySQL。请先安装并启动 MySQL，或改用 ./scripts/dev-backend-docker-mysql.sh。" >&2
  exit 1
}

wait_for_mysql() {
  local attempts=40

  echo "等待 MySQL 就绪: ${MYSQL_HOST}:${MYSQL_PORT}"
  for ((i = 1; i <= attempts; i++)); do
    if mysqladmin ping --host="${MYSQL_HOST}" --port="${MYSQL_PORT}" --silent >/dev/null 2>&1; then
      echo "MySQL 服务已就绪。"
      return 0
    fi
    sleep 1
  done

  echo "错误: MySQL 在 ${attempts}s 内未启动成功。" >&2
  exit 1
}

ensure_local_database() {
  if mysql_ping; then
    echo "数据库账号 ${MYSQL_USER} 可连接，跳过初始化。"
    return 0
  fi

  echo "尝试使用 ${MYSQL_ROOT_USER} 初始化开发数据库和账号..."
  mysql_root <<SQL
CREATE DATABASE IF NOT EXISTS \`${MYSQL_DATABASE}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS '${MYSQL_USER}'@'%' IDENTIFIED BY '${MYSQL_PASSWORD}';
CREATE USER IF NOT EXISTS '${MYSQL_USER}'@'localhost' IDENTIFIED BY '${MYSQL_PASSWORD}';
GRANT ALL PRIVILEGES ON \`${MYSQL_DATABASE}\`.* TO '${MYSQL_USER}'@'%';
GRANT ALL PRIVILEGES ON \`${MYSQL_DATABASE}\`.* TO '${MYSQL_USER}'@'localhost';
FLUSH PRIVILEGES;
SQL

  if ! mysql_ping; then
    echo "错误: 已尝试初始化数据库，但 ${MYSQL_USER} 仍无法连接。" >&2
    echo "请检查 MYSQL_ROOT_USER/MYSQL_ROOT_PASSWORD 或手动创建数据库账号。" >&2
    exit 1
  fi
}

start_local_mysql
wait_for_mysql
ensure_local_database

echo "应用并验证 Builder persistence latest migration 010..."
go run ./backend/cmd/migrate up --to 010
go run ./backend/cmd/migrate verify --to 010
go run ./backend/cmd/migrate status
export BUILDER_PERSISTENCE_ENABLED="true"

echo "启动 API (端口 ${PORT})，数据库 ${MYSQL_USER}@${MYSQL_HOST}:${MYSQL_PORT}/${MYSQL_DATABASE}..."
build_visitor_runtime
exec go run ./backend/cmd/server
