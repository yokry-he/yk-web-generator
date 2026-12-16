<script setup lang="ts">
import { useWorkspaceContext } from '../features/workspace/workspaceContext'
const { route, router, t } = useWorkspaceContext()

function select(source: boolean) {
  const query = { ...route.query }
  if (source) query.type = 'source'
  else delete query.type
  void router.push({ path: route.path, query })
}
</script>

<template>
  <nav class="studio-type-switch" :aria-label="t('projectType')">
    <button type="button" :aria-pressed="route.query.type !== 'source'" @click="select(false)">{{ t('studio.visual') }}</button>
    <button type="button" :aria-pressed="route.query.type === 'source'" @click="select(true)">{{ t('studio.source') }}</button>
  </nav>
</template>
