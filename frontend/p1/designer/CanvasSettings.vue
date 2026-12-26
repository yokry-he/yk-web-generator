<script setup lang="ts">
import { nextTick, ref, useId } from 'vue'
import { createReusableTemplate, useEventListener, useMediaQuery } from '@vueuse/core'
import { NButton, NDrawer, NDrawerContent, NInputNumber, NPopover, NSwitch } from 'naive-ui'
import { IconDelete, IconExpand, IconScan, IconDragArrow, IconDesktop } from '@arco-design/web-vue/es/icon'
import { guideLimit } from './transformRulers'
import type { Device } from './model'

defineProps<{ width: number; custom: boolean; snap: boolean; device: Device; guideCount: number; measuring: boolean }>()
const direct = defineModel<boolean>('direct', { required: true })
const rulers = defineModel<boolean>('rulers', { required: true })
const minimap = defineModel<boolean>('minimap', { required: true })
const emit = defineEmits<{ resize: [width: number | null]; snap: [on: boolean]; audit: []; clear: []; measure: []; responsive: []; boards: [] }>()
const open = ref(false)
const narrow = useMediaQuery('(max-width: 600px)')
const [OptionsTemplate, Options] = createReusableTemplate()
const triggerId = useId()
const id = useId()
const widthInput = ref<InstanceType<typeof NInputNumber>>()
const devices = { desktop: '桌面端', tablet: '平板端', mobile: '移动端' }
const presets = [320, 375, 390, 768, 1024, 1280, 1440, 1920]

function openWithKeyboard() {
  if (open.value) return
  open.value = true
  if (!narrow.value) nextTick(() => widthInput.value?.focus())
}
function resetWidth() {
  document.getElementById(id)?.focus()
  emit('resize', null)
}
let afterDrawer: (() => void) | undefined
function launch(tool: 'audit' | 'measure' | 'responsive' | 'boards') {
  open.value = false
  document.getElementById(triggerId)?.focus()
  if (tool === 'audit') emit('audit')
  else {
    const run = () => tool === 'responsive' ? emit('responsive') : tool === 'boards' ? emit('boards') : emit('measure')
    if (narrow.value) afterDrawer = run
    else run()
  }
}
function afterClose() {
  // 抽屉卸载时先恢复触发按钮的焦点，再把键盘交给下一层。
  if (afterDrawer) nextTick(afterDrawer)
  afterDrawer = undefined
}
useEventListener(
  window,
  'keydown',
  (event) => {
    if (!open.value || narrow.value || event.key !== 'Escape') return
    event.preventDefault()
    open.value = false
    document.getElementById(triggerId)?.focus()
  },
  { capture: true },
)
</script>

<template>
  <OptionsTemplate>
    <div :id="id" class="canvas-options" role="group" aria-label="画布设置" tabindex="-1" data-canvas-key-scope>
      <div class="canvas-options-line">
        <strong>画布宽度</strong>
        <span class="canvas-width-label">{{ devices[device] }} · {{ custom ? '自定义' : '默认' }}</span>
      </div>
      <div class="canvas-options-line">
        <NInputNumber
          ref="widthInput"
          :input-props="{ 'aria-label': '画布宽度' }"
          :min="320"
          :max="2560"
          :precision="0"
          :value="Math.round(width)"
          :update-value-on-input="false"
          @update:value="emit('resize', $event)"
        >
          <template #suffix>px</template>
        </NInputNumber>
        <NButton :disabled="!custom" @click="resetWidth">恢复默认</NButton>
      </div>
      <div class="canvas-presets">
        <NButton
          v-for="size of presets"
          :key="size"
          size="small"
          :type="custom && width === size ? 'primary' : 'default'"
          :aria-pressed="custom && width === size"
          @click="emit('resize', size)"
          >{{ size }}</NButton
        >
      </div>
      <NButton size="small" aria-haspopup="dialog" @click="launch('responsive')">
        <template #icon><IconDesktop /></template>响应式断点
      </NButton>
      <NButton size="small" aria-haspopup="dialog" @click="launch('boards')">
        <template #icon><IconExpand /></template>多画板
      </NButton>
      <div class="canvas-options-line canvas-snap-row">
        <span>智能吸附</span>
        <NSwitch aria-label="智能吸附" :value="snap" @update:value="emit('snap', $event)" />
      </div>
      <div class="canvas-options-line">
        <span>样式手柄</span>
        <NSwitch v-model:value="direct" aria-label="样式手柄" />
      </div>
      <div class="canvas-options-line">
        <span>标尺和参考线</span>
        <NSwitch v-model:value="rulers" aria-label="标尺和参考线" />
      </div>
      <div v-if="rulers && guideCount" class="canvas-options-line">
        <span class="canvas-width-label">当前参考线 · {{ guideCount }} / {{ guideLimit }}</span>
        <NButton size="small" @click="emit('clear')">
          <template #icon><IconDelete /></template>清空参考线
        </NButton>
      </div>
      <div class="canvas-options-line">
        <span>小地图</span>
        <NSwitch v-model:value="minimap" aria-label="小地图" />
      </div>
      <div class="canvas-utilities">
        <NButton :aria-pressed="measuring" @click="launch('measure')">
          <template #icon><IconDragArrow /></template>距离测量
        </NButton>
        <NButton @click="launch('audit')">
          <template #icon><IconScan /></template>布局检查
        </NButton>
      </div>
    </div>
  </OptionsTemplate>
  <NDrawer
    v-if="narrow" v-model:show="open" placement="bottom"
    height="min(480px, 95dvh)" @after-leave="afterClose"
  >
    <NDrawerContent title="画布设置" closable>
      <Options />
    </NDrawerContent>
  </NDrawer>
  <NPopover
    :show="!narrow && open"
    @update:show="open = $event"
    :trigger="narrow ? 'manual' : 'click'"
    placement="bottom-end"
    :show-arrow="false"
  >
    <template #trigger>
      <NButton
        :id="triggerId"
        quaternary
        class="icon-tool"
        :class="{ 'canvas-width-trigger': !narrow }"
        aria-label="画布设置"
        :title="'画布设置 · ' + Math.round(width) + ' px'"
        :aria-expanded="open"
        :aria-controls="open ? id : undefined"
        :data-custom="custom || undefined"
        @click="narrow && (open = true)"
        @keydown.enter.prevent="openWithKeyboard"
        @keydown.space.prevent="openWithKeyboard"
      >
        <template #icon><IconExpand /></template>
        <span v-if="!narrow" class="canvas-width-value">{{ Math.round(width) }} px</span>
      </NButton>
    </template>
    <Options v-if="!narrow" />
  </NPopover>
</template>

<style scoped>
.canvas-width-trigger.n-button {
  width: 98px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.icon-tool[data-custom] {
  color: var(--accent);
  background: var(--wash);
}
.canvas-options {
  display: grid;
  gap: 12px;
  width: min(264px, calc(100vw - 48px));
  padding-block: 4px;
  font-size: 13px;
  max-height: calc(100dvh - 160px);
  overflow: auto;
}
.canvas-options-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.canvas-width-label {
  color: var(--muted);
  font-size: 12px;
}
@media (max-width: 600px) {
  .canvas-width-trigger.n-button {
    width: 36px;
  }
  .canvas-width-value {
    display: none;
  }
  .canvas-options {
    width: 100%;
    max-height: calc(100dvh - 112px);
  }
}
.canvas-presets {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}
.canvas-utilities {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.canvas-snap-row {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
</style>
