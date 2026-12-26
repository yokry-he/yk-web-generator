<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { NButton, NInputNumber, NSelect, NSlider, NTooltip } from 'naive-ui'
import { IconDelete, IconPlus, IconUndo } from '@arco-design/web-vue/es/icon'
import { assetUrl } from './canvasStyle'
import { vSliderLabel } from '../ui/sliderLabel'
import { defaultPolygon, maxVertices, validShapePoints } from './shape'
import type { NodeStyle, ShapeStyle } from './model'
import ShapeSurface from './ShapeSurface.vue'

const props = defineProps<{
  image: boolean
  asset?: string
  assets: Record<string, string>
  values: NodeStyle
  local?: NodeStyle
  inherited?: NodeStyle
}>()
const emit = defineEmits<{ change: [next: NodeStyle, continuous?: keyof ShapeStyle] }>()
const id = useId()
const fitOptions = [
  { value: 'cover', label: '覆盖裁剪' }, { value: 'contain', label: '完整显示' }, { value: 'fill', label: '拉伸' },
]
const masks = [
  { value: 'none', label: '无' }, { value: 'circle', label: '圆形' }, { value: 'ellipse', label: '椭圆' },
  { value: 'rounded', label: '圆角矩形' }, { value: 'diamond', label: '菱形' }, { value: 'polygon', label: '多边形' },
]
const cropKeys = ['imageFit', 'imageZoom', 'imageFocusX', 'imageFocusY'] as const
const maskKeys = ['shapeMask', 'shapeRadius', 'shapePoints'] as const
const src = computed(() => assetUrl(props.assets, props.asset))
const polygon = computed(() => props.values.shapeMask === 'polygon')
const vertices = computed(() => props.values.shapePoints ?? [...defaultPolygon])
const focus = computed(() => [props.values.imageFocusX ?? 50, props.values.imageFocusY ?? 50])
const selected = ref(0)
const error = ref('')
watch([vertices, polygon], () => {
  selected.value = Math.min(selected.value, vertices.value.length / 2 - 1)
  error.value = ''
})
function update(delta: ShapeStyle, continuous?: keyof ShapeStyle) {
  error.value = ''
  if (delta.shapePoints && !validShapePoints(delta.shapePoints)) {
    error.value = '顶点不能重复或围成零面积'
    return
  }
  emit('change', { ...props.local, ...delta }, continuous)
}
function reset(keys: readonly (keyof ShapeStyle)[]) {
  const next = { ...props.local }
  for (const key of keys) delete next[key]
  document.getElementById(id)?.focus({ preventScroll: true })
  error.value = ''
  emit('change', next)
}
const resetLabel = (name: string) => (props.inherited ? '恢复继承：' : '重置') + name
function setNumber(field: 'imageZoom' | 'shapeRadius' | 'imageFocusX' | 'imageFocusY', n: number | null) {
  if (n === null || !Number.isFinite(n)) return
  const next = field === 'imageZoom' ? Math.min(400, Math.max(100, n)) : Math.min(field === 'shapeRadius' ? 50 : 100, Math.max(0, n))
  if (next !== props.values[field]) update({ [field]: next }, field)
}
function editVertex(axis: number, n: number | null) {
  if (n === null || !Number.isFinite(n)) return
  const next = [...vertices.value]
  next[selected.value * 2 + axis] = Math.round(Math.min(100, Math.max(0, n)))
  update({ shapePoints: next })
}
function changeCount(add: boolean) {
  const next = [...vertices.value]
  const at = selected.value * 2
  if (add) {
    if (next.length >= maxVertices * 2) return
    const end = (at + 2) % next.length
    next.splice(at + 2, 0, Math.round((next[at] + next[end]) / 2), Math.round((next[at + 1] + next[end + 1]) / 2))
  } else {
    if (next.length <= 6) return
    next.splice(at, 2)
  }
  update({ shapePoints: next })
  if (add && !error.value) selected.value++
}
</script>

<template>
  <div :id="id" class="inspector-row shape-controls" tabindex="-1">
    <template v-if="image">
      <div class="shape-row">
        <span>图片适配</span>
        <NSelect size="small" aria-label="图片适配" :options="fitOptions" :value="values.imageFit ?? 'cover'"
          @update:value="update({ imageFit: $event })" />
        <NTooltip v-if="cropKeys.some((k) => local?.[k] !== undefined)" :delay="250">
          <template #trigger>
            <NButton size="tiny" circle quaternary :aria-label="resetLabel('图片裁剪')" @click="reset(cropKeys)">
              <template #icon><IconUndo /></template>
            </NButton>
          </template>
          {{ resetLabel('图片裁剪') }}
        </NTooltip>
      </div>
      <div class="shape-scale">
        <span :id="id + '-zoom'">缩放</span>
        <NSlider v-slider-label="id + '-zoom'" :value="values.imageZoom ?? 100" :min="100" :max="400"
          @update:value="setNumber('imageZoom', $event)" />
        <NInputNumber size="small" :input-props="{ 'aria-label': '图片缩放' }" :show-button="false"
          :value="values.imageZoom ?? 100" :min="100" :max="400" :update-value-on-input="false"
          @update:value="setNumber('imageZoom', $event)">
          <template #suffix>%</template>
        </NInputNumber>
      </div>
      <div class="shape-pair">
        <NInputNumber v-for="(axis, i) in ['X', 'Y']" :key="axis" size="small" :show-button="false"
          :input-props="{ 'aria-label': '图片焦点 ' + axis }" :min="0" :max="100" :value="focus[i]"
          :update-value-on-input="false" @update:value="setNumber(i ? 'imageFocusY' : 'imageFocusX', $event)">
          <template #prefix>焦点 {{ axis }}</template>
          <template #suffix>%</template>
        </NInputNumber>
      </div>
    </template>
    <div class="shape-row">
      <span>形状蒙版</span>
      <NSelect size="small" aria-label="形状蒙版" :value="values.shapeMask ?? 'none'" :options="masks"
        @update:value="update({ shapeMask: $event })" />
      <NTooltip v-if="maskKeys.some((k) => local?.[k] !== undefined)" :delay="250">
        <template #trigger>
          <NButton size="tiny" circle quaternary :aria-label="resetLabel('形状蒙版')" @click="reset(maskKeys)">
            <template #icon><IconUndo /></template>
          </NButton>
        </template>
        {{ resetLabel('形状蒙版') }}
      </NTooltip>
    </div>
    <div v-if="values.shapeMask === 'rounded'" class="shape-scale">
      <span :id="id + '-round'">圆角</span>
      <NSlider v-slider-label="id + '-round'" :value="values.shapeRadius ?? 16" :max="50"
        @update:value="setNumber('shapeRadius', $event)" />
      <NInputNumber size="small" :input-props="{ 'aria-label': '蒙版圆角' }" :show-button="false"
        :value="values.shapeRadius ?? 16" :min="0" :max="50" :update-value-on-input="false"
        @update:value="setNumber('shapeRadius', $event)">
        <template #suffix>%</template>
      </NInputNumber>
    </div>
    <ShapeSurface v-if="polygon || (image && src)" :key="String(polygon)" :values="values" :src="src"
      :points="polygon ? vertices : focus" :polygon="polygon" :index="selected"
      @select="selected = $event" @change="update($event)" />
    <span v-if="image && !src" role="status">暂无可取景的图片</span>
    <template v-if="polygon">
      <div class="shape-actions">
        <NSelect size="small" aria-label="选中顶点" :value="selected"
          :options="Array.from({ length: vertices.length / 2 }, (_, i) => ({ value: i, label: '顶点 ' + (i + 1) }))"
          @update:value="selected = $event" />
        <NTooltip v-for="action in ['插入顶点', '删除顶点']" :key="action" :delay="250">
          <template #trigger>
            <NButton size="small" circle native-focus-behavior :aria-label="action"
              :disabled="action === '插入顶点' ? vertices.length >= maxVertices * 2 : vertices.length <= 6"
              @click="changeCount(action === '插入顶点')">
              <template #icon><IconPlus v-if="action === '插入顶点'" /><IconDelete v-else /></template>
            </NButton>
          </template>
          {{ action }}
        </NTooltip>
      </div>
      <div class="shape-pair">
        <NInputNumber v-for="(axis, i) in ['X', 'Y']" :key="axis" size="small" :show-button="false"
          :input-props="{ 'aria-label': '顶点 ' + axis }" :min="0" :max="100" :precision="0"
          :value="vertices[selected * 2 + i]" :update-value-on-input="false" @update:value="editVertex(i, $event)">
          <template #prefix>{{ axis }}</template>
          <template #suffix>%</template>
        </NInputNumber>
      </div>
      <span v-if="error" role="alert">{{ error }}</span>
    </template>
  </div>
</template>

<style scoped>
.shape-controls,
.shape-row,
.shape-scale,
.shape-actions,
.shape-pair {
  display: grid;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.shape-controls {
  grid-column: 1 / -1;
  grid-template-columns: minmax(0, 1fr);
}
.shape-row {
  grid-template-columns: auto minmax(0, 1fr) auto;
}
.shape-actions {
  grid-template-columns: minmax(0, 1fr) auto auto;
}
.shape-scale {
  grid-template-columns: auto minmax(0, 1fr) 78px;
  gap: 12px;
}
.shape-pair {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 125px), 1fr));
}
</style>
