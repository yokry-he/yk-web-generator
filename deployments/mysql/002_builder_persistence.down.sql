DROP TABLE IF EXISTS yk_builder_asset_references;
DROP TABLE IF EXISTS yk_media_assets;
DROP TABLE IF EXISTS yk_builder_template_versions;
DROP TABLE IF EXISTS yk_builder_templates;
DROP TABLE IF EXISTS yk_builder_versions;
DROP TABLE IF EXISTS yk_builder_command_receipts;
DROP TABLE IF EXISTS yk_builder_pages;
DROP TABLE IF EXISTS yk_builder_documents;

DELETE FROM yk_schema_migrations WHERE version = '002';
