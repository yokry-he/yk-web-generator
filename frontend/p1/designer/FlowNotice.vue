<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue'
import { NButton } from 'naive-ui'
import { IconClose, IconInfoCircle } from '@arco-design/web-vue/es/icon'
import { useSiteLocale } from './presentation'

const props = defineProps<{ pageId: string }>()
const { t } = useSiteLocale()
const emit = defineEmits<{ restore: [] }>()
const messages = shallowRef<string[]>([])
const revision = ref(0)
const panel = ref<HTMLElement>()
let previous: HTMLElement | undefined
let destination: string | undefined

function show(items: string[], pageId?: string) {
  messages.value = items
  destination = pageId
  // 同一按钮重复触发相同文案时仍要更新播报区。
  revision.value++
}

// 仅消费一次同一流程指定的跳转；手动切页、返回和后续跳转均不得带走旧提示。
watch(
  () => props.pageId,
  (id) => {
    if (destination !== id) messages.value = []
    destination = undefined
    previous = undefined
  },
)

function remember(event: FocusEvent) {
  const from = event.relatedTarget
  if (!(from instanceof HTMLElement)) previous = undefined
  else if (!panel.value?.contains(from)) previous = from
}

function hasFocus() {
  return panel.value?.contains(document.activeElement)
}

function close() {
  messages.value = []
  destination = undefined
  if (hasFocus()) {
    previous?.focus()
    if (hasFocus()) emit('restore')
  }
  previous = undefined
}

defineExpose({ show, hasFocus })
</script>

<template>
  <!-- 画布可缩放至 50%，提示和关闭控件须保持屏幕上的可读尺寸。 -->
  <Teleport to="body">
    <div
      ref="panel"
      class="yk-flow-notice"
      :class="{ 'yk-flow-notice-open': messages.length }"
      @focusin="remember"
      @keydown.esc.stop.prevent="close"
    >
      <IconInfoCircle v-if="messages.length" class="yk-flow-symbol" aria-hidden="true" />
      <div
        class="yk-flow-messages"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        :tabindex="messages.length ? 0 : undefined"
      >
        <div v-if="messages.length" :key="revision" class="yk-flow-copy">{{ messages.join('\n') }}</div>
      </div>
      <NButton v-if="messages.length" class="yk-flow-close" quaternary circle
        :aria-label="t('关闭提示', '關閉提示', 'Dismiss notification')" @click="close">
        <template #icon><IconClose aria-hidden="true" /></template>
      </NButton>
    </div>
  </Teleport>
</template>

<style scoped>
.yk-flow-notice {
  position: fixed;
  z-index: 100;
  bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  left: 50%;
  transform: translateX(-50%);
  box-sizing: border-box;
  width: min(420px, 100% - 32px);
  display: flex;
  align-items: flex-start;
  gap: 10px;
  color: var(--ink, #171e2d);
  font: 400 14px/1.6 var(--font, sans-serif);
}

.yk-flow-notice-open {
  padding: 8px 8px 8px 14px;
  background: var(--surface, #fff);
  border: 1px solid var(--line, #e6e9f0);
  border-radius: 8px;
  box-shadow: var(--shadow);
}

.yk-flow-symbol {
  width: 18px;
  height: 18px;
  flex: none;
  margin-top: 9px;
  color: var(--accent);
}

.yk-flow-messages {
  flex: 1;
  min-width: 0;
  max-height: min(30dvh, 240px);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.yk-flow-copy {
  padding-block: 7px;
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.yk-flow-close {
  width: 36px;
  height: 36px;
  flex: none;
}
</style>
