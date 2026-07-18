ALTER TABLE yk_builder_documents ADD COLUMN template_package_version VARCHAR(64) NULL COMMENT '创建文档时精确锁定的模板包语义版本；personal-site 历史行回填 1.0.0，未知旧包保持 NULL 并由应用拒绝编辑。' AFTER template_package_id;

ALTER TABLE yk_builder_templates ADD COLUMN template_package_version VARCHAR(64) NULL COMMENT '模板目录精确锁定的模板包语义版本；同一模板的不可变版本必须保持一致，未知旧包保持 NULL。' AFTER template_package_id;

ALTER TABLE yk_builder_template_versions ADD COLUMN template_package_version VARCHAR(64) NULL COMMENT '不可变模板快照创建时使用的精确模板包语义版本；用于恢复时选择匹配运行时并拒绝错误解释。' AFTER template_id;

UPDATE yk_builder_documents SET template_package_version = '1.0.0' WHERE template_package_id = 'personal-site' AND template_package_version IS NULL;

UPDATE yk_builder_templates SET template_package_version = '1.0.0' WHERE template_package_id = 'personal-site' AND template_package_version IS NULL;

UPDATE yk_builder_template_versions v JOIN yk_builder_templates t ON t.id = v.template_id SET v.template_package_version = '1.0.0' WHERE t.template_package_id = 'personal-site' AND v.template_package_version IS NULL;
