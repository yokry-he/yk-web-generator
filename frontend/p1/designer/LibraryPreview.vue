<script setup lang="ts">
import { computed, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import { NRadioGroup, NRadioButton } from 'naive-ui'
import { IconZoomIn, IconZoomOut } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { sourcesFor } from './instances'
import { deviceWidth } from './responsive'
import type { DesignDoc, DesignNode, Device } from './model'
import CanvasSurface from './CanvasSurface.vue'

const props = defineProps<{ doc: DesignDoc; node: DesignNode; assets: Record<string, string> }>()
const sources = computed(() => sourcesFor(props.doc))
const device = ref<Device>('desktop')
const widths = { desktop: 1120, tablet: 768, mobile: 375 }
const paperWidth = computed(() => deviceWidth(device.value, widths[device.value], props.doc.breakpoints))
const frame = ref<HTMLElement>()
const actualSize = ref(false)
const { width } = useElementSize(frame)
const scale = computed(() => actualSize.value ? 1 : Math.min(1, (width.value || 360) / paperWidth.value))
// 只在样本中将根图层移回文档流，避免原页绝对坐标让预览偏出抽屉。
const page = computed(() => {
  const node = { ...props.node, hidden: false, style: { ...props.node.style, position: 'flow' as const } }
  if (node.tablet) node.tablet = { ...node.tablet, position: 'flow' }
  if (node.mobile) node.mobile = { ...node.mobile, position: 'flow' }
  return { id: 'sample', name: '区块预览', nodes: [node] }
})
</script>

<template>
  <section class="sample">
    <div class="sample-toolbar">
      <NRadioGroup v-model:value="device" aria-label="预览设备" size="small">
        <NRadioButton value="desktop">桌面</NRadioButton>
        <NRadioButton value="tablet">平板</NRadioButton>
        <NRadioButton value="mobile">手机</NRadioButton>
      </NRadioGroup>
      <div class="sample-scale">
        {{ paperWidth }} px
        <Tool
          :label="actualSize ? '适应预览宽度' : '原尺寸预览'"
          :aria-pressed="actualSize"
          @click="actualSize = !actualSize"
        >
          <IconZoomOut v-if="actualSize" /><IconZoomIn v-else />
        </Tool>
      </div>
    </div>
    <div ref="frame" class="sample-frame" tabindex="0" role="region" aria-label="组件预览">
      <div class="sample-sheet" inert :style="{ width: paperWidth + 'px', zoom: scale }">
        <CanvasSurface
          :key="node.id"
          :page="page"
          :sources="sources"
          :variables="doc.variables"
          :device="device"
          :stack-at="doc.breakpoints?.stackAt"
          :assets="assets"
          :selected-id="null"
          preview
        />
      </div>
    </div>
  </section>
</template>

<style scoped>
.sample {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
.sample-scale, .sample-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
  color: var(--muted);
  font-size: 12px;
}
.sample-frame {
  position: relative;
  border: 1px solid var(--line);
  border-radius: 6px;
  min-height: 96px;
  max-height: 42dvh;
  background: white;
  overflow: auto;
  padding: 10px;
}
.sample-sheet {
  margin: 0 auto;
  /* 减少动态效果模式仍有极短过渡，宽度必须和 zoom 在同一帧切换。 */
  transition-property: none;
}
</style>
