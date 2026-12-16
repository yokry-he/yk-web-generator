-- 本文件仅用于新建的本机图录示例库；真实业务库由其所有者维护。
-- 使用稳定商品编号作为主键；不设置外键或级联，价格以人民币整数分保存。
CREATE TABLE print_products (
    id INT UNSIGNED NOT NULL PRIMARY KEY COMMENT '稳定的商品编号，录入时指定',
    title VARCHAR(100) NOT NULL COMMENT '商品卡名称，无默认值',
    price_cents INT UNSIGNED NOT NULL COMMENT '人民币价格，单位分，0 表示免费',
    cover MEDIUMTEXT NOT NULL COMMENT '已压缩的 JPEG data URI，由示例导入器校验',
    alt VARCHAR(200) NOT NULL COMMENT '图片的替代文字',
    listed TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '可见状态，0 为未上架、1 为上架',
    INDEX catalog_visible_order (listed, id),
    CONSTRAINT print_products_visibility CHECK (listed IN (0,1))
) COMMENT='本机纸上图录演示；索引支持已上架商品按编号排序';
