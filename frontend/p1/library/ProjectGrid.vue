<script setup lang="ts">
import { computed } from 'vue'
import { look, type Project } from '../studio'
import { LoopCarousel } from '../ui'
import ProjectTile from './ProjectTile.vue'

const props = defineProps<{
  items: readonly Project[]
  recent?: boolean
}>()
const slides = computed(() => props.items.map(({ id, name }) => ({ key: id, label: name })))
const emit = defineEmits<{ action: [key: string, project: Project] }>()
function action(key: string, project: Project) {
  emit('action', key, project)
}
</script>

<template>
  <LoopCarousel
    v-if="recent && items.length > 1"
    class="recent"
    :slides="slides"
    :motion="look.motion"
    :label="$t('recent')"
    :previous-label="$t('previousProject')"
    :next-label="$t('nextProject')"
  >
    <template #default="{ index }">
      <ProjectTile :project="items[index]" recent @action="action" />
    </template>
  </LoopCarousel>
  <div v-else class="card-grid" :class="{ recent }">
    <ProjectTile
      v-for="project in items"
      :key="project.id"
      :project="project"
      :recent="recent"
      @action="action"
    />
  </div>
</template>

<style scoped>
.recent {
  --gallery-shadow: var(--shadow), 0 8px 22px -6px color-mix(in srgb, var(--ink) 20%, transparent);
  --tile-meta-height: 4.9rem;
  --orbit-axis: calc(50% - var(--tile-meta-height) / 2);
  --tile-title: clamp(1.14rem, 1.43cqw, 1.45rem);
  --tile-detail: clamp(0.95rem, 1.1cqw, 1.1rem);
}
@container workspace (min-width: 1100px) {
  .card-grid:not(.recent) {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
</style>
