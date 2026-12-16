<script setup lang="ts">
import { computed } from 'vue'
import { isInlineImage } from '../../../../core/inlineImage'
import { PERSONAL_PACKAGE_ASSET_METADATA } from '../../catalog/officialMetadata'
import { packageImage } from '../../runtime/image'

const props = defineProps<{ src: string; alt: string; aspectRatio: string; fit: 'cover' | 'contain' }>()
const source = computed(() => {
  if (typeof props.src !== 'string' || !props.alt?.trim()) return undefined
  if (isInlineImage(props.src)) return props.src
  const asset = PERSONAL_PACKAGE_ASSET_METADATA.find(item => item.kind === 'image' && (item.id === props.src || item.path === props.src))
  return asset && packageImage(asset.path)
})
const ratios: Record<string, string> = { natural: 'auto', '16:9': '16 / 9', '4:3': '4 / 3', '1:1': '1 / 1', '3:4': '3 / 4' }
</script>

<template>
  <img v-if="source" class="personal-image" :src="source" :alt="alt" :style="{ aspectRatio: ratios[aspectRatio] ?? 'auto', objectFit: fit === 'contain' ? 'contain' : 'cover' }" decoding="async" data-personal-primitive data-static-fallback>
  <p v-else class="personal-image__fallback" data-personal-primitive data-static-fallback>{{ alt }}</p>
</template>

<style scoped>
.personal-image {
  display: block;
  inline-size: 100%;
  block-size: auto;
  min-inline-size: 0;
  border-radius: var(--personal-image-radius, .75rem);
  background-color: var(--personal-color-surface, #f4f6f4);
}
.personal-image__fallback { margin: 0; color: var(--personal-color-muted); overflow-wrap: anywhere; }
</style>
