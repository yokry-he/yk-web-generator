#!/usr/bin/env bash

# Stop private deployment stack started by scripts/start-private.sh.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

DEPLOY_DIR="${ROOT_DIR}/deployments"
ENV_FILE="${DEPLOY_DIR}/private.env"

cd "${DEPLOY_DIR}"
require_command docker

if [[ -f "${ENV_FILE}" ]]; then
  docker compose -f docker-compose.private.yml --env-file private.env down
else
  docker compose -f docker-compose.private.yml down
fi

echo "私有部署栈已停止。"
