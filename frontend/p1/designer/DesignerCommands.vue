<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { NButton, NEmpty, NInput, NModal, NTooltip, type InputInst } from 'naive-ui'
import { IconClose, IconSearch } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { canvasKeysBlocked } from './canvasKeys'
import { commandShortcut, nextCommand, searchCommands, type DesignerCommand } from './designerCommands'

const props = defineProps<{ commands: DesignerCommand[]; blocked: boolean }>()
const modifier = navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'
const listId = useId()
const shown = ref(false)
const input = ref<InputInst>()
const list = ref<HTMLElement>()
const query = ref('')
const index = ref(-1)
const matches = computed(() => searchCommands(props.commands, query.value))
const activeId = computed(() => index.value >= 0 ? listId + '-' + index.value : undefined)
let pending: DesignerCommand | undefined

function open() {
  if (shown.value || props.blocked || canvasKeysBlocked(document)) return
  query.value = ''
  index.value = nextCommand(matches.value, -1, 1)
  shown.value = true
}
useEventListener(window, 'keydown', (event) => {
  if (!commandShortcut(event) || props.blocked || !(event.target instanceof HTMLElement)) return
  if (event.target.closest('input,textarea,select,[contenteditable],[role="textbox"],[role="combobox"],[role="spinbutton"]')) return
  open()
  if (shown.value) event.preventDefault()
})
watch(query, () => {
  index.value = nextCommand(matches.value, -1, 1)
  if (list.value) list.value.scrollTop = 0
})
watch(matches, (items) => {
  if (shown.value && (!items[index.value] || items[index.value].disabled)) index.value = nextCommand(items, -1, 1)
})
function choose(item?: DesignerCommand) {
  if (!shown.value || !item || item.disabled) return
  pending = item
  shown.value = false
}
function afterLeave() {
  // 等焦点陷阱释放后再开抽屉，避免上一层的焦点恢复抢走下一层的输入焦点。
  const item = pending
  pending = undefined
  if (item && !props.blocked) props.commands.find((cmd) => cmd.label === item.label && !cmd.disabled)?.run()
}
function key(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || input.value?.isCompositing) return
  if (event.key === 'Escape') shown.value = false
  else if (!(event.target instanceof HTMLInputElement) || event.ctrlKey || event.metaKey || event.altKey) return
  else if (event.key === 'Enter') {
    if (!event.repeat) choose(matches.value[index.value])
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    index.value = nextCommand(matches.value, index.value, event.key === 'ArrowDown' ? 1 : -1)
    nextTick(() => {
      if (activeId.value) document.getElementById(activeId.value)?.scrollIntoView({ block: 'nearest' })
    })
  } else return
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <NTooltip :delay="350">
    <template #trigger>
      <NButton
        quaternary
        class="design-command-trigger"
        aria-label="命令面板"
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+k Meta+k"
        :disabled="blocked"
        @click="open"
      >
        <IconSearch /><span class="design-command-name">命令</span><kbd class="design-command-hint">{{ modifier }} K</kbd>
      </NButton>
    </template>
    命令面板 · {{ modifier }} K
  </NTooltip>
  <NModal v-model:show="shown" :close-on-esc="false" transform-origin="center" @after-leave="afterLeave">
    <div class="design-command-panel" role="dialog" aria-label="命令面板" aria-modal="true" @keydown="key">
      <div class="design-command-search">
        <NInput
          ref="input"
          v-model:value="query"
          placeholder="搜索命令"
          :input-props="{
            role: 'combobox',
            'aria-label': '搜索命令',
            'aria-autocomplete': 'list',
            'aria-expanded': 'true',
            'aria-controls': listId,
            'aria-activedescendant': activeId,
            autocomplete: 'off',
          }"
        >
          <template #prefix><IconSearch /></template>
        </NInput>
        <Tool label="关闭命令面板" @click="shown = false"><IconClose /></Tool>
      </div>
      <div :id="listId" ref="list" role="listbox" aria-label="设计器命令" class="design-command-list">
        <div
          v-for="(item, i) in matches"
          :id="listId + '-' + i"
          :key="item.label"
          class="design-command-item"
          role="option"
          :aria-selected="index === i"
          :aria-disabled="!!item.disabled"
          @pointermove="!item.disabled && (index = i)"
          @mousedown.prevent
          @click="choose(item)"
        >
          <span class="design-command-group">{{ item.group }}</span>
          <span class="design-command-label">{{ item.label }}</span>
          <kbd v-if="item.shortcut" class="design-command-hint">{{ item.shortcut.replace('Mod', modifier) }}</kbd>
        </div>
      </div>
      <NEmpty v-if="!matches.length" class="design-command-empty" role="status" description="没有匹配的命令" />
    </div>
  </NModal>
</template>
