<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NDropdown } from 'naive-ui'
import { builderT } from '../builderI18n'

import type { SaveStatus } from '../session/types'

const props = withDefaults(defineProps<{
  active?: 'content' | 'theme' | 'version' | 'template' | 'save'
  saveStatus: SaveStatus
  canUndo?: boolean
  canRedo?: boolean
  disabled?: boolean
}>(), { canUndo: false, canRedo: false, disabled: false })
const emit = defineEmits<{
  content: [trigger: HTMLElement]
  theme: [trigger: HTMLElement]
  version: [trigger?: HTMLElement]
  template: [trigger?: HTMLElement]
  undo: []
  redo: []
  save: []
  retry: []
}>()
const menuTrigger = ref<HTMLElement>()
const menuOptions = computed(() => [
  { key: 'undo', label: builderT('builder.undo'), disabled: props.disabled || !props.canUndo },
  { key: 'redo', label: builderT('builder.redo'), disabled: props.disabled || !props.canRedo },
  { key: 'version', label: builderT('builder.mobile.version'), disabled: props.disabled },
  { key: 'template', label: builderT('builder.mobile.template'), disabled: props.disabled },
])

function selectMenu(key: string): void {
  if (key === 'undo' && props.canUndo) emit('undo')
  else if (key === 'redo' && props.canRedo) emit('redo')
  else if (key === 'version') emit('version', menuTrigger.value)
  else if (key === 'template') emit('template', menuTrigger.value)
}

function commitSaveAction(): void {
  if (props.saveStatus === 'error') emit('retry')
  else emit('save')
}
</script>

<template>
  <nav class="builder-mobile-actions" :aria-label="builderT('builder.mobile.label')" data-compact-navigation>
    <NButton size="small" class="builder-mobile-actions__button" :type="active === 'content' ? 'primary' : 'default'" :aria-pressed="active === 'content'" :disabled="disabled" @click="emit('content', $event.currentTarget as HTMLElement)">{{ builderT('builder.mobile.content') }}</NButton>
    <NButton size="small" class="builder-mobile-actions__button" :type="active === 'theme' ? 'primary' : 'default'" :aria-pressed="active === 'theme'" :disabled="disabled" @click="emit('theme', $event.currentTarget as HTMLElement)">{{ builderT('builder.mobile.theme') }}</NButton>
    <NDropdown :options="menuOptions" trigger="click" @select="selectMenu">
      <NButton
        size="small"
        class="builder-mobile-actions__button"
        :disabled="disabled"
        aria-haspopup="menu"
        :aria-label="builderT('builder.mobile.more')"
        @click="menuTrigger = $event.currentTarget as HTMLElement"
      >
        {{ builderT('builder.mobile.moreShort') }}
      </NButton>
    </NDropdown>
    <NButton
      class="builder-mobile-actions__button"
      size="small"
      :type="saveStatus === 'error' ? 'warning' : 'primary'"
      :loading="saveStatus === 'saving' || saveStatus === 'retrying'"
      :disabled="disabled"
      :aria-label="builderT(saveStatus === 'error' ? 'builder.retry' : 'builder.save.action')"
      @click="commitSaveAction"
    >
      {{ builderT(saveStatus === 'error' ? 'builder.retry' : 'builder.save.action') }}
    </NButton>
  </nav>
</template>
