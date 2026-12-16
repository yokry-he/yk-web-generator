<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { builderT } from '../builderI18n'
import type { BuilderDocument } from '../core/types'
import { isManagementPage } from '../core/managementPage'
import { buildVisitorSite } from './export'

const props = defineProps<{ document: BuilderDocument; pageId: string }>()
const managementPage = computed(() => props.document.pages.some(page => page.id === props.pageId && isManagementPage(page)))
const html = ref('')
const failed = ref(false)
watch(() => [props.document, props.pageId], async (_, __, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  failed.value = false
  if (managementPage.value) { html.value = ''; return }
  try {
    const result = await buildVisitorSite(props.document, props.pageId)
    if (active) html.value = result
  } catch {
    if (active) { failed.value = true; html.value = '' }
  }
}, { immediate: true })
</script>

<template>
  <section v-if="managementPage" class="management-preview">
    <h2>{{ builderT('studio.managementPreviewTitle') }}</h2>
    <p>{{ builderT('studio.managementPreviewHelp') }}</p>
    <a :href="'/manage/' + encodeURIComponent(document.id) + '/products'" target="_blank" rel="noopener">{{ builderT('studio.openManagement') }}</a>
  </section>
  <p v-else-if="failed" role="alert">{{ builderT('builder.version.siteError') }}</p>
  <iframe v-else-if="html" sandbox="allow-scripts" :srcdoc="html" :title="builderT('builder.preview.enter')" />
  <p v-else role="status">{{ builderT('builder.version.loading') }}</p>
</template>

<style scoped>
.management-preview { max-width: 40rem; margin: 2rem auto; padding: 1.5rem; }
iframe { display:block; width:100%; height:calc(100dvh - 6rem); min-height:18rem; border:0; }
</style>
