<script setup lang="ts">
import { computed } from 'vue'
import { NButton } from 'naive-ui'
import { i18n } from '../../../i18n'

export type BuilderRailAction = 'pages' | 'components' | 'layers' | 'assets' | 'data' | 'themes' | 'history' | 'inspector'

const props = defineProps<{
  activeAction: BuilderRailAction | null
  resourceExpanded: boolean
  inspectorExpanded: boolean
  resourceControls?: string
  inspectorControls?: string
}>()
const emit = defineEmits<{ activate: [action: BuilderRailAction, trigger: HTMLElement] }>()

const groups = computed(() => [
  { title: i18n.global.t('studio.pageTools'), items: ['pages','components','layers','inspector'] as const },
  { title: i18n.global.t('studio.siteTools'), items: ['themes','assets','data'] as const },
  { title: i18n.global.t('studio.changes'), items: ['history'] as const },
])
function activate(action: BuilderRailAction, event: MouseEvent | KeyboardEvent): void {
  emit('activate', action, event.currentTarget as HTMLElement)
}

function expanded(action: BuilderRailAction): boolean {
  return action === 'inspector'
    ? props.inspectorExpanded
    : props.resourceExpanded && props.activeAction === action
}

function controls(action: BuilderRailAction): string | undefined {
  if (!expanded(action)) return undefined
  return action === 'inspector' ? props.inspectorControls : props.resourceControls
}
</script>

<template>
  <nav class="builder-tool-rail" :aria-label="i18n.global.t('builder.toolRail')">
    <div v-for="group in groups" :key="group.title" class="builder-tool-rail__group" role="group" :aria-label="group.title">
      <span class="builder-tool-rail__group-title">{{ group.title }}</span>
    <NButton
      v-for="action in group.items"
      :key="action"
      class="builder-tool-rail__button"
      quaternary
      :type="expanded(action) ? 'primary' : 'default'"
      :aria-pressed="expanded(action)"
      :aria-controls="controls(action)"
      @click="activate(action, $event)"
      @keydown.enter.prevent="activate(action, $event)"
      @keydown.space.prevent="activate(action, $event)"
    >
      {{ i18n.global.t(`builder.panels.${action}`) }}
    </NButton>
    </div>
  </nav>
</template>
