<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import AppContent from "./AppContent.vue";
import AppFooter from "./AppFooter.vue";
import AppSidebar from "./AppSidebar.vue";
import AppTopbar from "./AppTopbar.vue";

const { activeTheme, t } = useWorkspaceContext();

const isSidebarCollapsed = ref(false);
const isMobileNavOpen = ref(false);
const sidebarRef = ref<InstanceType<typeof AppSidebar> | null>(null);

function toggleMobileNav() {
  isMobileNavOpen.value = !isMobileNavOpen.value;
}

function closeMobileNav() {
  isMobileNavOpen.value = false;
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && isMobileNavOpen.value) {
    event.preventDefault();
    closeMobileNav();
  }
}

// 抽屉仅存在于 ≤980px；窗口放大回桌面断点时自动收起，避免状态滞留
const desktopMedia =
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(min-width: 981px)")
    : null;

function onDesktopMediaChange(event: MediaQueryListEvent) {
  if (event.matches) closeMobileNav();
}

if (typeof window !== "undefined") {
  window.addEventListener("keydown", onKeydown);
}
desktopMedia?.addEventListener("change", onDesktopMediaChange);

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
  desktopMedia?.removeEventListener("change", onDesktopMediaChange);
});

watch(isMobileNavOpen, async (open) => {
  await nextTick();
  if (open) {
    const sidebarEl = sidebarRef.value?.$el as HTMLElement | undefined;
    sidebarEl
      ?.querySelector<HTMLElement>(".mobile-nav-button")
      ?.focus();
    return;
  }
  document.querySelector<HTMLElement>(".topbar-nav-button")?.focus();
});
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
      ref="sidebarRef"
      v-model:collapsed="isSidebarCollapsed"
      v-model:mobile-open="isMobileNavOpen"
    />

    <section class="workspace" :inert="isMobileNavOpen ? '' : undefined">
      <AppTopbar
        :mobile-nav-open="isMobileNavOpen"
        @toggle-mobile-nav="toggleMobileNav"
      />
      <AppContent>
        <slot />
      </AppContent>
      <AppFooter />
    </section>

    <button
      v-if="isMobileNavOpen"
      class="sidebar-scrim"
      type="button"
      tabindex="-1"
      :aria-label="t('closeNavigation')"
      @click="closeMobileNav"
      @wheel.prevent
      @touchmove.prevent
    />
  </div>
</template>
