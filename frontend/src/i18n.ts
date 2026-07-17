import { createI18n } from 'vue-i18n'
import en from './i18n/locales/en.json'
import ja from './i18n/locales/ja.json'
import zhCN from './i18n/locales/zh-CN.json'

export type LanguageId = 'zh-CN' | 'en' | 'ja'

export const languages: Array<{
  id: LanguageId
  label: string
  shortLabel: string
  nativeName: string
  htmlLang: string
}> = [
  { id: 'zh-CN', label: 'Chinese', shortLabel: '中', nativeName: '简体中文', htmlLang: 'zh-CN' },
  { id: 'en', label: 'English', shortLabel: 'EN', nativeName: 'English', htmlLang: 'en' },
  { id: 'ja', label: 'Japanese', shortLabel: '日', nativeName: '日本語', htmlLang: 'ja' },
]

export const messages = {
  'zh-CN': zhCN,
  en,
  ja,
} satisfies Record<LanguageId, Record<string, string>>

export type MessageKey = keyof typeof zhCN

export const i18n = createI18n<[typeof zhCN], LanguageId>({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  messages,
  missingWarn: false,
  fallbackWarn: false,
})

export function setI18nLanguage(languageId: LanguageId) {
  ;(i18n.global.locale as unknown as { value: LanguageId }).value = languageId
}

export function formatMessage(template: string, values?: Record<string, string>) {
  if (!values) return template

  return Object.entries(values).reduce((result, [key, value]) => {
    return result.replaceAll(`{${key}}`, value)
  }, template)
}
