<script setup lang="ts">
import { NButton } from 'naive-ui'
import IconRefresh from '@arco-design/web-vue/es/icon/icon-refresh'
import { useWorkspaceContext } from '../features/workspace/workspaceContext'
import ProjectSearchInput from './ProjectSearchInput.vue'

defineProps<{title: string; searchLabel: string; count: number; pending: boolean; hint?: string; source?: boolean; unavailable?: boolean; showCount: boolean}>()
const query = defineModel<string>({required:true})
const emit = defineEmits<{refresh: []}>()
const { t } = useWorkspaceContext()
</script>

<template>
  <section class="project-library" :aria-label="title">
    <header class="project-library-tools">
      <h2 class="project-library-title">{{ title }}
        <span v-if="showCount" class="project-library-count">{{ count }}</span>
      </h2>
      <template v-if="!unavailable">
        <ProjectSearchInput v-model="query" :label="searchLabel" :hint="hint" />
        <NButton class="library-refresh" quaternary :loading="pending" :disabled="pending"
          :title="t('refresh')" :aria-label="t('refresh')" @click="emit('refresh')">
          <template #icon><IconRefresh class="library-icon" aria-hidden="true" /></template>
        </NButton>
      </template>
    </header>
    <div v-if="count" class="project-library-columns" aria-hidden="true">
      <span class="library-name-label">{{ t('projectName') }}</span>
      <span>{{ t(source ? 'stack' : 'version') }}</span>
      <span>{{ t('updatedAt') }}</span><span class="library-action-label">{{ t('actions') }}</span>
    </div>
    <slot />
  </section>
</template>
