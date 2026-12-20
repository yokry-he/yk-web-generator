<script setup lang="ts">
import { computed, ref, useId, type ObjectDirective } from 'vue'
import { NButton, NSelect, NTooltip, type SelectProps } from 'naive-ui'
import { IconClose, IconDown, IconRight, IconUndo } from '@arco-design/web-vue/es/icon'
import {
  activeAppearance, appearanceChoices, appearanceNumbers, corners, filterFields, gradientFields, maskFields, maxShadows, typography,
  validChoice, type AppearanceChoice, type AppearanceField, type AppearanceNumber as NumberField,
  type AppearancePanel, type LayerMergeKey,
} from './appearance'
import { gradientImage } from './appearanceStyle'
import { replaceField } from './inspector'
import type { NodeStyle, ShadowLayer } from './model'
import AppearanceNumber from './AppearanceNumber.vue'
import InspectorColor from './InspectorColor.vue'
import ShadowLayers from './ShadowLayers.vue'

const props = defineProps<{
  panel: AppearancePanel
  values: NodeStyle
  local?: NodeStyle
  inherited?: NodeStyle
  button: boolean
  context: string
}>()
const emit = defineEmits<{ change: [next: NodeStyle, continuous?: AppearanceField | LayerMergeKey] }>()
const id = useId()
const open = ref(false)
const opened = ref<AppearanceChoice>()
const panels = {
  corners: { title: '独立圆角', fields: corners },
  gradient: { title: '渐变细节', fields: gradientFields },
  blend: { title: '蒙版与混合', fields: maskFields },
  filters: { title: '图层滤镜', fields: filterFields },
  type: { title: '排版细节', fields: typography },
  shadows: { title: '多层阴影', fields: ['shadows'] },
} as const
const group = computed(() => panels[props.panel])
const count = computed(() => group.value.fields.filter((key) => props.values[key] !== undefined).length)
const overridden = computed(() => group.value.fields.some((key) => props.local?.[key] !== undefined))
const resetPrefix = computed(() => props.inherited ? '恢复继承：' : '清除')
const fields = computed(() => {
  const all: readonly AppearanceField[] = group.value.fields
  return all.filter((key) => key !== 'shadows' && activeAppearance(key, props.values))
})
const sample = computed(() => gradientImage(props.values, props.values.background ??
  (props.button || props.values.backgroundImage ? '#1d293d' : '#ffffff')))

function isNumber(key: AppearanceField): key is NumberField {
  return Object.hasOwn(appearanceNumbers, key)
}
function isChoice(key: AppearanceField): key is AppearanceChoice {
  return Object.hasOwn(appearanceChoices, key)
}
function label(key: AppearanceField) {
  if (isNumber(key)) return appearanceNumbers[key].label
  if (isChoice(key)) return appearanceChoices[key].label
  return '渐变中间色'
}
function numberValue(key: NumberField) {
  const radius = props.values.radius ?? (props.button ? 6 : 0)
  return props.values[key] ?? (props.panel === 'corners' ? radius : appearanceNumbers[key].initial)
}
function set<K extends AppearanceField>(key: K, value: NodeStyle[K], continuous = false) {
  if (props.local?.[key] === value) return
  emit('change', replaceField(props.local, key, value), continuous ? key : undefined)
}
function choose<K extends AppearanceChoice>(key: K, value: unknown) {
  if (validChoice(key, value)) set(key, value)
}
// 与变体面板一致：把名称与当前值标在实际接收键盘事件的焦点上。
function labelPicker(root: HTMLElement, { value }: { value: boolean }) {
  const target = root.querySelector('[tabindex="0"]')
  if (!target) return
  target.setAttribute('role', 'button')
  target.setAttribute('aria-haspopup', 'listbox')
  target.setAttribute('aria-expanded', String(value))
  target.setAttribute('aria-label', root.getAttribute('aria-label') + '：' + target.textContent)
}
const vPicker: ObjectDirective<HTMLElement, boolean> = { mounted: labelPicker, updated: labelPicker }
function selectProps(key: AppearanceChoice): SelectProps {
  const { label, initial, options } = appearanceChoices[key]
  const value = props.values[key] ?? initial
  return {
    value, options, size: 'small', virtualScroll: false,
    'onUpdate:show': (show) => { opened.value = show ? key : undefined },
    menuProps: { role: 'listbox', 'aria-label': label },
    nodeProps: (option) => ({ role: 'option', 'aria-selected': option.value === value }),
  }
}
function shadows(layers: ShadowLayer[], key?: LayerMergeKey) {
  // 桌面删除最后一层时移除字段；断点与实例用空数组显式关闭继承层。
  emit('change', replaceField(props.local, 'shadows', layers.length || props.inherited ? layers : undefined), key)
}
function reset(field?: AppearanceField) {
  if (field) {
    document.getElementById(id + '-' + field)?.focus()
    set(field, undefined)
    return
  }
  document.getElementById(id)?.focus()
  const next = { ...props.local }
  for (const key of group.value.fields) delete next[key]
  emit('change', next)
}
function disableMiddle() {
  document.getElementById(id + '-gradientMiddle')?.focus()
  set('gradientMiddle', '')
}
</script>

<template>
  <div class="appearance-section inspector-row">
    <div class="appearance-heading">
      <NButton
        :id="id"
        text
        native-focus-behavior
        class="appearance-toggle"
        :aria-expanded="open"
        :aria-label="group.title"
        :aria-controls="id + '-body'"
        @click="open = !open"
      >
        <component :is="open ? IconDown : IconRight" class="appearance-arrow" aria-hidden="true" />
        {{ group.title }}
      </NButton>
      <span v-if="panel === 'shadows'" class="appearance-status">{{ values.shadows?.length ?? 0 }} / {{ maxShadows }}</span>
      <span v-else-if="panel === 'gradient'" class="appearance-sample" :style="{ backgroundImage: sample }" />
      <span v-else-if="count" class="appearance-status">{{ count }} 项</span>
      <NTooltip v-if="overridden" :delay="250">
        <template #trigger>
          <NButton size="tiny" quaternary circle :aria-label="resetPrefix + group.title" @click="reset()">
            <template #icon><IconUndo v-if="inherited" /><IconClose v-else /></template>
          </NButton>
        </template>
        {{ resetPrefix + group.title }}
      </NTooltip>
    </div>
    <div v-show="open" :id="id + '-body'">
      <div v-if="open" :key="context" class="appearance-fields" :class="{ 'appearance-corners': panel === 'corners' }">
        <ShadowLayers v-if="panel === 'shadows'" :layers="values.shadows ?? []" @change="shadows" />
        <div
          v-for="field in fields"
          :id="id + '-' + field"
          :key="field"
          class="appearance-field"
          tabindex="-1"
          role="group"
          :aria-labelledby="id + '-label-' + field"
        >
          <div class="appearance-label" :class="{ 'appearance-local': inherited && local?.[field] !== undefined }">
            <span :id="id + '-label-' + field">{{ label(field) }}</span>
            <NTooltip v-if="local?.[field] !== undefined" :delay="250">
              <template #trigger>
                <NButton size="tiny" circle quaternary :aria-label="resetPrefix + label(field)" @click="reset(field)">
                  <template #icon><IconUndo v-if="inherited" /><IconClose v-else /></template>
                </NButton>
              </template>
              {{ resetPrefix + label(field) }}
            </NTooltip>
          </div>
          <AppearanceNumber
            v-if="isNumber(field)"
            :spec="appearanceNumbers[field]"
            :label="label(field)"
            :slider-label="panel === 'corners' ? undefined : id + '-label-' + field"
            :value="numberValue(field)"
            @change="set(field, $event, true)"
            @clear="set(field, undefined)"
          />
          <NSelect
            v-else-if="isChoice(field)"
            v-picker="opened === field"
            :aria-label="label(field)"
            v-bind="selectProps(field)"
            @update:value="choose(field, $event)"
          />
          <div v-else-if="field === 'gradientMiddle'" class="appearance-color">
            <InspectorColor
              label="渐变中间色"
              :value="values.gradientMiddle"
              placeholder="无中间色"
              @change="set('gradientMiddle', $event, true)"
            />
            <NTooltip v-if="inherited?.gradientMiddle && values.gradientMiddle" :delay="250">
              <template #trigger>
                <NButton size="tiny" quaternary circle aria-label="关闭中间色" @click="disableMiddle">
                  <template #icon><IconClose /></template>
                </NButton>
              </template>
              关闭中间色
            </NTooltip>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.appearance-section {
  min-width: 0;
  scroll-margin-block: 64px 12px;
}
.appearance-heading,
.appearance-label {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 24px;
}
.appearance-toggle {
  min-height: 28px;
  flex: 1;
  justify-content: flex-start;
  font-weight: 500;
  color: var(--ink);
}
.appearance-arrow {
  flex: none;
  width: 14px;
  height: 14px;
  margin-right: 6px;
  color: var(--muted);
}
.appearance-status {
  color: var(--muted);
  font-size: 12px;
}
.appearance-sample {
  width: 60px;
  height: 14px;
  border-radius: 4px;
  box-shadow: inset 0 0 0 1px var(--line);
}
.appearance-fields,
.appearance-field,
.appearance-color {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.appearance-fields {
  padding: 6px 0;
}
.appearance-field {
  grid-template-columns: 92px minmax(0, 1fr);
  gap: 4px;
  align-items: center;
  scroll-margin-block: 64px 12px;
}
.appearance-color {
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 2px;
  align-items: center;
}
.appearance-label {
  gap: 2px;
}
.appearance-local {
  color: var(--accent);
}
.appearance-corners {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.appearance-corners .appearance-field {
  grid-template-columns: minmax(0, 1fr);
}
.appearance-toggle:focus-visible,
.appearance-field:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
  border-radius: 4px;
}
@container (max-width: 271px) {
  .appearance-field {
    grid-template-columns: minmax(0, 1fr);
  }
}
@container (max-width: 240px) {
  .appearance-corners {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
