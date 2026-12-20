<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { NButton, NPopover } from 'naive-ui'
import { IconClose, IconCopy, IconExperiment, IconPalette, IconPaste, IconStar, IconStarFill } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { colorShelf, favoriteLimit, readColor } from './colorShelf'

const props = defineProps<{ label: string; color: string | null; context?: string }>()
const emit = defineEmits<{ pick: [color: string] }>()
const id = useId()
const open = ref(false)
const host = ref<HTMLElement>()
const panel = ref<HTMLElement>()
const message = ref('')
const removing = ref(false)
const shelf = computed(() => colorShelf.value.state)
const starred = computed(() => !!props.color && shelf.value.favorites.includes(props.color))
const full = computed(() => !starred.value && shelf.value.favorites.length >= favoriteLimit)
const groups = computed(() => [
  { title: '最近颜色', items: shelf.value.recent },
  { title: '收藏颜色', items: shelf.value.favorites, editable: true, removing: removing.value },
])
type Dropper = new () => { open(options: { signal: AbortSignal }): Promise<{ sRGBHex: string }> }
const EyeDropper = (globalThis as { EyeDropper?: Dropper }).EyeDropper
const busy = ref(false)
let request: AbortController | undefined

// 切换图层、撤销、关闭工具或发起新操作后，过期的异步结果不能落到新选区。
function cancel() {
  request?.abort()
  request = undefined
  busy.value = false
}
onBeforeUnmount(cancel)
watch(() => props.color, cancel, { flush: 'sync' })
watch([() => props.context, colorShelf], () => show(false), { flush: 'sync' })
function show(value: boolean) {
  cancel()
  message.value = ''
  removing.value = false
  if (value) {
    // 嵌入抽屉或变体弹窗时，浮层也要处于对应的焦点范围内。
    host.value = document.getElementById(id)?.closest<HTMLElement>('[role="dialog"]') ?? undefined
  }
  open.value = value
  if (value) void nextTick(() => panel.value?.focus({ preventScroll: true }))
}
function close() {
  show(false)
  document.getElementById(id)?.focus({ preventScroll: true })
}
function tab(event: KeyboardEvent) {
  const buttons = panel.value?.querySelectorAll('button:not(:disabled)')
  if (!buttons) return
  if (event.shiftKey ? event.target === panel.value || event.target === buttons[0] : event.target === buttons[buttons.length - 1]) {
    event.preventDefault()
    close()
  }
}
function choose(color: string) {
  if (!open.value) return
  close()
  emit('pick', color)
}
function remove(color: string) {
  colorShelf.value.toggle(color)
  if (!shelf.value.favorites.length) removing.value = false
  panel.value?.focus({ preventScroll: true })
}
async function transfer(action: 'sample' | 'copy' | 'paste') {
  if (busy.value) return
  const controller = new AbortController()
  request = controller
  busy.value = true
  message.value = ''
  try {
    if (action === 'copy') {
      if (!props.color) return
      await navigator.clipboard.writeText(props.color)
      if (!controller.signal.aborted) message.value = '已复制色值'
      return
    }
    let text: string
    if (action === 'sample') {
      if (!EyeDropper) return
      text = (await new EyeDropper().open({ signal: controller.signal })).sRGBHex
    } else text = await navigator.clipboard.readText()
    if (controller.signal.aborted) return
    const color = readColor(text)
    if (color) choose(color)
    else message.value = '需要六位十六进制色值'
  } catch (error) {
    if (controller.signal.aborted || (action === 'sample' && error instanceof DOMException && error.name === 'AbortError')) return
    message.value = action === 'sample' ? '屏幕取色不可用' : '剪贴板不可用，请在色值框手动操作'
  } finally {
    if (request === controller) {
      request = undefined
      busy.value = false
    }
  }
}
</script>

<template>
  <NPopover trigger="click" placement="bottom-end" :show="open" :to="host" :animated="false" @update:show="show">
    <template #trigger>
      <NButton
        :id="id"
        class="color-tools-trigger"
        size="small"
        quaternary
        native-focus-behavior
        :aria-label="label + '颜色工具'"
        aria-haspopup="dialog"
        :aria-expanded="open"
        :aria-controls="open ? id + '-tools' : undefined"
        title="取色、复制与收藏"
        @keydown.esc="open && close()"
      >
        <template #icon><IconPalette /></template>
      </NButton>
    </template>
    <div
      v-if="open"
      :id="id + '-tools'"
      ref="panel"
      class="color-tools"
      role="dialog"
      :aria-label="label + '颜色工具'"
      :aria-busy="busy"
      tabindex="-1"
      @keydown.esc.stop.prevent="close"
      @keydown.tab="tab"
    >
      <div class="color-tools-row">
        <strong class="color-tools-title">{{ label }}</strong>
        <NButton v-if="EyeDropper" size="tiny" secondary type="primary" aria-label="屏幕取色" :aria-disabled="busy" @click="transfer('sample')">
          <template #icon><IconExperiment /></template>
          屏幕取色
        </NButton>
        <Tool label="关闭颜色工具" size="small" @click="close"><IconClose /></Tool>
      </div>
      <div class="color-tools-row">
        <span class="color-tools-value">{{ color ?? '未设置' }}</span>
        <Tool label="复制色值" size="small" :disabled="!color" :aria-disabled="busy || !color" @click="transfer('copy')"><IconCopy /></Tool>
        <Tool label="粘贴色值" size="small" :aria-disabled="busy" @click="transfer('paste')"><IconPaste /></Tool>
        <Tool
          :label="starred ? '取消收藏颜色' : '收藏当前颜色'"
          size="small"
          :aria-pressed="starred"
          :disabled="!color || full"
          @click="color && colorShelf.toggle(color)"
        >
          <IconStarFill v-if="starred" /><IconStar v-else />
        </Tool>
      </div>
      <div v-for="group in groups" :key="group.title" role="group" :aria-label="group.title">
        <div class="color-group-name">
          {{ group.title }}
          <NButton
            v-if="group.items.length && group.editable"
            size="tiny"
            text
            type="primary"
            :aria-pressed="removing"
            aria-label="管理收藏"
            @click="removing = !removing"
          >
            {{ removing ? '完成' : '管理' }}
          </NButton>
        </div>
        <div v-if="group.items.length" class="color-chips">
          <NButton
            v-for="item in group.items"
            :key="item"
            size="tiny"
            quaternary
            native-focus-behavior
            class="color-chip"
            :title="item"
            :aria-label="(group.removing ? '移除收藏' : group.title) + ' ' + item"
            :aria-pressed="color === item"
            @click="group.removing ? remove(item) : choose(item)"
          >
            <span class="color-chip-fill" :style="{ backgroundColor: item }">
              <IconClose v-if="group.removing" class="color-remove" aria-hidden="true" />
            </span>
          </NButton>
        </div>
        <span v-else class="color-empty">暂无{{ group.title }}</span>
      </div>
      <div class="color-status" role="status">
        {{ message || (full ? '收藏已满（' + favoriteLimit + '）' : shelf.temporary ? '色板仅本次有效' : '') }}
      </div>
    </div>
  </NPopover>
</template>

<style scoped>
.color-tools-trigger,
.color-chip {
  padding: 0;
  width: 28px;
  height: 28px;
}
.color-tools {
  width: min(224px, calc(100vw - 56px));
  max-height: calc(100dvh - 64px);
  overflow: auto;
  padding: 4px;
  margin: -4px;
  box-sizing: content-box;
  font-size: 13px;
  outline: none;
}
.color-tools-row {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-wrap: wrap;
}
.color-tools-title,
.color-tools-value {
  margin-right: auto;
}
.color-tools-value {
  font: 13px ui-monospace, monospace;
  user-select: all;
}
.color-group-name {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 8px 0 4px;
  font-size: 12px;
}
.color-empty {
  display: block;
  line-height: 28px;
  font-size: 12px;
  opacity: 0.8;
}
.color-chips {
  display: flex;
  flex-wrap: wrap;
}
.color-chip-fill {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 4px;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 20%, transparent);
}
.color-remove {
  color: white;
  filter: drop-shadow(0 0 2px black);
}
.color-chip[aria-pressed="true"] .color-chip-fill {
  outline: 1px solid currentColor;
  outline-offset: 1px;
}
.color-chip:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -2px;
}
.color-status:not(:empty) {
  margin-top: 8px;
  font-size: 12px;
}
</style>
