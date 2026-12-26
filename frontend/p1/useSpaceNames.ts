import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { session, type Space } from './studio'
import zh from './zh.json'

// 历史记录将中文默认名和自定义名称存放在同一字段，仅显示时翻译保留的默认值。
export function useSpaceNames() {
  const { t } = useI18n()
  const name = (key: Space) => (session.value.names[key] === zh[key] ? t(key) : session.value.names[key])
  return computed(() => ({ demo: name('demo'), personal: name('personal') }))
}
