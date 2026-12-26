<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { NCheckbox, NRadioButton, NRadioGroup } from 'naive-ui'
import { mergeMedia, useAssets } from './assets'
import { instanceParent } from './instanceState'
import { previewInOwner } from './instanceSlots'
import { componentTitle } from './reusableCatalog'
import { resolveInstance } from './instances'
import LibraryPreview from './LibraryPreview.vue'
import type { DesignDoc, DesignNode, NodePatch } from './model'

const props = defineProps<{ doc: DesignDoc; source: DesignNode; node: DesignNode; patch: NodePatch; switching?: boolean }>()
const builtin = useAssets()
const assets = computed(() => mergeMedia(builtin.value, props.doc.media))
const id = useId()
const mode = ref('after')
const parent = computed(() => instanceParent(props.doc, props.node.id))
const inContext = ref(false)
const sample = computed(() => {
  const item = mode.value === 'after' ? { ...props.node, ...props.patch } : props.node
  const owner = inContext.value && parent.value
  return (owner && previewInOwner(owner, item)) || resolveInstance(item, props.source)
})
</script>

<template>
  <div class="instance-reset-preview">
    <NRadioGroup v-model:value="mode" :name="id" :aria-label="switching ? '切换预览版本' : '还原预览版本'" size="small">
      <NRadioButton value="before">{{ switching ? '切换前' : '还原前' }}</NRadioButton>
      <NRadioButton value="after">{{ switching ? '切换后' : '还原后' }}</NRadioButton>
    </NRadioGroup>
    <NCheckbox v-if="parent" v-model:checked="inContext">
      在外层组件中预览 · {{ componentTitle(parent) }}
    </NCheckbox>
    <LibraryPreview :doc="doc" :assets="assets" :node="sample" />
  </div>
</template>

<style scoped>
.instance-reset-preview {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  margin-bottom: 10px;
  overflow-wrap: anywhere;
}
</style>
