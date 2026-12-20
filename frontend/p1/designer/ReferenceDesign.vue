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
import ReferenceRegions from './ReferenceRegions.vue'
import { regionsFrom, type Region } from './referenceDesignRegions'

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
const file = shallowRef<File>()
const regions = shallowRef<Region[]>([])
const active = ref(0)
const restoring = ref(false)
const recognizing = ref(false)
const importing = ref(false)
const reading = shallowRef<AbortController>()
const generating = ref(false)
const mode = ref<'offline' | 'ai'>('offline')
const proposal = shallowRef<BlockSpec[]>([])
const excluded = ref(new Set<number>())
const error = ref('')
const expired = ref(false)
const busy = computed(() => !!reading.value || generating.value || recognizing.value)
watch(busy, (active) => emit('busy', active), { flush: 'sync' })
const stale = computed(() => props.disabled || props.doc !== original.doc || props.page !== original.page ||
  props.project.id !== original.project || props.selection.length !== original.selection.length ||
  props.selection.some((id, i) => id !== original.selection[i]))
// 摘要提案始终只读最初的本机采样，校对文案和视觉导入内容都不进入请求。
const request = computed(() => sample.value ? referenceRequest(sample.value.layout) : '')
const bands = computed(() => mode.value === 'offline' ? regions.value : sample.value?.layout.bands ?? [])
const overlay = computed(() => {
  const total = regions.value.reduce((n, row) => n + row.height, 0)
  const top = regions.value.slice(0, active.value).reduce((n, row) => n + row.height, 0)
  return { top: top / total * 100 + '%', height: regions.value[active.value].height / total * 100 + '%' }
})
function changeRegions(next: Region[], restore: boolean) {
  if (expired.value || stale.value || !sample.value || mode.value !== 'offline') return
  if (regions.value.length !== next.length) excluded.value.clear()
  regions.value = next
  restoring.value = restore
  error.value = ''
}
const rows = computed(() => {
  const local = mode.value === 'offline'
  const blocks = local ? localReferenceBlocks(bands.value) : proposal.value
  return blocks.map((block, i) => {
    const region = regions.value[i]
    if (local && restoring.value) block.title = '分区 ' + (i + 1)
    return { block, region, band: bands.value[Math.min(i, bands.value.length - 1)] }
  })
})
const selected = computed(() => rows.value.filter((_, i) => !excluded.value.has(i)))
const draft = computed<{ pages?: DesignPage[]; command?: Command; error?: string } | undefined>(() => {
  const image = sample.value
  if (!image || !selected.value.length || expired.value) return
  try {
    return buildReference(selected.value.map(({ block }) => block), selected.value.map(({ band }) => band),
      image.height / image.width, original.doc, original.page, original.selection,
      mode.value === 'offline' && restoring.value ? selected.value.map(({ region }) => region) : undefined)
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
  recognizing.value = false
  importing.value = false
  file.value = undefined
  active.value = 0
  regions.value = []
  restoring.value = false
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
  const chosen = input?.files?.[0]
  if (!input || !chosen || expired.value || stale.value) return
  input.value = ''
  clearImage()
  const controller = new AbortController()
  reading.value = controller
  try {
    const result = await sampleReference(chosen, controller.signal)
    if (controller.signal.aborted || stale.value) {
      result.canvas.width = result.canvas.height = 0
      return
    }
    file.value = chosen
    regions.value = regionsFrom(result.layout.bands)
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
  if (expired.value || stale.value || busy.value || importing.value || !draft.value?.command) return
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
        <div class="reference-thumb" :style="{ width: 'min(100%, ' + 112 * sample.width / sample.height + 'px)' }">
          <div :ref="thumbnail" role="img" aria-label="参考图缩略图" />
          <div v-if="mode === 'offline' && regions[active]" class="reference-area" :style="overlay" aria-hidden="true">
            <i v-for="(col, i) in regions[active].columns" :key="i" class="reference-area-col" :style="{ flex: col.width }" />
          </div>
        </div>
        <div class="reference-info">
          <strong role="status">{{ sample.width }} × {{ sample.height }} · {{ bands.length }} 个分区</strong>
          <span>{{ bands.map(band => band.columns.length + ' 列').join(' / ') }}</span>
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
      <ReferenceRegions v-if="mode === 'offline' && file" v-model:active="active" :file="file" :regions="regions"
        :restoring="restoring" :original="sample.layout.bands" @change="changeRegions"
        @busy="recognizing = $event" @importing="importing = $event" />
      <span v-else class="reference-hint">仅按原始配色和布局摘要生成示例内容，不发送图片、转录文字或导入结果。未接入远端视觉识别。</span>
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
        <NButton type="primary" :disabled="expired || busy || importing || !draft?.command" @click="apply">应用参考图</NButton>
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
  position: relative;
  justify-self: center;
  border: 1px solid var(--line);
  border-radius: 6px;
  overflow: hidden;
}
.reference-thumb :deep(.reference-canvas) { display: block; width: 100%; }
.reference-area { position: absolute; inset-inline: 0; display: flex; pointer-events: none; }
.reference-area-col { box-shadow: inset 0 0 0 2px var(--accent), inset 0 0 0 3px #fff; }
.reference-swatch { width: 22px; height: 22px; flex: none; border-radius: 4px; border: 1px solid var(--line); }
</style>
