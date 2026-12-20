<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NInput, NAlert, NButton, NCheckbox, NSelect, NTabs, NTabPane, useMessage } from 'naive-ui'
import { IconCopy, IconThunderbolt, IconEdit } from '@arco-design/web-vue/es/icon'
import { accountMode } from '../repository'
import { authSession } from '../../src/features/auth/session'
import { canWriteLocally } from './localWriting'
import {
  localProvider,
  remoteProvider,
  remoteModels,
  taskModels,
  ProposalError,
  type StudioModel,
  type Usage,
} from './aiProvider'
import type { CreationTask } from './creationPlan'

const props = defineProps<{
  taskType: CreationTask
  request: string
  ready: boolean
  constraint?: object
  offline?: () => string
  offlineDisabled?: boolean
}>()
const emit = defineEmits<{ reset: []; result: [value: string]; busy: [value: boolean] }>()
const owner = authSession.state.value.session?.user.id ?? ''
const message = useMessage()
const mode = ref(props.offline ? 'rules' : 'local')
const raw = ref('')
const error = ref('')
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
const canGenerate = computed(() => props.ready && (remote.value ? model.value && consent.value : local.value))
let task: AbortController | undefined
let probe: AbortController | undefined

onMounted(async () => {
  local.value = await canWriteLocally()
})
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
    const previous = taskModels(owner)[props.taskType]
    model.value = result.models.find((value) => value === previous) ?? result.preferred
  } catch (e) {
    if (probe === controller && e instanceof ProposalError) error.value = e.message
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
  task?.abort()
  task = undefined
  pending.value = false
  emit('busy', false)
}
function reset() {
  cancel()
  consent.value = false
  usage.value = undefined
  error.value = ''
  emit('reset')
}
watch(
  () => props.request,
  () => {
    raw.value = ''
    reset()
  },
  { flush: 'sync' },
)
watch(mode, () => {
  probe?.abort()
  probe = undefined
  reset()
  if (remote.value) void checkModel()
})
onBeforeUnmount(() => {
  probe?.abort()
  probe = undefined
  cancel()
})
defineExpose({ cancel })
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
  emit('reset')
  error.value = ''
  usage.value = undefined
  length.value = 0
  pending.value = true
  emit('busy', true)
  const controller = (task = new AbortController())
  const timer = setTimeout(() => {
    if (task !== controller) return
    cancel()
    error.value = '生成超时，请重试或手动导入提案'
  }, 60000)
  try {
    const provider = remote.value
      ? remoteProvider(owner, catalog.value?.selectable ? model.value : undefined)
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
    usage.value = result.usage
    emit('result', result.json)
  } catch (e) {
    if (task === controller)
      error.value = e instanceof ProposalError ? e.message : '生成失败，请重试或手动导入提案'
  } finally {
    clearTimeout(timer)
    if (task === controller) cancel()
  }
}
async function copyRequest() {
  try {
    await navigator.clipboard.writeText(props.request)
    message.success('已复制完整请求')
  } catch {
    error.value = '无法访问剪贴板，请手动复制请求'
  }
}
</script>
<template>
  <div class="creation-source">
    <NTabs
      type="line"
      size="small"
      v-model:value="mode"
      :tabs-padding="0"
      :theme-overrides="{ tabGapSmallLine: '12px', tabFontSizeSmall: '13px' }"
    >
      <NTabPane v-if="offline" name="rules" tab="快速草拟">
        <slot name="rules" />
        <div class="creation-line">
          <span>本地规则匹配，不调用模型</span>
          <NButton size="small" :disabled="offlineDisabled" @click="propose">预览草案</NButton>
        </div>
      </NTabPane>
      <NTabPane name="local" tab="本机生成">
        <span role="status">{{
          local === undefined
            ? '检测本机模型…'
            : local
              ? '本机中文模型已就绪'
              : '本机中文模型不可用，可手动导入提案'
        }}</span>
      </NTabPane>
      <NTabPane v-if="accountMode" name="remote" tab="DeepSeek">
        <div v-if="model" class="creation-model">
          <strong>模型</strong>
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
      </NTabPane>
      <NTabPane name="manual" tab="手动导入">
        <NButton size="small" :disabled="!props.ready" @click="copyRequest"
          ><template #icon><IconCopy /></template>复制请求</NButton
        >
      </NTabPane>
    </NTabs>
    <slot v-if="mode !== 'rules'" name="prompt" />
    <details v-if="mode !== 'rules'" :open="remote">
      <summary class="creation-details">查看请求 · {{ request.length }} 字符</summary>
      <pre class="creation-request">{{ request }}</pre>
    </details>
    <template v-if="mode === 'manual'">
      <NInput
        v-model:value="raw"
        type="textarea"
        :input-props="{ 'aria-label': '提案 JSON' }"
        :autosize="{ minRows: 2, maxRows: 5 }"
        placeholder="粘贴提案 JSON"
        @update:value="reset"
      />
      <NButton size="small" :disabled="!raw.trim()" @click="emit('result', raw)"
        ><template #icon><IconEdit /></template>审阅提案</NButton
      >
    </template>
    <template v-else-if="mode !== 'rules'">
      <NCheckbox v-if="remote && model" v-model:checked="consent" :disabled="pending || !props.ready"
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
              : ''
        }}</span>
        <NButton v-if="pending" size="small" @click="cancel">停止生成</NButton>
        <NButton v-else size="small" :disabled="!canGenerate" @click="generate"
          ><template #icon><IconThunderbolt /></template>{{ error ? '重新生成' : '生成提案' }}</NButton
        >
      </div>
    </template>
    <NAlert v-if="error" role="alert" type="warning" :show-icon="false">{{ error }}</NAlert>
  </div>
</template>
<style scoped>
.creation-source {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  color: var(--muted);
  font-size: 13px;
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
.creation-request {
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 8px 0 0;
  padding: 8px;
  max-height: 150px;
  overflow: auto;
  background: color-mix(in srgb, var(--accent) 5%, transparent);
}
</style>
