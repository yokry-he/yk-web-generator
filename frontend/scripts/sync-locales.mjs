#!/usr/bin/env node
/**
 * Syncs locale JSON files with the migrated workspace domain dictionaries
 * (formerly the hardcoded localizedCopy / localizeExact tables in
 * src/features/workspace/useWorkspace.ts) and enforces identical key sets
 * across zh-CN, en, and ja.
 *
 * Usage: node scripts/sync-locales.mjs [--check]
 *   --check   only verify key-set equality, do not write
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LOCALES = ['zh-CN', 'en', 'ja']
const ADDITION_FILES = [
  'scripts/locale-additions.json',
  'scripts/locale-additions-backend-text.json',
  'scripts/locale-additions-ui.json',
]

/** Values that were left untranslated (identical to zh-CN) in ja. */
const JA_FIXES = {
  actions: '操作',
  background: '背景色',
  textColor: 'テキストカラー',
  'builder.save.saving': '保存中',
  'builder.save.action': '保存',
}

const checkOnly = process.argv.includes('--check')

function readJson(relativePath) {
  return JSON.parse(readFileSync(resolve(root, relativePath), 'utf8'))
}

const locales = Object.fromEntries(LOCALES.map((id) => [id, readJson(`src/i18n/locales/${id}.json`)]))
const additions = ADDITION_FILES.flatMap((file) => Object.entries(readJson(file)))

let overwritten = 0
let added = 0
for (const [key, translations] of additions) {
  for (const localeId of LOCALES) {
    const value = translations[localeId]
    if (typeof value !== 'string' || !value) {
      throw new Error(`Missing ${localeId} translation for ${key}`)
    }
    const table = locales[localeId]
    if (key in table) {
      if (table[key] !== value) overwritten += 1
    } else {
      added += 1
    }
    table[key] = value
  }
}

for (const [key, value] of Object.entries(JA_FIXES)) {
  locales.ja[key] = value
}

const [base, ...rest] = LOCALES
const baseKeys = new Set(Object.keys(locales[base]))
let drifted = false
for (const localeId of rest) {
  const keys = new Set(Object.keys(locales[localeId]))
  const missing = [...baseKeys].filter((key) => !keys.has(key))
  const extra = [...keys].filter((key) => !baseKeys.has(key))
  if (missing.length || extra.length) {
    drifted = true
    console.error(`[sync-locales] ${localeId} key drift: missing=${missing.length} extra=${extra.length}`)
    for (const key of missing.slice(0, 10)) console.error(`  missing: ${key}`)
    for (const key of extra.slice(0, 10)) console.error(`  extra: ${key}`)
  }
}

if (drifted) {
  process.exitCode = 1
} else {
  console.log(`[sync-locales] ${baseKeys.size} keys per locale; added ${added}, refreshed ${overwritten}`)
}

if (!checkOnly && !drifted) {
  for (const localeId of LOCALES) {
    const file = resolve(root, `src/i18n/locales/${localeId}.json`)
    writeFileSync(file, `${JSON.stringify(locales[localeId], null, 2)}\n`, 'utf8')
  }
  console.log('[sync-locales] locale files written')
}
