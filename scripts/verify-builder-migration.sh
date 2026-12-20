#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${BUILDER_MIGRATION_ENV_FILE:-${ROOT_DIR}/deployments/private.env}"
COMPOSE_FILE="${ROOT_DIR}/deployments/docker-compose.private.yml"
SYNTHETIC_PREFIX="phase2_verify_"
MIGRATION_DOWN=0
MODE="verify"

if [[ "$#" -eq 1 && ( "$1" == "--recover-latest" || "$1" == "--recover-002" ) ]]; then
  MODE="recover"
elif [[ "$#" -ne 0 ]]; then
  echo "usage: verify-builder-migration.sh [--recover-latest|--recover-002]" >&2
  exit 2
fi

fail() {
  echo "Builder migration verification failed: $*" >&2
  exit 1
}

parse_env_file() {
  [[ -f "${ENV_FILE}" ]] || fail "environment file not found: ${ENV_FILE}"
  local line key value
  MYSQL_HOST=""
  MYSQL_PORT=""
  MYSQL_DATABASE=""
  MYSQL_USER=""
  MYSQL_PASSWORD=""
  MYSQL_ROOT_PASSWORD=""
  while IFS= read -r line || [[ -n "${line}" ]]; do
    line="${line%$'\r'}"
    [[ -z "${line}" || "${line}" == \#* ]] && continue
    if [[ ! "${line}" =~ ^[A-Za-z_][A-Za-z0-9_]*=[^[:cntrl:]]*$ ]]; then
      fail "invalid environment assignment; expected KEY=VALUE without shell syntax"
    fi
    key="${line%%=*}"
    value="${line#*=}"
    if [[ "${value}" == *'$('* || "${value}" == *'`'* ]]; then
      fail "environment values cannot contain shell command syntax"
    fi
    case "${key}" in
      MYSQL_HOST) MYSQL_HOST="${value}" ;;
      MYSQL_PORT) MYSQL_PORT="${value}" ;;
      MYSQL_DATABASE) MYSQL_DATABASE="${value}" ;;
      MYSQL_USER) MYSQL_USER="${value}" ;;
      MYSQL_PASSWORD) MYSQL_PASSWORD="${value}" ;;
      MYSQL_ROOT_PASSWORD) MYSQL_ROOT_PASSWORD="${value}" ;;
    esac
  done <"${ENV_FILE}"

  MYSQL_HOST="${MYSQL_HOST:-mysql}"
  MYSQL_PORT="${MYSQL_PORT:-3306}"
  MYSQL_DATABASE="${MYSQL_DATABASE:-yk_web_generator}"
  MYSQL_USER="${MYSQL_USER:-yk_admin}"
  MYSQL_PASSWORD="${MYSQL_PASSWORD:-change-me}"
  [[ -n "${MYSQL_ROOT_PASSWORD}" ]] || fail "MYSQL_ROOT_PASSWORD is required for the fail-closed processlist gate"
  [[ "${MYSQL_HOST}" =~ ^[A-Za-z0-9_.:-]+$ ]] || fail "MYSQL_HOST contains unsupported characters"
  [[ "${MYSQL_PORT}" =~ ^[0-9]+$ ]] || fail "MYSQL_PORT must be numeric"
  [[ "${MYSQL_DATABASE}" =~ ^[A-Za-z0-9_.-]+$ ]] || fail "MYSQL_DATABASE contains unsupported characters"
  [[ "${MYSQL_USER}" =~ ^[A-Za-z0-9_.@-]+$ ]] || fail "MYSQL_USER contains unsupported characters"
  # This script verifies the Compose mysql service only. Forcing loopback
  # prevents migration CLI writes from targeting a remote instance while SQL
  # preflight inspects the local container.
  MIGRATION_HOST="127.0.0.1"
}

compose() {
  docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" "$@"
}

mysql_query() {
  local sql="$1"
  # Password expansion occurs inside the container from the Compose-managed
  # MYSQL_PASSWORD variable. It is never copied into this process argv/output.
  compose exec -T mysql sh -c \
    'MYSQL_PWD="${MYSQL_PASSWORD}" exec mysql --batch --raw --skip-column-names --user="${MYSQL_USER}" "${MYSQL_DATABASE}" --execute "$1"' \
    verify-builder-migration "${sql}"
}

mysql_root_query() {
  local sql="$1"
  # Compose forwards the local MYSQL_PWD environment by name. The root
  # password value is absent from argv/output while granting PROCESS visibility
  # for the destructive no-other-connections gate only.
  MYSQL_PWD="${MYSQL_ROOT_PASSWORD}" compose exec -T -e MYSQL_PWD mysql \
    mysql --batch --raw --skip-column-names --user=root "${MYSQL_DATABASE}" --execute "${sql}"
}

migrate() {
  (
    cd "${ROOT_DIR}"
    MYSQL_HOST="${MIGRATION_HOST}" \
      MYSQL_PORT="${MYSQL_PORT}" \
      MYSQL_DATABASE="${MYSQL_DATABASE}" \
      MYSQL_USER="${MYSQL_USER}" \
      MYSQL_PASSWORD="${MYSQL_PASSWORD}" \
      go run ./backend/cmd/migrate "$@"
  )
}

manual_recovery() {
  echo "Manual recovery target: host=${MIGRATION_HOST}:${MYSQL_PORT} database=${MYSQL_DATABASE} container=mysql" >&2
  echo "Manual recovery (the same env file supplies the password without printing it):" >&2
  printf '  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 BUILDER_MIGRATION_ENV_FILE=%q %q --recover-latest\n' "${ENV_FILE}" "${ROOT_DIR}/scripts/verify-builder-migration.sh" >&2
  echo "Keep BUILDER_PERSISTENCE_ENABLED=false until recovery succeeds." >&2
}

writer_connections() {
  local phase="$1"
  mysql_root_query "/* phase=${phase} */ SELECT COUNT(*) FROM information_schema.processlist WHERE DB=DATABASE() AND ID <> CONNECTION_ID();"
}

# 仅允许在独占的 005 专项演练库回滚。MySQL 建表可能先于台账提交，
# 所以同时检查 006 至 012 的表和所有较新台账，任何查询失败或异常结果都停止。
check_005_rehearsal_boundary() {
  local post_005_tables ledger_exists post_005_ledger
  post_005_tables="$(mysql_query "/* phase=post_005_tables */ SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('themes','theme_versions','yk_builder_publications','yk_business_connections','yk_business_queries','yk_business_actions','yk_business_members','yk_login_appearance','yk_studio_projects','yk_studio_project_revisions');")" || return 1
  [[ "${post_005_tables}" == "0" ]] || { echo "检测到 006 至 012 的表或无法确认表状态，拒绝 005 回滚演练。" >&2; return 1; }
  ledger_exists="$(mysql_query "/* phase=ledger_exists */ SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='yk_schema_migrations';")" || return 1
  case "${ledger_exists}" in
    0) return 0 ;;
    1)
      post_005_ledger="$(mysql_query "/* phase=post_005_ledger */ SELECT COUNT(*) FROM yk_schema_migrations WHERE version > '005';")" || return 1
      [[ "${post_005_ledger}" == "0" ]] || { echo "检测到 005 之后的迁移或无法确认其数量，拒绝回滚演练。" >&2; return 1; }
      ;;
    *) echo "无法确认迁移台账是否存在，拒绝回滚演练。" >&2; return 1 ;;
  esac
}

# A failed multi-statement DownSQL may have committed some DROP/ALTER statements
# while leaving a 005, 004, 003, or 002 ledger row in place. Recovery therefore
# inspects each still-present authentication and Builder table independently;
# querying every table unconditionally would fail after an earlier DROP committed.
recovery_foreign_row_count() {
  local table exists count predicate total=0
  local tables=(
    yk_auth_brand_asset_references yk_auth_brand_configs
    yk_auth_challenges yk_auth_identities
    yk_builder_creation_receipts
    yk_builder_documents yk_builder_pages yk_builder_command_receipts yk_builder_versions
    yk_builder_templates yk_builder_template_versions yk_media_assets yk_builder_asset_references
  )
  for table in "${tables[@]}"; do
    exists="$(mysql_query "/* phase=recovery_table_exists_${table} */ SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='${table}';")" || return 1
    [[ "${exists}" =~ ^[0-9]+$ ]] || { echo "recovery table inspection returned an invalid count for ${table}" >&2; return 1; }
    if [[ "${exists}" == "1" ]]; then
      case "${table}" in
        yk_auth_identities)
          predicate="LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}' OR LEFT(BINARY user_id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}'"
          ;;
        yk_auth_brand_configs)
          predicate="LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}' OR LEFT(BINARY created_by,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}'"
          ;;
        yk_auth_brand_asset_references)
          predicate="LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}' OR LEFT(BINARY config_id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}' OR LEFT(BINARY asset_id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}'"
          ;;
        *)
          predicate="LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}'"
          ;;
      esac
      count="$(mysql_query "/* phase=foreign_rows_recovery table=${table} */ SELECT COUNT(*) FROM ${table} WHERE ${predicate};")" || return 1
      [[ "${count}" =~ ^[0-9]+$ ]] || { echo "recovery row inspection returned an invalid count for ${table}" >&2; return 1; }
      total=$((total + count))
    elif [[ "${exists}" != "0" ]]; then
      echo "recovery found duplicate table metadata for ${table}" >&2
      return 1
    fi
  done
  count="$(mysql_query "/* phase=foreign_rows_recovery table=yk_projects */ SELECT COUNT(*) FROM yk_projects WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}' AND BINARY id <> BINARY 'phase2_verify_project';")" || return 1
  [[ "${count}" =~ ^[0-9]+$ ]] || { echo "recovery project inspection returned an invalid count" >&2; return 1; }
  total=$((total + count))
  printf '%s\n' "${total}"
}

# 005 also owns nullable columns on three pre-existing tables. During recovery,
# inspect each still-present column independently because an interrupted ALTER
# may already have removed an earlier column while leaving later metadata intact.
recovery_auth_metadata_count() {
  local spec table column exists count total=0
  local columns=(
    yk_users:normalized_email yk_users:normalized_phone
    yk_users:password_hash_algorithm yk_users:password_hash_parameters_json
    yk_users:password_changed_at yk_users:email_verified_at yk_users:phone_verified_at
    yk_sessions:csrf_hash yk_sessions:absolute_expires_at
    yk_sessions:rotated_from_session_id yk_sessions:rotated_at
    yk_sessions:revoked_at yk_sessions:revocation_reason
    yk_sessions:client_ip_hash yk_sessions:user_agent_summary yk_sessions:device_id_hash
    yk_media_assets:purpose yk_media_assets:visibility
    yk_media_assets:derivative_of_asset_id yk_media_assets:derivative_variant
    yk_media_assets:derivative_metadata_json yk_media_assets:safety_scan_status
    yk_media_assets:metadata_sanitized_at
  )
  for spec in "${columns[@]}"; do
    table="${spec%%:*}"
    column="${spec#*:}"
    exists="$(mysql_query "/* phase=recovery_column_exists_${table}_${column} */ SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='${table}' AND column_name='${column}';")" || return 1
    [[ "${exists}" =~ ^[0-9]+$ ]] || { echo "recovery column inspection returned an invalid count for ${table}.${column}" >&2; return 1; }
    if [[ "${exists}" == "1" ]]; then
      count="$(mysql_query "/* phase=auth_metadata_rows_recovery table=${table} column=${column} */ SELECT COUNT(*) FROM ${table} WHERE ${column} IS NOT NULL;")" || return 1
      [[ "${count}" =~ ^[0-9]+$ ]] || { echo "recovery metadata inspection returned an invalid count for ${table}.${column}" >&2; return 1; }
      total=$((total + count))
    elif [[ "${exists}" != "0" ]]; then
      echo "recovery found duplicate column metadata for ${table}.${column}" >&2
      return 1
    fi
  done
  printf '%s\n' "${total}"
}

# Recovery is deliberately two-phase. The Go verifier owns the canonical
# MySQL 8.4 fingerprint contract; Bash accepts only its complete V1 plan before
# any DROP/ALTER/ledger DELETE can run.
RECOVERY_PLAN_KEYS=("")
RECOVERY_PLAN_STATES=("")

expected_recovery_plan_keys() {
  printf '%s\n' \
    '005|table|yk_auth_identities|yk_auth_identities' '005|table|yk_auth_challenges|yk_auth_challenges' \
    '005|table|yk_auth_brand_configs|yk_auth_brand_configs' '005|table|yk_auth_brand_asset_references|yk_auth_brand_asset_references' \
    '005|column|yk_users|normalized_email' '005|column|yk_users|normalized_phone' '005|column|yk_users|password_hash_algorithm' \
    '005|column|yk_users|password_hash_parameters_json' '005|column|yk_users|password_changed_at' '005|column|yk_users|email_verified_at' '005|column|yk_users|phone_verified_at' \
    '005|index|yk_users|uq_users_normalized_email' '005|index|yk_users|uq_users_normalized_phone' \
    '005|column|yk_sessions|csrf_hash' '005|column|yk_sessions|absolute_expires_at' '005|column|yk_sessions|rotated_from_session_id' \
    '005|column|yk_sessions|rotated_at' '005|column|yk_sessions|revoked_at' '005|column|yk_sessions|revocation_reason' \
    '005|column|yk_sessions|client_ip_hash' '005|column|yk_sessions|user_agent_summary' '005|column|yk_sessions|device_id_hash' \
    '005|index|yk_sessions|idx_auth_sessions_absolute_expiry' '005|index|yk_sessions|idx_auth_sessions_user_revoked' '005|index|yk_sessions|idx_auth_sessions_rotated_from' \
    '005|check|yk_sessions|chk_auth_sessions_absolute_expiry' \
    '005|column|yk_media_assets|purpose' '005|column|yk_media_assets|visibility' '005|column|yk_media_assets|derivative_of_asset_id' \
    '005|column|yk_media_assets|derivative_variant' '005|column|yk_media_assets|derivative_metadata_json' '005|column|yk_media_assets|safety_scan_status' \
    '005|column|yk_media_assets|metadata_sanitized_at' '005|index|yk_media_assets|idx_media_assets_auth_delivery' \
    '005|index|yk_media_assets|idx_media_assets_derivative_parent' '005|check|yk_media_assets|chk_media_assets_auth_purpose' \
    '005|check|yk_media_assets|chk_media_assets_auth_visibility' '005|check|yk_media_assets|chk_media_assets_derivative_pair' \
    '005|check|yk_media_assets|chk_media_assets_safety_status' '005|check|yk_media_assets|chk_media_assets_auth_metadata' \
    '004|column|yk_builder_documents|template_package_version' '004|column|yk_builder_templates|template_package_version' \
    '004|column|yk_builder_template_versions|template_package_version'
}

load_recovery_plan() {
  local output line line_number=0 tab_count version kind table name state key expected existing
  RECOVERY_PLAN_KEYS=("")
  RECOVERY_PLAN_STATES=("")
  output="$(migrate recovery-plan)" || return 1
  while IFS= read -r line; do
    line_number=$((line_number + 1))
    if [[ "${line_number}" == "1" ]]; then
      [[ "${line}" == $'RECOVERY_PLAN_V1\tVERSION\tKIND\tTABLE\tNAME\tSTATE' ]] || { echo "recovery plan has an unsupported header" >&2; return 1; }
      continue
    fi
    tab_count="${line//[^$'\t']/}"
    [[ "${#tab_count}" == "4" ]] || { echo "recovery plan row ${line_number} is not five-column TSV" >&2; return 1; }
    IFS=$'\t' read -r version kind table name state <<<"${line}"
    [[ "${version}" =~ ^00[45]$ && "${kind}" =~ ^(table|column|index|foreign_key|check)$ && "${table}" =~ ^[A-Za-z0-9_]+$ && "${name}" =~ ^[A-Za-z0-9_]+$ && "${state}" =~ ^(owned|missing)$ ]] || { echo "recovery plan row ${line_number} contains invalid fields" >&2; return 1; }
    key="${version}|${kind}|${table}|${name}"
    for existing in "${RECOVERY_PLAN_KEYS[@]}"; do
      [[ "${existing}" != "${key}" ]] || { echo "recovery plan contains duplicate object ${key}" >&2; return 1; }
    done
    RECOVERY_PLAN_KEYS+=("${key}")
    RECOVERY_PLAN_STATES+=("${state}")
  done <<<"${output}"
  [[ "${line_number}" -gt 1 ]] || { echo "recovery plan is empty" >&2; return 1; }
  while IFS= read -r expected; do
    recovery_plan_state "${expected}" >/dev/null || { echo "recovery plan is missing ${expected}" >&2; return 1; }
  done < <(expected_recovery_plan_keys)
  [[ "${#RECOVERY_PLAN_KEYS[@]}" == "44" ]] || { echo "recovery plan contains unexpected objects" >&2; return 1; }
}

recovery_plan_state() {
  local key="$1" index
  for ((index=1; index<${#RECOVERY_PLAN_KEYS[@]}; index++)); do
    if [[ "${RECOVERY_PLAN_KEYS[index]}" == "${key}" ]]; then
      printf '%s\n' "${RECOVERY_PLAN_STATES[index]}"
      return 0
    fi
  done
  return 1
}

drop_recovery_object_if_owned() {
  local version="$1" kind="$2" table="$3" name="$4" state
  state="$(recovery_plan_state "${version}|${kind}|${table}|${name}")"
  [[ "${state}" == "owned" ]] || return 0
  case "${kind}" in
    table) mysql_query "/* phase=recovery_${version}_drop_table_${table} */ DROP TABLE \`${table}\`;" >/dev/null ;;
    check) mysql_query "/* phase=recovery_${version}_drop_check_${table}_${name} */ ALTER TABLE \`${table}\` DROP CHECK \`${name}\`;" >/dev/null ;;
    index) mysql_query "/* phase=recovery_${version}_drop_index_${table}_${name} */ ALTER TABLE \`${table}\` DROP INDEX \`${name}\`;" >/dev/null ;;
    column) mysql_query "/* phase=recovery_${version}_drop_column_${table}_${name} */ ALTER TABLE \`${table}\` DROP COLUMN \`${name}\`;" >/dev/null ;;
    *) echo "recovery cannot drop unsupported object kind ${kind}" >&2; return 1 ;;
  esac
}

verify_005_objects_absent() {
  local tables checks indexes columns
  tables="$(mysql_query "/* phase=recovery_005_post_tables */ SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('yk_auth_identities','yk_auth_challenges','yk_auth_brand_configs','yk_auth_brand_asset_references');")" || return 1
  checks="$(mysql_query "/* phase=recovery_005_post_checks */ SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_schema=DATABASE() AND ((table_name='yk_media_assets' AND constraint_name IN ('chk_media_assets_auth_metadata','chk_media_assets_safety_status','chk_media_assets_derivative_pair','chk_media_assets_auth_visibility','chk_media_assets_auth_purpose')) OR (table_name='yk_sessions' AND constraint_name='chk_auth_sessions_absolute_expiry'));")" || return 1
  indexes="$(mysql_query "/* phase=recovery_005_post_indexes */ SELECT COUNT(DISTINCT CONCAT(table_name, '/', index_name)) FROM information_schema.statistics WHERE table_schema=DATABASE() AND ((table_name='yk_media_assets' AND index_name IN ('idx_media_assets_derivative_parent','idx_media_assets_auth_delivery')) OR (table_name='yk_sessions' AND index_name IN ('idx_auth_sessions_rotated_from','idx_auth_sessions_user_revoked','idx_auth_sessions_absolute_expiry')) OR (table_name='yk_users' AND index_name IN ('uq_users_normalized_phone','uq_users_normalized_email')));")" || return 1
  columns="$(mysql_query "/* phase=recovery_005_post_columns */ SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND ((table_name='yk_users' AND column_name IN ('normalized_email','normalized_phone','password_hash_algorithm','password_hash_parameters_json','password_changed_at','email_verified_at','phone_verified_at')) OR (table_name='yk_sessions' AND column_name IN ('csrf_hash','absolute_expires_at','rotated_from_session_id','rotated_at','revoked_at','revocation_reason','client_ip_hash','user_agent_summary','device_id_hash')) OR (table_name='yk_media_assets' AND column_name IN ('purpose','visibility','derivative_of_asset_id','derivative_variant','derivative_metadata_json','safety_scan_status','metadata_sanitized_at')));")" || return 1
  [[ "${tables}" == "0" && "${checks}" == "0" && "${indexes}" == "0" && "${columns}" == "0" ]] || { echo "recovery could not prove all 005-owned schema objects were removed" >&2; return 1; }
}

verify_004_schema_boundary() {
  local tables columns ledger
  tables="$(mysql_query "/* phase=recovery_004_boundary_tables */ SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_type='BASE TABLE' AND table_name IN ('yk_users','yk_roles','yk_permissions','yk_sessions','yk_template_families','yk_templates','yk_template_versions','yk_industry_packs','yk_presets','yk_themes','yk_projects','yk_generation_runs','yk_preview_sessions','yk_deploy_targets','yk_deployment_runs','yk_audit_events','yk_builder_documents','yk_builder_pages','yk_builder_command_receipts','yk_builder_versions','yk_builder_templates','yk_builder_template_versions','yk_media_assets','yk_builder_asset_references','yk_builder_creation_receipts');")" || return 1
  columns="$(mysql_query "/* phase=recovery_004_boundary_columns */ SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND column_name='template_package_version' AND table_name IN ('yk_builder_documents','yk_builder_templates','yk_builder_template_versions');")" || return 1
  ledger="$(mysql_query "/* phase=recovery_004_ledger */ SELECT COUNT(*) FROM yk_schema_migrations WHERE version IN ('002','003','004');")" || return 1
  [[ "${tables}" == "25" && "${columns}" == "3" && "${ledger}" == "3" ]] || { echo "recovery could not prove the migration 004 schema boundary" >&2; return 1; }
}

complete_interrupted_005_down() {
  local ledger_after spec table object
  [[ "${RECOVERY_LEDGER_005}" == "1" ]] || return 0
  echo "Completing interrupted migration 005 rollback with guarded schema cleanup..." >&2
  for table in yk_auth_brand_asset_references yk_auth_brand_configs yk_auth_challenges yk_auth_identities; do
    drop_recovery_object_if_owned 005 table "${table}" "${table}" || return 1
  done

  local checks=(
    'yk_media_assets|chk_media_assets_auth_metadata'
    'yk_media_assets|chk_media_assets_safety_status'
    'yk_media_assets|chk_media_assets_derivative_pair'
    'yk_media_assets|chk_media_assets_auth_visibility'
    'yk_media_assets|chk_media_assets_auth_purpose'
    'yk_sessions|chk_auth_sessions_absolute_expiry'
  )
  for spec in "${checks[@]}"; do
    IFS='|' read -r table object <<<"${spec}"
    drop_recovery_object_if_owned 005 check "${table}" "${object}" || return 1
  done

  local indexes=(
    'yk_media_assets|idx_media_assets_derivative_parent' 'yk_media_assets|idx_media_assets_auth_delivery'
    'yk_sessions|idx_auth_sessions_rotated_from' 'yk_sessions|idx_auth_sessions_user_revoked'
    'yk_sessions|idx_auth_sessions_absolute_expiry' 'yk_users|uq_users_normalized_phone' 'yk_users|uq_users_normalized_email'
  )
  for spec in "${indexes[@]}"; do
    IFS='|' read -r table object <<<"${spec}"
    drop_recovery_object_if_owned 005 index "${table}" "${object}" || return 1
  done

  local columns=(
    'yk_media_assets|metadata_sanitized_at' 'yk_media_assets|safety_scan_status' 'yk_media_assets|derivative_metadata_json'
    'yk_media_assets|derivative_variant' 'yk_media_assets|derivative_of_asset_id' 'yk_media_assets|visibility' 'yk_media_assets|purpose'
    'yk_sessions|device_id_hash' 'yk_sessions|user_agent_summary' 'yk_sessions|client_ip_hash' 'yk_sessions|revocation_reason'
    'yk_sessions|revoked_at' 'yk_sessions|rotated_at' 'yk_sessions|rotated_from_session_id' 'yk_sessions|absolute_expires_at' 'yk_sessions|csrf_hash'
    'yk_users|phone_verified_at' 'yk_users|email_verified_at' 'yk_users|password_changed_at' 'yk_users|password_hash_parameters_json'
    'yk_users|password_hash_algorithm' 'yk_users|normalized_phone' 'yk_users|normalized_email'
  )
  for spec in "${columns[@]}"; do
    IFS='|' read -r table object <<<"${spec}"
    drop_recovery_object_if_owned 005 column "${table}" "${object}" || return 1
  done

  verify_005_objects_absent || return 1
  verify_004_schema_boundary || return 1
  mysql_query "/* phase=recovery_005_ledger_delete */ DELETE FROM yk_schema_migrations WHERE version = '005';" >/dev/null || return 1
  ledger_after="$(mysql_query "/* phase=recovery_005_ledger_after */ SELECT COUNT(*) FROM yk_schema_migrations WHERE version='005';")" || return 1
  [[ "${ledger_after}" == "0" ]] || { echo "recovery could not confirm deletion of migration 005 ledger row" >&2; return 1; }
}

verify_003_schema_boundary() {
  local higher_phase="$1" expected_higher="$2" tables columns ledger_present ledger_higher
  tables="$(mysql_query "/* phase=recovery_003_boundary_tables */ SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_type='BASE TABLE' AND table_name IN ('yk_users','yk_roles','yk_permissions','yk_sessions','yk_template_families','yk_templates','yk_template_versions','yk_industry_packs','yk_presets','yk_themes','yk_projects','yk_generation_runs','yk_preview_sessions','yk_deploy_targets','yk_deployment_runs','yk_audit_events','yk_builder_documents','yk_builder_pages','yk_builder_command_receipts','yk_builder_versions','yk_builder_templates','yk_builder_template_versions','yk_media_assets','yk_builder_asset_references','yk_builder_creation_receipts');")" || return 1
  columns="$(mysql_query "/* phase=recovery_003_boundary_columns */ SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND column_name='template_package_version' AND table_name IN ('yk_builder_documents','yk_builder_templates','yk_builder_template_versions');")" || return 1
  ledger_present="$(mysql_query "/* phase=recovery_003_boundary_ledger_present */ SELECT COUNT(*) FROM yk_schema_migrations WHERE version IN ('002','003');")" || return 1
  ledger_higher="$(mysql_query "/* phase=recovery_003_boundary_${higher_phase} */ SELECT COUNT(*) FROM yk_schema_migrations WHERE version IN ('004','005');")" || return 1
  [[ "${tables}" == "25" && "${columns}" == "0" && "${ledger_present}" == "2" && "${ledger_higher}" == "${expected_higher}" ]] || { echo "recovery could not prove the migration 003 schema boundary" >&2; return 1; }
}

verify_recovery_base_boundary() {
  local tables ledger_present
  tables="$(mysql_query "/* phase=recovery_003_boundary_tables */ SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_type='BASE TABLE' AND table_name IN ('yk_users','yk_roles','yk_permissions','yk_sessions','yk_template_families','yk_templates','yk_template_versions','yk_industry_packs','yk_presets','yk_themes','yk_projects','yk_generation_runs','yk_preview_sessions','yk_deploy_targets','yk_deployment_runs','yk_audit_events','yk_builder_documents','yk_builder_pages','yk_builder_command_receipts','yk_builder_versions','yk_builder_templates','yk_builder_template_versions','yk_media_assets','yk_builder_asset_references','yk_builder_creation_receipts');")" || return 1
  ledger_present="$(mysql_query "/* phase=recovery_003_boundary_ledger_present */ SELECT COUNT(*) FROM yk_schema_migrations WHERE version IN ('002','003');")" || return 1
  [[ "${tables}" == "25" && "${ledger_present}" == "2" ]] || { echo "recovery could not prove the migration 003 source boundary" >&2; return 1; }
}

verify_001_schema_boundary() {
  local ledger tables columns indexes checks
  migrate verify --to 001 || return 1
  ledger="$(mysql_query "/* phase=recovery_001_ledger */ SELECT COUNT(*) FROM yk_schema_migrations WHERE version IN ('002','003','004','005');")" || return 1
  tables="$(mysql_query "/* phase=recovery_001_owned_tables */ SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('yk_builder_documents','yk_builder_pages','yk_builder_command_receipts','yk_builder_versions','yk_builder_templates','yk_builder_template_versions','yk_media_assets','yk_builder_asset_references','yk_builder_creation_receipts','yk_auth_identities','yk_auth_challenges','yk_auth_brand_configs','yk_auth_brand_asset_references');")" || return 1
  columns="$(mysql_query "/* phase=recovery_001_owned_columns */ SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND ((table_name IN ('yk_builder_documents','yk_builder_templates','yk_builder_template_versions') AND column_name='template_package_version') OR (table_name='yk_users' AND column_name IN ('normalized_email','normalized_phone','password_hash_algorithm','password_hash_parameters_json','password_changed_at','email_verified_at','phone_verified_at')) OR (table_name='yk_sessions' AND column_name IN ('csrf_hash','absolute_expires_at','rotated_from_session_id','rotated_at','revoked_at','revocation_reason','client_ip_hash','user_agent_summary','device_id_hash')));")" || return 1
  indexes="$(mysql_query "/* phase=recovery_001_owned_indexes */ SELECT COUNT(DISTINCT CONCAT(table_name, '/', index_name)) FROM information_schema.statistics WHERE table_schema=DATABASE() AND ((table_name='yk_sessions' AND index_name IN ('idx_auth_sessions_rotated_from','idx_auth_sessions_user_revoked','idx_auth_sessions_absolute_expiry')) OR (table_name='yk_users' AND index_name IN ('uq_users_normalized_phone','uq_users_normalized_email')));")" || return 1
  checks="$(mysql_query "/* phase=recovery_001_owned_checks */ SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_schema=DATABASE() AND table_name='yk_sessions' AND constraint_name='chk_auth_sessions_absolute_expiry';")" || return 1
  [[ "${ledger}" == "0" && "${tables}" == "0" && "${columns}" == "0" && "${indexes}" == "0" && "${checks}" == "0" ]] || { echo "recovery could not prove the migration 001 schema boundary" >&2; return 1; }
}

RECOVERY_LEDGER_005=""
RECOVERY_LEDGER_004=""
RECOVERY_SOURCE_BOUNDARY=""

validate_recovery_phase_a() {
  local key state lower_ledger_count
  RECOVERY_SOURCE_BOUNDARY=""
  load_recovery_plan || return 1
  RECOVERY_LEDGER_005="$(mysql_query "/* phase=recovery_005_ledger_before */ SELECT COUNT(*) FROM yk_schema_migrations WHERE version='005';")" || return 1
  RECOVERY_LEDGER_004="$(mysql_query "/* phase=recovery_004_ledger_before */ SELECT COUNT(*) FROM yk_schema_migrations WHERE version='004';")" || return 1
  [[ "${RECOVERY_LEDGER_005}" =~ ^[01]$ && "${RECOVERY_LEDGER_004}" =~ ^[01]$ ]] || { echo "recovery ledger preflight returned an invalid count" >&2; return 1; }
  if [[ "${RECOVERY_LEDGER_005}" == "1" ]]; then
    [[ "${RECOVERY_LEDGER_004}" == "1" ]] || { echo "recovery found migration 005 without migration 004" >&2; return 1; }
    verify_004_schema_boundary || return 1
    RECOVERY_SOURCE_BOUNDARY="partial"
  else
    while IFS= read -r key; do
      [[ "${key}" == 005\|* ]] || continue
      state="$(recovery_plan_state "${key}")"
      [[ "${state}" == "missing" ]] || { echo "recovery found 005 object without its ledger row: ${key}" >&2; return 1; }
    done < <(expected_recovery_plan_keys)
    verify_005_objects_absent || return 1
  fi
  if [[ "${RECOVERY_LEDGER_004}" == "1" ]]; then
    verify_recovery_base_boundary || return 1
    RECOVERY_SOURCE_BOUNDARY="partial"
  else
    while IFS= read -r key; do
      [[ "${key}" == 004\|* ]] || continue
      state="$(recovery_plan_state "${key}")"
      [[ "${state}" == "missing" ]] || { echo "recovery found 004 object without its ledger row: ${key}" >&2; return 1; }
    done < <(expected_recovery_plan_keys)
    if [[ "${RECOVERY_LEDGER_005}" == "0" ]]; then
      lower_ledger_count="$(mysql_query "/* phase=recovery_lower_ledger_count */ SELECT COUNT(*) FROM yk_schema_migrations WHERE version IN ('002','003');")" || return 1
      case "${lower_ledger_count}" in
        0)
          verify_001_schema_boundary || return 1
          RECOVERY_SOURCE_BOUNDARY="001"
          ;;
        2)
          verify_003_schema_boundary higher_ledger_after 0 || return 1
          RECOVERY_SOURCE_BOUNDARY="003"
          ;;
        *)
          echo "recovery found a mixed migration 001/003 boundary" >&2
          return 1
          ;;
      esac
    fi
  fi
  [[ -n "${RECOVERY_SOURCE_BOUNDARY}" ]] || { echo "recovery could not classify the source boundary" >&2; return 1; }
}

# Migration 004 uses three independent ALTER statements, so its DownSQL can
# stop after any one column drop. Converge that exact allowlist before asking
# the runner to execute only the idempotent 003/002 table drops.
complete_interrupted_004_down() {
  local ledger_after table columns_after
  [[ "${RECOVERY_LEDGER_004}" == "1" ]] || return 0
  echo "Completing interrupted migration 004 rollback with guarded schema cleanup..." >&2
  for table in yk_builder_template_versions yk_builder_templates yk_builder_documents; do
    drop_recovery_object_if_owned 004 column "${table}" template_package_version || return 1
  done
  columns_after="$(mysql_query "/* phase=recovery_004_post_columns */ SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND column_name='template_package_version' AND table_name IN ('yk_builder_documents','yk_builder_templates','yk_builder_template_versions');")" || return 1
  [[ "${columns_after}" == "0" ]] || { echo "recovery could not prove all 004-owned columns were removed" >&2; return 1; }
  verify_003_schema_boundary higher_ledger_before 1 || return 1
  mysql_query "/* phase=recovery_004_ledger_delete */ DELETE FROM yk_schema_migrations WHERE version = '004';" >/dev/null || return 1
  ledger_after="$(mysql_query "/* phase=recovery_004_ledger_after */ SELECT COUNT(*) FROM yk_schema_migrations WHERE version='004';")" || return 1
  [[ "${ledger_after}" == "0" ]] || { echo "recovery could not confirm deletion of migration 004 ledger row" >&2; return 1; }
  verify_003_schema_boundary higher_ledger_after 0 || return 1
}

complete_latest_recovery() {
  local connections foreign_rows auth_metadata_rows ledger_rows
  connections="$(writer_connections writer_connections_recovery)" || return 1
  [[ "${connections}" =~ ^[0-9]+$ && "${connections}" == "0" ]] || { echo "recovery requires zero other target-database connections" >&2; return 1; }
  foreign_rows="$(recovery_foreign_row_count)" || return 1
  [[ "${foreign_rows}" =~ ^[0-9]+$ && "${foreign_rows}" == "0" ]] || { echo "recovery found non-synthetic authentication or Builder rows/references" >&2; return 1; }
  auth_metadata_rows="$(recovery_auth_metadata_count)" || return 1
  [[ "${auth_metadata_rows}" =~ ^[0-9]+$ && "${auth_metadata_rows}" == "0" ]] || { echo "recovery found authentication metadata in remaining 005-owned columns" >&2; return 1; }

  validate_recovery_phase_a || return 1
  # 异常退出后的自动恢复也会直接进入此处，不能只依赖脚本入口的检查。
  check_005_rehearsal_boundary || return 1
  if [[ "${RECOVERY_SOURCE_BOUNDARY}" == "001" ]]; then
    echo "已确认 001 结构，正在直接恢复到演练目标 005..." >&2
    migrate up --to 005 || return 1
    migrate verify --to 005 || return 1
    migrate status || return 1
    return 0
  fi
  complete_interrupted_005_down || return 1
  complete_interrupted_004_down || return 1
  echo "Completing migrations 003 and 002 down in version order before recovery..." >&2
  check_005_rehearsal_boundary || return 1
  CONFIRM_DESTRUCTIVE_MIGRATION=012 migrate down --to 001 || return 1
  ledger_rows="$(mysql_query "/* phase=recovery_ledger */ SELECT COUNT(*) FROM yk_schema_migrations WHERE version IN ('002','003','004','005');")" || return 1
  [[ "${ledger_rows}" == "0" ]] || { echo "recovery could not confirm deletion of migration 002/003/004/005 ledger rows" >&2; return 1; }
  migrate up --to 005 || return 1
  migrate verify --to 005 || return 1
  migrate status || return 1
}

recover_after_down() {
  local status=$?
  trap - EXIT
  if [[ "${MIGRATION_DOWN}" -eq 1 ]]; then
    echo "Verification exited after migration down; attempting final migration up to 005." >&2
    set +e
    complete_latest_recovery
    local up_status=$?
    set -e
    if [[ "${up_status}" -eq 0 ]]; then
      echo "Automatic recovery restored and verified migration 005." >&2
    else
      echo "Automatic recovery failed." >&2
    fi
    manual_recovery
  fi
  exit "${status}"
}
trap recover_after_down EXIT

parse_env_file

echo "Builder migration verification target: host=${MIGRATION_HOST}:${MYSQL_PORT} database=${MYSQL_DATABASE} container=mysql"
command -v docker >/dev/null 2>&1 || fail "docker is required"
command -v go >/dev/null 2>&1 || fail "go is required"
container_id="$(compose ps -q mysql)"
[[ -n "${container_id}" ]] || fail "Compose mysql container is not running"
api_container_id="$(compose ps -q api)"
[[ -z "${api_container_id}" ]] || fail "Compose api service must be stopped so no Builder writer can race rollback preflight"
published_endpoint="$(compose port mysql 3306)"
[[ "${published_endpoint}" =~ ^[^[:space:]]+:[0-9]+$ ]] || fail "cannot resolve a single published mysql port"
published_port="${published_endpoint##*:}"
[[ "${published_port}" == "${MYSQL_PORT}" ]] || fail "running Compose mysql published port does not match MYSQL_PORT"
echo "Resolved container=mysql (${container_id})"
container_database="$(mysql_query "/* phase=target_database */ SELECT DATABASE();")"
[[ "${container_database}" == "${MYSQL_DATABASE}" ]] || fail "running Compose mysql database does not match MYSQL_DATABASE"

if [[ "${CONFIRM_BUILDER_MIGRATION_ROLLBACK:-}" != "1" ]]; then
  fail "destructive rollback verification requires CONFIRM_BUILDER_MIGRATION_ROLLBACK=1"
fi

check_005_rehearsal_boundary || fail "目标库未通过 005 演练边界检查"

if [[ "${MODE}" == "recover" ]]; then
  echo "正在完成中断的回滚并恢复到演练目标 005..."
  complete_latest_recovery || fail "未能恢复到演练目标 005"
  echo "已恢复到演练目标 005。"
  exit 0
fi

initial_writer_connections="$(writer_connections writer_connections)"
[[ "${initial_writer_connections}" =~ ^[0-9]+$ ]] || fail "root processlist gate returned an invalid count"
[[ "${initial_writer_connections}" == "0" ]] || fail "target database has other active connections; stop all external writers"

echo "正在应用并验证演练目标 005..."
migrate up --to 005
migrate verify --to 005
migrate status

builder_tables="'yk_builder_documents','yk_builder_pages','yk_builder_command_receipts','yk_builder_versions','yk_builder_templates','yk_builder_template_versions','yk_media_assets','yk_builder_asset_references','yk_builder_creation_receipts'"
before_schema_sql="/* phase=before_schema */ SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN (${builder_tables});"
before_schema_count="$(mysql_query "${before_schema_sql}")"
[[ "${before_schema_count}" == "9" ]] || fail "expected all 9 Builder tables before rollback, found ${before_schema_count}"

auth_tables="'yk_auth_identities','yk_auth_challenges','yk_auth_brand_configs','yk_auth_brand_asset_references'"
before_auth_schema_sql="/* phase=before_auth_schema */ SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN (${auth_tables});"
before_auth_schema_count="$(mysql_query "${before_auth_schema_sql}")"
[[ "${before_auth_schema_count}" == "4" ]] || fail "expected all 4 authentication tables before rollback, found ${before_auth_schema_count}"

auth_columns_predicate="
  (table_name='yk_users' AND column_name IN ('normalized_email','normalized_phone','password_hash_algorithm','password_hash_parameters_json','password_changed_at','email_verified_at','phone_verified_at')) OR
  (table_name='yk_sessions' AND column_name IN ('csrf_hash','absolute_expires_at','rotated_from_session_id','rotated_at','revoked_at','revocation_reason','client_ip_hash','user_agent_summary','device_id_hash')) OR
  (table_name='yk_media_assets' AND column_name IN ('purpose','visibility','derivative_of_asset_id','derivative_variant','derivative_metadata_json','safety_scan_status','metadata_sanitized_at'))"
before_auth_column_count="$(mysql_query "/* phase=before_auth_columns */ SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND (${auth_columns_predicate});")"
[[ "${before_auth_column_count}" == "23" ]] || fail "expected all 23 authentication columns before rollback, found ${before_auth_column_count}"

echo "Builder row counts before rollback:"
mysql_query "/* phase=builder_row_counts_before */
SELECT 'yk_builder_documents', COUNT(*) FROM yk_builder_documents UNION ALL
SELECT 'yk_builder_pages', COUNT(*) FROM yk_builder_pages UNION ALL
SELECT 'yk_builder_command_receipts', COUNT(*) FROM yk_builder_command_receipts UNION ALL
SELECT 'yk_builder_versions', COUNT(*) FROM yk_builder_versions UNION ALL
SELECT 'yk_builder_templates', COUNT(*) FROM yk_builder_templates UNION ALL
SELECT 'yk_builder_template_versions', COUNT(*) FROM yk_builder_template_versions UNION ALL
SELECT 'yk_media_assets', COUNT(*) FROM yk_media_assets UNION ALL
SELECT 'yk_builder_asset_references', COUNT(*) FROM yk_builder_asset_references UNION ALL
SELECT 'yk_builder_creation_receipts', COUNT(*) FROM yk_builder_creation_receipts;"

echo "Authentication row counts before rollback:"
mysql_query "/* phase=auth_row_counts_before */
SELECT 'yk_auth_identities', COUNT(*) FROM yk_auth_identities UNION ALL
SELECT 'yk_auth_challenges', COUNT(*) FROM yk_auth_challenges UNION ALL
SELECT 'yk_auth_brand_configs', COUNT(*) FROM yk_auth_brand_configs UNION ALL
SELECT 'yk_auth_brand_asset_references', COUNT(*) FROM yk_auth_brand_asset_references;"

foreign_row_count() {
  local phase="$1"
  mysql_query "/* phase=${phase} */
SELECT
  (SELECT COUNT(*) FROM yk_builder_documents WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}') +
  (SELECT COUNT(*) FROM yk_builder_pages WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}') +
  (SELECT COUNT(*) FROM yk_builder_command_receipts WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}') +
  (SELECT COUNT(*) FROM yk_builder_versions WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}') +
  (SELECT COUNT(*) FROM yk_builder_templates WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}') +
  (SELECT COUNT(*) FROM yk_builder_template_versions WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}') +
  (SELECT COUNT(*) FROM yk_media_assets WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}') +
  (SELECT COUNT(*) FROM yk_builder_asset_references WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}') +
  (SELECT COUNT(*) FROM yk_builder_creation_receipts WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}') +
  (SELECT COUNT(*) FROM yk_auth_identities WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}' OR LEFT(BINARY user_id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}') +
  (SELECT COUNT(*) FROM yk_auth_challenges WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}') +
  (SELECT COUNT(*) FROM yk_auth_brand_configs WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}' OR LEFT(BINARY created_by,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}') +
  (SELECT COUNT(*) FROM yk_auth_brand_asset_references WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}' OR LEFT(BINARY config_id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}' OR LEFT(BINARY asset_id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) <> BINARY '${SYNTHETIC_PREFIX}') +
  (SELECT COUNT(*) FROM yk_projects WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}' AND BINARY id <> BINARY 'phase2_verify_project');"
}

foreign_rows="$(foreign_row_count foreign_rows)"
[[ "${foreign_rows}" =~ ^[0-9]+$ ]] || fail "non-synthetic row preflight returned an invalid count"
if [[ "${foreign_rows}" -ne 0 ]]; then
  fail "found ${foreign_rows} non-synthetic authentication or Builder rows/references; rollback would destroy business data"
fi

auth_metadata_row_count() {
  local phase="$1"
  mysql_query "/* phase=${phase} */ SELECT
  (SELECT COUNT(*) FROM yk_users WHERE normalized_email IS NOT NULL OR normalized_phone IS NOT NULL OR password_hash_algorithm IS NOT NULL OR password_hash_parameters_json IS NOT NULL OR password_changed_at IS NOT NULL OR email_verified_at IS NOT NULL OR phone_verified_at IS NOT NULL) +
  (SELECT COUNT(*) FROM yk_sessions WHERE csrf_hash IS NOT NULL OR absolute_expires_at IS NOT NULL OR rotated_from_session_id IS NOT NULL OR rotated_at IS NOT NULL OR revoked_at IS NOT NULL OR revocation_reason IS NOT NULL OR client_ip_hash IS NOT NULL OR user_agent_summary IS NOT NULL OR device_id_hash IS NOT NULL) +
  (SELECT COUNT(*) FROM yk_media_assets WHERE purpose IS NOT NULL OR visibility IS NOT NULL OR derivative_of_asset_id IS NOT NULL OR derivative_variant IS NOT NULL OR derivative_metadata_json IS NOT NULL OR safety_scan_status IS NOT NULL OR metadata_sanitized_at IS NOT NULL);"
}

auth_metadata_rows="$(auth_metadata_row_count auth_metadata_rows)"
[[ "${auth_metadata_rows}" =~ ^[0-9]+$ ]] || fail "authentication metadata preflight returned an invalid count"
[[ "${auth_metadata_rows}" == "0" ]] || fail "found ${auth_metadata_rows} rows with authentication metadata in 005-owned columns; rollback would destroy business data"

baseline_query() {
  local phase="$1"
  mysql_query "/* phase=${phase} */
SELECT 'yk_users', COUNT(*) FROM yk_users UNION ALL
SELECT 'yk_roles', COUNT(*) FROM yk_roles UNION ALL
SELECT 'yk_permissions', COUNT(*) FROM yk_permissions UNION ALL
SELECT 'yk_sessions', COUNT(*) FROM yk_sessions UNION ALL
SELECT 'yk_template_families', COUNT(*) FROM yk_template_families UNION ALL
SELECT 'yk_templates', COUNT(*) FROM yk_templates UNION ALL
SELECT 'yk_template_versions', COUNT(*) FROM yk_template_versions UNION ALL
SELECT 'yk_industry_packs', COUNT(*) FROM yk_industry_packs UNION ALL
SELECT 'yk_presets', COUNT(*) FROM yk_presets UNION ALL
SELECT 'yk_themes', COUNT(*) FROM yk_themes UNION ALL
SELECT 'yk_projects', COUNT(*) FROM yk_projects UNION ALL
SELECT 'yk_generation_runs', COUNT(*) FROM yk_generation_runs UNION ALL
SELECT 'yk_preview_sessions', COUNT(*) FROM yk_preview_sessions UNION ALL
SELECT 'yk_deploy_targets', COUNT(*) FROM yk_deploy_targets UNION ALL
SELECT 'yk_deployment_runs', COUNT(*) FROM yk_deployment_runs UNION ALL
SELECT 'yk_audit_events', COUNT(*) FROM yk_audit_events;"
}

echo "Selected 001 row counts before rollback:"
baseline_before="$(baseline_query 001_before)"
printf '%s\n' "${baseline_before}"

echo "Removing stale synthetic verification rows only..."
mysql_query "/* phase=synthetic_cleanup */
DELETE FROM yk_auth_brand_asset_references WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_auth_brand_configs WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_auth_challenges WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_auth_identities WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_creation_receipts WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_asset_references WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_media_assets WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_template_versions WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_templates WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_versions WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_command_receipts WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_pages WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_documents WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_projects WHERE BINARY id = BINARY 'phase2_verify_project';"

echo "Running synthetic Builder integration with phase2_verify_ IDs..."
mysql_query "/* phase=synthetic_integration */
START TRANSACTION;
INSERT INTO yk_projects (id,name,description,stack_json,features_json,variables_json,status,created_by,created_at,updated_at)
VALUES ('phase2_verify_project','Phase 2 migration verification','synthetic rollback verification',JSON_OBJECT(),JSON_ARRAY(),JSON_OBJECT(),'draft','phase2_verify_actor',UTC_TIMESTAMP(),UTC_TIMESTAMP());
INSERT INTO yk_builder_documents (id,project_id,template_package_id,schema_version,revision,status,global_settings_json,data_sources_json,asset_ids_json,created_by,updated_by,created_at,updated_at)
VALUES ('phase2_verify_document','phase2_verify_project','personal-site',1,0,'draft',JSON_OBJECT(),JSON_OBJECT(),JSON_ARRAY('phase2_verify_asset'),'phase2_verify_actor','phase2_verify_actor',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6));
INSERT INTO yk_builder_pages (id,document_id,page_key,route_path,title,sort_order,page_revision,page_json,created_at,updated_at)
VALUES ('phase2_verify_page','phase2_verify_document','home','/','Home',0,0,JSON_OBJECT(),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6));
INSERT INTO yk_builder_command_receipts (id,document_id,idempotency_key,request_fingerprint,status,base_revision,page_id,base_page_revision,client_session_id,processing_token,processing_expires_at,request_json,expires_at,created_at)
VALUES ('phase2_verify_receipt','phase2_verify_document','phase2_verify_key',REPEAT('0',64),'processing',0,'phase2_verify_page',0,'phase2_verify_session',REPEAT('a',64),TIMESTAMPADD(MINUTE,5,UTC_TIMESTAMP(6)),JSON_OBJECT(),TIMESTAMPADD(DAY,1,UTC_TIMESTAMP(6)),UTC_TIMESTAMP(6));
INSERT INTO yk_builder_versions (id,document_id,version_number,source_revision,schema_version,label,document_json,content_sha256,created_by,created_at)
VALUES ('phase2_verify_version','phase2_verify_document',1,0,1,'Synthetic',JSON_OBJECT(),REPEAT('1',64),'phase2_verify_actor',UTC_TIMESTAMP(6));
INSERT INTO yk_builder_templates (id,template_package_id,owner_id,kind,name,slug,status,current_version_number,created_at,updated_at)
VALUES ('phase2_verify_template','personal-site','phase2_verify_actor','personal','Synthetic','phase2-verify','draft',1,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6));
INSERT INTO yk_builder_template_versions (id,template_id,version_number,schema_version,document_json,content_sha256,created_by,created_at)
VALUES ('phase2_verify_template_version','phase2_verify_template',1,1,JSON_OBJECT(),REPEAT('2',64),'phase2_verify_actor',UTC_TIMESTAMP(6));
INSERT INTO yk_media_assets (id,owner_id,kind,mime_type,byte_size,storage_provider,object_key,sha256,status,created_at,updated_at)
VALUES ('phase2_verify_asset','phase2_verify_actor','image','image/png',1,'verification','phase2_verify_object',REPEAT('3',64),'ready',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6));
INSERT INTO yk_builder_asset_references (id,document_id,asset_id,page_id,node_id,property_path,created_at)
VALUES ('phase2_verify_asset_ref','phase2_verify_document','phase2_verify_asset','phase2_verify_page','phase2_verify_node','props.cover.assetId',UTC_TIMESTAMP(6));
INSERT INTO yk_builder_creation_receipts (id,actor_id,operation_scope,idempotency_key,request_fingerprint,status,project_id,document_id,processing_token,processing_expires_at,response_json,error_code,expires_at,created_at,completed_at)
VALUES ('phase2_verify_creation_receipt','phase2_verify_actor','template_clone','phase2_verify_clone_key',REPEAT('4',64),'completed','phase2_verify_project','phase2_verify_document',NULL,NULL,JSON_OBJECT('project',JSON_OBJECT('id','phase2_verify_project'),'document',JSON_OBJECT('document',JSON_OBJECT('id','phase2_verify_document'))),NULL,TIMESTAMPADD(DAY,1,UTC_TIMESTAMP(6)),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6));
COMMIT;"

echo "Synthetic row counts:"
mysql_query "/* phase=synthetic_counts */
SELECT 'documents', COUNT(*) FROM yk_builder_documents WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}'))=BINARY '${SYNTHETIC_PREFIX}' UNION ALL
SELECT 'pages', COUNT(*) FROM yk_builder_pages WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}'))=BINARY '${SYNTHETIC_PREFIX}' UNION ALL
SELECT 'templates', COUNT(*) FROM yk_builder_templates WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}'))=BINARY '${SYNTHETIC_PREFIX}' UNION ALL
SELECT 'assets', COUNT(*) FROM yk_media_assets WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}'))=BINARY '${SYNTHETIC_PREFIX}' UNION ALL
SELECT 'creation_receipts', COUNT(*) FROM yk_builder_creation_receipts WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}'))=BINARY '${SYNTHETIC_PREFIX}';"

echo "Cleaning synthetic rows before destructive rollback..."
mysql_query "/* phase=synthetic_cleanup */
DELETE FROM yk_auth_brand_asset_references WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_auth_brand_configs WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_auth_challenges WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_auth_identities WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_creation_receipts WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_asset_references WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_media_assets WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_template_versions WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_templates WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_versions WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_command_receipts WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_pages WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_builder_documents WHERE LEFT(BINARY id,OCTET_LENGTH('${SYNTHETIC_PREFIX}')) = BINARY '${SYNTHETIC_PREFIX}';
DELETE FROM yk_projects WHERE BINARY id = BINARY 'phase2_verify_project';"

remaining_rows="$(mysql_query "/* phase=remaining_rows */ SELECT
  (SELECT COUNT(*) FROM yk_builder_documents) + (SELECT COUNT(*) FROM yk_builder_pages) +
  (SELECT COUNT(*) FROM yk_builder_command_receipts) + (SELECT COUNT(*) FROM yk_builder_versions) +
  (SELECT COUNT(*) FROM yk_builder_templates) + (SELECT COUNT(*) FROM yk_builder_template_versions) +
  (SELECT COUNT(*) FROM yk_media_assets) + (SELECT COUNT(*) FROM yk_builder_asset_references) +
  (SELECT COUNT(*) FROM yk_builder_creation_receipts) + (SELECT COUNT(*) FROM yk_auth_identities) +
  (SELECT COUNT(*) FROM yk_auth_challenges) + (SELECT COUNT(*) FROM yk_auth_brand_configs) +
  (SELECT COUNT(*) FROM yk_auth_brand_asset_references);")"
[[ "${remaining_rows}" == "0" ]] || fail "authentication or Builder tables are not empty after synthetic cleanup; refusing rollback"

final_writer_connections="$(writer_connections writer_connections_final)"
[[ "${final_writer_connections}" =~ ^[0-9]+$ ]] || fail "final root processlist gate returned an invalid count"
[[ "${final_writer_connections}" == "0" ]] || fail "target database gained another connection before rollback"
final_foreign_rows="$(foreign_row_count foreign_rows_final)"
[[ "${final_foreign_rows}" == "0" ]] || fail "non-synthetic authentication or Builder rows/references appeared before rollback"
final_auth_metadata_rows="$(auth_metadata_row_count auth_metadata_rows_final)"
[[ "${final_auth_metadata_rows}" =~ ^[0-9]+$ ]] || fail "final authentication metadata preflight returned an invalid count"
[[ "${final_auth_metadata_rows}" == "0" ]] || fail "authentication metadata appeared before rollback"

check_005_rehearsal_boundary || fail "回滚前无法确认目标库仍满足 005 演练条件"
echo "Rolling migrations 005, 004, 003, and 002 down to 001..."
MIGRATION_DOWN=1
CONFIRM_DESTRUCTIVE_MIGRATION=012 migrate down --to 001

after_schema_count="$(mysql_query "/* phase=after_down_schema */ SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN (${builder_tables});")"
[[ "${after_schema_count}" == "0" ]] || fail "Builder tables remain after rollback: ${after_schema_count}"

after_auth_schema_count="$(mysql_query "/* phase=after_down_auth_schema */ SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN (${auth_tables});")"
[[ "${after_auth_schema_count}" == "0" ]] || fail "authentication tables remain after rollback: ${after_auth_schema_count}"

after_auth_column_count="$(mysql_query "/* phase=after_down_auth_columns */ SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND (${auth_columns_predicate});")"
[[ "${after_auth_column_count}" == "0" ]] || fail "authentication columns remain after rollback: ${after_auth_column_count}"

echo "Selected 001 row counts after rollback:"
baseline_after="$(baseline_query 001_after)"
printf '%s\n' "${baseline_after}"
[[ "${baseline_after}" == "${baseline_before}" ]] || fail "selected 001 row counts changed across migration 005/004/003/002 rollback"

echo "正在恢复并验证演练目标 005..."
migrate up --to 005
migrate verify --to 005
migrate status
MIGRATION_DOWN=0

echo "Builder migration rollback verification completed successfully."
