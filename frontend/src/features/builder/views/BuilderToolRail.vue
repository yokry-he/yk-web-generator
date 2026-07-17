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

const actions = computed<Array<{ id: BuilderRailAction; label: string }>>(() => [
  { id: 'pages', label: i18n.global.t('builder.panels.pages') },
  { id: 'components', label: i18n.global.t('builder.panels.components') },
  { id: 'layers', label: i18n.global.t('builder.panels.layers') },
  { id: 'assets', label: i18n.global.t('builder.panels.assets') },
  { id: 'data', label: i18n.global.t('builder.panels.data') },
  { id: 'themes', label: i18n.global.t('builder.panels.themes') },
  { id: 'history', label: i18n.global.t('builder.panels.history') },
  { id: 'inspector', label: i18n.global.t('builder.panels.inspector') },
])

function activate(action: BuilderRailAction, event: MouseEvent | KeyboardEvent): void {
  emit('activate', action, event.currentTarget as HTMLElement)
}

function expanded(action: BuilderRailAction): boolean {
  if (action === 'history') return false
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
    <NButton
      v-for="action in actions"
      :key="action.id"
      class="builder-tool-rail__button"
      quaternary
      :type="expanded(action.id) ? 'primary' : 'default'"
      :aria-pressed="expanded(action.id)"
      :aria-controls="controls(action.id)"
      @click="activate(action.id, $event)"
      @keydown.enter.prevent="activate(action.id, $event)"
      @keydown.space.prevent="activate(action.id, $event)"
    >
      {{ action.label }}
    </NButton>
  </nav>
</template>
