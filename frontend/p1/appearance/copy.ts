import { useI18n } from 'vue-i18n'
import type zh from '../zh.json'

export type Label = keyof typeof zh.appearance

export function useAppearanceText() {
  const { t } = useI18n()
  return (key: Label) => t('appearance.' + key)
}
