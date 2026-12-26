<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { onKeyStroke } from '@vueuse/core'
import { NDropdown, NTooltip, type DropdownOption } from 'naive-ui'

const props = defineProps<{
  enabled?: boolean
  name: string
  label: string
  options?: DropdownOption[]
}>()
const active = defineModel<string>('active', { required: true })
const emit = defineEmits<{ select: [key: string | number] }>()
const id = useId()
const open = computed(() => props.enabled && active.value === props.name)
const hasMenu = computed(() => !!props.options?.length)
const keyboard = ref(false)
const navigating = ref(false)

function toggle(show: boolean) {
  // 指针快速扫过图标时，上一项延迟发出的关闭事件不能关掉下一项。
  if (show && props.enabled) active.value = props.name
  else if (open.value) active.value = ''
  if (!show) navigating.value = false
}

function close() {
  toggle(false)
}

function onFocus(event: FocusEvent) {
  keyboard.value = (event.currentTarget as HTMLElement).matches(':focus-visible')
  if (keyboard.value) toggle(true)
}

function onKeydown(event: KeyboardEvent) {
  if (!hasMenu.value) return
  // 下拉菜单会监听全局回车。仅在方向键选中子项后才由菜单接管回车。
  if (event.key === 'Enter' && !navigating.value) event.stopPropagation()
  if (['ArrowDown', 'ArrowUp', 'ArrowRight'].includes(event.key)) {
    keyboard.value = true
    navigating.value = true
    toggle(true)
  }
}

onKeyStroke('Escape', close)

const trigger = computed(() => ({
  'aria-haspopup': hasMenu.value ? ('menu' as const) : undefined,
  'aria-expanded': hasMenu.value ? !!open.value : undefined,
  'aria-controls': hasMenu.value && open.value ? id : undefined,
  onFocus,
  onBlur: () => {
    keyboard.value = false
    close()
  },
  onKeydown,
  onClickCapture: close,
}))

const menu = computed(() => ({
  options: [{ type: 'group' as const, label: props.label, key: id, children: props.options ?? [] }],
  keyboard: keyboard.value,
  scrollable: true,
  menuProps: (parent?: DropdownOption) => ({
    id: parent ? undefined : id,
    role: 'menu',
    'aria-label': props.label,
    class: parent ? 'yk-rail-menu' : 'yk-rail-menu yk-rail-root',
  }),
  nodeProps: (item: DropdownOption) => ({ role: item.type === 'group' ? 'presentation' : 'menuitem' }),
  onSelect: (key: string | number) => {
    close()
    emit('select', key)
  },
}))
</script>

<template>
  <slot v-if="!enabled" :trigger="{}" />
  <NDropdown
    v-else-if="hasMenu"
    v-bind="menu"
    placement="right-start"
    :delay="140"
    :duration="200"
    :show="open"
    keep-alive-on-hover
    @update:show="toggle"
  >
    <slot :trigger="trigger" />
  </NDropdown>
  <NTooltip v-else placement="right" :delay="140" :duration="80" :show="open" @update:show="toggle">
    <template #trigger><slot :trigger="trigger" /></template>
    <span role="tooltip">{{ label }}</span>
  </NTooltip>
</template>

<style>
.yk-rail-menu {
  min-width: 216px;
  max-height: min(420px, 75vh);
}
/* 图标与浮层之间留出可穿越的指针区域，慢速移入菜单时也不闪退。 */
.yk-rail-root {
  translate: 16px 0;
}
.yk-rail-root::before {
  content: '';
  position: absolute;
  inset: 0 100% 0 auto;
  width: 22px;
}
</style>
