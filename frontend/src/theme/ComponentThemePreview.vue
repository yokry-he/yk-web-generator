<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'

const VueComponentThemePreview = defineAsyncComponent(() => import('./VueComponentThemePreview.vue'))
const ReactComponentThemePreview = defineAsyncComponent(() => import('./ReactComponentThemePreview.vue'))

const props = defineProps<{
  libraryId: string
  libraryLabel: string
  themeName: string
  mode: string
  colors: Record<string, string>
  variant?: 'compact' | 'full'
}>()

const isReactLibrary = computed(() => ['ant-design', 'mui', 'chakra-ui', 'mantine', 'arco-react'].includes(props.libraryId))
</script>

<template>
  <ReactComponentThemePreview
    v-if="isReactLibrary"
    :library-id="libraryId"
    :library-label="libraryLabel"
    :theme-name="themeName"
    :mode="mode"
    :colors="colors"
    :variant="variant ?? 'compact'"
  />
  <VueComponentThemePreview
    v-else
    :library-id="libraryId"
    :library-label="libraryLabel"
    :theme-name="themeName"
    :mode="mode"
    :colors="colors"
    :variant="variant ?? 'compact'"
  />
</template>
