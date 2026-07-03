<script setup lang="ts">
import { computed, provide } from "vue";
import { RouterView, useRoute } from "vue-router";
import { useWorkspace } from "./features/workspace/useWorkspace";
import { workspaceContextKey } from "./features/workspace/workspaceContext";
import AppShell from "./layouts/AppShell.vue";

const workspace = useWorkspace();
const route = useRoute();
const isStandaloneRoute = computed(() => route.meta.standalone === true);

provide(workspaceContextKey, workspace);
</script>

<template>
  <main
    v-if="isStandaloneRoute"
    class="app-shell standalone-page"
    :data-theme="workspace.activeTheme"
  >
    <RouterView />
  </main>
  <AppShell v-else>
    <RouterView />
  </AppShell>
</template>
