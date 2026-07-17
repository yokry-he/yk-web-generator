<script setup lang="ts">
import { NButton } from 'naive-ui'
import { builderT } from '../builderI18n'

import type { SaveStatus } from '../session/types'

const props = defineProps<{ active?: 'content' | 'theme' | 'version' | 'template' | 'save'; saveStatus: SaveStatus; disabled?: boolean }>()
const emit = defineEmits<{ content: [trigger: HTMLElement]; theme: [trigger: HTMLElement]; version: [trigger?: HTMLElement]; template: [trigger?: HTMLElement]; save: []; retry: [] }>()

function commitSaveAction(): void {
  if (props.saveStatus === 'error') emit('retry')
  else emit('save')
}
</script>

<template>
  <nav class="builder-mobile-actions" :aria-label="builderT('builder.mobile.label')" data-compact-navigation>
    <NButton size="small" class="builder-mobile-actions__button" :type="active === 'content' ? 'primary' : 'default'" :aria-pressed="active === 'content'" :disabled="disabled" @click="emit('content', $event.currentTarget as HTMLElement)">{{ builderT('builder.mobile.content') }}</NButton>
    <NButton size="small" class="builder-mobile-actions__button" :type="active === 'theme' ? 'primary' : 'default'" :aria-pressed="active === 'theme'" :disabled="disabled" @click="emit('theme', $event.currentTarget as HTMLElement)">{{ builderT('builder.mobile.theme') }}</NButton>
    <NButton size="small" class="builder-mobile-actions__button" :type="active === 'version' ? 'primary' : 'default'" :disabled="disabled" @click="emit('version', $event.currentTarget as HTMLElement)">{{ builderT('builder.mobile.version') }}</NButton>
    <NButton size="small" class="builder-mobile-actions__button" :type="active === 'template' ? 'primary' : 'default'" :disabled="disabled" @click="emit('template', $event.currentTarget as HTMLElement)">{{ builderT('builder.mobile.template') }}</NButton>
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
