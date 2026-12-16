-- 针对已有纸上图录示例表的增量升级；已有四行自动从修订 1 开始。
-- 只按唯一主键定位商品，修订号用于对同一行进行比较交换，无需另建索引。
ALTER TABLE print_products ADD COLUMN row_revision BIGINT UNSIGNED NOT NULL DEFAULT 1
    COMMENT '商品行修订；每次更新递增，用于检测价格和上架状态的并发修改';
-- 同一商品也可以从业务库其他入口更新。触发器统一以旧值加一，与平台显式递增兼容。
CREATE TRIGGER print_products_revision BEFORE UPDATE ON print_products FOR EACH ROW
    SET NEW.row_revision = OLD.row_revision + 1;
