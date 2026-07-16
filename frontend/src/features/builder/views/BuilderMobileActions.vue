<script setup lang="ts">
import { NButton } from 'naive-ui'

defineProps<{ active?: 'content' | 'theme' | 'version' | 'save'; saveLoading?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ content: [trigger: HTMLElement]; theme: []; version: []; save: [] }>()
</script>

<template>
  <nav class="builder-mobile-actions" aria-label="移动编辑操作" data-compact-navigation>
    <NButton class="builder-mobile-actions__button" :type="active === 'content' ? 'primary' : 'default'" :disabled="disabled" @click="emit('content', $event.currentTarget as HTMLElement)">内容</NButton>
    <NButton class="builder-mobile-actions__button" :type="active === 'theme' ? 'primary' : 'default'" :disabled="disabled" title="主题编辑暂不可用" @click="emit('theme')">主题</NButton>
    <NButton class="builder-mobile-actions__button" :type="active === 'version' ? 'primary' : 'default'" :disabled="disabled" @click="emit('version')">版本</NButton>
    <NButton class="builder-mobile-actions__button" type="primary" :loading="saveLoading" :disabled="disabled" @click="emit('save')">保存</NButton>
  </nav>
</template>
