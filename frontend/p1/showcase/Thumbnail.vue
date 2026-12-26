<script setup lang="ts">
import { ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import CanvasSurface from '../designer/CanvasSurface.vue'
import PresentedPage from '../designer/PresentedPage.vue'
import { sourcesFor } from '../designer/instances'
import type { DesignDoc } from '../designer/model'

const props = defineProps<{ design: DesignDoc; assets: Record<string, string> }>()
const frame = ref<HTMLElement>()
const { width } = useElementSize(frame)
const sources = sourcesFor(props.design)
</script>

<template>
  <div ref="frame" class="showcase-frame" inert aria-hidden="true">
    <div class="showcase-sheet" :style="{ transform: 'scale(' + width / 1080 + ')' }">
      <PresentedPage v-if="design.presentation" :doc="design" :page="design.pages[0]" device="desktop"
        :assets="assets" :sources="sources" />
      <CanvasSurface v-else
        :page="design.pages[0]"
        :selected-id="null"
        :preview="false"
        device="desktop"
        :assets="assets"
        :variables="design.variables"
        :sources="sources"
      />
    </div>
  </div>
</template>

<style scoped>
.showcase-frame {
  position: relative;
  aspect-ratio: 1.75;
  overflow: clip;
  pointer-events: none;
  background: var(--wash);
}
.showcase-sheet {
  position: absolute;
  width: 1080px;
  transform-origin: top left;
}
</style>
