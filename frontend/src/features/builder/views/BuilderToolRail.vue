<script setup lang="ts">
import { NButton } from 'naive-ui'

export type BuilderRailAction = 'pages' | 'components' | 'layers' | 'inspector'

defineProps<{ activeAction: BuilderRailAction | null; inspectorExpanded: boolean }>()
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
</script>

<template>
  <nav class="builder-tool-rail" aria-label="编辑工具">
    <NButton
      v-for="action in actions"
      :key="action.id"
      class="builder-tool-rail__button"
      quaternary
      :type="activeAction === action.id || action.id === 'inspector' && inspectorExpanded ? 'primary' : 'default'"
      :aria-pressed="activeAction === action.id || action.id === 'inspector' && inspectorExpanded"
      :aria-controls="action.id === 'inspector' ? 'builder-inspector-panel' : 'builder-resource-panel'"
      @click="activate(action.id, $event)"
    >
      {{ action.label }}
    </NButton>
  </nav>
</template>
