<script setup lang="ts">
import { useWorkspaceContext } from "../features/workspace/workspaceContext";

const { t } = useWorkspaceContext();
const currentYear = new Date().getFullYear();
</script>

<template>
  <footer class="workspace-footer">
    <span class="workspace-footer__brand">{{ t("appTitle") }}</span>
    <span class="workspace-footer__meta">Copyright {{ currentYear }} YK</span>
  </footer>
</template>
