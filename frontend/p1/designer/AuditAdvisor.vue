<script setup lang="ts">
import { computed, ref } from 'vue'
import { NAlert, NButton, NCheckbox } from 'naive-ui'
import { IconLocation } from '@arco-design/web-vue/es/icon'
import CreationSource from './CreationSource.vue'
import { adviceRequest, readAdvice, type Advice, type AdviceTarget } from './auditAdvice'
import { issueTitles, type LayoutIssue } from './layoutAudit'

const props = defineProps<{
  summary: string
  targets: ReadonlyMap<string, AdviceTarget>
  picked: ReadonlySet<LayoutIssue>
}>()
const emit = defineEmits<{ locate: [key: string]; select: [issues: LayoutIssue[], checked: boolean] }>()
const request = computed(() => adviceRequest(props.summary))
const rows = ref<Advice[]>([])
const matches = computed(() => rows.value.map(row => ({ ...row, target: props.targets.get(row.key) })))
const fixes = computed(() => matches.value.flatMap(row => row.target?.fixes ?? []))
const selected = computed(() => fixes.value.filter(issue => props.picked.has(issue)).length)
const error = ref('')
function reset() {
  rows.value = []
  error.value = ''
}
function accept(raw: string) {
  reset()
  try {
    rows.value = readAdvice(raw, request.value.keys)
  } catch (e) {
    error.value = (e as Error).message
  }
}
</script>

<template>
  <CreationSource task-type="audit" :request="request.prompt" :constraint="request.constraint"
    :ready="!!request.keys.length" @reset="reset" @result="accept" />
  <NAlert v-if="error" role="alert" type="warning" :show-icon="false">{{ error }}</NAlert>
  <section v-if="rows.length" class="advisor" aria-label="审阅建议">
    <strong role="status">审阅建议 · {{ rows.length }} 项，未改动画布</strong>
    <div v-for="row in matches" :key="row.key" class="advisor-item">
      <div class="advisor-title">
        <NButton text type="primary" :aria-label="'定位建议 ' + row.key" @click="emit('locate', row.key)">
          <template #icon><IconLocation aria-hidden="true" /></template>{{ row.key }}
        </NButton>
        <strong>{{ row.target?.label }}</strong>
      </div>
      <span>{{ row.advice }}</span>
      <NCheckbox v-for="issue in row.target?.fixes" :key="issue.kind" :checked="picked.has(issue)"
        @update:checked="emit('select', [issue], $event)">
        <span class="advisor-context">建议修复：{{ row.key }}，</span>{{ issueTitles[issue.kind] }}
      </NCheckbox>
      <span v-if="!row.target?.fixes.length" class="advisor-note">仅定位 · 无可选样式修复</span>
    </div>
    <NButton v-if="fixes.length" type="primary" secondary size="small"
      :disabled="selected === fixes.length" @click="emit('select', fixes, true)">
      按建议选中 · {{ selected }} / {{ fixes.length }}
    </NButton>
  </section>
</template>

<style scoped>
.advisor, .advisor-item { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; font-size: 13px; color: var(--body); }
.advisor-item { padding-block: 8px; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
.advisor-title { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 8px; color: var(--ink); }
.advisor-note { color: var(--muted); }
.advisor-context { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
