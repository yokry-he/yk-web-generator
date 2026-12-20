#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="${ROOT_DIR}/scripts/verify-builder-migration.sh"
DOCKER_START_SCRIPT="${ROOT_DIR}/scripts/dev-backend-docker-mysql.sh"
LOCAL_START_SCRIPT="${ROOT_DIR}/scripts/dev-backend-local-mysql.sh"
ROOT_README="${ROOT_DIR}/README.md"
BACKEND_README="${ROOT_DIR}/backend/README.md"
MIGRATION_RUNBOOK="${ROOT_DIR}/docs/builder-persistence-runbook.md"
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TEMP_DIR}"' EXIT

fail() {
  echo "contract failure: $*" >&2
  exit 1
}

assert_contains() {
  local file="$1"
  local expected="$2"
  grep -Fq -- "${expected}" "${file}" || fail "${file} does not contain: ${expected}"
}

assert_not_contains() {
  local file="$1"
  local unexpected="$2"
  if grep -Fq -- "${unexpected}" "${file}"; then
    fail "${file} unexpectedly contains: ${unexpected}"
  fi
}

assert_sequence() {
  local file="$1"
  shift
  local last_line=0
  local expected line
  for expected in "$@"; do
    line="$(awk -v start="${last_line}" -v expected="${expected}" 'NR > start && index($0, expected) { print NR; exit }' "${file}")"
    [[ -n "${line}" ]] || fail "${file} has no ${expected} after line ${last_line}"
    last_line="${line}"
  done
}

assert_occurrence_count() {
  local file="$1" expected_count="$2" token="$3" actual_count
  actual_count="$(grep -Fc -- "${token}" "${file}" || true)"
  [[ "${actual_count}" == "${expected_count}" ]] || fail "${file} contains ${actual_count} occurrences of ${token}, want ${expected_count}"
}

assert_no_recovery_mutation() {
  local file="$1"
  assert_not_contains "${file}" 'DROP TABLE `yk_auth_'
  assert_not_contains "${file}" 'ALTER TABLE `yk_'
  assert_not_contains "${file}" "DELETE FROM yk_schema_migrations WHERE version = '005'"
  assert_not_contains "${file}" "DELETE FROM yk_schema_migrations WHERE version = '004'"
}

for start_script in "${DOCKER_START_SCRIPT}" "${LOCAL_START_SCRIPT}" "${ROOT_DIR}/scripts/dev-docker.sh" "${ROOT_DIR}/scripts/acceptance/run.sh"; do
  assert_sequence "${start_script}" \
    "go run ./backend/cmd/migrate up --to 012" \
    "go run ./backend/cmd/migrate verify --to 012" \
    "./backend/cmd/server"
  assert_not_contains "${start_script}" "--to 011"
  assert_not_contains "${start_script}" "--to 010"
  assert_not_contains "${start_script}" "--to 004"
done

assert_contains "${MIGRATION_RUNBOOK}" "migrate recovery-plan"
assert_contains "${MIGRATION_RUNBOOK}" "23 个认证列"
assert_contains "${MIGRATION_RUNBOOK}" "部分完成的 005/004"
assert_contains "${MIGRATION_RUNBOOK}" "MySQL 8.4"
for migration_doc in "${BACKEND_README}" "${MIGRATION_RUNBOOK}"; do
  assert_contains "${migration_doc}" "deployments/mysql/005_authentication_and_login_branding.up.sql"
  assert_contains "${migration_doc}" "deployments/mysql/005_authentication_and_login_branding.down.sql"
  assert_not_contains "${migration_doc}" "005_authentication_persistence"
done
assert_contains "${BACKEND_README}" "backend/internal/generator/auth_schema.go"

FAKE_BIN="${TEMP_DIR}/bin"
mkdir -p "${FAKE_BIN}"

cat >"${FAKE_BIN}/go" <<'FAKE_GO'
#!/usr/bin/env bash
set -euo pipefail
[[ "${MYSQL_HOST:-}" == "127.0.0.1" ]] || { echo "fake go received wrong MYSQL_HOST" >&2; exit 91; }
[[ "${MYSQL_PORT:-}" == "3307" ]] || { echo "fake go received wrong MYSQL_PORT" >&2; exit 91; }
[[ "${MYSQL_DATABASE:-}" == "contract_builder" ]] || { echo "fake go received wrong MYSQL_DATABASE" >&2; exit 91; }
[[ "${MYSQL_USER:-}" == "contract_user" ]] || { echo "fake go received wrong MYSQL_USER" >&2; exit 91; }
[[ "${MYSQL_PASSWORD:-}" == "contract-secret" ]] || { echo "fake go received wrong MYSQL_PASSWORD" >&2; exit 91; }
printf 'go confirm=%s ' "${CONFIRM_DESTRUCTIVE_MIGRATION:-}" >>"${VERIFY_EVENT_LOG}"
printf '%s ' "$@" >>"${VERIFY_EVENT_LOG}"
printf '\n' >>"${VERIFY_EVENT_LOG}"
if [[ " $* " == *" recovery-plan "* ]]; then
  case "${VERIFY_SCENARIO:-success}" in
    recovery_ledger_drift)
      echo "migration_checksum_mismatch: recovery ledger integrity drift" >&2
      exit 46
      ;;
    recovery_unowned_005|recovery_last_unowned_005|recovery_unowned_004|recovery_last_unowned_004)
      echo "migration_schema_mismatch: foreign recovery object" >&2
      exit 46
      ;;
  esac
  printf 'RECOVERY_PLAN_V1\tVERSION\tKIND\tTABLE\tNAME\tSTATE\n'
  records=(
    '005|table|yk_auth_identities|yk_auth_identities' '005|table|yk_auth_challenges|yk_auth_challenges'
    '005|table|yk_auth_brand_configs|yk_auth_brand_configs' '005|table|yk_auth_brand_asset_references|yk_auth_brand_asset_references'
    '005|column|yk_users|normalized_email' '005|column|yk_users|normalized_phone' '005|column|yk_users|password_hash_algorithm'
    '005|column|yk_users|password_hash_parameters_json' '005|column|yk_users|password_changed_at' '005|column|yk_users|email_verified_at' '005|column|yk_users|phone_verified_at'
    '005|index|yk_users|uq_users_normalized_email' '005|index|yk_users|uq_users_normalized_phone'
    '005|column|yk_sessions|csrf_hash' '005|column|yk_sessions|absolute_expires_at' '005|column|yk_sessions|rotated_from_session_id'
    '005|column|yk_sessions|rotated_at' '005|column|yk_sessions|revoked_at' '005|column|yk_sessions|revocation_reason'
    '005|column|yk_sessions|client_ip_hash' '005|column|yk_sessions|user_agent_summary' '005|column|yk_sessions|device_id_hash'
    '005|index|yk_sessions|idx_auth_sessions_absolute_expiry' '005|index|yk_sessions|idx_auth_sessions_user_revoked' '005|index|yk_sessions|idx_auth_sessions_rotated_from'
    '005|check|yk_sessions|chk_auth_sessions_absolute_expiry'
    '005|column|yk_media_assets|purpose' '005|column|yk_media_assets|visibility' '005|column|yk_media_assets|derivative_of_asset_id'
    '005|column|yk_media_assets|derivative_variant' '005|column|yk_media_assets|derivative_metadata_json' '005|column|yk_media_assets|safety_scan_status'
    '005|column|yk_media_assets|metadata_sanitized_at' '005|index|yk_media_assets|idx_media_assets_auth_delivery'
    '005|index|yk_media_assets|idx_media_assets_derivative_parent' '005|check|yk_media_assets|chk_media_assets_auth_purpose'
    '005|check|yk_media_assets|chk_media_assets_auth_visibility' '005|check|yk_media_assets|chk_media_assets_derivative_pair'
    '005|check|yk_media_assets|chk_media_assets_safety_status' '005|check|yk_media_assets|chk_media_assets_auth_metadata'
    '004|column|yk_builder_documents|template_package_version' '004|column|yk_builder_templates|template_package_version'
    '004|column|yk_builder_template_versions|template_package_version'
  )
  for record in "${records[@]}"; do
    state=owned
    if [[ "${VERIFY_SCENARIO:-success}" == "recovery_at_003" || "${VERIFY_SCENARIO:-success}" == "recovery_clean_001" || "${VERIFY_SCENARIO:-success}" == "recovery_mixed_boundary" || -s "${VERIFY_STATE_FILE}" ]]; then
      state=missing
    elif [[ "${VERIFY_SCENARIO:-success}" == "recovery_partial_005" && ( "${record}" == *'yk_media_assets|'* || "${record}" == *'yk_sessions|device_id_hash' || "${record}" == *'yk_users|phone_verified_at' ) ]]; then
      state=missing
    elif [[ "${VERIFY_SCENARIO:-success}" == "recovery_partial_004" && "${record}" == '004|column|yk_builder_template_versions|template_package_version' ]]; then
      state=missing
    elif [[ "${VERIFY_SCENARIO:-success}" == "recovery_at_003" || "${VERIFY_SCENARIO:-success}" == "recovery_partial_004" || "${VERIFY_SCENARIO:-success}" == "recovery_unowned_004" || "${VERIFY_SCENARIO:-success}" == "recovery_last_unowned_004" ]]; then
      [[ "${record}" == 005\|* ]] && state=missing
    fi
    printf '%s\t%s\n' "${record//|/$'\t'}" "${state}"
  done
  exit 0
fi
if [[ " $* " == *" down --to 001 "* ]]; then
  [[ "${CONFIRM_DESTRUCTIVE_MIGRATION:-}" == "012" ]] || { echo "回退必须精确确认 012" >&2; exit 47; }
  if [[ "${VERIFY_SCENARIO:-success}" == "recovery_partial_005" ]] && ! grep -Fq -- "DELETE FROM yk_schema_migrations WHERE version = '005'" "${VERIFY_EVENT_LOG}"; then
    echo "canonical 005 down retried an already-missing object" >&2
    exit 44
  fi
  if [[ "${VERIFY_SCENARIO:-success}" == "recovery_partial_004" ]] && ! grep -Fq -- "DELETE FROM yk_schema_migrations WHERE version = '004'" "${VERIFY_EVENT_LOG}"; then
    echo "canonical 004 down retried an already-missing column" >&2
    exit 45
  fi
  printf '001\n' >"${VERIFY_STATE_FILE}"
fi
exit 0
FAKE_GO

cat >"${FAKE_BIN}/docker" <<'FAKE_DOCKER'
#!/usr/bin/env bash
set -euo pipefail
{
  printf 'docker '
  printf '%s ' "$@"
  printf '\n'
} | tr '\n' ' ' >>"${VERIFY_EVENT_LOG}"
printf '\n' >>"${VERIFY_EVENT_LOG}"

arguments="$*"
if [[ "${arguments}" == *" ps -q mysql"* ]]; then
  printf 'fake-mysql-container\n'
  exit 0
fi
if [[ "${arguments}" == *" ps -q api"* ]]; then
  if [[ "${VERIFY_SCENARIO:-success}" == "api_running" ]]; then
    printf 'fake-api-container\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *" port mysql 3306"* ]]; then
  if [[ "${VERIFY_SCENARIO:-success}" == "port_mismatch" ]]; then
    printf '0.0.0.0:3308\n'
  else
    printf '0.0.0.0:3307\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=post_005_tables"* ]]; then
  case "${VERIFY_SCENARIO:-success}" in
    newer_schema) printf '1\n' ;;
    studio_unrecorded)
      [[ "${arguments}" == *"'yk_studio_projects'"* ]] && printf '1\n' || printf '0\n'
      ;;
    revisions_unrecorded)
      [[ "${arguments}" == *"'yk_studio_project_revisions'"* ]] && printf '1\n' || printf '0\n'
      ;;
    studio_race)
      if [[ "${arguments}" == *"'yk_studio_projects'"* ]] && grep -Fq -e "phase=auth_metadata_rows_final" -e "phase=recovery_005_ledger_before" "${VERIFY_EVENT_LOG}"; then
        printf '1\n'
      else
        printf '0\n'
      fi
      ;;
    studio_check_failed) exit 48 ;;
    *) printf '0\n' ;;
  esac
  exit 0
fi
if [[ "${arguments}" == *"phase=ledger_exists"* && "${VERIFY_SCENARIO:-success}" == "newer_ledger" ]]; then
  printf '1\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=post_005_ledger"* && "${arguments}" == *"version > '005'"* && "${VERIFY_SCENARIO:-success}" == "newer_ledger" ]]; then
  printf '1\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=foreign_rows"* ]]; then
  if [[ "${VERIFY_SCENARIO:-success}" == "same_prefix_project" ]]; then
    if [[ "${arguments}" == *"yk_projects"* && "${arguments}" == *"phase2_verify_project"* ]]; then
      printf '1\n'
    else
      printf '0\n'
    fi
    exit 0
  fi
  if [[ "${VERIFY_SCENARIO:-success}" == "foreign" || "${VERIFY_SCENARIO:-success}" == "case_variant" || "${VERIFY_SCENARIO:-success}" == "wildcard_variant" ]]; then
    printf '1\n'
  elif [[ "${VERIFY_SCENARIO:-success}" == "auth_foreign" && "${arguments}" == *"yk_auth_"* ]]; then
    printf '1\n'
  elif [[ "${VERIFY_SCENARIO:-success}" == "recovery_auth_foreign" && "${arguments}" == *"table=yk_auth_identities"* ]]; then
    printf '1\n'
  else
    printf '0\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=auth_metadata_rows_recovery"* ]]; then
  if [[ "${VERIFY_SCENARIO:-success}" == "recovery_auth_metadata" ]]; then
    printf '1\n'
  else
    printf '0\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=auth_metadata_rows_final"* ]]; then
  if [[ "${VERIFY_SCENARIO:-success}" == "auth_metadata_race" ]]; then
    printf '1\n'
  else
    printf '0\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=auth_metadata_rows"* ]]; then
  if [[ "${VERIFY_SCENARIO:-success}" == "auth_metadata" ]]; then
    printf '1\n'
  else
    printf '0\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=target_database"* ]]; then
  if [[ "${VERIFY_SCENARIO:-success}" == "database_mismatch" ]]; then
    printf 'other_database\n'
  else
    printf 'contract_builder\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=writer_connections"* ]]; then
  if [[ "${VERIFY_SCENARIO:-success}" == "root_permission" ]]; then
    echo "root processlist denied" >&2
    exit 43
  fi
  if [[ "${VERIFY_SCENARIO:-success}" == "connections" ]]; then
    printf '1\n'
  elif [[ "${VERIFY_SCENARIO:-success}" == "root_empty" ]]; then
    exit 0
  elif [[ "${VERIFY_SCENARIO:-success}" == "root_invalid" ]]; then
    printf 'not-a-number\n'
  else
    printf '0\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=001_before"* ]]; then
  printf 'yk_users\t2\nyk_roles\t1\nyk_permissions\t4\nyk_sessions\t0\nyk_template_families\t0\nyk_templates\t0\nyk_template_versions\t0\nyk_industry_packs\t0\nyk_presets\t0\nyk_themes\t0\nyk_projects\t4\nyk_generation_runs\t0\nyk_preview_sessions\t0\nyk_deploy_targets\t0\nyk_deployment_runs\t0\nyk_audit_events\t3\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=001_after"* ]]; then
  printf 'yk_users\t2\nyk_roles\t1\nyk_permissions\t4\nyk_sessions\t0\nyk_template_families\t0\nyk_templates\t0\nyk_template_versions\t0\nyk_industry_packs\t0\nyk_presets\t0\nyk_themes\t0\nyk_projects\t4\nyk_generation_runs\t0\nyk_preview_sessions\t0\nyk_deploy_targets\t0\nyk_deployment_runs\t0\nyk_audit_events\t3\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=before_schema"* ]]; then
  printf '9\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=before_auth_schema"* ]]; then
  printf '4\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=before_auth_columns"* ]]; then
  printf '23\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_table_exists_yk_auth_identities"* && "${VERIFY_SCENARIO:-success}" == "recovery_auth_foreign" ]]; then
  printf '1\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_column_exists_yk_users_normalized_email"* && "${VERIFY_SCENARIO:-success}" == "recovery_auth_metadata" ]]; then
  printf '1\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_column_exists_"* ]]; then
  if [[ "${VERIFY_SCENARIO:-success}" == "recovery_partial_005" ]]; then
    if [[ "${arguments}" == *"recovery_column_exists_yk_media_assets_"* || "${arguments}" == *"recovery_column_exists_yk_sessions_device_id_hash"* || "${arguments}" == *"recovery_column_exists_yk_users_phone_verified_at"* ]]; then
      printf '0\n'
    else
      printf '1\n'
    fi
    exit 0
  fi
  printf '0\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_table_exists_yk_builder_documents"* && "$(cat "${VERIFY_STATE_FILE}" 2>/dev/null || true)" != "001" && "${VERIFY_SCENARIO:-success}" != "recovery_clean_001" && "${VERIFY_SCENARIO:-success}" != "recovery_mixed_boundary" ]]; then
  printf '1\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_table_exists_"* ]]; then
  printf '0\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_005_ledger_before"* ]]; then
  if [[ -s "${VERIFY_STATE_FILE}" || "${VERIFY_SCENARIO:-success}" == "recovery_partial_004" || "${VERIFY_SCENARIO:-success}" == "recovery_unowned_004" || "${VERIFY_SCENARIO:-success}" == "recovery_last_unowned_004" || "${VERIFY_SCENARIO:-success}" == "recovery_at_003" || "${VERIFY_SCENARIO:-success}" == "recovery_clean_001" || "${VERIFY_SCENARIO:-success}" == "recovery_mixed_boundary" ]]; then
    printf '0\n'
  else
    printf '1\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_005_table_state_"* ]]; then
  if [[ "${VERIFY_SCENARIO:-success}" == "recovery_unowned_005" && "${arguments}" == *"yk_auth_brand_asset_references"* ]]; then
    printf 'foreign\n'
  elif [[ "${VERIFY_SCENARIO:-success}" == "recovery_partial_005" ]]; then
    printf 'missing\n'
  else
    printf 'owned\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_005_check_state_"* || "${arguments}" == *"phase=recovery_005_index_state_"* || "${arguments}" == *"phase=recovery_005_column_state_"* ]]; then
  if [[ "${VERIFY_SCENARIO:-success}" == "recovery_last_unowned_005" && "${arguments}" == *"yk_users_normalized_email"* ]]; then
    printf 'foreign\n'
  elif [[ "${VERIFY_SCENARIO:-success}" == "recovery_partial_005" ]]; then
    if [[ "${arguments}" == *"yk_media_assets"* || "${arguments}" == *"yk_sessions_device_id_hash"* || "${arguments}" == *"yk_users_phone_verified_at"* ]]; then
      printf 'missing\n'
    else
      printf 'owned\n'
    fi
  else
    printf 'owned\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_005_post_tables"* || "${arguments}" == *"phase=recovery_005_post_checks"* || "${arguments}" == *"phase=recovery_005_post_indexes"* || "${arguments}" == *"phase=recovery_005_post_columns"* ]]; then
  printf '0\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_004_boundary_tables"* || "${arguments}" == *"phase=recovery_004_boundary_columns"* || "${arguments}" == *"phase=recovery_004_ledger */"* ]]; then
  if [[ "${arguments}" == *"phase=recovery_004_boundary_tables"* ]]; then
    printf '25\n'
  elif [[ "${arguments}" == *"phase=recovery_004_boundary_columns"* ]]; then
    printf '3\n'
  else
    printf '3\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_005_ledger_after"* ]]; then
  printf '0\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_004_ledger_before"* ]]; then
  if [[ -s "${VERIFY_STATE_FILE}" || "${VERIFY_SCENARIO:-success}" == "recovery_at_003" || "${VERIFY_SCENARIO:-success}" == "recovery_clean_001" || "${VERIFY_SCENARIO:-success}" == "recovery_mixed_boundary" ]]; then
    printf '0\n'
  else
    printf '1\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_004_column_state_"* ]]; then
  if [[ "${VERIFY_SCENARIO:-success}" == "recovery_last_unowned_004" && "${arguments}" == *"yk_builder_documents"* ]]; then
    printf 'foreign\n'
  elif [[ "${VERIFY_SCENARIO:-success}" == "recovery_unowned_004" && "${arguments}" == *"yk_builder_template_versions"* ]]; then
    printf 'foreign\n'
  elif [[ "${VERIFY_SCENARIO:-success}" == "recovery_partial_004" && "${arguments}" == *"yk_builder_template_versions"* ]]; then
    printf 'missing\n'
  else
    printf 'owned\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_004_post_columns"* ]]; then
  printf '0\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_003_boundary_tables"* ]]; then
  if [[ "$(cat "${VERIFY_STATE_FILE}" 2>/dev/null || true)" == "001" || "${VERIFY_SCENARIO:-success}" == "recovery_clean_001" || "${VERIFY_SCENARIO:-success}" == "recovery_mixed_boundary" ]]; then
    printf '0\n'
  else
    printf '25\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_003_boundary_columns"* ]]; then
  printf '0\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_003_boundary_ledger_present"* ]]; then
  if [[ "${VERIFY_SCENARIO:-success}" == "recovery_mixed_boundary" ]]; then
    printf '1\n'
  elif [[ "$(cat "${VERIFY_STATE_FILE}" 2>/dev/null || true)" == "001" || "${VERIFY_SCENARIO:-success}" == "recovery_clean_001" ]]; then
    printf '0\n'
  else
    printf '2\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_lower_ledger_count"* ]]; then
  if [[ "${VERIFY_SCENARIO:-success}" == "recovery_mixed_boundary" ]]; then
    printf '1\n'
  elif [[ "$(cat "${VERIFY_STATE_FILE}" 2>/dev/null || true)" == "001" || "${VERIFY_SCENARIO:-success}" == "recovery_clean_001" ]]; then
    printf '0\n'
  else
    printf '2\n'
  fi
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_001_ledger"* || "${arguments}" == *"phase=recovery_001_owned_tables"* || "${arguments}" == *"phase=recovery_001_owned_columns"* || "${arguments}" == *"phase=recovery_001_owned_indexes"* || "${arguments}" == *"phase=recovery_001_owned_checks"* ]]; then
  printf '0\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_003_boundary_higher_ledger_before"* ]]; then
  printf '1\n'
  exit 0
fi
if [[ "${arguments}" == *"phase=recovery_004_ledger_after"* || "${arguments}" == *"phase=recovery_003_boundary_higher_ledger_after"* ]]; then
  printf '0\n'
  exit 0
fi
if [[ "${VERIFY_SCENARIO:-success}" == "trap" && -s "${VERIFY_STATE_FILE}" && "${arguments}" == *"phase=after_down_schema"* ]]; then
  echo "forced inspection failure" >&2
  exit 42
fi
printf '0\n'
FAKE_DOCKER

chmod +x "${FAKE_BIN}/go" "${FAKE_BIN}/docker"

ENV_FILE="${TEMP_DIR}/private.env"
cat >"${ENV_FILE}" <<'ENV'
MYSQL_HOST=mysql
MYSQL_PORT=3307
MYSQL_DATABASE=contract_builder
MYSQL_USER=contract_user
MYSQL_PASSWORD=contract-secret
MYSQL_ROOT_PASSWORD=contract-root-secret
ENV

run_case() {
  local scenario="$1"
  local confirm="$2"
  shift 2
  local output="${TEMP_DIR}/${scenario}.out"
  local events="${TEMP_DIR}/${scenario}.events"
  local state="${TEMP_DIR}/${scenario}.state"
  : >"${events}"
  : >"${state}"
  set +e
  PATH="${FAKE_BIN}:${PATH}" \
    BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
    CONFIRM_BUILDER_MIGRATION_ROLLBACK="${confirm}" \
    VERIFY_SCENARIO="${scenario}" \
    VERIFY_EVENT_LOG="${events}" \
    VERIFY_STATE_FILE="${state}" \
    bash "${SCRIPT}" "$@" >"${output}" 2>&1
  CASE_STATUS=$?
  set -e
  CASE_OUTPUT="${output}"
  CASE_EVENTS="${events}"
}

run_case success 1
[[ "${CASE_STATUS}" -eq 0 ]] || fail "success scenario exited ${CASE_STATUS}: $(cat "${CASE_OUTPUT}")"
assert_contains "${CASE_OUTPUT}" "host=127.0.0.1:3307"
assert_contains "${CASE_OUTPUT}" "database=contract_builder"
assert_contains "${CASE_OUTPUT}" "container=mysql (fake-mysql-container)"
assert_not_contains "${CASE_OUTPUT}" "contract-secret"
assert_not_contains "${CASE_EVENTS}" "contract-secret"
assert_not_contains "${CASE_EVENTS}" "contract-root-secret"
assert_contains "${CASE_EVENTS}" "information_schema.tables"
assert_contains "${CASE_EVENTS}" "phase=target_database"
assert_contains "${CASE_EVENTS}" "port mysql 3306"
assert_contains "${CASE_EVENTS}" "ps -q api"
assert_contains "${CASE_EVENTS}" "phase=builder_row_counts_before"
assert_contains "${CASE_EVENTS}" "phase=auth_row_counts_before"
assert_contains "${CASE_EVENTS}" "phase=before_auth_columns"
assert_contains "${CASE_EVENTS}" "phase=after_down_auth_columns"
assert_contains "${CASE_EVENTS}" "phase=foreign_rows"
assert_contains "${CASE_EVENTS}" "phase=auth_metadata_rows"
writer_event="$(grep 'phase=writer_connections' "${CASE_EVENTS}" | head -1)"
[[ "${writer_event}" == *'-e MYSQL_PWD'* && "${writer_event}" == *'--user=root'* ]] || fail "processlist gate did not use root with environment-only password"
[[ "${writer_event}" != *'--user=${MYSQL_USER}'* && "${writer_event}" != *'--user="${MYSQL_USER}"'* ]] || fail "processlist gate used ordinary MYSQL_USER"
assert_contains "${CASE_EVENTS}" "phase=001_before"
assert_contains "${CASE_EVENTS}" "phase=001_after"
baseline_tables=(
  yk_users yk_roles yk_permissions yk_sessions yk_template_families
  yk_templates yk_template_versions yk_industry_packs yk_presets yk_themes
  yk_projects yk_generation_runs yk_preview_sessions yk_deploy_targets
  yk_deployment_runs yk_audit_events
)
for table in "${baseline_tables[@]}"; do
  assert_contains "${CASE_EVENTS}" "${table}"
done
assert_contains "${CASE_EVENTS}" "phase=synthetic_cleanup"
assert_contains "${CASE_EVENTS}" "phase2_verify_"
assert_contains "${CASE_EVENTS}" "LEFT(BINARY id,OCTET_LENGTH('phase2_verify_'))"
auth_tables=(
  yk_auth_identities yk_auth_challenges yk_auth_brand_configs
  yk_auth_brand_asset_references
)
for table in "${auth_tables[@]}"; do
  assert_contains "${CASE_EVENTS}" "${table}"
done
auth_columns=(
  normalized_email normalized_phone password_hash_algorithm password_hash_parameters_json
  password_changed_at email_verified_at phone_verified_at csrf_hash absolute_expires_at
  rotated_from_session_id rotated_at revoked_at revocation_reason client_ip_hash
  user_agent_summary device_id_hash purpose visibility derivative_of_asset_id
  derivative_variant derivative_metadata_json safety_scan_status metadata_sanitized_at
)
for column in "${auth_columns[@]}"; do
  assert_contains "${CASE_EVENTS}" "${column}"
done
for reference_column in user_id created_by config_id asset_id; do
  assert_contains "${CASE_EVENTS}" "BINARY ${reference_column}"
done
assert_contains "${CASE_EVENTS}" "go confirm=012 run ./backend/cmd/migrate down --to 001"
assert_sequence "${CASE_EVENTS}" \
  "go confirm= run ./backend/cmd/migrate up --to 005" \
  "go confirm= run ./backend/cmd/migrate verify --to 005" \
  "go confirm= run ./backend/cmd/migrate status" \
  "phase=before_schema" \
  "phase=before_auth_schema" \
  "phase=before_auth_columns" \
  "phase=synthetic_integration" \
  "phase=writer_connections_final" \
  "phase=foreign_rows_final" \
  "phase=post_005_tables" \
  "go confirm=012 run ./backend/cmd/migrate down --to 001" \
  "phase=after_down_schema" \
  "phase=after_down_auth_schema" \
  "phase=after_down_auth_columns" \
  "go confirm= run ./backend/cmd/migrate up --to 005" \
  "go confirm= run ./backend/cmd/migrate verify --to 005" \
  "go confirm= run ./backend/cmd/migrate status"

cleanup_events="$(tr '\n' ' ' <"${CASE_EVENTS}")"
for table in yk_auth_brand_asset_references yk_auth_brand_configs yk_auth_challenges yk_auth_identities yk_builder_asset_references yk_media_assets yk_builder_template_versions yk_builder_templates yk_builder_versions yk_builder_command_receipts yk_builder_pages yk_builder_documents; do
  token="DELETE FROM ${table} WHERE LEFT(BINARY id,OCTET_LENGTH('phase2_verify_')) = BINARY 'phase2_verify_'"
  [[ "${cleanup_events}" == *"${token}"* ]] || fail "cleanup is missing exact binary prefix delete for ${table}"
  cleanup_events="${cleanup_events#*"${token}"}"
done
assert_contains "${CASE_EVENTS}" "DELETE FROM yk_projects WHERE BINARY id = BINARY 'phase2_verify_project'"
assert_not_contains "${CASE_EVENTS}" "DELETE FROM yk_projects WHERE LEFT(BINARY id,OCTET_LENGTH('phase2_verify_')) = BINARY 'phase2_verify_'"

run_case missing_confirmation 0
[[ "${CASE_STATUS}" -ne 0 ]] || fail "missing confirmation scenario unexpectedly succeeded"
assert_contains "${CASE_OUTPUT}" "CONFIRM_BUILDER_MIGRATION_ROLLBACK=1"
assert_not_contains "${CASE_EVENTS}" "down --to 001"

for newer in newer_schema newer_ledger studio_unrecorded revisions_unrecorded studio_check_failed; do
  run_case "${newer}" 1
  [[ "${CASE_STATUS}" -ne 0 ]] || fail "${newer} was accepted by the 005 rehearsal"
  assert_not_contains "${CASE_EVENTS}" "go confirm="
  assert_not_contains "${CASE_EVENTS}" "phase=synthetic_cleanup"
done

for recovery in --recover-latest --recover-002; do
  run_case studio_unrecorded 1 "${recovery}"
  [[ "${CASE_STATUS}" -ne 0 ]] || fail "${recovery} 未拒绝未记账的 Studio 表"
  assert_contains "${CASE_EVENTS}" "'yk_studio_projects'"
  assert_contains "${CASE_EVENTS}" "'yk_studio_project_revisions'"
  assert_not_contains "${CASE_EVENTS}" "go confirm="
  assert_no_recovery_mutation "${CASE_EVENTS}"
done

run_case studio_race 1
[[ "${CASE_STATUS}" -ne 0 ]] || fail "回滚前新增的 Studio 表未阻止降级"
assert_sequence "${CASE_EVENTS}" "phase=auth_metadata_rows_final" "phase=post_005_tables"
assert_not_contains "${CASE_EVENTS}" "down --to 001"
assert_not_contains "${CASE_EVENTS}" "recovery-plan"

run_case studio_race 1 --recover-latest
[[ "${CASE_STATUS}" -ne 0 ]] || fail "恢复计划生成后新增的 Studio 表未阻止清理"
assert_sequence "${CASE_EVENTS}" "phase=recovery_005_ledger_before" "phase=post_005_tables"
assert_no_recovery_mutation "${CASE_EVENTS}"
assert_not_contains "${CASE_EVENTS}" "down --to 001"

run_case foreign 1
[[ "${CASE_STATUS}" -ne 0 ]] || fail "foreign row scenario unexpectedly succeeded"
assert_contains "${CASE_OUTPUT}" "non-synthetic authentication or Builder rows"
assert_not_contains "${CASE_EVENTS}" "phase=synthetic_integration"
assert_not_contains "${CASE_EVENTS}" "down --to 001"

run_case auth_foreign 1
[[ "${CASE_STATUS}" -ne 0 ]] || fail "auth foreign row scenario unexpectedly succeeded"
assert_contains "${CASE_OUTPUT}" "non-synthetic authentication or Builder rows"
for table in "${auth_tables[@]}"; do
  assert_contains "${CASE_EVENTS}" "${table}"
done
assert_not_contains "${CASE_EVENTS}" "phase=synthetic_integration"
assert_not_contains "${CASE_EVENTS}" "down --to 001"

run_case auth_metadata 1
[[ "${CASE_STATUS}" -ne 0 ]] || fail "authentication metadata scenario unexpectedly succeeded"
assert_contains "${CASE_OUTPUT}" "authentication metadata"
assert_contains "${CASE_EVENTS}" "phase=auth_metadata_rows"
assert_not_contains "${CASE_EVENTS}" "phase=synthetic_integration"
assert_not_contains "${CASE_EVENTS}" "down --to 001"

run_case same_prefix_project 1
[[ "${CASE_STATUS}" -ne 0 ]] || fail "same-prefix project scenario unexpectedly succeeded"
assert_contains "${CASE_OUTPUT}" "non-synthetic authentication or Builder rows"
assert_contains "${CASE_EVENTS}" "yk_projects"
assert_contains "${CASE_EVENTS}" "phase2_verify_project"
assert_not_contains "${CASE_EVENTS}" "phase=synthetic_cleanup"
assert_not_contains "${CASE_EVENTS}" "down --to 001"

run_case case_variant 1
[[ "${CASE_STATUS}" -ne 0 ]] || fail "case-variant business row scenario unexpectedly succeeded"
assert_contains "${CASE_OUTPUT}" "non-synthetic authentication or Builder rows"
assert_not_contains "${CASE_EVENTS}" "phase=synthetic_integration"
assert_not_contains "${CASE_EVENTS}" "down --to 001"

run_case wildcard_variant 1
[[ "${CASE_STATUS}" -ne 0 ]] || fail "underscore-wildcard business row scenario unexpectedly succeeded"
assert_contains "${CASE_OUTPUT}" "non-synthetic authentication or Builder rows"
assert_not_contains "${CASE_EVENTS}" "phase=synthetic_integration"
assert_not_contains "${CASE_EVENTS}" "down --to 001"

run_case trap 1
[[ "${CASE_STATUS}" -eq 42 ]] || fail "trap scenario status=${CASE_STATUS}, want original inspection status 42"
assert_contains "${CASE_OUTPUT}" "attempting final migration up to 005"
assert_contains "${CASE_OUTPUT}" "Manual recovery"
assert_contains "${CASE_OUTPUT}" "--recover-latest"
assert_contains "${CASE_OUTPUT}" "BUILDER_MIGRATION_ENV_FILE="
assert_contains "${CASE_OUTPUT}" "host=127.0.0.1:3307 database=contract_builder"
assert_not_contains "${CASE_OUTPUT}" "contract-secret"
assert_sequence "${CASE_EVENTS}" \
  "go confirm=012 run ./backend/cmd/migrate down --to 001" \
  "phase=after_down_schema" \
  "phase=writer_connections_recovery" \
  "phase=foreign_rows_recovery" \
  "go confirm= run ./backend/cmd/migrate recovery-plan" \
  "phase=recovery_lower_ledger_count" \
  "go confirm= run ./backend/cmd/migrate verify --to 001" \
  "go confirm= run ./backend/cmd/migrate up --to 005" \
  "go confirm= run ./backend/cmd/migrate verify --to 005" \
  "go confirm= run ./backend/cmd/migrate status"
assert_occurrence_count "${CASE_EVENTS}" 1 "go confirm=012 run ./backend/cmd/migrate down --to 001"
assert_no_recovery_mutation "${CASE_EVENTS}"

run_case api_running 1
[[ "${CASE_STATUS}" -ne 0 ]] || fail "api-running gate unexpectedly succeeded"
assert_contains "${CASE_EVENTS}" "ps -q api"
assert_not_contains "${CASE_EVENTS}" "go confirm="
assert_not_contains "${CASE_EVENTS}" "down --to 001"

for gate in port_mismatch database_mismatch connections root_permission root_empty root_invalid; do
  run_case "${gate}" 1
  [[ "${CASE_STATUS}" -ne 0 ]] || fail "${gate} gate unexpectedly succeeded"
  assert_not_contains "${CASE_EVENTS}" "go confirm="
  assert_not_contains "${CASE_EVENTS}" "down --to 001"
done

MALICIOUS_ENV_FILE="${TEMP_DIR}/malicious.env"
MALICIOUS_MARKER="${TEMP_DIR}/must-not-exist"
cat >"${MALICIOUS_ENV_FILE}" <<EOF
MYSQL_HOST=mysql
MYSQL_PORT=3307
MYSQL_DATABASE=contract_builder
MYSQL_USER=contract_user
MYSQL_PASSWORD=\$(touch ${MALICIOUS_MARKER})
EOF
MALICIOUS_OUTPUT="${TEMP_DIR}/malicious.out"
MALICIOUS_EVENTS="${TEMP_DIR}/malicious.events"
: >"${MALICIOUS_EVENTS}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${MALICIOUS_ENV_FILE}" \
  VERIFY_EVENT_LOG="${MALICIOUS_EVENTS}" \
  VERIFY_STATE_FILE="${TEMP_DIR}/malicious.state" \
  bash "${SCRIPT}" >"${MALICIOUS_OUTPUT}" 2>&1
MALICIOUS_STATUS=$?
set -e
[[ "${MALICIOUS_STATUS}" -ne 0 ]] || fail "malicious env assignment unexpectedly succeeded"
[[ ! -e "${MALICIOUS_MARKER}" ]] || fail "env parser executed command substitution"
assert_not_contains "${MALICIOUS_EVENTS}" "docker"
assert_not_contains "${MALICIOUS_EVENTS}" "down --to 001"

MISSING_ROOT_ENV_FILE="${TEMP_DIR}/missing-root.env"
grep -v '^MYSQL_ROOT_PASSWORD=' "${ENV_FILE}" >"${MISSING_ROOT_ENV_FILE}"
MISSING_ROOT_OUTPUT="${TEMP_DIR}/missing-root.out"
MISSING_ROOT_EVENTS="${TEMP_DIR}/missing-root.events"
: >"${MISSING_ROOT_EVENTS}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${MISSING_ROOT_ENV_FILE}" \
  VERIFY_EVENT_LOG="${MISSING_ROOT_EVENTS}" \
  VERIFY_STATE_FILE="${TEMP_DIR}/missing-root.state" \
  bash "${SCRIPT}" >"${MISSING_ROOT_OUTPUT}" 2>&1
MISSING_ROOT_STATUS=$?
set -e
[[ "${MISSING_ROOT_STATUS}" -ne 0 ]] || fail "missing root password unexpectedly succeeded"
assert_contains "${MISSING_ROOT_OUTPUT}" "MYSQL_ROOT_PASSWORD is required"
assert_not_contains "${MISSING_ROOT_EVENTS}" "docker"
assert_not_contains "${MISSING_ROOT_EVENTS}" "go confirm="

RECOVERY_OUTPUT="${TEMP_DIR}/recovery.out"
RECOVERY_EVENTS="${TEMP_DIR}/recovery.events"
RECOVERY_STATE="${TEMP_DIR}/recovery.state"
: >"${RECOVERY_EVENTS}"
: >"${RECOVERY_STATE}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  VERIFY_SCENARIO="recovery" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-002 >"${RECOVERY_OUTPUT}" 2>&1
RECOVERY_STATUS=$?
set -e
[[ "${RECOVERY_STATUS}" -ne 0 ]] || fail "recovery without destructive confirmation unexpectedly succeeded"
assert_contains "${RECOVERY_OUTPUT}" "CONFIRM_BUILDER_MIGRATION_ROLLBACK=1"
assert_not_contains "${RECOVERY_EVENTS}" "go confirm="

: >"${RECOVERY_OUTPUT}"
: >"${RECOVERY_EVENTS}"
: >"${RECOVERY_STATE}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  VERIFY_SCENARIO="recovery_auth_foreign" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-latest >"${RECOVERY_OUTPUT}" 2>&1
RECOVERY_STATUS=$?
set -e
[[ "${RECOVERY_STATUS}" -ne 0 ]] || fail "recovery with authentication business rows unexpectedly succeeded"
assert_contains "${RECOVERY_OUTPUT}" "non-synthetic authentication or Builder rows"
assert_contains "${RECOVERY_EVENTS}" "phase=recovery_table_exists_yk_auth_identities"
assert_not_contains "${RECOVERY_EVENTS}" "down --to 001"

: >"${RECOVERY_OUTPUT}"
: >"${RECOVERY_EVENTS}"
printf '001\n' >"${RECOVERY_STATE}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  VERIFY_SCENARIO="recovery_clean_001" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-latest >"${RECOVERY_OUTPUT}" 2>&1
RECOVERY_STATUS=$?
set -e
[[ "${RECOVERY_STATUS}" -eq 0 ]] || fail "clean 001 recovery exited ${RECOVERY_STATUS}: $(cat "${RECOVERY_OUTPUT}")"
assert_sequence "${RECOVERY_EVENTS}" \
  "go confirm= run ./backend/cmd/migrate recovery-plan" \
  "phase=recovery_lower_ledger_count" \
  "go confirm= run ./backend/cmd/migrate verify --to 001" \
  "phase=recovery_001_ledger" \
  "phase=recovery_001_owned_tables" \
  "phase=recovery_001_owned_columns" \
  "phase=recovery_001_owned_indexes" \
  "phase=recovery_001_owned_checks" \
  "go confirm= run ./backend/cmd/migrate up --to 005" \
  "go confirm= run ./backend/cmd/migrate verify --to 005" \
  "go confirm= run ./backend/cmd/migrate status"
assert_no_recovery_mutation "${RECOVERY_EVENTS}"
assert_not_contains "${RECOVERY_EVENTS}" "down --to 001"

: >"${RECOVERY_OUTPUT}"
: >"${RECOVERY_EVENTS}"
: >"${RECOVERY_STATE}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  VERIFY_SCENARIO="recovery_mixed_boundary" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-latest >"${RECOVERY_OUTPUT}" 2>&1
RECOVERY_STATUS=$?
set -e
[[ "${RECOVERY_STATUS}" -ne 0 ]] || fail "mixed recovery boundary unexpectedly succeeded"
assert_contains "${RECOVERY_OUTPUT}" "mixed migration 001/003 boundary"
assert_contains "${RECOVERY_EVENTS}" "phase=recovery_lower_ledger_count"
assert_no_recovery_mutation "${RECOVERY_EVENTS}"
assert_not_contains "${RECOVERY_EVENTS}" "down --to 001"

: >"${RECOVERY_OUTPUT}"
: >"${RECOVERY_EVENTS}"
: >"${RECOVERY_STATE}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  VERIFY_SCENARIO="recovery_ledger_drift" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-latest >"${RECOVERY_OUTPUT}" 2>&1
RECOVERY_STATUS=$?
set -e
[[ "${RECOVERY_STATUS}" -ne 0 ]] || fail "recovery with ledger integrity drift unexpectedly succeeded"
assert_contains "${RECOVERY_OUTPUT}" "migration_checksum_mismatch"
assert_contains "${RECOVERY_EVENTS}" "migrate recovery-plan"
assert_no_recovery_mutation "${RECOVERY_EVENTS}"
assert_not_contains "${RECOVERY_EVENTS}" "down --to 001"

: >"${RECOVERY_OUTPUT}"
: >"${RECOVERY_EVENTS}"
: >"${RECOVERY_STATE}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  VERIFY_SCENARIO="recovery_last_unowned_005" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-latest >"${RECOVERY_OUTPUT}" 2>&1
RECOVERY_STATUS=$?
set -e
[[ "${RECOVERY_STATUS}" -ne 0 ]] || fail "recovery with the last 005 object foreign succeeded"
assert_contains "${RECOVERY_OUTPUT}" "migration_schema_mismatch"
assert_contains "${RECOVERY_EVENTS}" "migrate recovery-plan"
assert_no_recovery_mutation "${RECOVERY_EVENTS}"
assert_not_contains "${RECOVERY_EVENTS}" "down --to 001"

: >"${RECOVERY_OUTPUT}"
: >"${RECOVERY_EVENTS}"
: >"${RECOVERY_STATE}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  VERIFY_SCENARIO="recovery_auth_metadata" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-latest >"${RECOVERY_OUTPUT}" 2>&1
RECOVERY_STATUS=$?
set -e
[[ "${RECOVERY_STATUS}" -ne 0 ]] || fail "recovery with authentication metadata unexpectedly succeeded"
assert_contains "${RECOVERY_OUTPUT}" "authentication metadata"
assert_contains "${RECOVERY_EVENTS}" "phase=recovery_column_exists_yk_users_normalized_email"
assert_contains "${RECOVERY_EVENTS}" "phase=auth_metadata_rows_recovery"
assert_not_contains "${RECOVERY_EVENTS}" "down --to 001"

: >"${RECOVERY_OUTPUT}"
: >"${RECOVERY_EVENTS}"
: >"${RECOVERY_STATE}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  VERIFY_SCENARIO="recovery_last_unowned_004" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-latest >"${RECOVERY_OUTPUT}" 2>&1
RECOVERY_STATUS=$?
set -e
[[ "${RECOVERY_STATUS}" -ne 0 ]] || fail "recovery with the last 004 object foreign succeeded"
assert_contains "${RECOVERY_OUTPUT}" "migration_schema_mismatch"
assert_contains "${RECOVERY_EVENTS}" "migrate recovery-plan"
assert_no_recovery_mutation "${RECOVERY_EVENTS}"
assert_not_contains "${RECOVERY_EVENTS}" "down --to 001"

: >"${RECOVERY_OUTPUT}"
: >"${RECOVERY_EVENTS}"
: >"${RECOVERY_STATE}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  VERIFY_SCENARIO="recovery" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-002 >"${RECOVERY_OUTPUT}" 2>&1
RECOVERY_STATUS=$?
set -e
[[ "${RECOVERY_STATUS}" -eq 0 ]] || fail "recovery mode exited ${RECOVERY_STATUS}: $(cat "${RECOVERY_OUTPUT}")"
assert_contains "${RECOVERY_OUTPUT}" "host=127.0.0.1:3307 database=contract_builder"
assert_not_contains "${RECOVERY_OUTPUT}" "contract-secret"
assert_sequence "${RECOVERY_EVENTS}" \
  "phase=writer_connections_recovery" \
  "phase=foreign_rows_recovery" \
  "go confirm= run ./backend/cmd/migrate recovery-plan" \
  "phase=recovery_005_ledger_before" \
  "phase=recovery_004_ledger_before" \
  "go confirm=012 run ./backend/cmd/migrate down --to 001" \
  "phase=recovery_ledger" \
  "go confirm= run ./backend/cmd/migrate up --to 005" \
  "go confirm= run ./backend/cmd/migrate verify --to 005" \
  "go confirm= run ./backend/cmd/migrate status"
for table in "${auth_tables[@]}"; do
  assert_contains "${RECOVERY_EVENTS}" "phase=recovery_table_exists_${table}"
done
assert_contains "${RECOVERY_EVENTS}" "phase=recovery_column_exists_yk_users_normalized_email"
assert_contains "${RECOVERY_EVENTS}" "version IN ('002','003','004','005')"
assert_not_contains "${RECOVERY_EVENTS}" "phase=synthetic_integration"
guarded_cleanup_order=(
  'DROP TABLE `yk_auth_brand_asset_references`'
  'DROP TABLE `yk_auth_brand_configs`'
  'DROP TABLE `yk_auth_challenges`'
  'DROP TABLE `yk_auth_identities`'
  'ALTER TABLE `yk_media_assets` DROP CHECK `chk_media_assets_auth_metadata`'
  'ALTER TABLE `yk_media_assets` DROP CHECK `chk_media_assets_safety_status`'
  'ALTER TABLE `yk_media_assets` DROP CHECK `chk_media_assets_derivative_pair`'
  'ALTER TABLE `yk_media_assets` DROP CHECK `chk_media_assets_auth_visibility`'
  'ALTER TABLE `yk_media_assets` DROP CHECK `chk_media_assets_auth_purpose`'
  'ALTER TABLE `yk_sessions` DROP CHECK `chk_auth_sessions_absolute_expiry`'
  'ALTER TABLE `yk_media_assets` DROP INDEX `idx_media_assets_derivative_parent`'
  'ALTER TABLE `yk_media_assets` DROP INDEX `idx_media_assets_auth_delivery`'
  'ALTER TABLE `yk_sessions` DROP INDEX `idx_auth_sessions_rotated_from`'
  'ALTER TABLE `yk_sessions` DROP INDEX `idx_auth_sessions_user_revoked`'
  'ALTER TABLE `yk_sessions` DROP INDEX `idx_auth_sessions_absolute_expiry`'
  'ALTER TABLE `yk_users` DROP INDEX `uq_users_normalized_phone`'
  'ALTER TABLE `yk_users` DROP INDEX `uq_users_normalized_email`'
  'ALTER TABLE `yk_media_assets` DROP COLUMN `metadata_sanitized_at`'
  'ALTER TABLE `yk_media_assets` DROP COLUMN `safety_scan_status`'
  'ALTER TABLE `yk_media_assets` DROP COLUMN `derivative_metadata_json`'
  'ALTER TABLE `yk_media_assets` DROP COLUMN `derivative_variant`'
  'ALTER TABLE `yk_media_assets` DROP COLUMN `derivative_of_asset_id`'
  'ALTER TABLE `yk_media_assets` DROP COLUMN `visibility`'
  'ALTER TABLE `yk_media_assets` DROP COLUMN `purpose`'
  'ALTER TABLE `yk_sessions` DROP COLUMN `device_id_hash`'
  'ALTER TABLE `yk_sessions` DROP COLUMN `user_agent_summary`'
  'ALTER TABLE `yk_sessions` DROP COLUMN `client_ip_hash`'
  'ALTER TABLE `yk_sessions` DROP COLUMN `revocation_reason`'
  'ALTER TABLE `yk_sessions` DROP COLUMN `revoked_at`'
  'ALTER TABLE `yk_sessions` DROP COLUMN `rotated_at`'
  'ALTER TABLE `yk_sessions` DROP COLUMN `rotated_from_session_id`'
  'ALTER TABLE `yk_sessions` DROP COLUMN `absolute_expires_at`'
  'ALTER TABLE `yk_sessions` DROP COLUMN `csrf_hash`'
  'ALTER TABLE `yk_users` DROP COLUMN `phone_verified_at`'
  'ALTER TABLE `yk_users` DROP COLUMN `email_verified_at`'
  'ALTER TABLE `yk_users` DROP COLUMN `password_changed_at`'
  'ALTER TABLE `yk_users` DROP COLUMN `password_hash_parameters_json`'
  'ALTER TABLE `yk_users` DROP COLUMN `password_hash_algorithm`'
  'ALTER TABLE `yk_users` DROP COLUMN `normalized_phone`'
  'ALTER TABLE `yk_users` DROP COLUMN `normalized_email`'
  'phase=recovery_005_post_tables'
  'phase=recovery_005_post_checks'
  'phase=recovery_005_post_indexes'
  'phase=recovery_005_post_columns'
  'phase=recovery_004_boundary_tables'
  'phase=recovery_004_boundary_columns'
  'phase=recovery_004_ledger'
  "DELETE FROM yk_schema_migrations WHERE version = '005'"
  'phase=recovery_005_ledger_after'
)
assert_sequence "${RECOVERY_EVENTS}" "${guarded_cleanup_order[@]}"

cp "${RECOVERY_EVENTS}" "${TEMP_DIR}/recover-002.events"
: >"${RECOVERY_OUTPUT}"
: >"${RECOVERY_EVENTS}"
: >"${RECOVERY_STATE}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  VERIFY_SCENARIO="recovery_unowned_005" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-latest >"${RECOVERY_OUTPUT}" 2>&1
RECOVERY_STATUS=$?
set -e
[[ "${RECOVERY_STATUS}" -ne 0 ]] || fail "recovery with an unexpected 005 table signature succeeded"
assert_contains "${RECOVERY_OUTPUT}" "migration_schema_mismatch"
assert_not_contains "${RECOVERY_EVENTS}" 'DROP TABLE `yk_auth_brand_asset_references`'
assert_not_contains "${RECOVERY_EVENTS}" "DELETE FROM yk_schema_migrations WHERE version = '005'"
assert_not_contains "${RECOVERY_EVENTS}" "down --to 001"

: >"${RECOVERY_OUTPUT}"
: >"${RECOVERY_EVENTS}"
: >"${RECOVERY_STATE}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  VERIFY_SCENARIO="recovery_partial_005" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-latest >"${RECOVERY_OUTPUT}" 2>&1
RECOVERY_STATUS=$?
set -e
[[ "${RECOVERY_STATUS}" -eq 0 ]] || fail "partially committed 005 recovery exited ${RECOVERY_STATUS}: $(cat "${RECOVERY_OUTPUT}")"
assert_contains "${SCRIPT}" "complete_interrupted_005_down()"
assert_contains "${RECOVERY_OUTPUT}" "Completing interrupted migration 005 rollback"
assert_not_contains "${RECOVERY_EVENTS}" 'ALTER TABLE `yk_media_assets` DROP'
assert_not_contains "${RECOVERY_EVENTS}" 'DROP COLUMN `device_id_hash`'
assert_not_contains "${RECOVERY_EVENTS}" 'DROP COLUMN `phone_verified_at`'
assert_sequence "${RECOVERY_EVENTS}" \
  "go confirm= run ./backend/cmd/migrate recovery-plan" \
  "phase=recovery_005_ledger_before" \
  "phase=recovery_004_ledger_before" \
  'ALTER TABLE `yk_sessions` DROP CHECK `chk_auth_sessions_absolute_expiry`' \
  'ALTER TABLE `yk_sessions` DROP INDEX `idx_auth_sessions_rotated_from`' \
  'ALTER TABLE `yk_sessions` DROP COLUMN `user_agent_summary`' \
  'ALTER TABLE `yk_users` DROP COLUMN `email_verified_at`' \
  "phase=recovery_005_post_tables" \
  "phase=recovery_005_post_checks" \
  "phase=recovery_005_post_indexes" \
  "phase=recovery_005_post_columns" \
  "phase=recovery_004_boundary_tables" \
  "phase=recovery_004_ledger" \
  "DELETE FROM yk_schema_migrations WHERE version = '005'" \
  "phase=recovery_005_ledger_after" \
  "go confirm=012 run ./backend/cmd/migrate down --to 001" \
  "go confirm= run ./backend/cmd/migrate up --to 005" \
  "go confirm= run ./backend/cmd/migrate verify --to 005"

run_case auth_metadata_race 1
[[ "${CASE_STATUS}" -ne 0 ]] || fail "authentication metadata race scenario unexpectedly succeeded"
assert_contains "${CASE_OUTPUT}" "authentication metadata"
assert_contains "${CASE_EVENTS}" "phase=auth_metadata_rows_final"
assert_not_contains "${CASE_EVENTS}" "down --to 001"

: >"${RECOVERY_OUTPUT}"
: >"${RECOVERY_EVENTS}"
: >"${RECOVERY_STATE}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  VERIFY_SCENARIO="recovery_unowned_004" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-latest >"${RECOVERY_OUTPUT}" 2>&1
RECOVERY_STATUS=$?
set -e
[[ "${RECOVERY_STATUS}" -ne 0 ]] || fail "recovery with an unexpected 004 column signature succeeded"
assert_contains "${RECOVERY_OUTPUT}" "migration_schema_mismatch"
assert_not_contains "${RECOVERY_EVENTS}" 'ALTER TABLE `yk_builder_template_versions` DROP COLUMN `template_package_version`'
assert_not_contains "${RECOVERY_EVENTS}" "DELETE FROM yk_schema_migrations WHERE version = '004'"
assert_not_contains "${RECOVERY_EVENTS}" "down --to 001"

: >"${RECOVERY_OUTPUT}"
: >"${RECOVERY_EVENTS}"
: >"${RECOVERY_STATE}"
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  VERIFY_SCENARIO="recovery_at_003" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-latest >"${RECOVERY_OUTPUT}" 2>&1
assert_not_contains "${RECOVERY_EVENTS}" "phase=recovery_004_column_state_"
assert_not_contains "${RECOVERY_EVENTS}" "DELETE FROM yk_schema_migrations WHERE version = '004'"
assert_sequence "${RECOVERY_EVENTS}" \
  "go confirm= run ./backend/cmd/migrate recovery-plan" \
  "phase=recovery_005_ledger_before" \
  "phase=recovery_004_ledger_before" \
  "phase=recovery_003_boundary_tables" \
  "phase=recovery_003_boundary_columns" \
  "phase=recovery_003_boundary_ledger_present" \
  "phase=recovery_003_boundary_higher_ledger_after" \
  "go confirm=012 run ./backend/cmd/migrate down --to 001" \
  "go confirm= run ./backend/cmd/migrate up --to 005" \
  "go confirm= run ./backend/cmd/migrate verify --to 005"

: >"${RECOVERY_OUTPUT}"
: >"${RECOVERY_EVENTS}"
: >"${RECOVERY_STATE}"
set +e
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  VERIFY_SCENARIO="recovery_partial_004" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-latest >"${RECOVERY_OUTPUT}" 2>&1
RECOVERY_STATUS=$?
set -e
[[ "${RECOVERY_STATUS}" -eq 0 ]] || fail "partially committed 004 recovery exited ${RECOVERY_STATUS}: $(cat "${RECOVERY_OUTPUT}")"
assert_contains "${SCRIPT}" "complete_interrupted_004_down()"
assert_contains "${SCRIPT}" "load_recovery_plan()"
assert_contains "${RECOVERY_OUTPUT}" "Completing interrupted migration 004 rollback"
assert_not_contains "${RECOVERY_EVENTS}" 'ALTER TABLE `yk_builder_template_versions` DROP COLUMN `template_package_version`'
assert_sequence "${RECOVERY_EVENTS}" \
  "go confirm= run ./backend/cmd/migrate recovery-plan" \
  "phase=recovery_005_ledger_before" \
  "phase=recovery_004_ledger_before" \
  "phase=recovery_005_post_columns" \
  'ALTER TABLE `yk_builder_templates` DROP COLUMN `template_package_version`' \
  'ALTER TABLE `yk_builder_documents` DROP COLUMN `template_package_version`' \
  "phase=recovery_004_post_columns" \
  "phase=recovery_003_boundary_tables" \
  "phase=recovery_003_boundary_columns" \
  "phase=recovery_003_boundary_ledger_present" \
  "phase=recovery_003_boundary_higher_ledger_before" \
  "DELETE FROM yk_schema_migrations WHERE version = '004'" \
  "phase=recovery_004_ledger_after" \
  "phase=recovery_003_boundary_higher_ledger_after" \
  "go confirm=012 run ./backend/cmd/migrate down --to 001" \
  "go confirm= run ./backend/cmd/migrate up --to 005" \
  "go confirm= run ./backend/cmd/migrate verify --to 005"

: >"${RECOVERY_OUTPUT}"
: >"${RECOVERY_EVENTS}"
: >"${RECOVERY_STATE}"
PATH="${FAKE_BIN}:${PATH}" \
  BUILDER_MIGRATION_ENV_FILE="${ENV_FILE}" \
  CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 \
  VERIFY_SCENARIO="recovery" \
  VERIFY_EVENT_LOG="${RECOVERY_EVENTS}" \
  VERIFY_STATE_FILE="${RECOVERY_STATE}" \
  bash "${SCRIPT}" --recover-latest >"${RECOVERY_OUTPUT}" 2>&1
cmp -s "${TEMP_DIR}/recover-002.events" "${RECOVERY_EVENTS}" || fail "--recover-002 and --recover-latest produced different recovery operations"

echo "开发脚本及 005 回滚、恢复模拟测试通过，开始核对迁移文档。"
for current_doc in "${ROOT_README}" "${BACKEND_README}" "${MIGRATION_RUNBOOK}"; do
  assert_contains "${current_doc}" "migrate up --to 012"
  assert_contains "${current_doc}" "migrate verify --to 012"
  assert_contains "${current_doc}" "yk_auth_identities"
done
echo "verify-builder-migration contract passed"
