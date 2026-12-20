<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NButton, NDropdown, NInput, NModal } from 'naive-ui'
import { IconMore } from '@arco-design/web-vue/es/icon'
import { useEventListener } from '@vueuse/core'
import { labels } from './canvasStyle'
import type { DesignNode } from './model'

const props = defineProps<{
  node?: DesignNode
  count: number
  locked: boolean
  parentLock?: DesignNode
  canPaste: boolean
  canPasteStyle: boolean
  first: boolean
  last: boolean
}>()
const emit = defineEmits<{
  action: [key: string]
  rename: [name: string]
}>()
const menu = ref<{ x: number; y: number }>()
const menuProps = () => ({ 'data-canvas-key-scope': '' })
const rename = ref('')
const naming = ref(false)
const options = computed(() => {
  const node = props.node
  const single = props.count === 1
  const editable = single && !props.locked
  if (!node) return [{ key: 'paste', label: '粘贴', disabled: !props.canPaste }]
  return [
    { key: 'copy', label: '复制' },
    { key: 'paste', label: '粘贴', disabled: !props.canPaste },
    { key: 'duplicate', label: '创建副本', disabled: props.locked },
    { type: 'divider', key: 'style' },
    { key: 'copyStyle', label: '复制样式', disabled: !single },
    { key: 'pasteStyle', label: '粘贴样式', disabled: !props.canPasteStyle },
    { type: 'divider', key: 'line1' },
    ...(!single
      ? [{ key: 'group', label: '组合图层', disabled: props.locked }]
      : [
          { key: 'rename', label: '重命名图层', disabled: !editable },
          { key: 'up', label: '上移', disabled: !editable || props.first },
          { key: 'down', label: '下移', disabled: !editable || props.last },
          ...(node.kind === 'section' && node.children.length
            ? [{ key: 'ungroup', label: '取消组合', disabled: !editable }]
            : []),
          ...(node.kind === 'instance'
            ? [
                { key: 'source', label: '定位源组件' },
                { key: 'detach', label: '解除关联', disabled: !editable },
              ]
            : node.reusable
              ? [
                  { key: 'link', label: '插入关联实例', disabled: !editable },
                  { key: 'mark', label: '取消复用', disabled: !editable },
                ]
              : [{ key: 'mark', label: '设为可复用组件', disabled: !editable }]),
          props.parentLock
            ? { key: 'parent', label: '定位锁定的父层' }
            : { key: 'lock', label: node.locked ? '解锁图层' : '锁定图层' },
        ]),
    { type: 'divider', key: 'line2' },
    { key: 'remove', label: '删除图层', disabled: props.locked },
  ]
})
function run(key: string) {
  menu.value = undefined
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
