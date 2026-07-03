#!/usr/bin/env bash

# Start private deployment stack (MySQL + API) via Docker Compose.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

DEPLOY_DIR="${ROOT_DIR}/deployments"
ENV_FILE="${DEPLOY_DIR}/private.env"
ENV_EXAMPLE="${DEPLOY_DIR}/private.env.example"

cd "${DEPLOY_DIR}"

require_command docker

if ! docker compose version >/dev/null 2>&1; then
  echo "错误: 需要 Docker Compose v2（docker compose）。" >&2
  exit 1
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "未找到 ${ENV_FILE}，正在从示例文件创建..."
  cp "${ENV_EXAMPLE}" "${ENV_FILE}"
  echo "请按需修改 ${ENV_FILE} 中的数据库密码和管理员账号。"
fi

echo "构建并启动私有部署栈..."
docker compose -f docker-compose.private.yml --env-file private.env up --build -d

echo
echo "私有部署栈已启动:"
echo "  API:   http://localhost:${PORT}/api/health"
echo "  MySQL: localhost:${MYSQL_PORT:-3306}"
echo
echo "首次部署如需初始化数据库，请临时设置:"
echo "  ALLOW_PRIVATE_DB_MIGRATION=true"
echo "然后执行:"
echo "  curl -X POST http://localhost:${PORT}/api/private-deployment/migrate"
echo
echo "查看日志: docker compose -f docker-compose.private.yml logs -f"
echo "停止服务: ./scripts/stop-private.sh"
