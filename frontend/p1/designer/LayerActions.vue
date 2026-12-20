<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, watch } from 'vue'
import { NButton, NDropdown, NInput, NModal } from 'naive-ui'
import { IconMore } from '@arco-design/web-vue/es/icon'
import { useEventListener } from '@vueuse/core'
import { labels } from './canvasStyle'
import type { DesignNode, Device } from './model'
import { quickTasks, type QuickTask } from './selectionQuickAi'

const CanvasQuickTools = defineAsyncComponent(() => import('./CanvasQuickTools.vue'))
const props = defineProps<{
  viewport?: HTMLElement
  toolsHidden?: boolean
  device?: Device
  hasParent?: boolean
  node?: DesignNode
  count: number
  locked: boolean
  mixed?: boolean
  parentLock?: DesignNode
  canPaste: boolean
  canPasteStyle: boolean
  first: boolean
  last: boolean
}>()
const emit = defineEmits<{
  action: [key: string]
  quick: [task: QuickTask]
  rename: [name: string]
}>()
const menu = ref<{ x: number; y: number }>()
const menuProps = () => ({
  'data-canvas-key-scope': '',
  class: 'design-layer-menu',
  style: menu.value ? '--layer-anchor-y:' + menu.value.y + 'px' : undefined,
})
const rename = ref('')
const naming = ref(false)
// 图层文案或样式变化时复用菜单；重命名仍在打开时读取当前快照。
const kind = computed(() => props.node?.kind)
const reusable = computed(() => !!props.node?.reusable)
const selfLocked = computed(() => !!props.node?.locked)
const hasChildren = computed(() => !!props.node?.children.length)
const quickGroup = {
  type: 'group' as const,
  key: 'quick',
  label: 'AI 修改选区',
  children: quickTasks.map(({ key, label }) => ({ key: 'quick-' + key, label })),
}
const options = computed(() => {
  const single = props.count === 1
  const editable = single && !props.locked
  if (!kind.value) return [{ key: 'paste', label: '粘贴', disabled: !props.canPaste }]
  return [
    quickGroup,
    { type: 'divider', key: 'quick-end' },
    { key: 'copy', label: '复制' },
    { key: 'paste', label: '粘贴', disabled: !props.canPaste },
    { key: 'duplicate', label: '创建副本', disabled: props.locked || props.mixed },
    ...(single && props.hasParent ? [{ key: 'ancestor', label: '选择上级图层' }] : []),
    ...(single && hasChildren.value ? [{ key: 'enter', label: '进入容器' }] : []),
    { type: 'divider', key: 'style' },
    { key: 'copyStyle', label: '复制样式', disabled: !single },
    { key: 'pasteStyle', label: '粘贴样式', disabled: !props.canPasteStyle },
    ...(!single || ['heading', 'text', 'button', 'section'].includes(kind.value)
      ? [{ key: 'writing', label: '文案提案', disabled: props.locked || reusable.value }]
      : []),
    { type: 'divider', key: 'line1' },
    ...(!single
      ? [{ key: 'group', label: '组合图层', disabled: props.locked || props.mixed }]
      : [
          { key: 'rename', label: '重命名图层', disabled: !editable },
          { key: 'up', label: '上移', disabled: !editable || props.first },
          { key: 'down', label: '下移', disabled: !editable || props.last },
          ...(kind.value === 'section' && hasChildren.value
            ? [{ key: 'ungroup', label: '取消组合', disabled: !editable }]
            : []),
          ...(kind.value === 'instance'
            ? [
                { key: 'source', label: '定位源组件' },
                { key: 'detach', label: '解除关联', disabled: !editable },
              ]
            : reusable.value
              ? [
                  { key: 'link', label: '插入关联实例', disabled: !editable },
                  { key: 'mark', label: '取消复用', disabled: !editable },
                ]
              : [{ key: 'mark', label: '设为可复用组件', disabled: !editable }]),
          props.parentLock
            ? { key: 'parent', label: '定位锁定的父层' }
            : { key: 'lock', label: selfLocked.value ? '解锁图层' : '锁定图层' },
        ]),
    { type: 'divider', key: 'line2' },
    { key: 'remove', label: '删除图层', disabled: props.locked },
  ]
})
function run(key: string) {
  menu.value = undefined
  const task = quickTasks.find((item) => 'quick-' + item.key === key)
  if (task) return emit('quick', task.key)
  if (key === 'rename' && props.node) {
    rename.value = props.node.name ?? ''
    naming.value = true
  } else emit('action', key)
}
function commit() {
  if (!naming.value) return
  emit('rename', rename.value.trim())
  naming.value = false
}
function open(event: MouseEvent) {
  menu.value = undefined
  const { clientX: x, clientY: y } = event
  nextTick(() => (menu.value = { x, y }))
}
watch(
  () => props.node?.id,
  () => {
    menu.value = undefined
    naming.value = false
  },
)
useEventListener(
  window,
  'keydown',
  (event) => {
    if (menu.value && event.key === 'Escape') {
      menu.value = undefined
      event.preventDefault()
    }
  },
  { capture: true },
)
defineExpose({ open })
</script>
<template>
  <Teleport v-if="viewport?.parentElement && node" :to="viewport.parentElement">
    <!-- 编辑与平移时隐藏而不卸载，保留跟随偏好并避免每次退出编辑重建整排工具。 -->
    <CanvasQuickTools
      v-show="!toolsHidden"
      :viewport="viewport"
      :node="node"
      :device="device"
      :count="count"
      :locked="locked"
      :mixed="mixed"
      :parent-lock="!!parentLock"
      :has-parent="hasParent"
      :has-children="hasChildren"
      @action="run"
    />
  </Teleport>
  <NDropdown trigger="click" scrollable :menu-props="menuProps" :options="options" @select="run">
    <NButton
      quaternary
      class="icon-tool"
      aria-label="图层操作"
      title="图层操作"
      aria-haspopup="menu"
      :disabled="!node && !canPaste"
      ><template #icon><IconMore /></template
    ></NButton>
  </NDropdown>
  <NDropdown
    v-if="menu"
    trigger="manual"
    :menu-props="menuProps"
    scrollable
    show
    :x="menu.x"
    :y="menu.y"
    placement="bottom-start"
    :options="options"
    @select="run"
    @clickoutside="menu = undefined"
    @update:show="!$event && (menu = undefined)"
  />
  <NModal v-model:show="naming" preset="dialog" title="重命名图层" :show-icon="false">
    <NInput
      v-model:value="rename"
      :input-props="{ 'aria-label': '图层名称' }"
      :maxlength="60"
      :placeholder="node && labels[node.kind]"
      clearable
      @keydown.enter.prevent="!$event.isComposing && commit()"
    />
    <template #action>
      <NButton @click="naming = false">取消</NButton>
      <NButton type="primary" @click="commit">确定</NButton>
    </template>
  </NModal>
</template>
<style>
/* 菜单由 Naive UI 挂到页面外层。右键按上下较大空间翻转，工具栏入口预留两行顶栏。 */
.design-layer-menu {
  --layer-anchor-y: 144px;
  max-height: calc(max(var(--layer-anchor-y), 100dvh - var(--layer-anchor-y)) - 16px);
}
</style>
