<script setup lang="ts" generic="T extends string">
import { NButton } from 'naive-ui'
import { IconCheck } from '@arco-design/web-vue/es/icon'
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    options: readonly { value: T; label: string }[]
    label: string
    variant?: 'cards' | 'segment' | 'swatches'
  }>(),
  { variant: 'cards' },
)
const value = defineModel<T>({ required: true })
const current = computed(() =>
  Math.max(
    0,
    props.options.findIndex((item) => item.value === value.value),
  ),
)

// 全组只占一个 Tab 停靠点；只查询组件自己的按钮，避免依赖组件库内部 DOM。
function move(event: KeyboardEvent, index: number) {
  const count = props.options.length
  const targets: Record<string, number> = {
    ArrowLeft: (index + count - 1) % count,
    ArrowRight: (index + 1) % count,
    ArrowUp: (index + count - 1) % count,
    ArrowDown: (index + 1) % count,
    Home: 0,
    End: count - 1,
  }
  const next = targets[event.key]
  if (typeof next !== 'number' || event.metaKey || event.ctrlKey || event.altKey) return
  event.preventDefault()
  const group = (event.currentTarget as HTMLElement).closest('.yk-choice')
  value.value = props.options[next].value
  group?.querySelectorAll<HTMLElement>('.yk-choice-item')[next]?.focus()
}
</script>

<template>
  <div
    role="radiogroup"
    :aria-label="label"
    class="yk-choice"
    :class="'yk-choice-' + variant"
    :style="{ '--yk-count': options.length, '--yk-position': current }"
  >
    <NButton
      v-for="(item, index) in options"
      :key="item.value"
      text
      role="radio"
      :aria-checked="value === item.value"
      :aria-label="item.label"
      :tabindex="index === current ? 0 : -1"
      :title="item.label"
      class="yk-choice-item"
      @click="value = item.value"
      @keydown="move($event, index)"
    >
      <span class="yk-choice-body">
        <slot :value="item.value" :label="item.label" :selected="value === item.value" />
        <span v-if="variant !== 'swatches'" class="yk-choice-label">{{ item.label }}</span>
        <IconCheck
          v-if="variant !== 'segment' && value === item.value"
          class="yk-choice-check"
          aria-hidden="true"
        />
      </span>
    </NButton>
  </div>
</template>

<style scoped>
.yk-choice {
  display: grid;
  grid-template-columns: repeat(var(--yk-count), minmax(0, 1fr));
  gap: 8px;
  --yk-active: var(--accent, #c33f12);
  --yk-bg: var(--surface, white);
  --yk-text: var(--ink, #17191f);
}
.yk-choice-item.n-button {
  display: grid;
  justify-content: stretch;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  min-height: 36px;
  position: relative;
  color: var(--yk-text);
  border-radius: var(--radius, 10px);
  font-size: 0.95rem;
  font-weight: 500;
}
.yk-choice-item:focus-visible {
  outline: 2px solid var(--yk-active);
  outline-offset: 1px;
}
.yk-choice-item:hover,
.yk-choice-item[aria-checked='true'] {
  color: var(--yk-active);
}
.yk-choice-body {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.yk-choice-label {
  white-space: nowrap;
  line-height: 1.25;
}
.yk-choice-cards .yk-choice-body {
  flex-direction: column;
  padding: 9px 5px;
}
.yk-choice-cards .yk-choice-item {
  background: var(--yk-bg);
  box-shadow: inset 0 0 0 1px var(--line, #ddd);
  transition: box-shadow 0.16s ease;
}
.yk-choice-cards .yk-choice-item:hover {
  box-shadow: inset 0 0 0 1px var(--yk-active);
}
.yk-choice-cards .yk-choice-item[aria-checked='true'] {
  box-shadow: inset 0 0 0 1.5px var(--yk-active);
}
.yk-choice-check {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 19px;
  height: 19px;
  padding: 3px;
  color: var(--yk-bg);
  background: var(--yk-active);
  border-radius: 50%;
  stroke-width: 6;
}
.yk-choice-swatches {
  gap: 3px;
}
.yk-choice-swatches .yk-choice-check {
  inset: 0;
  margin: auto;
}
.yk-choice-segment {
  position: relative;
  isolation: isolate;
  gap: 0;
  padding: 3px;
  background: color-mix(in srgb, var(--yk-text) 5%, var(--yk-bg));
  border-radius: 24px;
  box-shadow: inset 0 0 0 1px var(--line, #ddd);
}
.yk-choice-segment::before {
  content: '';
  position: absolute;
  left: 3px;
  top: 3px;
  bottom: 3px;
  width: calc((100% - 6px) / var(--yk-count));
  transform: translateX(calc(var(--yk-position) * 100%));
  transition: transform var(--yk-duration, 0.26s) var(--yk-ease, cubic-bezier(0.22, 1, 0.36, 1));
  background: var(--yk-bg);
  border-radius: 24px;
  box-shadow: 0 2px 5px #17243720;
}
.yk-choice-segment .yk-choice-item {
  min-height: 34px;
  border-radius: 24px;
}
@media (prefers-reduced-motion: reduce) {
  .yk-choice-segment::before,
  .yk-choice-cards .yk-choice-item {
    transition: none;
  }
}
@media (max-width: 380px) {
  .yk-choice-item.n-button {
    font-size: 0.84rem;
  }
}
</style>
