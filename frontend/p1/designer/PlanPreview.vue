<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import { NSelect } from 'naive-ui'
import { IconDesktop, IconMobile } from '@arco-design/web-vue/es/icon'
import type { DesignDoc, DesignPage } from './model'
import { deviceWidth } from './responsive'
import CanvasSurface from './CanvasSurface.vue'
import Tool from '../Tool.vue'

const props = defineProps<{ pages: DesignPage[]; assets: Record<string, string>; doc: DesignDoc }>()
const device = ref<'desktop' | 'mobile'>('desktop')
const view = ref(0)
const preview = ref<HTMLElement>()
const { width } = useElementSize(preview)
const paper = computed(() =>
  deviceWidth(device.value, device.value === 'desktop' ? 1100 : 390, props.doc.breakpoints),
)
const current = computed(() => props.pages[view.value] ?? props.pages[0])
watch(current, () => preview.value?.scrollTo(0, 0))
</script>
<template>
  <template v-if="current">
    <div class="plan-heading">
      <NSelect
        class="plan-select"
        size="small"
        :value="pages.indexOf(current)"
        :options="pages.map((p, i) => ({ label: p.name, value: i }))"
        aria-label="预览提案页面"
        @update:value="view = $event"
      />
      <Tool label="桌面提案" :aria-pressed="device === 'desktop'" @click="device = 'desktop'"
        ><IconDesktop
      /></Tool>
      <Tool label="手机提案" :aria-pressed="device === 'mobile'" @click="device = 'mobile'"
        ><IconMobile
      /></Tool>
    </div>
    <div ref="preview" class="plan-preview" role="region" aria-label="提案预览" tabindex="0">
      <div
        v-if="width"
        class="plan-paper"
        inert
        :style="{ width: paper + 'px', zoom: Math.min(1, width / paper) }"
      >
        <CanvasSurface
          :key="current.id"
          :page="current"
          :device="device"
          :assets="assets"
          :variables="doc.variables"
          :stack-at="doc.breakpoints?.stackAt"
          :selected-id="null"
          :preview="true"
        />
      </div>
    </div>
  </template>
</template>
<style scoped>
.plan-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
.plan-select {
  flex: 1;
  min-width: 0;
}
.plan-preview {
  height: clamp(220px, 38dvh, 420px);
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: color-mix(in srgb, var(--accent) 5%, var(--surface));
}
.plan-paper {
  margin-inline: auto;
  background: #fff;
  color: #172033;
}
</style>
