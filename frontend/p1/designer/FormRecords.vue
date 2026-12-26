<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref } from 'vue'
import { NButton, NTag } from 'naive-ui'
import { IconDown, IconUp, IconRefresh } from '@arco-design/web-vue/es/icon'
import { liveSite, request, VisitorError } from './visitor'
import type { FormConfig } from './model'
import { useSiteLocale } from './presentation'

const props = defineProps<{ formId?: string; config: FormConfig; preview: boolean }>()
const { locale, t } = useSiteLocale()
const live = inject(liveSite, null)
const labels = computed(() => ({
  pending: t('待审核', '待審核', 'Pending review'),
  received: t('已收件', '已收件', 'Received'),
  approved: t('已通过', '已通過', 'Approved'),
  rejected: t('未通过', '未通過', 'Rejected'),
}))
const tones = { pending: 'warning', received: 'info', approved: 'success', rejected: 'error' } as const
interface Submission {
  id: string
  status: keyof typeof tones
  createdAt: string
  fields: { id: string; label: string; value: string }[]
}
const id = 'form-records-' + crypto.randomUUID()
const expanded = ref(false)
const rows = ref<Submission[]>([])
const loading = ref(false)
const failure = ref('')
const failureText = computed(() => {
  const message = failure.value
  switch (message) {
    case '暂时无法读取记录，请重试。':
      return t(message, '暫時無法讀取紀錄，請重試。', 'Unable to load records. Please try again.')
    case '未找到对应记录或页面。':
      return t(message, '找不到對應的紀錄或頁面。', 'Record or page not found.')
    case '请求来源不允许。':
      return t(message, '不允許此請求來源。', 'This request origin is not allowed.')
    case '请求方法不允许。':
      return t(message, '不允許此請求方法。', 'This request method is not allowed.')
    default:
      return message
  }
})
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
  <section class="form-records" :aria-label="t('我的提交', '我的提交', 'My submissions')">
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
        {{ t('我的记录', '我的紀錄', 'My records') }}
      </NButton>
      <NButton v-if="expanded && live" quaternary :loading="loading" @click="refresh">
        <template #icon><IconRefresh /></template>{{ t('刷新记录', '重新整理紀錄', 'Refresh records') }}
      </NButton>
    </div>
    <div v-show="expanded" :id="id" :aria-busy="loading">
      <div class="records-caption">
        {{ config.records?.name }} · {{ t('本浏览器最近 20 条', '此瀏覽器最近 20 筆', 'Last 20 in this browser') }}
      </div>
      <div v-if="failure" role="alert" class="records-error">{{ failureText }}</div>
      <div v-else-if="!rows.length" role="status" class="records-message">
        {{ loading ? t('正在读取记录…', '正在讀取紀錄…', 'Loading records…') : t('暂无提交', '尚無提交', 'No submissions yet') }}
      </div>
      <article v-for="row in rows" :key="row.id" class="records-row">
        <div class="records-toolbar">
          <time :datetime="row.createdAt">{{ new Date(row.createdAt).toLocaleString(locale) }}</time>
          <NTag :bordered="false" size="small" :type="tones[row.status]">{{ labels[row.status] }}</NTag>
        </div>
        <dl class="records-fields">
          <template v-for="field in row.fields" :key="field.id">
            <dt class="records-label">{{ field.label }}</dt>
            <dd class="records-value">{{ field.value || t('未填写', '未填寫', 'Not provided') }}</dd>
          </template>
        </dl>
        <div v-if="!live && row.status === 'pending'" class="records-simulate">
          <NButton secondary type="success" @click="row.status = 'approved'">
            {{ t('模拟通过', '模擬通過', 'Simulate approval') }}
          </NButton>
          <NButton secondary type="error" @click="row.status = 'rejected'">
            {{ t('模拟拒绝', '模擬拒絕', 'Simulate rejection') }}
          </NButton>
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
