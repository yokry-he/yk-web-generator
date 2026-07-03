#!/usr/bin/env bash

# Start only the Vue frontend dev server.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

cd "${ROOT_DIR}"
require_command npm

ensure_frontend_deps

echo "启动前端 (端口 ${FRONTEND_PORT})..."
exec npm run dev --prefix frontend -- --port "${FRONTEND_PORT}"
