import { createI18n } from 'vue-i18n'
import en from './i18n/locales/en.json'
import ja from './i18n/locales/ja.json'
import zhCN from './i18n/locales/zh-CN.json'

export type LanguageId = 'zh-CN' | 'en' | 'ja'
export const LANGUAGE_STORAGE_KEY = 'yk-generator-language'

export const languages: Array<{
  id: LanguageId
  label: string
  shortLabel: string
  nativeName: string
  htmlLang: string
}> = [
  { id: 'zh-CN', label: 'Chinese', shortLabel: '中', nativeName: '简体中文', htmlLang: 'zh-CN' },
  { id: 'en', label: 'English', shortLabel: 'EN', nativeName: 'English', htmlLang: 'en-US' },
  { id: 'ja', label: 'Japanese', shortLabel: '日', nativeName: '日本語', htmlLang: 'ja-JP' },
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

export function isLanguageId(value: unknown): value is LanguageId {
  return languages.some((language) => language.id === value)
}

export function readLanguagePreference(storage?: Pick<Storage, 'getItem'>): LanguageId {
  try {
    const stored = (storage ?? globalThis.localStorage)?.getItem(LANGUAGE_STORAGE_KEY)
    return isLanguageId(stored) ? stored : 'zh-CN'
  } catch {
    return 'zh-CN'
  }
}

export function setI18nLanguage(languageId: LanguageId, options: { persist?: boolean; storage?: Pick<Storage, 'setItem'>; document?: Document } = {}) {
  if (!isLanguageId(languageId)) languageId = 'zh-CN'
  ;(i18n.global.locale as unknown as { value: LanguageId }).value = languageId
  const htmlLang = languages.find((language) => language.id === languageId)?.htmlLang ?? 'zh-CN'
  try { (options.document ?? globalThis.document)?.documentElement.setAttribute('lang', htmlLang) } catch { /* non-browser runtime */ }
  if (options.persist) {
    try { (options.storage ?? globalThis.localStorage)?.setItem(LANGUAGE_STORAGE_KEY, languageId) } catch { /* storage may be unavailable */ }
  }
}

export function bootstrapI18nLanguage(storage?: Storage, document?: Document): LanguageId {
  const language = readLanguagePreference(storage)
  setI18nLanguage(language, { persist: true, storage, document: document ?? globalThis.document })
  return language
}

export function formatMessage(template: string, values?: Record<string, string>) {
  if (!values) return template

  return Object.entries(values).reduce((result, [key, value]) => {
    return result.replaceAll(`{${key}}`, value)
  }, template)
}
