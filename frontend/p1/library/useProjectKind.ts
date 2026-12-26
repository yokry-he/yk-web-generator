import { useI18n } from 'vue-i18n'
import { kinds } from '../studio'

/** 本地化只作用于展示。旧项目和自定义类型使用原值，筛选及持久化不跟随语言切换。 */
export function useProjectKind() {
  const { t } = useI18n()
  return (kind: string) => {
    const index = kinds.indexOf(kind)
    return index === -1 ? kind : t('projectKinds.' + index)
  }
}
