DROP TABLE IF EXISTS theme_versions;
DROP TABLE IF EXISTS themes;

DELETE FROM yk_schema_migrations WHERE version = '006';
