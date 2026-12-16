<script lang="ts">
export function filterProjects<T>(items: T[], query: string, fields: (item: T) => (string | undefined)[]): T[] {
  const term = query.trim().toLowerCase()
  return term ? items.filter(item => fields(item).some(field => field?.toLowerCase().includes(term))) : items
}
</script>

<script setup lang="ts">
import { useId } from 'vue'
import { NInput } from 'naive-ui'
import IconSearch from '@arco-design/web-vue/es/icon/icon-search'

defineProps<{ label: string; hint?: string }>()
const query = defineModel<string>({ required: true })
const hintId = useId()

function clearOnEscape(event: KeyboardEvent) {
  if (event.isComposing || !query.value) return
  event.stopPropagation()
  query.value = ''
}
</script>

<template>
  <div class="project-search">
    <NInput v-model:value="query" clearable :placeholder="label"
      :input-props="{ role: 'searchbox', 'aria-label': label, 'aria-describedby': hint ? hintId : undefined }"
      @keydown.esc="clearOnEscape">
      <template #prefix><IconSearch class="search-glyph" aria-hidden="true" /></template>
    </NInput>
    <p v-if="hint" :id="hintId" class="project-search__hint">{{ hint }}</p>
  </div>
</template>

<style scoped>
.project-search {
  width: min(100%, 28rem);
  min-width: 0;
  margin-block-end: 0.75rem;
}
.search-glyph { display:block; width:16px; height:16px; }
.project-search__hint {
  margin: 0.375rem 0 0;
  color: var(--muted);
  font-size: 0.875rem;
  line-height: 1.5;
}
</style>
