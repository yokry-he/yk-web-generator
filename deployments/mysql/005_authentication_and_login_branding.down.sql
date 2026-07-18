DROP TABLE IF EXISTS yk_auth_brand_asset_references;
DROP TABLE IF EXISTS yk_auth_brand_configs;
DROP TABLE IF EXISTS yk_auth_challenges;
DROP TABLE IF EXISTS yk_auth_identities;

ALTER TABLE yk_media_assets
  DROP CHECK chk_media_assets_auth_metadata,
  DROP CHECK chk_media_assets_safety_status,
  DROP CHECK chk_media_assets_derivative_pair,
  DROP CHECK chk_media_assets_auth_visibility,
  DROP CHECK chk_media_assets_auth_purpose,
  DROP INDEX idx_media_assets_derivative_parent,
  DROP INDEX idx_media_assets_auth_delivery,
  DROP COLUMN metadata_sanitized_at,
  DROP COLUMN safety_scan_status,
  DROP COLUMN derivative_metadata_json,
  DROP COLUMN derivative_variant,
  DROP COLUMN derivative_of_asset_id,
  DROP COLUMN visibility,
  DROP COLUMN purpose;

ALTER TABLE yk_sessions
  DROP CHECK chk_auth_sessions_absolute_expiry,
  DROP INDEX idx_auth_sessions_rotated_from,
  DROP INDEX idx_auth_sessions_user_revoked,
  DROP INDEX idx_auth_sessions_absolute_expiry,
  DROP COLUMN device_id_hash,
  DROP COLUMN user_agent_summary,
  DROP COLUMN client_ip_hash,
  DROP COLUMN revocation_reason,
  DROP COLUMN revoked_at,
  DROP COLUMN rotated_at,
  DROP COLUMN rotated_from_session_id,
  DROP COLUMN absolute_expires_at,
  DROP COLUMN csrf_hash;

ALTER TABLE yk_users
  DROP INDEX uq_users_normalized_phone,
  DROP INDEX uq_users_normalized_email,
  DROP COLUMN phone_verified_at,
  DROP COLUMN email_verified_at,
  DROP COLUMN password_changed_at,
  DROP COLUMN password_hash_parameters_json,
  DROP COLUMN password_hash_algorithm,
  DROP COLUMN normalized_phone,
  DROP COLUMN normalized_email;

DELETE FROM yk_schema_migrations WHERE version = '005';
