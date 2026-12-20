<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { NButton, NRadio, NRadioButton, NRadioGroup, NTooltip } from 'naive-ui'
import { IconClose, IconUndo } from '@arco-design/web-vue/es/icon'
import { buttonStates, statePaint, type ButtonColorField, type ButtonMode, type ButtonState } from './buttonStates'
import { deviceStyle, nodeStyle } from './canvasStyle'
import { radioTheme } from './controls'
import { normalizeColor, replaceField } from './inspector'
import InspectorColor from './InspectorColor.vue'
import { resolveInstance } from './instances'
import type { DesignNode, Device, NodePatch, NodeStyle } from './model'

const props = defineProps<{ node: DesignNode; source?: DesignNode; device: Device }>()
const emit = defineEmits<{ patch: [patch: NodePatch, mergeKey?: string] }>()
const id = useId()
const modes = [
  { value: 'normal', label: '普通' },
  { value: 'toggle', label: '点按切换' },
  { value: 'selected', label: '初始选中' },
  { value: 'disabled', label: '禁用' },
] satisfies { value: ButtonMode; label: string }[]

const root = computed(() => {
  const { node, source } = props
  if (node.kind === 'button') return node
  if (node.kind === 'instance' && source?.kind === 'button' && node.sourceId === source.id) {
    return resolveInstance(node, source)
  }
})
const target = computed(() => (props.device === 'desktop' ? 'style' : props.device))
const local = computed(() => props.node[target.value])
const inherits = computed(() => props.device !== 'desktop' || props.node.kind === 'instance')
const style = computed(() => (root.value ? deviceStyle(root.value, props.device) : {}))

// 试色是面板局部视图，既不切换作品模式，也不参与撤销。
const sample = ref<ButtonState>('hover')
const paint = computed(() => {
  if (!root.value) return
  const { color, backgroundColor, backgroundImage } = nodeStyle(root.value, style.value)
  return { color, backgroundColor, backgroundImage, ...statePaint(style.value, sample.value) }
})
type Field = 'buttonMode' | ButtonColorField
function row(field: Field, label: string, name = label) {
  const action = inherits.value ? '恢复继承：' : field === 'buttonMode' ? '恢复默认：' : '清除'
  const resetLabel = local.value?.[field] !== undefined ? action + name : ''
  return { field, label, name, resetLabel }
}
const rows = computed(() => {
  const state = buttonStates[sample.value]
  return [
    row('buttonMode', '按钮模式'),
    row(state.color, '文字色', state.label + '文字色'),
    row(state.background, '背景色', state.label + '背景色'),
  ]
})

// 只在当前端的稀疏覆盖上替换字段；展开后的源样式和变体不写回实例。
function update<K extends Field>(field: K, value: NodeStyle[K]) {
  if (!root.value || local.value?.[field] === value) return
  const key = field !== 'buttonMode' && value ? [props.node.id, target.value, field].join(':') : undefined
  emit('patch', { [target.value]: replaceField(local.value, field, value) }, key)
}
function changeMode(value: ButtonMode) {
  if (!modes.some((mode) => mode.value === value)) return
  update('buttonMode', value)
}
function changeColor(field: ButtonColorField, value: string) {
  const color = normalizeColor(value)
  if (color) update(field, color)
}
function reset(field: Field) {
  document.getElementById(id + '-' + field)?.focus()
  update(field, undefined)
}
</script>

<template>
  <section v-if="root" class="yk-button-states" aria-label="按钮状态">
    <template v-for="{ field, label, name, resetLabel } in rows" :key="field">
      <div
        :id="id + '-' + field"
        class="yk-states-row"
        :class="{ 'yk-states-mode': field === 'buttonMode' }"
        role="group"
        :aria-labelledby="id + '-label-' + field"
        tabindex="-1"
      >
        <div class="yk-states-label" :class="{ 'yk-states-local': resetLabel && inherits }">
          <span :id="id + '-label-' + field">{{ label }}</span>
          <NTooltip v-if="resetLabel" :delay="250">
            <template #trigger>
              <NButton size="tiny" circle quaternary :aria-label="resetLabel" @click="reset(field)">
                <template #icon>
                  <IconUndo v-if="inherits || field === 'buttonMode'" class="yk-states-icon" />
                  <IconClose v-else class="yk-states-icon" />
                </template>
              </NButton>
            </template>
            {{ resetLabel }}
          </NTooltip>
        </div>
        <NRadioGroup
          v-if="field === 'buttonMode'"
          class="yk-states-modes"
          :name="id + '-mode'"
          role="radiogroup"
          size="small"
          :aria-label="name"
          :value="style.buttonMode ?? 'normal'"
          @update:value="changeMode"
        >
          <NRadio v-for="mode in modes" :key="mode.value" class="yk-states-choice" :value="mode.value">
            {{ mode.label }}
          </NRadio>
        </NRadioGroup>
        <InspectorColor
          v-else
          :key="node.id + ':' + device + ':' + field"
          :label="name"
          :value="style[field]"
          placeholder="沿用常态"
          @change="changeColor(field, $event)"
        />
      </div>
      <template v-if="field === 'buttonMode'">
        <div class="yk-states-proof">
          <span :id="id + '-sample'">状态试色</span>
          <span class="yk-states-sample" :style="paint" :data-state="sample" aria-hidden="true">
            {{ root.text || '按钮' }}
          </span>
        </div>
        <NRadioGroup
          v-model:value="sample"
          class="yk-states-options"
          :name="id + '-sample'"
          role="radiogroup"
          :aria-labelledby="id + '-sample'"
          size="small"
          :theme-overrides="radioTheme"
        >
          <NRadioButton v-for="(state, key) in buttonStates" :key="key" class="yk-states-option" :value="key">
            {{ state.label }}
          </NRadioButton>
        </NRadioGroup>
      </template>
    </template>
  </section>
</template>

<style scoped src="./buttonStates.css"></style>
