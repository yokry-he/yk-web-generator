#!/usr/bin/env bash
# A disposable MySQL 8.0 instance for the workbench and a separate admin schema.
set -euo pipefail
cd "$(dirname "$0")/../.."
mode="${1:-all}"
case "$mode" in all|publication|components|business|management|login-appearance|studio-login) ;; *) echo "用法: $0 [all|publication|components|business|management|login-appearance|studio-login]" >&2; exit 2 ;; esac
docker info >/dev/null
export YK_ACCEPT_DIR="$(mktemp -d)"
container_id=""
children=()
cleanup() {
  for pid in "${children[@]:-}"; do [[ -z "$pid" ]] || kill "$pid" 2>/dev/null || true; done
  if [[ -n "$container_id" ]]; then docker rm -fv "$container_id" >/dev/null; fi
  rm -rf "$YK_ACCEPT_DIR"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
export MYSQL_HOST=127.0.0.1 MYSQL_DATABASE=yk_acceptance MYSQL_USER=yk_acceptance
export MYSQL_PASSWORD="$(openssl rand -hex 18)" MYSQL_ROOT_PASSWORD="$(openssl rand -hex 24)"
container_id="$(docker run -d --rm -p 127.0.0.1::3306 -e MYSQL_DATABASE -e MYSQL_USER -e MYSQL_PASSWORD -e MYSQL_ROOT_PASSWORD mysql:8.0)"
export YK_CATALOG_MYSQL_CONTAINER="$container_id" YK_CATALOG_SEED=1
export YK_BUSINESS_SECRET_PRINT_WRITER="$(openssl rand -hex 24)"
export YK_BUSINESS_SECRET_PRINT_CATALOG="$(openssl rand -hex 24)"
export MYSQL_PORT="$(docker port "$container_id" 3306/tcp | head -1 | cut -d: -f2)"
sql() {
  docker exec -i -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" "$container_id" mysql -uroot "$@"
}
for ((i=0; i<90; i++)); do
  if sql --protocol=TCP -h127.0.0.1 -Nse 'SELECT 1' >/dev/null 2>&1; then break; fi
  sleep 1
done
sql --protocol=TCP -h127.0.0.1 -Nse 'SELECT VERSION()'
sql -e "CREATE DATABASE yk_admin_acceptance; GRANT ALL ON yk_admin_acceptance.* TO 'yk_acceptance'@'%';"
export DATABASE_URL="mysql://$MYSQL_USER:$MYSQL_PASSWORD@$MYSQL_HOST:$MYSQL_PORT/yk_admin_acceptance"
export PORT=18090 AUTH_PUBLIC_ORIGIN=http://localhost:15173 AUTH_ALLOW_INSECURE_LOOPBACK=true
export PLATFORM_ADMIN_EMAIL=acceptance@example.test PLATFORM_ADMIN_PASSWORD="Yk-$(openssl rand -hex 18)"
export PLATFORM_ADMIN_NAME=Acceptance
export SOURCE_PROJECT_STORE_DIR="$YK_ACCEPT_DIR/source-projects"
export PREVIEW_WORKSPACE_DIR="$YK_ACCEPT_DIR/previews" DEPLOYMENT_WORKSPACE_DIR="$YK_ACCEPT_DIR/deployments"
export YK_DEV_LOGIN_CATALOG="$PWD/frontend/.cache/login-themes.dev.json"
export YK_DEV_API_ORIGIN="http://127.0.0.1:$PORT"
# The test owns its ports and never attaches to a running workbench or admin API.
ports=("$PORT" 15173)
if [[ "$mode" == all ]]; then ports+=(15174 15175 15176); fi
for port in "${ports[@]}"; do
  node -e 'const server=require("net").createServer();server.listen(Number(process.argv[1]),"127.0.0.1",()=>server.close())' "$port"
done
go run ./backend/cmd/migrate up --to 011
go run ./backend/cmd/migrate verify --to 011
go run ./backend/cmd/seed-admin
go run ./backend/cmd/template-sync apply --package personal-site
export BUILDER_PERSISTENCE_ENABLED=true
[[ -d frontend/node_modules ]] || npm --prefix frontend ci
if [[ "$mode" == all ]]; then npm run build:sites; fi
npm --prefix frontend run predev
go build -o "$YK_ACCEPT_DIR/api" ./backend/cmd/server
start_api() {
  "$YK_ACCEPT_DIR/api" >> "$YK_ACCEPT_DIR/api.log" 2>&1 &
  api_pid=$!
}
start_api
children+=("$api_pid")
(cd frontend && exec node node_modules/vite/bin/vite.js --host localhost --port 15173 --strictPort) > "$YK_ACCEPT_DIR/vite.log" 2>&1 &
children+=("$!")
wait_http() {
  for ((i=0; i<75; i++)); do
    if curl -fsS "$1" >/dev/null 2>&1; then return; fi
    sleep 1
  done
  echo "Service readiness failed at $1" >&2
  return 1
}
wait_http "$YK_DEV_API_ORIGIN/api/health"
wait_http "$AUTH_PUBLIC_ORIGIN"
admin_tools=templates/admin-system-vue-nest/source/node_modules
[[ -f "$admin_tools/playwright/cli.js" ]] || npm --prefix templates/admin-system-vue-nest/source ci
node "$admin_tools/playwright/cli.js" install chromium
if [[ "$mode" == studio-login || "$mode" == all ]]; then
  node scripts/acceptance/studio-login.mjs
fi
if [[ "$mode" == studio-login ]]; then exit 0; fi
if [[ "$mode" == login-appearance || "$mode" == all ]]; then
  node scripts/acceptance/login-appearance.mjs
fi
if [[ "$mode" == login-appearance ]]; then exit 0; fi
if [[ "$mode" == components || "$mode" == management || "$mode" == business || "$mode" == all ]]; then
  node scripts/acceptance/project-components.mjs
fi
if [[ "$mode" == business || "$mode" == management || "$mode" == all ]]; then
  node scripts/acceptance/business-catalog.mjs
fi
if [[ "$mode" == management || "$mode" == all ]]; then
  node scripts/acceptance/management-catalog.mjs
fi
if [[ "$mode" == components || "$mode" == business || "$mode" == management ]]; then exit 0; fi
node scripts/acceptance/publication.mjs
kill "$api_pid"
wait "$api_pid"
start_api
children[0]="$api_pid"
wait_http "$YK_DEV_API_ORIGIN/api/health"
node scripts/acceptance/publication.mjs restart
if [[ "$mode" == publication ]]; then exit 0; fi
node scripts/acceptance/browser.mjs workbench
for project in acceptance-official acceptance-admin; do
  unzip -q "$YK_ACCEPT_DIR/$project.zip" -d "$YK_ACCEPT_DIR"
done
official="$YK_ACCEPT_DIR/acceptance-official/frontend"
admin="$YK_ACCEPT_DIR/acceptance-admin"
(cd "$official" && npm ci && npm run build && cd ../backend && go build ./cmd/server)
(cd "$official" && exec node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 15174 --strictPort) &
children+=("$!")
export ADMIN_API_HOST=127.0.0.1 ADMIN_API_PORT=15175 ADMIN_AUTH_REQUIRED=true
export ADMIN_CORS_ORIGIN=http://127.0.0.1:15176 ADMIN_JWT_SECRET="$(openssl rand -hex 32)"
(cd "$admin" && npm ci && npm run db:generate && npm run db:migrate && ADMIN_ALLOW_DESTRUCTIVE_SEED=true npm run db:seed && npm run build:fast)
(cd "$admin" && exec node node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.backend.json backend/src/main.ts) &
children+=("$!")
wait_http http://127.0.0.1:15175/api/health
node scripts/acceptance/browser.mjs delivery
