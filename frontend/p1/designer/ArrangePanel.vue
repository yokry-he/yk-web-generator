<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { NButton, NTooltip } from 'naive-ui'
import { IconAlignCenter, IconAlignLeft, IconAlignRight, IconMenu, IconSwap } from '@arco-design/web-vue/es/icon'
import { arrange, arrangeIssue, needThree, type ArrangeAction, type ArrangeProps } from './arrange'
import type { Command } from './model'

const props = defineProps<ArrangeProps>()
const emit = defineEmits<{ command: [command: Command] }>()
const rows = [
  {
    label: '水平对齐',
    tools: [
      { key: 'left', label: '左对齐', icon: IconAlignLeft, rotate: 0 },
      { key: 'center', label: '水平居中', icon: IconAlignCenter, rotate: 0 },
      { key: 'right', label: '右对齐', icon: IconAlignRight, rotate: 0 },
    ],
  },
  {
    label: '垂直对齐',
    tools: [
      { key: 'top', label: '顶部对齐', icon: IconAlignLeft, rotate: 90 },
      { key: 'middle', label: '垂直居中', icon: IconAlignCenter, rotate: 90 },
      { key: 'bottom', label: '底部对齐', icon: IconAlignRight, rotate: 90 },
    ],
  },
  {
    label: '分布与尺寸',
    tools: [
      { key: 'horizontal', label: '水平等距分布', icon: IconMenu, rotate: 90 },
      { key: 'vertical', label: '垂直等距分布', icon: IconMenu, rotate: 0 },
      { key: 'width', label: '同宽', icon: IconSwap, rotate: 0 },
    ],
  },
] as const

const statusId = useId()
const issue = computed(() => arrangeIssue(props))
const distribution = computed(() => (props.nodes.length < 3 ? needThree : ''))
const feedback = ref('')
const focused = ref<ArrangeAction>()
watch([() => props.nodes, () => props.device, () => props.free, () => props.zoom, () => props.viewport, issue], () => {
  feedback.value = ''
})

function disabledReason(action: ArrangeAction) {
  return issue.value || (action === 'horizontal' || action === 'vertical' ? distribution.value : '')
}

function run(action: ArrangeAction) {
  focused.value = undefined
  const result = arrange(props, action)
  if (typeof result === 'string') {
    feedback.value = result
    return
  }
  feedback.value = ''
  emit('command', result)
}

function navigate(event: KeyboardEvent) {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
  if (event.key === 'Escape' && focused.value) {
    focused.value = undefined
    event.preventDefault()
    return
  }
  const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }
  const step = steps[event.key]
  if (!step || !(event.target instanceof HTMLButtonElement)) return
  const panel = event.currentTarget as HTMLElement
  const buttons = [...panel.querySelectorAll<HTMLButtonElement>('.arrange-button')]
  event.preventDefault()
  for (let i = buttons.indexOf(event.target) + step; i >= 0 && i < buttons.length; i += step) {
    if (!buttons[i].disabled) {
      buttons[i].focus()
      break
    }
  }
}
</script>

<template>
  <section class="arrange-panel" aria-label="对齐与分布" :aria-describedby="statusId" @keydown="navigate">
    <div v-for="row in rows" :key="row.label" class="arrange-row" role="group" :aria-label="row.label">
      <span class="arrange-label">{{ row.label }}</span>
      <div class="arrange-tools">
        <NTooltip
          v-for="tool in row.tools"
          :key="tool.key"
          :delay="250"
          :keep-alive-on-hover="false"
          :style="{ maxWidth: 'min(220px, 80vw)', pointerEvents: 'none' }"
          :show="focused === tool.key && !disabledReason(tool.key) ? true : undefined"
        >
          <template #trigger>
            <span class="arrange-trigger">
              <NButton
                quaternary
                native-focus-behavior
                class="arrange-button"
                :aria-label="tool.label"
                :disabled="!!disabledReason(tool.key)"
                @focus="focused = tool.key"
                @blur="focused = undefined"
                @click="run(tool.key)"
              >
                <template #icon>
                  <component :is="tool.icon" class="arrange-icon" :rotate="tool.rotate" aria-hidden="true" />
                </template>
              </NButton>
            </span>
          </template>
          {{ tool.key === 'width' ? '同宽（以最宽图层为准）' : tool.label }}
          <template v-if="tool.key === 'width' && !issue">，适应内容和填充图层改宽后采用固定像素。</template>
          <template v-if="disabledReason(tool.key)">：{{ disabledReason(tool.key) }}</template>
        </NTooltip>
      </div>
    </div>
    <div :id="statusId" class="arrange-status" role="status" aria-atomic="true">
      {{ issue || feedback || distribution }}
    </div>
  </section>
</template>

<style scoped>
.arrange-panel {
  container-type: inline-size;
  display: grid;
  gap: 6px;
  min-width: 0;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
  color: var(--body);
  font: 13px/1.5 var(--font);
}
.arrange-row {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
}
.arrange-tools {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 3px;
  padding: 3px;
  border-radius: 6px;
  background: var(--subtle);
}
.arrange-trigger {
  display: flex;
  min-width: 0;
}
.arrange-trigger .arrange-button {
  flex: none;
  width: 100%;
  height: 32px;
  padding: 0;
  border-radius: 4px;
  color: var(--body);
}
.arrange-button:enabled:is(:hover, :focus-visible) {
  background: var(--wash);
  color: var(--accent);
}
.arrange-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 0;
}
.arrange-icon {
  flex: none;
  width: 17px;
  height: 17px;
}
.arrange-status {
  color: var(--muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.arrange-status:empty {
  display: none;
}
@container (max-width: 215px) {
  .arrange-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
}
@media (pointer: coarse) {
  .arrange-trigger .arrange-button {
    height: 42px;
  }
}
</style>
