<script setup lang="ts">
import { useWorkspaceContext } from "../features/workspace/workspaceContext";

const { liveMessage } = useWorkspaceContext();
</script>

<template>
  <main id="main" class="workspace-content">
    <slot />
    <div class="sr-only" aria-live="polite">{{ liveMessage }}</div>
  </main>
</template>
