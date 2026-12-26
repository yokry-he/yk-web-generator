<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { NAlert, NButton, NInput, NInputNumber, NPopconfirm, NSelect } from 'naive-ui'
import type { ReferenceBand } from './referenceDesignLayout'
import { detectReference, localDetector } from './referenceDesignOcr'
import { mergeRegion, readVision, regionsFrom, resizeRegion, splitRegion, transcribe, visionExample, type Region } from './referenceDesignRegions'
import ReferenceTypography from './ReferenceTypography.vue'
import ReferencePictures from './ReferencePictures.vue'

const props = defineProps<{ file: File; canvas: HTMLCanvasElement; original: ReferenceBand[]; regions: Region[]; restoring: boolean }>()
const active = defineModel<number>('active', { required: true })
const emit = defineEmits<{ change: [regions: Region[], restore: boolean]; busy: [active: boolean]; importing: [active: boolean] }>()
const current = computed(() => props.regions[active.value])
const cut = ref(1)
watch([active, () => current.value?.height], () => {
  cut.value = Math.max(1, Math.floor((current.value?.height ?? 0) / 2))
}, { immediate: true })
const options = computed(() => props.regions.map((region, i) => ({
  label: '分区 ' + (i + 1) + ' · ' + region.height + '%', value: i,
})))
const counts = Array.from({ length: 6 }, (_, i) => ({ label: (i + 1) + ' 列', value: i + 1 }))
const detector = localDetector()
const task = shallowRef<AbortController>()
const importing = ref(false)
const json = ref('')
const error = ref('')
const notice = ref('')
function update(regions: Region[], restore = props.restoring) {
  notice.value = ''
  error.value = ''
  emit('change', regions, restore)
}
function replace(region: Region, restore = props.restoring) {
  const next = props.regions.slice()
  next[active.value] = region
  update(next, restore)
}
function reset() {
  const regions = regionsFrom(props.original)
  update(regions, regions.some(region => region.columns.some(column => column.images?.length)))
  active.value = 0
}
function toggleImport(open: boolean) {
  json.value = ''
  error.value = ''
  notice.value = ''
  importing.value = open
  emit('importing', open)
}
function review() {
  try {
    const next = readVision(json.value, props.original)
    update(next, true)
    active.value = 0
    toggleImport(false)
    notice.value = '已导入 ' + next.length + ' 个分区，可继续校对'
  } catch (e) {
    error.value = (e as Error).message
  }
}
function stop() {
  if (!task.value) return
  task.value.abort()
  task.value = undefined
  emit('busy', false)
}
onBeforeUnmount(() => {
  stop()
  if (importing.value) emit('importing', false)
})
async function recognize() {
  if (!detector || task.value || importing.value) return
  const controller = new AbortController()
  task.value = controller
  emit('busy', true)
  notice.value = ''
  error.value = ''
  try {
    const next = await detectReference(props.file, detector, props.regions, controller.signal, props.canvas)
    if (controller.signal.aborted) return
    update(next, true)
    active.value = next.findIndex(({ texts }) => texts.some(Boolean))
    notice.value = '已按位置填入文字，请核对分区、列和阅读顺序'
  } catch (e) {
    if (!controller.signal.aborted)
      error.value = e instanceof Error && !(e instanceof DOMException) ? e.message : '本机识别失败，可手动转录'
  } finally {
    if (task.value === controller) stop()
  }
}
</script>

<template>
  <section class="region-editor" aria-label="文字与布局校对">
    <div class="region-tools">
      <strong>文字与布局</strong>
      <template v-if="task">
        <span role="status">本机识别中…</span>
        <NButton size="small" @click="stop">停止识别</NButton>
      </template>
      <template v-else-if="!importing">
        <NPopconfirm v-if="restoring && detector" @positive-click="recognize" positive-text="重新识别" negative-text="取消">
          <template #trigger><NButton size="small">识别文字</NButton></template>
          成功后将替换所有分区的转录文字和行样式。
        </NPopconfirm>
        <NButton v-else-if="detector" size="small" @click="recognize">识别文字</NButton>
        <NButton size="small" @click="toggleImport(true)">导入视觉结构</NButton>
      </template>
    </div>
    <template v-if="importing">
      <span>仅在本机解析视觉模型结果，不会发送图片。导入后替换当前校对草案。</span>
      <details>
        <summary class="region-example">JSON 格式示例</summary>
        <pre class="region-code">{{ visionExample }}</pre>
        <span>最多 8 个分区，每区 1 至 6 列。height、width 为可选的 1 至 100 整数权重，background 可填六位色值。</span>
        <span>padding、gap 为 0 至 18 的整数百分比。可选 lines 对应非空行，role 为 heading、text 或 button，color 为六位色值。按钮不含链接。</span>
        <span>列内纵向位置 justify 为 start、center 或 end。</span>
      </details>
      <NInput v-model:value="json" type="textarea" :autosize="{ minRows: 3, maxRows: 6 }"
        :input-props="{ 'aria-label': '视觉结构 JSON', spellcheck: false }" placeholder="粘贴视觉结构 JSON"
        @update:value="error = ''" />
      <div class="region-tools">
        <NButton size="small" @click="toggleImport(false)">放弃导入</NButton>
        <NButton size="small" secondary type="primary" :disabled="!json.trim()" @click="review">导入并预览</NButton>
      </div>
    </template>
    <template v-else-if="current">
      <span class="region-note">{{ detector ? '本机 OCR 可用' : '本机不支持 OCR，可手动转录' }}。原图与转录内容不发送给模型。</span>
      <span class="region-note">按留白和色块估算分栏，跨行、重叠或低对比区域可能误判。配图仅生成可替换的占位层，不提取原图。</span>
      <div class="region-selectors">
        <NSelect size="small" aria-label="校对分区" :options="options" :value="active" :disabled="!!task"
          @update:value="active = $event" />
        <NSelect size="small" aria-label="分区列数" :options="counts" :value="current.columns.length" :disabled="!!task"
          @update:value="replace(resizeRegion(current, $event))" />
      </div>
      <div class="region-tools">
        <template v-if="regions.length < 8 && current.height >= 2">
          <span>上区占全图 %</span>
          <NInputNumber class="region-cut" size="small" :min="1" :max="current.height - 1" :precision="0"
            :input-props="{ 'aria-label': '拆分后上区高度百分比' }" :value="cut" :disabled="!!task"
            :update-value-on-input="false" @update:value="cut = $event ?? cut" />
          <NButton size="small" :disabled="!!task" @click="update(splitRegion(regions, active, cut))">拆分区域</NButton>
        </template>
        <NButton size="tiny" :disabled="!!task || active === regions.length - 1"
          @click="update(mergeRegion(regions, active))">合并下区</NButton>
        <NPopconfirm positive-text="还原" negative-text="取消" @positive-click="reset">
          <template #trigger><NButton text size="small" :disabled="!!task">还原识别布局</NButton></template>
          将清除转录文字和分区校正。
        </NPopconfirm>
      </div>
      <span class="region-note">{{ restoring ? '每个非空行独立成层。拆分按比例分配图文，合并按列拼接。' : '当前使用示例文案。转录或调整配图后只保留校对内容。' }}</span>
      <template v-for="(text, i) in current.texts" :key="active + ':' + i">
        <ReferencePictures :region="current" :col="i" :disabled="!!task" @change="replace($event, true)" />
        <NInput type="textarea" :value="text"
          :disabled="!!task" :autosize="{ minRows: 2, maxRows: 5 }" :placeholder="'第 ' + (i + 1) + ' 列 · 转录文字'"
          :input-props="{ 'aria-label': '第 ' + (i + 1) + ' 列转录文字', spellcheck: false }"
          @update:value="replace(transcribe(current, i, $event), true)" />
        <ReferenceTypography :region="current" :col="i" :disabled="!!task" @change="replace($event, true)" />
      </template>
    </template>
    <span v-if="notice" role="status">{{ notice }}</span>
    <NAlert v-if="error" type="warning" role="alert" :show-icon="false">{{ error }}</NAlert>
  </section>
</template>

<style scoped>
.region-editor {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 9px;
  border-block: 1px solid var(--line);
  padding-block: 12px;
}
.region-tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.region-cut { max-width: 110px; }
.region-selectors { display: grid; grid-template-columns: minmax(0, 1fr) 88px; gap: 8px; }
.region-note { color: var(--muted); line-height: 1.5; }
.region-example { cursor: pointer; color: var(--accent); }
.region-code { white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; font-size: 12px; }
</style>
