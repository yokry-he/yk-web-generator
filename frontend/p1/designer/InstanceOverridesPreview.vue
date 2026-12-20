<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { NRadioButton, NRadioGroup } from 'naive-ui'
import { mergeMedia, useAssets } from './assets'
import { resolveInstance } from './instances'
import LibraryPreview from './LibraryPreview.vue'
import type { DesignDoc, DesignNode, NodePatch } from './model'

const props = defineProps<{ doc: DesignDoc; source: DesignNode; node: DesignNode; patch: NodePatch }>()
const builtin = useAssets()
const assets = computed(() => mergeMedia(builtin.value, props.doc.media))
const id = useId()
const mode = ref('after')
const sample = computed(() => resolveInstance(
  mode.value === 'after' ? { ...props.node, ...props.patch } : props.node, props.source,
))
</script>

<template>
  <div class="instance-reset-preview">
    <NRadioGroup v-model:value="mode" :name="id" aria-label="还原预览版本" size="small">
      <NRadioButton value="before">还原前</NRadioButton>
      <NRadioButton value="after">还原后</NRadioButton>
    </NRadioGroup>
    <LibraryPreview :doc="doc" :assets="assets" :node="sample" />
  </div>
</template>

<style scoped>
.instance-reset-preview {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  margin-bottom: 10px;
}
</style>
