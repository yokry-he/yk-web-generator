<script setup lang="ts">
import { computed, defineAsyncComponent, inject, ref, useId, watch } from 'vue'
import { NButton, NInputNumber, NSlider, NTooltip } from 'naive-ui'
import { IconClose, IconExpand, IconLink, IconUndo } from '@arco-design/web-vue/es/icon'
import { vSliderLabel } from '../ui/sliderLabel'
import { clampNumber, ranges, replaceField } from './inspector'
import { replaceSpacing, spacingParts, type Spacing, type SpacingEdge } from './layout'
import type { NodeStyle } from './model'
import { layoutWorkspaceKey } from './layoutWorkspace'
import LayoutScrub from './LayoutScrub.vue'

const workspace = inject(layoutWorkspaceKey, null)
const LayoutVisual = defineAsyncComponent(() => import('./LayoutVisual.vue'))

const props = defineProps<{
  context?: string
  field: Spacing
  values: NodeStyle
  local?: NodeStyle
  inherited?: NodeStyle
}>()
const emit = defineEmits<{ change: [next: NodeStyle, continuous?: keyof NodeStyle] }>()
const id = useId()
const label = computed(() => (props.field === 'padding' ? '内边距' : '间距'))
const parts = computed(() => spacingParts[props.field])
const values = computed(() => parts.value.map(({ key }) => props.values[key] ?? props.values[props.field]))
const mixed = computed(() => values.value.some((value) => value !== values.value[0]))
// 切换编辑方式本身不改文档，混合值等用户输入后再统一。
const linkChoice = ref<boolean>()
const linked = computed(() => linkChoice.value ?? !mixed.value)
const linkedValue = computed(() => (mixed.value ? null : (values.value[0] ?? null)))
// 恢复源样式或撤销后若重新出现不同的分项，直接展示各自的值。
watch(mixed, (different) => {
  if (different) linkChoice.value = false
})
watch(
  () => props.context,
  () => {
    linkChoice.value = undefined
  },
)
const modeLabel = computed(() => (linked.value ? '独立设置' : '联动设置') + label.value)
// 联动需要同时覆盖继承的分项时，统一值也必须满足较窄的分项范围。
const inheritedParts = computed(() => parts.value.some(({ key }) => props.inherited?.[key] !== undefined))
const limit = computed(() => (inheritedParts.value ? parts.value[0].key : props.field))
const overridden = computed(
  () =>
    props.local?.[props.field] !== undefined || parts.value.some(({ key }) => props.local?.[key] !== undefined),
)
const resetLabel = computed(() => '恢复继承：' + label.value)
const partReset = (short: string) => (props.inherited ? '恢复继承：' : '清除') + short + label.value

// 旧简写可达 200 且可能有小数。输入框须能容纳原值，否则仅失焦就会写回截断值。
// 新输入仍由 update 按分项契约取整、限幅。
function inputBounds(key: Spacing | SpacingEdge, value: number | null | undefined) {
  return {
    min: 0,
    max: Math.max(ranges[key].max, value ?? 0),
    precision: value == null || Number.isInteger(value) ? 0 : undefined,
  }
}

function update(value: number | null, part?: SpacingEdge, drag = false) {
  if (value !== null && !Number.isFinite(value)) return
  const next = value === null ? undefined : clampNumber(part ?? limit.value, value)
  if (part) {
    if (next === props.local?.[part]) return
    linkChoice.value = false
    emit('change', replaceField(props.local, part, next), next === undefined || drag ? undefined : part)
    return
  }
  const result = replaceSpacing(props.local, props.inherited, props.field, next)
  if (result) emit('change', result, next === undefined ? undefined : props.field)
}
function reset(part?: SpacingEdge) {
  document.getElementById(part ? id + '-' + part : id)?.focus()
  if (!part) linkChoice.value = undefined
  update(null, part)
}
</script>

<template>
  <LayoutVisual
    v-if="field === 'gap' && workspace?.section()"
    :workspace="workspace"
    :values="props.values"
    :local="local"
    @change="emit('change', $event)"
  />
  <div
    v-if="field !== 'gap' || !props.values.freeLayout"
    :id="id"
    class="inspector-row layout-spacing"
    :class="{ 'layout-split': !linked }"
    role="group"
    tabindex="-1"
    :aria-labelledby="id + '-label'"
  >
    <div class="layout-heading" :class="{ 'layout-override': inherited && overridden }">
      <span :id="id + '-label'">{{ label }}</span>
      <NTooltip :delay="250">
        <template #trigger>
          <NButton
            size="tiny"
            circle
            native-focus-behavior
            :type="linked ? 'primary' : 'default'"
            :secondary="linked"
            :quaternary="!linked"
            :aria-label="label + '联动'"
            :aria-pressed="linked"
            @click="linkChoice = !linked"
          >
            <template #icon><IconLink v-if="linked" /><IconExpand v-else /></template>
          </NButton>
        </template>
        {{ modeLabel }}
      </NTooltip>
      <NTooltip v-if="inherited && overridden" :delay="250">
        <template #trigger>
          <NButton size="tiny" circle quaternary :aria-label="resetLabel" @click="reset()">
            <template #icon><IconUndo /></template>
          </NButton>
        </template>
        {{ resetLabel }}
      </NTooltip>
      <span v-if="!linked" class="layout-unit">独立 · px</span>
    </div>
    <div v-if="linked" class="layout-linked">
      <NSlider
        v-slider-label="id + '-label'"
        :value="linkedValue ?? 0"
        :max="ranges[limit].max"
        @update:value="update($event)"
      />
      <NInputNumber
        size="small"
        :placeholder="mixed ? '混合' : '自动'"
        :input-props="{ 'aria-label': label, inputmode: 'numeric' }"
        :value="linkedValue"
        v-bind="inputBounds(limit, linkedValue)"
        :show-button="false"
        :update-value-on-input="false"
        @update:value="update($event)"
      >
        <template #suffix><span class="layout-unit">px</span></template>
      </NInputNumber>
    </div>
    <div v-else class="layout-parts">
      <div v-for="({ key, short }, index) in parts" :key="key" class="layout-part">
        <LayoutScrub v-slot="{ value }" :short="short" :label="short + label"
          :value="values[index]" :max="ranges[key].max" :override="!!inherited && local?.[key] !== undefined"
          @commit="(next, drag) => update(next, key, drag)">
          <NInputNumber
            size="small"
            placeholder="自动"
            :input-props="{ id: id + '-' + key, 'aria-label': short + label, inputmode: 'numeric' }"
            :value="value ?? null"
            v-bind="inputBounds(key, values[index])"
            :show-button="false"
            :update-value-on-input="false"
            @update:value="update($event, key)"
          />
        </LayoutScrub>
        <NTooltip v-if="local?.[key] !== undefined" :delay="250">
          <template #trigger>
            <NButton size="tiny" circle quaternary :aria-label="partReset(short)" @click="reset(key)">
              <template #icon><IconUndo v-if="inherited" /><IconClose v-else /></template>
            </NButton>
          </template>
          {{ partReset(short) }}
        </NTooltip>
      </div>
    </div>
  </div>
</template>

<style scoped>
.layout-spacing {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: 94px minmax(0, 1fr);
  gap: 6px;
  align-items: center;
}
.layout-heading {
  display: flex;
  align-items: center;
  gap: 3px;
  white-space: nowrap;
}
.layout-unit {
  color: var(--muted);
  font-size: 12px;
}
.layout-heading .layout-unit {
  margin-left: auto;
}
.layout-override {
  color: var(--accent);
}
.layout-linked,
.layout-part {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(0, 1fr) 92px;
  gap: 12px;
}
.layout-parts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 112px), 1fr));
  gap: 6px 8px;
}
.layout-part {
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 2px;
}
.layout-split {
  grid-template-columns: minmax(0, 1fr);
}
@container (max-width: 271px) {
  .layout-spacing {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
