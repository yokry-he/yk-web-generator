<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { NButton, NSwitch, NTooltip } from 'naive-ui'
import { IconArrowDown, IconArrowUp, IconCopy, IconDelete, IconPlus } from '@arco-design/web-vue/es/icon'
import { maxShadows, shadowNumbers, validLayer, type LayerMergeKey } from './appearance'
import type { ShadowLayer } from './model'
import AppearanceNumber from './AppearanceNumber.vue'
import InspectorColor from './InspectorColor.vue'

const props = defineProps<{ layers: ShadowLayer[] }>()
const emit = defineEmits<{ change: [layers: ShadowLayer[], key?: LayerMergeKey] }>()
const id = useId()
const index = ref(0)
const selected = computed(() => props.layers[index.value])
watch(() => props.layers.length, (length) => {
  index.value = Math.min(index.value, Math.max(0, length - 1))
})

function commit(layers: ShadowLayer[], position: number) {
  index.value = Math.max(0, Math.min(position, layers.length - 1))
  emit('change', layers)
  nextTick(() => document.getElementById(id + (layers.length ? '-' + index.value : '-add'))?.focus())
}
function add(inset = false) {
  if (props.layers.length >= maxShadows) return
  const { x, y, blur, spread, opacity } = shadowNumbers
  commit([...props.layers, {
    x: x.initial, y: y.initial, blur: blur.initial, spread: spread.initial, opacity: opacity.initial,
    color: '#171e2d', inset,
  }], props.layers.length)
}
function duplicate() {
  if (!selected.value || props.layers.length >= maxShadows) return
  const layers = props.layers.slice()
  layers.splice(index.value + 1, 0, { ...selected.value })
  commit(layers, index.value + 1)
}
function move(offset: number) {
  const to = index.value + offset
  if (!selected.value || !props.layers[to]) return
  const layers = props.layers.slice()
  layers.splice(index.value, 1)
  layers.splice(to, 0, selected.value)
  commit(layers, to)
}
function remove() {
  commit(props.layers.filter((_, i) => i !== index.value), index.value)
}
function update<K extends keyof ShadowLayer>(key: K, value: ShadowLayer[K]) {
  if (!selected.value || selected.value[key] === value) return
  const layer = { ...selected.value, [key]: value }
  if (!validLayer(layer)) return
  const layers = props.layers.slice()
  layers[index.value] = layer
  emit('change', layers, key === 'inset' ? undefined : `shadows:${index.value}:${key}`)
}
</script>

<template>
  <div class="shadow-tools">
    <div v-if="layers.length" class="shadow-picker" role="group" aria-label="阴影图层">
      <NButton
        v-for="(layer, i) in layers"
        :id="id + '-' + i"
        :key="i"
        size="small"
        class="shadow-chip"
        :type="i === index ? 'primary' : 'default'"
        :secondary="i === index"
        :aria-label="'第 ' + (i + 1) + ' 层' + (layer.inset ? '内阴影' : '外阴影')"
        :aria-pressed="i === index"
        @click="index = i"
      >
        <span class="shadow-color" :style="{ backgroundColor: layer.color }" />{{ i + 1 }}
      </NButton>
    </div>
    <div class="shadow-add">
      <NButton :id="id + '-add'" size="small" dashed :disabled="layers.length >= maxShadows" aria-label="添加阴影" @click="add()">
        <template #icon><IconPlus /></template>外阴影
      </NButton>
      <NButton size="small" dashed :disabled="layers.length >= maxShadows" aria-label="添加内阴影" @click="add(true)">
        <template #icon><IconPlus /></template>内阴影
      </NButton>
    </div>
    <template v-if="selected">
      <div class="shadow-line">
        <span class="shadow-caption">第 {{ index + 1 }} 层</span>
        <NTooltip v-for="action in [
          { label: '上移阴影', icon: IconArrowUp, disabled: index === 0, run: () => move(-1) },
          { label: '下移阴影', icon: IconArrowDown, disabled: index === layers.length - 1, run: () => move(1) },
          { label: '复制阴影', icon: IconCopy, disabled: layers.length >= maxShadows, run: duplicate },
          { label: '删除阴影', icon: IconDelete, disabled: false, run: remove },
        ]" :key="action.label" :delay="250">
          <template #trigger>
            <NButton size="small" quaternary circle :disabled="action.disabled" :aria-label="action.label" @click="action.run">
              <template #icon><component :is="action.icon" /></template>
            </NButton>
          </template>
          {{ action.label }}
        </NTooltip>
      </div>
      <div class="shadow-fields">
        <div v-for="(spec, field) in shadowNumbers" :key="field" class="shadow-field">
          {{ spec.label }}
          <AppearanceNumber
            :spec="spec"
            :label="'阴影' + spec.label"
            :value="selected[field]"
            @change="update(field, $event)"
            @clear="update(field, spec.initial)"
          />
        </div>
        <div class="shadow-field">
          内阴影
          <NSwitch aria-label="内阴影" size="small" :value="selected.inset" @update:value="update('inset', $event)" />
        </div>
      </div>
      <div class="shadow-paint">
        阴影颜色
        <InspectorColor
          :key="index"
          label="阴影颜色"
          :value="selected.color"
          placeholder="颜色"
          @change="update('color', $event)"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
.shadow-tools,
.shadow-fields,
.shadow-field,
.shadow-paint {
  display: grid;
  gap: 8px;
  grid-template-columns: minmax(0, 1fr);
}
.shadow-add {
  display: grid;
  gap: 6px;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 96px), 1fr));
}
.shadow-fields {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 104px), 1fr));
}
.shadow-field {
  align-items: center;
  grid-template-rows: auto 28px;
  gap: 4px;
}
.shadow-picker,
.shadow-line {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.shadow-chip {
  flex: 1 0 44px;
  padding: 0 6px;
  scroll-margin-block: 90px 16px;
}
.shadow-color {
  width: 12px;
  height: 12px;
  flex: none;
  margin-right: 5px;
  border-radius: 3px;
  box-shadow: inset 0 0 0 1px var(--line);
}
.shadow-caption {
  margin-right: auto;
  color: var(--ink);
  font-weight: 600;
}
.shadow-paint {
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
}
</style>
