<script setup lang="ts">
import { NButton } from 'naive-ui'

export type BuilderRailAction = 'pages' | 'components' | 'layers' | 'inspector'

const props = defineProps<{
  activeAction: BuilderRailAction | null
  resourceExpanded: boolean
  inspectorExpanded: boolean
  resourceControls?: string
  inspectorControls?: string
}>()
const emit = defineEmits<{ activate: [action: BuilderRailAction, trigger: HTMLElement] }>()

const actions: Array<{ id: BuilderRailAction; label: string }> = [
  { id: 'pages', label: '页面' },
  { id: 'components', label: '组件' },
  { id: 'layers', label: '图层' },
  { id: 'inspector', label: '属性' },
]

function activate(action: BuilderRailAction, event: MouseEvent): void {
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
  <nav class="builder-tool-rail" aria-label="编辑工具">
    <NButton
      v-for="action in actions"
      :key="action.id"
      class="builder-tool-rail__button"
      quaternary
      :type="expanded(action.id) ? 'primary' : 'default'"
      :aria-pressed="expanded(action.id)"
      :aria-controls="controls(action.id)"
      @click="activate(action.id, $event)"
    >
      {{ action.label }}
    </NButton>
  </nav>
</template>
