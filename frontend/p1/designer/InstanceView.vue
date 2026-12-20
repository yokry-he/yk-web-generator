<script setup lang="ts">
import { computed } from 'vue'
import CanvasSurface from './CanvasSurface.vue'
import type { CanvasContext } from './canvasStyle'
import type { DesignNode } from './model'
import { projectInstance, type InstanceProjection } from './instances'

const props = defineProps<{ node: DesignNode; canvas: CanvasContext }>()
const original = computed(() => props.canvas.props.sources?.get(props.node.sourceId ?? ''))
const projection = computed<InstanceProjection | null>((previous) => {
  const source = original.value
  return source ? projectInstance(props.node, source, previous) : null
})
</script>

<template>
  <!-- 每个实例使用独立交互上下文；编辑态的选中、移动和右键菜单均归外层。 -->
  <div
    v-if="projection"
    :key="String(canvas.props.preview)"
    class="yk-instance-scope"
    :inert="!canvas.props.preview"
  >
    <CanvasSurface
      class="yk-instance-surface"
      :page="projection.page"
      :selected-id="null"
      preview
      :assets="canvas.props.assets"
      :device="canvas.props.device"
      :stack-at="canvas.props.stackAt"
      :variables="canvas.props.variables"
      :sources="canvas.props.sources"
      @navigate="canvas.navigate"
    />
  </div>
  <span v-else class="yk-canvas-missing">找不到源组件</span>
</template>
