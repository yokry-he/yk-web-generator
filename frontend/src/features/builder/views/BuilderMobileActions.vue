<script setup lang="ts">
import { NButton } from 'naive-ui'

import type { SaveStatus } from '../session/types'

const props = defineProps<{ active?: 'content' | 'theme' | 'version' | 'template' | 'save'; saveStatus: SaveStatus; disabled?: boolean }>()
const emit = defineEmits<{ content: [trigger: HTMLElement]; theme: []; version: [trigger?: HTMLElement]; template: [trigger?: HTMLElement]; save: []; retry: [] }>()

function commitSaveAction(): void {
  if (props.saveStatus === 'error') emit('retry')
  else emit('save')
}
</script>

<template>
  <nav class="builder-mobile-actions" aria-label="移动编辑操作" data-compact-navigation>
    <NButton size="small" class="builder-mobile-actions__button" :type="active === 'content' ? 'primary' : 'default'" :disabled="disabled" @click="emit('content', $event.currentTarget as HTMLElement)">内容</NButton>
    <NButton size="small" class="builder-mobile-actions__button" :type="active === 'theme' ? 'primary' : 'default'" :disabled="disabled" title="主题编辑暂不可用" @click="emit('theme')">主题</NButton>
    <NButton size="small" class="builder-mobile-actions__button" :type="active === 'version' ? 'primary' : 'default'" :disabled="disabled" @click="emit('version', $event.currentTarget as HTMLElement)">版本</NButton>
    <NButton size="small" class="builder-mobile-actions__button" :type="active === 'template' ? 'primary' : 'default'" :disabled="disabled" @click="emit('template', $event.currentTarget as HTMLElement)">模板</NButton>
    <NButton
      class="builder-mobile-actions__button"
      size="small"
      :type="saveStatus === 'error' ? 'warning' : 'primary'"
      :loading="saveStatus === 'saving' || saveStatus === 'retrying'"
      :disabled="disabled"
      :aria-label="saveStatus === 'error' ? '重试' : '保存'"
      @click="commitSaveAction"
    >
      {{ saveStatus === 'error' ? '重试' : '保存' }}
    </NButton>
  </nav>
</template>
