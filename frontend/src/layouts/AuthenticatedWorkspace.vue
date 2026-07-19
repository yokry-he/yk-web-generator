<script setup lang="ts">
import { computed, provide } from 'vue'
import { RouterView, useRoute } from 'vue-router'

import { useWorkspace } from '../features/workspace/useWorkspace'
import { workspaceContextKey } from '../features/workspace/workspaceContext'
import QualityGateDialog from '../features/workspace/QualityGateDialog.vue'
import AppShell from './AppShell.vue'

const workspace = useWorkspace()
const route = useRoute()
const isStandaloneRoute = computed(() => route.meta.standalone === true)

provide(workspaceContextKey, workspace)
</script>

<template>
  <main
    v-if="isStandaloneRoute"
    class="app-shell standalone-page"
    :data-theme="workspace.activeTheme"
  >
    <RouterView />
    <QualityGateDialog />
  </main>
  <AppShell v-else>
    <RouterView />
    <QualityGateDialog />
  </AppShell>
</template>
