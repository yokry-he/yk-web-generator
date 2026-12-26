<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { NInput, NAlert, NButton, NCheckbox, NSelect, useMessage } from 'naive-ui'
import { IconCopy, IconThunderbolt, IconEdit, IconSwap } from '@arco-design/web-vue/es/icon'
import { accountMode } from '../repository'
import { authSession } from '../../src/features/auth/session'
import { canWriteLocally } from './localWriting'
import {
  localProvider,
  remoteProvider,
  remoteModels,
  taskModels,
  ProposalError,
  type ProposalTask,
  type StudioModel,
  type Usage,
} from './aiProvider'
import { meterFor } from './generationMeter'
import { inspectContext, taskLabels } from './generationPreflight'
import { createHandoff, handoffLimit, handoffTooLong, readHandoff } from './handoff'

const props = defineProps<{
  taskType: ProposalTask
  request: string
  ready: boolean
  constraint?: object
  offline?: () => string
  offlineDisabled?: boolean
  initialMode?: string
}>()
const emit = defineEmits<{ reset: []; result: [value: string]; busy: [value: boolean] }>()
const owner = authSession.state.value.session?.user.id ?? ''
const message = useMessage()
const sources = computed(() => [
  ...(props.offline ? [{ name: 'rules', label: '快速草拟' }] : []),
  { name: 'local', label: '本机生成' },
  ...(accountMode ? [{ name: 'remote', label: 'DeepSeek' }] : []),
  { name: 'manual', label: '手动导入' },
])
const mode = ref(props.initialMode && (props.initialMode === 'dsh' || sources.value.some((s) => s.name === props.initialMode))
  ? props.initialMode : props.offline ? 'rules' : 'local')
const dsh = computed(() => mode.value === 'dsh')
const handoff = shallowRef<ReturnType<typeof createHandoff>>()
const requestText = computed(() => (dsh.value ? handoff.value?.prompt ?? '' : props.request))
const requestPreview = ref<HTMLElement>()
const reply = ref('')
const raw = ref('')
const imported = computed(() => (dsh.value ? reply.value : raw.value))
const error = ref('')
const notice = ref('')
const local = ref<boolean>()
const model = ref<StudioModel>()
const catalog = ref<Awaited<ReturnType<typeof remoteModels>>>()
// 版本仅用于展示。上游更新时按官方模型表同步文案，请求仍使用稳定的 API 名称。
const modelLabels: Record<StudioModel, string> = {
  'deepseek-flash': 'DeepSeek V4.1 Flash · 1214',
  'deepseek-v4-pro': 'DeepSeek V4 Pro · 0813',
}
const options = computed(() => catalog.value?.models.map((value) => ({ label: modelLabels[value], value })))
const checking = ref(false)
const consent = ref(false)
const pending = ref(false)
const length = ref(0)
const usage = ref<Usage>()
const remote = computed(() => mode.value === 'remote')
const meter = meterFor(owner)
const stats = meter.state
const requestModel = computed(() => catalog.value?.selectable ? model.value : undefined)
const context = computed(() => inspectContext(props.request, requestModel.value))
const limits = [
  { label: '不限', value: 0 },
  ...[5000, 20000, 50000, 100000].map(value => ({ label: value.toLocaleString('zh-CN') + ' tokens', value })),
]
const reserves = [0, 512, 1024, 2048, 4096, 8192].map(value => ({
  value, label: value ? value.toLocaleString('zh-CN') + ' tokens' : '不预留',
}))
const pause = computed(() => {
  if (stats.running) return pending.value ? '' : '本页另有请求正在生成，请等待完成。'
  if (stats.blocked) return '已达到本页暂停阈值，可调整阈值或切换至本机生成。'
  if (!props.ready) return ''
  if (context.value.issue) return context.value.issue
  return meter.exceeds(context.value.estimate)
    ? '预估输入与输出预留超过剩余预算，请精简请求或调整预算。' : ''
})
const canGenerate = computed(() => props.ready && (remote.value
  ? model.value && consent.value && !pause.value && !stats.running : local.value))
// 同一标签页的其他创作入口也可能更改预算或发起请求。
watch(() => [stats.limit, stats.reserve, stats.calls], () => { consent.value = false }, { flush: 'sync' })
let finish: ReturnType<typeof meter.begin>
let timeout: ReturnType<typeof setTimeout> | undefined
let task: AbortController | undefined
let probe: AbortController | undefined
let copyVersion = 0

function restoreModel() {
  const previous = taskModels(owner)[props.taskType]
  model.value = catalog.value?.models.find(value => value === previous) ?? catalog.value?.preferred
}
async function checkModel() {
  probe?.abort()
  error.value = ''
  const controller = (probe = new AbortController())
  checking.value = true
  catalog.value = undefined
  model.value = undefined
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const result = await remoteModels(owner, controller.signal)
    if (probe !== controller || !result) return
    catalog.value = result
    restoreModel()
  } catch (e) {
    if (probe === controller) error.value = e instanceof ProposalError ? e.message
      : controller.signal.aborted ? '检测超时，请重新检测' : '模型状态获取失败，请检查网络后重试'
  } finally {
    if (probe === controller) checking.value = false
    clearTimeout(timer)
  }
}
function chooseModel(value: StudioModel) {
  if (pending.value || value === model.value || !catalog.value?.models.includes(value)) return
  reset()
  model.value = value
  taskModels(owner)[props.taskType] = value
}
function cancel() {
  copyVersion++
  clearTimeout(timeout)
  finish?.('stopped')
  finish = undefined
  consent.value = false
  task?.abort()
  task = undefined
  pending.value = false
  emit('busy', false)
}
function stop() {
  cancel()
  notice.value = remote.value ? '已停止生成，已处理的部分仍可能计费。' : '已停止生成。'
}
function fail(reason: string) {
  finish?.('failed')
  error.value = remote.value ? reason + '。本次用量未知，未自动重试。' : reason
}
function reset() {
  cancel()
  notice.value = ''
  usage.value = undefined
  error.value = ''
  emit('reset')
}
function resetSource() {
  reset()
  reply.value = ''
  handoff.value = undefined
  // 只有新的有效请求才分配编号。输入回复、复制重试或校验失败不更换编号。
  if (!dsh.value || !props.ready) return
  try {
    handoff.value = createHandoff(props.request)
  } catch {
    error.value = '无法生成请求编号，请在安全环境中重试'
  }
}
watch(
  [() => props.taskType, () => props.request, () => props.ready],
  ([next], [previous]) => {
    const interrupted = pending.value
    raw.value = ''
    resetSource()
    if (remote.value && catalog.value && next !== previous) restoreModel()
    if (interrupted) notice.value = remote.value
      ? '请求已变更，已停止上次生成，已处理的部分仍可能计费。' : '请求已变更，已停止上次生成。'
  },
  { flush: 'sync' },
)
watch(
  mode,
  async (source, previous) => {
    if (previous !== undefined) {
      probe?.abort()
      probe = undefined
    }
    if (previous !== undefined || source === 'dsh') resetSource()
    if (source === 'remote') void checkModel()
    if (source === 'local' && local.value === undefined) local.value = await canWriteLocally()
  },
  { immediate: true },
)
function close() {
  probe?.abort()
  probe = undefined
  handoff.value = undefined
  reply.value = ''
  cancel()
}
onBeforeUnmount(close)
defineExpose({ cancel: close, mode })
function propose() {
  if (!props.offline || pending.value || props.offlineDisabled) return
  reset()
  try {
    emit('result', props.offline())
  } catch (e) {
    error.value = e instanceof Error ? e.message : '无法预览当前草案'
  }
}
async function generate() {
  if (!canGenerate.value || pending.value) return
  if (remote.value) {
    if (owner !== authSession.state.value.session?.user.id) {
      consent.value = false
      error.value = '登录状态已变更，请重新打开创作面板'
      return
    }
    if (!model.value) return
    finish = meter.begin({ task: props.taskType, model: model.value, estimate: context.value.estimate })
    if (!finish) return
    consent.value = false
  }
  emit('reset')
  error.value = ''
  notice.value = ''
  usage.value = undefined
  length.value = 0
  pending.value = true
  emit('busy', true)
  const controller = (task = new AbortController())
  timeout = setTimeout(() => {
    if (task !== controller) return
    fail('生成超时，请重试或手动导入提案')
    cancel()
  }, 60000)
  try {
    const provider = remote.value
      ? remoteProvider(owner, requestModel.value)
      : localProvider
    const result = await provider({
      prompt: props.request,
      signal: controller.signal,
      constraint: props.constraint,
      progress: (n) => {
        if (task === controller) length.value = n
      },
    })
    if (task !== controller) return
    finish?.('done', result.usage)
    usage.value = result.usage
    if (remote.value && !result.usage) notice.value = '已完成，服务未返回用量。'
    emit('result', result.json)
  } catch (e) {
    if (task !== controller) return
    fail(e instanceof ProposalError ? e.message : '生成失败，请重试或手动导入提案')
  } finally {
    if (task === controller) cancel()
  }
}
async function copyRequest() {
  if (!props.ready || !requestText.value) return
  const version = ++copyVersion
  error.value = ''
  try {
    await navigator.clipboard.writeText(requestText.value)
    if (version === copyVersion) message.success(dsh.value ? '已复制 DSH 请求' : '已复制完整请求')
  } catch {
    if (version !== copyVersion) return
    error.value = '无法访问剪贴板，请手动复制请求'
    const preview = requestPreview.value
    if (preview) {
      preview.closest('details')?.setAttribute('open', '')
      preview.focus()
      window.getSelection()?.selectAllChildren(preview)
    }
  }
}
function updateImport(value: string) {
  reset()
  if (!dsh.value) raw.value = value
  else if (value.length > handoffLimit) {
    // 不用 maxlength 截断，避免有效 JSON 后的多余内容被静默丢弃。
    reply.value = ''
    error.value = handoffTooLong
  } else reply.value = value
}
function reviewImport() {
  if (mode.value === 'manual') return emit('result', raw.value)
  if (!dsh.value || !props.ready || !handoff.value) return
  try {
    emit('result', readHandoff(reply.value, handoff.value.requestId))
  } catch (e) {
    error.value = e instanceof Error ? e.message : '无法读取 DSH 回复'
  }
}
</script>
<template>
  <div class="creation-source">
    <div class="creation-sources" role="group" aria-label="提案来源">
      <NButton
        v-for="source in sources"
        :key="source.name"
        class="creation-option"
        text
        size="small"
        :type="mode === source.name ? 'primary' : 'default'"
        :aria-pressed="mode === source.name"
        @click="mode = source.name"
        >{{ source.label }}</NButton
      >
      <NButton
        class="creation-handoff"
        type="primary"
        size="small"
        :secondary="!dsh"
        :aria-pressed="dsh"
        @click="mode = 'dsh'"
        ><template #icon><IconSwap /></template>DSH 交接</NButton
      >
    </div>
    <template v-if="mode === 'rules'">
      <slot name="rules" />
      <div class="creation-line">
        <span>本地规则匹配，不调用模型</span>
        <NButton size="small" :disabled="offlineDisabled" @click="propose">预览草案</NButton>
      </div>
    </template>
    <span v-else-if="mode === 'local'" role="status">{{
      local === undefined
        ? '检测本机模型…'
        : local
          ? '本机中文模型已就绪'
          : '本机中文模型不可用，可手动导入提案'
    }}</span>
    <template v-else-if="remote">
      <div v-if="model" class="creation-model">
        <strong>{{ taskLabels[taskType] }}</strong>
        <NSelect
          aria-label="DeepSeek 模型"
          :title="model"
          size="small"
          :value="model"
          :options="options"
          :disabled="pending || options?.length === 1"
          @update:value="chooseModel"
        />
      </div>
      <div v-else class="creation-line" role="status">
        <span>{{ checking ? '检查服务…' : '远端模型未配置或暂不可用' }}</span>
        <NButton v-if="!checking" text size="small" @click="checkModel">重新检测</NButton>
      </div>
      <details class="creation-usage">
        <summary class="creation-details">本页远端 · {{ stats.calls }} 次 · 已知 {{ stats.tokens }} tokens</summary>
        <div class="creation-model">
          <strong>暂停阈值</strong>
          <NSelect size="small" aria-label="本页远端累计用量暂停阈值" :options="limits" :disabled="stats.running"
            :value="stats.limit ?? 0" @update:value="stats.limit = $event || null" />
          <template v-if="stats.limit !== null">
            <strong>输出预留</strong>
            <NSelect v-model:value="stats.reserve" size="small" aria-label="单次输出预留" :options="reserves"
              :disabled="stats.running" />
          </template>
        </div>
        <div>累计输入 {{ stats.input }} · 输出 {{ stats.output }} tokens</div>
        <span>失败 {{ stats.failed }} · 停止 {{ stats.stopped }} · 用量未知 {{ stats.unknown }}</span>
        <div v-for="row in stats.breakdown" :key="row.task + row.model" class="usage-row">
          <strong>{{ taskLabels[row.task] }} · {{ modelLabels[row.model] }}</strong>
          <div>{{ row.calls }} 次 · 输入 {{ row.input }} · 输出 {{ row.output }} · 未知 {{ row.unknown }} 次</div>
        </div>
        <p class="creation-privacy">按正文粗估输入，不含系统提示。预留仅用于预检，不限制实际输出。停止或断流仍可能计费，实际用量可能超出阈值。刷新清零，以服务商账单为准。</p>
      </details>
    </template>
    <NButton v-else-if="mode === 'manual'" size="small" :disabled="!ready" @click="copyRequest"
      ><template #icon><IconCopy /></template>复制请求</NButton
    >
    <slot v-if="mode !== 'rules'" name="prompt" />
    <div v-if="remote && ready && model" class="creation-preflight">
      <div>正文 {{ context.bytes }} / 32768 字节 · 预估输入 {{ context.estimate }} tokens</div>
      <div v-if="stats.remaining !== null">预算剩余 {{ stats.remaining }} · 输出预留 {{ stats.reserve }} tokens</div>
      <div v-if="stats.remaining !== null && stats.unknown">尚未扣除 {{ stats.unknown }} 次未知用量</div>
    </div>
    <NAlert v-if="remote && pause" role="status" type="warning" :show-icon="false">{{ pause }}</NAlert>
    <p v-if="dsh" class="creation-privacy">
      {{ ready ? '请核对资料后再复制到 DSH。请求不会自动发送。' : '请先填写有效的创作要求。' }}
    </p>
    <details v-if="mode !== 'rules' && requestText" :key="mode" :open="remote || dsh">
      <summary class="creation-details">查看请求 · {{ requestText.length }} 字符</summary>
      <pre ref="requestPreview" class="creation-request" tabindex="0">{{ requestText }}</pre>
      <NButton v-if="dsh" class="creation-copy" size="small" type="primary" secondary @click="copyRequest"
        ><template #icon><IconCopy /></template>复制 DSH 请求</NButton
      >
    </details>
    <template v-if="mode === 'manual' || dsh">
      <NInput
        :key="mode"
        :value="imported"
        :disabled="dsh && !handoff"
        type="textarea"
        :input-props="{ 'aria-label': dsh ? 'DSH 回复 JSON' : '提案 JSON', spellcheck: false }"
        :autosize="{ minRows: 2, maxRows: 5 }"
        :placeholder="dsh ? '粘贴完整的 DSH 回复 JSON' : '粘贴提案 JSON'"
        @update:value="updateImport"
      />
      <NButton size="small" :disabled="!imported.trim() || (dsh && !handoff)" @click="reviewImport"
        ><template #icon><IconEdit /></template>审阅提案</NButton
      >
    </template>
    <template v-else-if="mode !== 'rules'">
      <NCheckbox v-if="remote && model" v-model:checked="consent" :disabled="pending || !props.ready || !!pause || stats.running"
        >同意将本次请求发送至 DeepSeek，可能产生费用</NCheckbox
      >
      <div class="creation-line">
        <span role="status">{{
          pending
            ? length
              ? '已接收 ' + length + ' 字符'
              : '正在生成…'
            : usage
              ? '输入 ' + usage.input + ' · 输出 ' + usage.output + ' tokens'
              : notice
        }}</span>
        <NButton v-if="pending" size="small" @click="stop">停止生成</NButton>
        <NButton v-else size="small" :disabled="!canGenerate" @click="generate"
          ><template #icon><IconThunderbolt /></template>{{ error ? '重新生成' : '生成提案' }}</NButton
        >
      </div>
    </template>
    <NAlert v-if="error" role="alert" type="warning" :show-icon="false">{{ error }}</NAlert>
  </div>
</template>
<style scoped>
.creation-usage, .creation-preflight { font-size: 12px; overflow-wrap: anywhere; }
.usage-row { border-top: 1px solid var(--line); margin-block: 6px; padding-top: 6px; }
.creation-usage[open] .creation-model { margin-block: 8px; }
.creation-source {
  display: grid;
  container-type: inline-size;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  color: var(--muted);
  font-size: 13px;
}
.creation-sources {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  border-bottom: 1px solid var(--line);
  padding-bottom: 6px;
}
.creation-option {
  min-height: 32px;
  flex: none;
}
.creation-option[aria-pressed='true'] {
  box-shadow: inset 0 -2px currentColor;
}
.creation-handoff {
  margin-inline-start: auto;
  flex: none;
}
@container (max-width: 380px) {
  .creation-handoff {
    flex-basis: 100%;
  }
}
.creation-privacy {
  margin: 0;
  line-height: 1.6;
}
.creation-copy {
  margin-top: 8px;
}
.creation-option:focus-visible,
.creation-details:focus-visible,
.creation-request:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.creation-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.creation-details {
  cursor: pointer;
}
.creation-model {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 12px;
}
@container (max-width: 330px) {
  .creation-model { grid-template-columns: minmax(0, 1fr); gap: 4px; }
}
.creation-request {
  color: var(--body);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 8px 0 0;
  padding: 8px;
  max-height: 150px;
  overflow: auto;
  user-select: text;
  background: color-mix(in srgb, var(--accent) 5%, transparent);
}
</style>
