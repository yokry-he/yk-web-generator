<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { NAlert, NButton, NCheckbox, NRadioButton, NRadioGroup, useMessage } from 'naive-ui'
import { IconImage } from '@arco-design/web-vue/es/icon'
import type { Project } from '../studio'
import type { Command, DesignDoc, DesignPage } from './model'
import { acceptedImages } from './mediaImage'
import { planSchema, type BlockSpec } from './creationPlan'
import CreationSource from './CreationSource.vue'
import PlanPreview from './PlanPreview.vue'
import { sampleReference, referenceLimits } from './referenceDesignImage'
import { buildReference, localReferenceBlocks, referenceBlocks, referenceRequest } from './referenceDesign'

const props = defineProps<{
  doc: DesignDoc
  page: DesignPage
  project: Project
  assets: Record<string, string>
  selection: string[]
  execute: (command: Command) => boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ close: []; busy: [active: boolean] }>()
const original = { doc: props.doc, page: props.page, project: props.project.id, selection: [...props.selection] }
const message = useMessage()
const picker = ref<HTMLInputElement>()
const source = ref<InstanceType<typeof CreationSource>>()
const sample = shallowRef<Awaited<ReturnType<typeof sampleReference>>>()
const reading = shallowRef<AbortController>()
const generating = ref(false)
const mode = ref<'offline' | 'ai'>('offline')
const proposal = shallowRef<BlockSpec[]>([])
const excluded = ref(new Set<number>())
const error = ref('')
const expired = ref(false)
const busy = computed(() => !!reading.value || generating.value)
watch(busy, (active) => emit('busy', active), { flush: 'sync' })
const stale = computed(() => props.disabled || props.doc !== original.doc || props.page !== original.page ||
  props.project.id !== original.project || props.selection.length !== original.selection.length ||
  props.selection.some((id, i) => id !== original.selection[i]))
const request = computed(() => sample.value ? referenceRequest(sample.value.layout) : '')
const rows = computed(() => {
  const bands = sample.value?.layout.bands
  if (!bands) return []
  const blocks = mode.value === 'offline' ? localReferenceBlocks(bands) : proposal.value
  return blocks.map((block, i) => ({ block, band: bands[Math.min(i, bands.length - 1)] }))
})
const selected = computed(() => rows.value.filter((_, i) => !excluded.value.has(i)))
const draft = computed<{ pages?: DesignPage[]; command?: Command; error?: string } | undefined>(() => {
  const image = sample.value
  if (!image || !selected.value.length || expired.value) return
  try {
    return buildReference(selected.value.map(({ block }) => block), selected.value.map(({ band }) => band),
      image.height / image.width, original.doc, original.page, original.selection)
  } catch (e) {
    return { error: (e as Error).message }
  }
})

function resetProposal() {
  error.value = ''
  proposal.value = []
  excluded.value.clear()
}
function thumbnail(element: unknown) {
  if (!(element instanceof HTMLElement) || !sample.value) return
  const canvas = sample.value.canvas
  if (canvas.parentNode === element) return
  canvas.className = 'reference-canvas'
  element.replaceChildren(canvas)
}
function clearImage() {
  reading.value?.abort()
  reading.value = undefined
  source.value?.cancel()
  generating.value = false
  if (sample.value) sample.value.canvas.width = sample.value.canvas.height = 0
  sample.value = undefined
  mode.value = 'offline'
  resetProposal()
}
function cancel() {
  expired.value = true
  clearImage()
}
watch(stale, (value) => { if (value) cancel() }, { immediate: true, flush: 'sync' })
onBeforeUnmount(cancel)
defineExpose({ cancel })

async function pick() {
  const input = picker.value
  const file = input?.files?.[0]
  if (!input || !file || expired.value || stale.value) return
  input.value = ''
  clearImage()
  const controller = new AbortController()
  reading.value = controller
  try {
    const result = await sampleReference(file, controller.signal)
    if (controller.signal.aborted || stale.value) {
      result.canvas.width = result.canvas.height = 0
      return
    }
    sample.value = result
  } catch (e) {
    if (!controller.signal.aborted)
      error.value = e instanceof Error && !(e instanceof DOMException) ? e.message : '图片读取失败，请重新选择'
  } finally {
    if (reading.value === controller) reading.value = undefined
  }
}
function review(raw: string) {
  if (mode.value !== 'ai' || expired.value || stale.value || !sample.value) return
  resetProposal()
  try {
    proposal.value = referenceBlocks(raw)
  } catch (e) {
    error.value = (e as Error).message
  }
}
function apply() {
  if (expired.value || stale.value || busy.value || !draft.value?.command) return
  const count = selected.value.length
  if (props.execute(draft.value.command)) {
    cancel()
    message.success('已添加 ' + count + ' 个可编辑区块')
    emit('close')
  } else error.value = '未能应用参考图，请检查设计状态后重试'
}
</script>

<template>
  <section class="reference-design" aria-label="参考图转设计">
    <div class="reference-line">
      <input ref="picker" type="file" hidden :accept="acceptedImages" @change="pick" />
      <NButton :disabled="expired" @click="picker?.click()">
        <template #icon><IconImage /></template>{{ sample || reading ? '更换参考图' : '选择参考图' }}
      </NButton>
      <span v-if="reading" role="status">正在本机采样…</span>
      <NButton v-if="reading" size="small" @click="clearImage">停止读取</NButton>
      <NButton v-else-if="sample" size="small" @click="clearImage">移除参考图</NButton>
    </div>
    <span class="reference-hint">静态 PNG、JPEG、WebP。{{ referenceLimits }}。原图仅在本机处理，不写入项目。</span>
    <NAlert v-if="expired" role="alert" type="warning" :show-icon="false">设计或选区已变化，请重新打开创作面板。</NAlert>
    <template v-if="sample">
      <div class="reference-summary">
        <div class="reference-thumb" :ref="thumbnail" role="img" aria-label="参考图缩略图" />
        <div class="reference-info">
          <strong role="status">{{ sample.width }} × {{ sample.height }} · {{ sample.layout.bands.length }} 个分区</strong>
          <span>{{ sample.layout.bands.map(band => band.columns.length + ' 列').join(' / ') }}</span>
          <div class="reference-colors" role="group" aria-label="参考色板">
            <span v-for="color in sample.layout.palette" :key="color" class="reference-swatch"
              role="img" :aria-label="color" :title="color" :style="{ background: color }" />
          </div>
        </div>
      </div>
      <NRadioGroup v-model:value="mode" size="small" aria-label="参考图方案" @update:value="resetProposal">
        <NRadioButton value="offline">本机识别</NRadioButton>
        <NRadioButton value="ai">AI 辅助</NRadioButton>
      </NRadioGroup>
      <span class="reference-hint">{{ mode === 'offline' ? '按留白和配色近似还原布局，文案为示例。' : '请求仅含配色和布局摘要，不含原图、文件名或项目内容。' }}</span>
      <CreationSource v-if="mode === 'ai'" ref="source" task-type="blocks" :request="request"
        :ready="!expired" :constraint="planSchema" @busy="generating = $event" @reset="resetProposal" @result="review" />
    </template>
    <NAlert v-if="error || draft?.error" type="warning" role="alert" :show-icon="false">{{ error || draft?.error }}</NAlert>
    <div v-if="rows.length" class="reference-blocks">
      <NCheckbox v-for="({ block }, i) in rows" :key="i" :checked="!excluded.has(i)"
        @update:checked="$event ? excluded.delete(i) : excluded.add(i)">{{ i + 1 }} · {{ block.title }}</NCheckbox>
    </div>
    <PlanPreview v-if="draft?.pages" :pages="draft.pages" :doc="doc" :assets="assets" />
    <div class="reference-line">
      <span v-if="rows.length">{{ selection.length === 1 ? '选区所在顶层之后' : '当前页末尾' }} · {{ selected.length }} 个区块</span>
      <div class="reference-actions">
        <NButton @click="cancel(); emit('close')">取消</NButton>
        <NButton type="primary" :disabled="expired || busy || !draft?.command" @click="apply">应用参考图</NButton>
      </div>
    </div>
  </section>
</template>

<style scoped>
.reference-design, .reference-info {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  color: var(--body);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.reference-line, .reference-actions, .reference-blocks, .reference-colors {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.reference-line { justify-content: space-between; }
.reference-actions { margin-inline-start: auto; }
.reference-hint { color: var(--muted); line-height: 1.6; }
.reference-summary {
  display: grid;
  grid-template-columns: minmax(60px, 30%) minmax(0, 1fr);
  align-items: center;
  gap: 12px;
}
.reference-info { gap: 6px; }
.reference-thumb {
  display: grid;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 6px;
  overflow: hidden;
}
.reference-thumb :deep(.reference-canvas) { max-width: 100%; max-height: 112px; object-fit: contain; }
.reference-swatch { width: 22px; height: 22px; flex: none; border-radius: 4px; border: 1px solid var(--line); }
</style>
