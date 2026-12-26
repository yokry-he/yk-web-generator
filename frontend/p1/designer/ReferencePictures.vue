<script setup lang="ts">
import { computed } from 'vue'
import { NButton, NInputNumber, NSelect } from 'naive-ui'
import { IconDelete, IconImage } from '@arco-design/web-vue/es/icon'
import type { ImageSlot } from './referenceDesignLayout'
import type { Region } from './referenceDesignRegions'
import { transcriptLines } from './referenceDesignType'

const props = defineProps<{ region: Region; col: number; disabled: boolean }>()
const emit = defineEmits<{ change: [region: Region] }>()
const images = computed(() => props.region.columns[props.col].images ?? [])
const prefix = computed(() => '第 ' + (props.col + 1) + ' 列')
const positions = computed(() => [
  { label: '列首', value: 0 },
  ...transcriptLines(props.region.texts[props.col]).slice(0, 16)
    .map((text, i) => ({ label: '第 ' + (i + 1) + ' 行后 · ' + text, value: i + 1 })),
])
function update(index: number, slot?: ImageSlot) {
  if (props.disabled) return
  const next = images.value.slice()
  if (slot) next.splice(index, 1, slot)
  else next.splice(index, 1)
  const columns = props.region.columns.slice()
  columns[props.col] = { ...columns[props.col], images: next.sort((a, b) => a.after - b.after) }
  emit('change', { ...props.region, columns })
}
</script>

<template>
  <div class="picture-head">
    <strong>{{ prefix }} · {{ images.length ? images.length + ' 张配图' : '文字' }}</strong>
    <NButton size="small" :aria-label="prefix + '添加配图'" :disabled="disabled || images.length >= 4"
      @click="update(images.length, { after: 0, height: 180 })">
      <template #icon><IconImage /></template>添加配图
    </NButton>
  </div>
  <div v-for="(image, i) in images" :key="i" class="picture-slot">
    <NSelect class="picture-position" size="small" :disabled="disabled" :aria-label="prefix + '配图 ' + (i + 1) + ' 位置'"
      :options="positions" :value="Math.min(image.after, positions.length - 1)"
      @update:value="update(i, { ...image, after: $event })" />
    <NInputNumber size="small" :value="image.height" :precision="0" :min="1" :max="800" :disabled="disabled"
      :input-props="{ 'aria-label': prefix + '配图 ' + (i + 1) + ' 高度' }" :update-value-on-input="false"
      @update:value="$event !== null && update(i, { ...image, height: $event })">
      <template #suffix>px</template>
    </NInputNumber>
    <NButton size="small" :disabled="disabled" :aria-label="prefix + '移除配图 ' + (i + 1)" title="移除配图"
      @click="update(i)"><template #icon><IconDelete /></template></NButton>
  </div>
</template>

<style scoped>
.picture-head { display: flex; gap: 6px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.picture-slot { display: grid; grid-template-columns: minmax(0, 1fr) 120px auto; gap: 6px; }
@media (max-width: 420px) {
  .picture-slot { grid-template-columns: minmax(0, 1fr) auto; }
  .picture-position { grid-column: 1 / -1; }
}
</style>
