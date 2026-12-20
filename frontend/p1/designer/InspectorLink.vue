<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { NInput, NRadioButton, NRadioGroup, NSelect } from 'naive-ui'
import { IconEye, IconLink } from '@arco-design/web-vue/es/icon'
import type { DesignPage } from './model'
import { containerOptions, validHref } from './inspector'
import { radioTheme } from './controls'

const props = defineProps<{ href?: string; toggleTarget?: string; pages: DesignPage[]; page: DesignPage }>()
const emit = defineEmits<{ change: [href: string]; toggle: [id: string] }>()
const id = useId()
const containers = computed(() => containerOptions(props.page))
const picking = ref(false)
const toggling = computed(() => Boolean(props.toggleTarget) || (picking.value && containers.value.length > 0))
const options = computed(() => [
  { label: '无链接', value: '' },
  ...props.pages.map((page) => ({ label: page.name, value: '#' + page.id })),
  { label: '自定义链接', value: 'custom' },
])
const href = computed(() => (props.href === '#' ? '' : (props.href ?? '')))
const draft = ref(href.value)
const custom = ref(false)
const choice = computed(() =>
  !custom.value && options.value.some((option) => option.value === draft.value) ? draft.value : 'custom',
)
const invalid = computed(() => !validHref(draft.value))

// 切换模式时不改写原链接，只有选定本页容器后才写入动作。
function selectAction(action: string) {
  picking.value = action === 'toggle'
  if (!picking.value && props.toggleTarget) emit('toggle', '')
}
function selectTarget(target: string) {
  if (target !== props.toggleTarget && containers.value.some(({ value }) => value === target)) {
    emit('toggle', target)
  }
}
watch(
  () => props.toggleTarget,
  () => {
    picking.value = false
    draft.value = href.value
    custom.value = false
  },
)
// 旧文档的 # 显示为无链接，但编辑中的 # 可能是锚点的第一个字符。
watch(
  () => props.href,
  (value) => {
    if (value === draft.value) return
    picking.value = false
    draft.value = href.value
    custom.value = false
  },
)
function update(value: string, editing = true) {
  custom.value = editing
  draft.value = value
  if (!invalid.value && value !== (props.href ?? '')) emit('change', value)
}
function select(value: string) {
  if (value === 'custom') custom.value = true
  else update(value, false)
}
</script>

<template>
  <div class="inspector-link">
    <NRadioGroup
      :name="id"
      class="inspector-actions"
      role="radiogroup"
      aria-label="按钮动作"
      size="small"
      :value="toggling ? 'toggle' : 'link'"
      :theme-overrides="radioTheme"
      @update:value="selectAction"
    >
      <NRadioButton class="inspector-action" value="link">
        <IconLink class="inspector-action-icon" aria-hidden="true" />链接
      </NRadioButton>
      <NRadioButton class="inspector-action" value="toggle" :disabled="!containers.length">
        <IconEye class="inspector-action-icon" aria-hidden="true" />切换显隐
      </NRadioButton>
    </NRadioGroup>
    <NSelect
      v-if="toggling"
      size="small"
      aria-label="目标容器"
      placeholder="选择本页容器"
      :filterable="containers.length > 8"
      :input-props="{ 'aria-label': '搜索本页容器' }"
      :options="containers"
      :value="toggleTarget || null"
      @update:value="selectTarget"
    />
    <NSelect v-else size="small" aria-label="链接目标" :options="options" :value="choice" @update:value="select" />
    <span v-if="toggling && !toggleTarget && href" role="status" class="inspector-action-note">
      未选容器，仍使用原链接
    </span>
    <NInput
      v-if="!toggling && choice === 'custom'"
      size="small"
      placeholder="https://、/路径、#锚点或 mailto:"
      :value="draft"
      :status="invalid ? 'error' : undefined"
      :input-props="{ 'aria-label': '自定义链接', 'aria-invalid': invalid, spellcheck: false }"
      @update:value="update($event)"
    />
    <span v-if="!toggling && invalid" role="alert" class="inspector-link-error">
      地址未应用，请填写 HTTPS、站内路径、锚点或邮件链接。
    </span>
  </div>
</template>

<style scoped>
.inspector-link {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.inspector-actions {
  display: flex;
  min-width: 0;
}
.inspector-actions .inspector-action {
  flex: 1 1 0;
  padding-inline: 0;
  text-align: center;
}
.inspector-action-icon {
  flex: none;
  width: 15px;
  height: 15px;
  margin-right: 5px;
  vertical-align: middle;
}
.inspector-action-note {
  font-size: 12px;
  color: var(--muted);
}
.inspector-link-error {
  font-size: 12px;
  color: light-dark(#b12b34, #ffa2a7);
}
</style>
