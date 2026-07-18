ALTER TABLE yk_builder_template_versions DROP COLUMN template_package_version;

ALTER TABLE yk_builder_templates DROP COLUMN template_package_version;

ALTER TABLE yk_builder_documents DROP COLUMN template_package_version;

DELETE FROM yk_schema_migrations WHERE version = '004';
