<script setup lang="ts">
import { ref } from "vue";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import AppContent from "./AppContent.vue";
import AppFooter from "./AppFooter.vue";
import AppSidebar from "./AppSidebar.vue";
import AppTopbar from "./AppTopbar.vue";

const { activeTheme, t } = useWorkspaceContext();

const isSidebarCollapsed = ref(false);
const isMobileNavOpen = ref(false);
</script>

<template>
  <div
    class="app-shell"
    :class="{
      'is-sidebar-collapsed': isSidebarCollapsed,
      'is-mobile-nav-open': isMobileNavOpen,
    }"
    :data-theme="activeTheme"
  >
    <a class="skip-link" href="#main">{{ t("skipToMain") }}</a>

    <AppSidebar
      v-model:collapsed="isSidebarCollapsed"
      v-model:mobile-open="isMobileNavOpen"
    />

    <section class="workspace">
      <AppTopbar />
      <AppContent>
        <slot />
      </AppContent>
      <AppFooter />
    </section>
  </div>
</template>
