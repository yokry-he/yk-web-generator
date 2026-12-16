#!/usr/bin/env bash

# Start the Go API server.
#
# Usage:
#   ./scripts/start-api.sh
#   ./scripts/start-api.sh --mysql=local
#   ./scripts/start-api.sh --mysql=docker

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"
export YK_DEV_LOGIN_CATALOG="${ROOT_DIR}/frontend/.cache/login-themes.dev.json"

cd "${ROOT_DIR}"
require_command go

MYSQL_MODE="${MYSQL_MODE:-none}"

for arg in "$@"; do
  case "${arg}" in
    --mysql=local)
      MYSQL_MODE="local"
      ;;
    --mysql=docker)
      MYSQL_MODE="docker"
      ;;
    --mysql=none)
      MYSQL_MODE="none"
      ;;
    -h|--help)
      cat <<EOF
用法:
  ./scripts/start-api.sh                 只启动后端 API
  ./scripts/start-api.sh --mysql=local   先确保本机 MySQL 已启动，再启动后端 API
  ./scripts/start-api.sh --mysql=docker  先确保 Docker MySQL 已启动，再启动后端 API

也可以使用环境变量:
  MYSQL_MODE=local ./scripts/start-api.sh
  MYSQL_MODE=docker ./scripts/start-api.sh
EOF
      exit 0
      ;;
    *)
      echo "错误: 未知参数 ${arg}" >&2
      echo "执行 ./scripts/start-api.sh --help 查看用法。" >&2
      exit 1
      ;;
  esac
done

node "${ROOT_DIR}/scripts/build-sites.mjs"

case "${MYSQL_MODE}" in
  local)
    exec "${SCRIPT_DIR}/dev-backend-local-mysql.sh"
    ;;
  docker)
    exec "${SCRIPT_DIR}/dev-backend-docker-mysql.sh"
    ;;
  none)
    ;;
  *)
    echo "错误: MYSQL_MODE 只能是 none、local 或 docker，当前为 ${MYSQL_MODE}。" >&2
    exit 1
    ;;
esac

if [[ "${BUILDER_PERSISTENCE_ENABLED:-false}" == "true" ]]; then build_visitor_runtime; fi
echo "启动 API (端口 ${PORT})..."
exec go run ./backend/cmd/server
