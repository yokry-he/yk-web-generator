<script setup lang="ts">
import { inject, onBeforeUnmount, ref } from 'vue'
import { NButton, NTag } from 'naive-ui'
import { IconDown, IconUp, IconRefresh } from '@arco-design/web-vue/es/icon'
import { liveSite, request, VisitorError } from './visitor'
import type { FormConfig } from './model'

const props = defineProps<{ formId?: string; config: FormConfig; preview: boolean }>()
const live = inject(liveSite, null)
const labels = { pending: '待审核', received: '已收件', approved: '已通过', rejected: '未通过' }
const tones = { pending: 'warning', received: 'info', approved: 'success', rejected: 'error' } as const
interface Submission {
  id: string
  status: keyof typeof labels
  createdAt: string
  fields: { id: string; label: string; value: string }[]
}
const id = 'form-records-' + crypto.randomUUID()
const expanded = ref(false)
const rows = ref<Submission[]>([])
const loading = ref(false)
const failure = ref('')
let current: AbortController | undefined
onBeforeUnmount(() => current?.abort())

async function refresh() {
  if (!props.preview || !live || !props.formId) return
  current?.abort()
  const active = (current = new AbortController())
  loading.value = true
  failure.value = ''
  try {
    const result = await request<{ forms: Submission[] }>(
      'forms?formId=' + encodeURIComponent(props.formId),
      active.signal,
    )
    if (!active.signal.aborted) rows.value = result.forms
  } catch (error) {
    if (!active.signal.aborted) {
      rows.value = []
      failure.value = error instanceof VisitorError ? error.message : '暂时无法读取记录，请重试。'
    }
  } finally {
    if (!active.signal.aborted) loading.value = false
  }
}

function toggle() {
  if (!props.preview) return
  expanded.value = !expanded.value
  if (expanded.value) void refresh()
  else if (live) {
    current?.abort()
    loading.value = false
    rows.value = []
  }
}
function submitted(values: Record<string, string>) {
  if (live) {
    if (expanded.value) void refresh()
    return
  }
  rows.value.unshift({
    id: crypto.randomUUID(),
    status: props.config.records?.workflow === 'review' ? 'pending' : 'received',
    createdAt: new Date().toISOString(),
    fields: props.config.fields.map(({ id, label }) => ({ id, label, value: values[id] })),
  })
  rows.value = rows.value.slice(0, 20)
}
defineExpose({ submitted })
</script>

<template>
  <section class="form-records" aria-label="我的提交">
    <div class="records-toolbar">
      <NButton
        text
        type="primary"
        class="records-action"
        :aria-controls="id"
        :aria-expanded="expanded"
        @click="toggle"
      >
        <template #icon><IconUp v-if="expanded" /><IconDown v-else /></template>
        我的记录
      </NButton>
      <NButton v-if="expanded && live" quaternary :loading="loading" @click="refresh">
        <template #icon><IconRefresh /></template>刷新记录
      </NButton>
    </div>
    <div v-show="expanded" :id="id" :aria-busy="loading">
      <div class="records-caption">{{ config.records?.name }} · 本浏览器最近 20 条</div>
      <div v-if="failure" role="alert" class="records-error">{{ failure }}</div>
      <div v-else-if="!rows.length" role="status" class="records-message">
        {{ loading ? '正在读取记录…' : '暂无提交' }}
      </div>
      <article v-for="row in rows" :key="row.id" class="records-row">
        <div class="records-toolbar">
          <time :datetime="row.createdAt">{{ new Date(row.createdAt).toLocaleString('zh-CN') }}</time>
          <NTag :bordered="false" size="small" :type="tones[row.status]">{{ labels[row.status] }}</NTag>
        </div>
        <dl class="records-fields">
          <template v-for="field in row.fields" :key="field.id">
            <dt class="records-label">{{ field.label }}</dt>
            <dd class="records-value">{{ field.value || '未填写' }}</dd>
          </template>
        </dl>
        <div v-if="!live && row.status === 'pending'" class="records-simulate">
          <NButton secondary type="success" @click="row.status = 'approved'">模拟通过</NButton>
          <NButton secondary type="error" @click="row.status = 'rejected'">模拟拒绝</NButton>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.form-records,
.records-row {
  border-top: 1px solid #e1e6ee;
  padding-top: 12px;
}
.records-toolbar,
.records-simulate {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
}
.records-action {
  min-height: 36px;
  font-weight: 600;
}
.records-caption,
.records-label,
.records-message {
  color: #536177;
}
.records-caption {
  font-size: 13px;
  margin: 6px 0 12px;
}
.records-message,
.records-error {
  padding-block: 12px;
}
.records-error {
  color: #b12b34;
}
.records-fields {
  display: grid;
  grid-template-columns: minmax(0, 28%) minmax(0, 1fr);
  gap: 8px 16px;
  margin: 12px 0;
}
.records-value {
  white-space: pre-wrap;
  margin: 0;
}
.records-simulate {
  justify-content: flex-start;
  margin-bottom: 12px;
}
</style>
