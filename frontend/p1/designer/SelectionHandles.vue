<script setup lang="ts">
import { NButton } from 'naive-ui'
import { resizeDirections, type TransformFrame } from './transform'

const props = defineProps<{ box: TransformFrame['box']; scale: number }>()
type Resize = keyof typeof resizeDirections
const emit = defineEmits<{ start: [event: PointerEvent, handle: Resize]; resizeKey: [event: KeyboardEvent, handle: Resize] }>()
const names = {
  width: '右侧', height: '下方', resize: '右下角', left: '左侧', top: '上方',
  'top-left': '左上角', 'top-right': '右上角', 'bottom-left': '左下角',
} as const
const px = (v: number) => v + 'px'
function gripStyle(handle: keyof typeof names, b: TransformFrame['box']) {
  const [x, y] = resizeDirections[handle]
  const w = b.width * props.scale / 2
  const h = b.height * props.scale / 2
  return {
    left: px(w + x * Math.max(w, 24)), top: px(h + y * Math.max(h, 24)),
    cursor: !x ? 'ns-resize' : !y ? 'ew-resize' : x === y ? 'nwse-resize' : 'nesw-resize',
  }
}
</script>

<template>
  <NButton v-for="(name, handle) in names" :key="handle" text native-focus-behavior
    class="selection-handle" :class="'selection-' + handle" :style="gripStyle(handle, box)"
    :aria-label="'从' + name + '缩放选区'" :title="'从' + name + '缩放选区'"
    @pointerdown.stop="emit('start', $event, handle)" @click.stop @keydown="emit('resizeKey', $event, handle)">
    <span class="selection-grip" aria-hidden="true" />
  </NButton>
</template>

<style scoped>
.selection-bounds .selection-handle {
  position: absolute;
  transform: translate(-50%, -50%);
  width: 24px;
  height: 24px;
  pointer-events: auto;
  touch-action: none;
  padding: 0;
}
.selection-handle:focus-visible {
  outline: 2px solid var(--accent);
}
.selection-grip {
  width: 10px;
  height: 10px;
  border: 2px solid var(--accent);
  border-radius: 2px;
  background: var(--surface);
}
</style>
