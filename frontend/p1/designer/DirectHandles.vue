<script setup lang="ts">
import { computed, ref, type CSSProperties } from 'vue'
import { NButton } from 'naive-ui'
import { directRanges, type DirectGrip, type GripPreview } from './transformDirect'

const props = defineProps<{ grips: DirectGrip[]; preview?: GripPreview; scale: number }>()
defineEmits<{
  start: [event: PointerEvent, grip: DirectGrip]
  keydown: [event: KeyboardEvent, grip: DirectGrip]
  cancel: [event: PointerEvent]
}>()
const px = (n: number) => n + 'px'
const valueOf = (grip: DirectGrip) =>
  props.preview?.grip.field === grip.field ? props.preview.value : grip.initial

const hovered = ref<DirectGrip['field']>()
const focused = ref<DirectGrip['field']>()
const highlighted = computed(() => {
  if (props.preview) return props.preview
  const grip = props.grips.find((item) => item.field === (hovered.value ?? focused.value))
  return grip && grip.from !== undefined ? { grip, value: grip.initial } : undefined
})
const band = computed<CSSProperties>(() => {
  if (!highlighted.value) return {}
  const { grip: { from, dx, dy, field, outside }, value } = highlighted.value
  const size = px(Math.max(value, 1 / props.scale))
  if (outside) {
    // 阴影只参与绘制，拖到最大外边距时也不会把滚动边界一起推走。
    const clip = [dy < 0, dx > 0, dy > 0, dx < 0].map((active) => active ? '-' + size : '0').join(' ')
    return { boxShadow: '0 0 0 ' + size + ' #de791855', clipPath: 'inset(' + clip + ')' }
  }
  if (from === undefined) {
    const radius = px(value)
    return {
      borderRadius: field === 'radius' ? radius :
        [dx > 0 && dy > 0, dx < 0 && dy > 0, dx < 0 && dy < 0, dx > 0 && dy < 0]
          .map((corner) => corner ? radius : '0').join(' '),
    }
  }
  const start = px((dx || dy) > 0 ? from : from - value)
  return dx ? { left: start, width: size } : { top: start, height: size }
})
</script>

<template>
  <div v-if="highlighted?.grip.outside" class="direct-outer" :style="band" aria-hidden="true" />
  <div v-else-if="highlighted" class="direct-mask" aria-hidden="true">
    <div class="direct-band" :class="{
      'direct-arc': highlighted.grip.from === undefined,
      'direct-gutter': highlighted.grip.field.endsWith('Gap'),
    }" :style="band" />
  </div>
  <NButton
    v-for="grip in grips"
    :key="grip.field"
    text
    native-focus-behavior
    class="direct-grip"
    :data-field="grip.field"
    :data-active="preview?.grip.field === grip.field || undefined"
    :class="{
      'direct-corner': grip.from === undefined,
      'direct-reverse': grip.dx * grip.dy < 0,
      'direct-vertical': !grip.dx,
      'direct-gap': grip.field === 'columnGap' || grip.field === 'rowGap',
      'direct-margin': grip.outside,
    }"
    :style="{ left: px(grip.x), top: px(grip.y) }"
    :title="grip.label + ' · ' + valueOf(grip) + ' px'"
    role="slider"
    :aria-label="'调整' + grip.label"
    :aria-valuemin="0"
    :aria-valuemax="Math.max(grip.initial, directRanges[grip.field].max)"
    :aria-valuenow="valueOf(grip)"
    :aria-valuetext="valueOf(grip) + ' px'"
    :aria-orientation="grip.dx ? 'horizontal' : 'vertical'"
    @pointerenter="hovered = grip.field"
    @pointerleave="hovered = undefined"
    @focus="focused = grip.field"
    @blur="focused = undefined"
    @pointerdown.stop.prevent="$emit('start', $event, grip)"
    @lostpointercapture="$emit('cancel', $event)"
    @click.stop
    @keydown="$emit('keydown', $event, grip)"
  >
    <span class="direct-mark" aria-hidden="true" />
  </NButton>
</template>

<style scoped>
.direct-outer,
.direct-mask,
.direct-band {
  position: absolute;
  inset: 0;
  transition-property: none;
  pointer-events: none;
}
.direct-mask {
  overflow: clip;
}
.direct-band {
  background: repeating-linear-gradient(135deg, #00a48142 0 3px, #00a48122 3px 6px);
  box-shadow: inset 0 0 0 var(--unit) #00836e;
}
.direct-gutter {
  background: repeating-linear-gradient(135deg, #bc367142 0 3px, #bc367122 3px 6px);
  box-shadow: inset 0 0 0 var(--unit) #bc3671;
}
.direct-arc {
  background: transparent;
  box-shadow: inset 0 0 0 calc(2 * var(--unit)) var(--accent), inset 0 0 0 calc(3 * var(--unit)) white;
}
.direct-grip.n-button {
  position: absolute;
  width: 22px;
  height: 22px;
  padding: 0;
  transform: translate(-50%, -50%) scale(var(--inverse));
  pointer-events: auto;
  touch-action: none;
  cursor: ew-resize;
  --direct-color: #007f6b;
}
.direct-mark {
  display: block;
  width: 5px;
  height: 14px;
  border-radius: 3px;
  background-color: var(--direct-color);
  box-shadow: 0 0 0 1px white, 0 1px 3px #0003;
}
.direct-vertical {
  cursor: ns-resize;
}
.direct-vertical .direct-mark {
  transform: rotate(90deg);
}
.direct-gap .direct-mark {
  background: #bc3671;
}
.direct-margin .direct-mark {
  box-sizing: border-box;
  width: 7px;
  border: 2px solid #b45309;
  background: white;
}
.direct-corner {
  cursor: nwse-resize;
}
.direct-corner.direct-reverse {
  cursor: nesw-resize;
}
.direct-corner .direct-mark {
  box-sizing: border-box;
  width: 10px;
  height: 10px;
  border: 2px solid var(--accent);
  background: white;
  border-radius: 50%;
}
.direct-grip:is(:focus-visible, :hover, [data-active]) .direct-mark {
  box-shadow: 0 0 0 2px white, 0 0 0 4px var(--accent);
}
</style>
