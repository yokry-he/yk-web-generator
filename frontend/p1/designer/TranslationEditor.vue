<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NInput, NPagination, NRadioButton, NRadioGroup, NCheckbox } from 'naive-ui'
import { copyEntries, languageNames, type CopyEntry, type Presentation, type Translation } from './presentation'
import type { DesignPage } from './model'

const props = defineProps<{ value: Presentation; page: DesignPage }>()
const emit = defineEmits<{ change: [patch: Partial<Presentation>] }>()
const target = ref<Translation['locale']>(props.value.locale === 'zh-TW' ? 'zh-TW' : 'en')
const query = ref('')
const missingOnly = ref(false)
const index = ref(1)
const size = 6
const rows = computed(() => copyEntries(props.page))
const translated = computed(() => new Map(props.value.translations?.filter((r) => r.locale === target.value).map((r) => [r.id, r])))
const pending = (r: CopyEntry) => translated.value.get(r.id)?.source !== r.source
const missing = computed(() => rows.value.filter(pending).length)
// 缺译筛选为快照，保留正在编辑的输入框，避免键入首字后焦点丢失。
const subset = ref<Set<string>>()
watch([missingOnly, target, rows], () => {
  subset.value = missingOnly.value ? new Set(rows.value.filter(pending).map((r) => r.id)) : undefined
  index.value = 1
})
watch(query, () => { index.value = 1 })
watch(() => props.value.locale, (lang) => { if (lang !== 'zh-CN') target.value = lang })
const matches = computed(() => rows.value.filter((row) => (!subset.value || subset.value.has(row.id)) &&
  row.source.toLowerCase().includes(query.value.trim().toLowerCase())))
const visible = computed(() => matches.value.slice((index.value - 1) * size, index.value * size))
function edit(row: CopyEntry, text: string) {
  const translations = props.value.translations?.slice() ?? []
  const at = translations.findIndex((item) => row.id === item.id && target.value === item.locale)
  const entry = { id: row.id, source: row.source, locale: target.value, text }
  if (!text) {
    if (at !== -1) translations.splice(at, 1)
  } else if (at === -1) translations.push(entry)
  else translations[at] = entry
  emit('change', { translations: translations.length ? translations : undefined })
}
</script>

<template>
  <section class="copy-editor" aria-label="页面翻译">
    <div class="copy-line">
      <strong class="copy-title">页面翻译</strong>
      <NRadioGroup size="small" v-model:value="target" aria-label="编辑译文语言">
        <NRadioButton value="zh-TW">繁體中文</NRadioButton>
        <NRadioButton value="en">English</NRadioButton>
      </NRadioGroup>
    </div>
    <div class="copy-line">
      <span>{{ page.name }} · 已译 {{ rows.length - missing }} / {{ rows.length }}</span>
      <NCheckbox v-model:checked="missingOnly">仅看待译</NCheckbox>
    </div>
    <NInput v-model:value="query" size="small" clearable placeholder="搜索当前页原文" :input-props="{ 'aria-label': '搜索当前页原文' }" />
    <div class="copy-entry" v-for="item in visible" :key="item.id">
      <span class="copy-label">{{ item.kind }}
        <strong v-if="translated.has(item.id) && pending(item)" class="copy-old">原文已变更</strong>
      </span>
      <span class="copy-source">{{ item.source }}</span>
      <NInput type="textarea" :autosize="{ minRows: 1, maxRows: 5 }" :maxlength="4000"
        :value="translated.get(item.id)?.text ?? ''" :placeholder="languageNames[target] + '译文'"
        :input-props="{ 'aria-label': item.kind + '译文：' + item.source.slice(0, 42) }"
        @update:value="edit(item, $event)" />
    </div>
    <span v-if="!matches.length">{{ query ? '没有匹配的原文' : '本页已翻译完成' }}</span>
    <NPagination v-if="matches.length > size" size="small" v-model:page="index" :page-size="size" :item-count="matches.length" :page-slot="5" />
  </section>
</template>

<style scoped>
.copy-editor { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; font-size: 13px; }
.copy-line { display: flex; justify-content: space-between; align-items: center; gap: 6px; flex-wrap: wrap; overflow-wrap: anywhere; }
.copy-title { font-size: 15px; color: var(--ink); }
.copy-entry { display: grid; gap: 6px; padding-top: 10px; border-top: 1px solid var(--line); }
.copy-source { overflow-wrap: anywhere; max-height: 7em; overflow-y: auto; }
.copy-label { color: var(--muted); font-size: 12px; }
.copy-old { margin-left: 6px; color: var(--ink); }
</style>
