<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { NConfigProvider } from "naive-ui";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import AppearanceDrawer from "../features/appearance/AppearanceDrawer.vue";
import { useAppearance } from "../features/appearance/useAppearance";
import { workbenchTheme } from "../features/appearance/naiveTheme";
import AppContent from "./AppContent.vue";
import AppSidebar from "./AppSidebar.vue";
import AppTopbar from "./AppTopbar.vue";

const { route, t } = useWorkspaceContext();
const { opened, effective, open, cancel, apply, update, reset } = useAppearance();
const themeOverrides = computed(() => workbenchTheme(effective.value.style, effective.value.density));
const hasOpenedAppearance = ref(false);
const contentRef = ref<InstanceType<typeof AppContent> | null>(null);
let initialScroll = 0;

const isSidebarCollapsed = ref(false);
const isMobileNavOpen = ref(false);
const sidebarRef = ref<InstanceType<typeof AppSidebar> | null>(null);

function toggleMobileNav() {
  if (opened.value) void cancelAppearance();
  isMobileNavOpen.value = !isMobileNavOpen.value;
}

function openAppearance() {
  if (opened.value) return;
  initialScroll = contentRef.value?.scrollPosition() ?? 0;
  closeMobileNav();
  hasOpenedAppearance.value = true;
  open();
}

async function cancelAppearance() {
  if (!opened.value) return;
  const currentPage = route.fullPath;
  cancel();
  // 紧凑布局可能缩短滚动范围，待原布局恢复后再还原阅读位置。
  await nextTick();
  if (currentPage === route.fullPath) contentRef.value?.restoreScroll(initialScroll);
}

function closeMobileNav() {
  isMobileNavOpen.value = false;
}

watch(() => route.fullPath, () => {
  // 浏览器前进、后退或跳转到其他项目时，旧页面的试用和滚动快照同时失效。
  cancel();
  closeMobileNav();
});

function onKeydown(event: KeyboardEvent) {
  if (!isMobileNavOpen.value) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeMobileNav();
  }
  if (event.key === "Tab") {
    const el = sidebarRef.value?.$el as HTMLElement | undefined;
    const controls = Array.from(el?.querySelectorAll<HTMLElement>('.mobile-nav-button, .nav-item') ?? []);
    const edge = event.shiftKey ? controls[0] : controls.at(-1);
    if (edge === document.activeElement) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
    }
  }
}

// 抽屉仅存在于 ≤980px；窗口放大回桌面断点时自动收起，避免状态滞留
const desktopMedia =
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(min-width: 981px)")
    : null;

const isDesktop = ref(desktopMedia?.matches ?? true);
const topNavigation = computed(() => isDesktop.value && effective.value.layout === "top");
const collapsed = computed(() => isDesktop.value && (effective.value.layout === "rail" ||
  (effective.value.layout === "sidebar" && isSidebarCollapsed.value)));
function onDesktopMediaChange(event: MediaQueryListEvent) {
  isDesktop.value = event.matches;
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
  if (!isDesktop.value && !opened.value) document.querySelector<HTMLElement>(".topbar-nav-button")?.focus();
});
</script>

<template>
  <div
    class="app-shell studio-shell"
    :class="{
      'is-sidebar-collapsed': collapsed,
      'is-mobile-nav-open': isMobileNavOpen,
    }"
    :data-style="effective.style"
    :data-layout="effective.layout"
    :data-density="effective.density"
  >
    <NConfigProvider abstract preflight-style-disabled :theme-overrides="themeOverrides">
      <a class="skip-link" href="#main" :inert="isMobileNavOpen || undefined">{{ t("skipToMain") }}</a>

      <AppSidebar
        v-if="!topNavigation"
        ref="sidebarRef"
        v-model:mobile-open="isMobileNavOpen"
        :collapsed="collapsed"
        :collapsible="effective.layout === 'sidebar'"
        @update:collapsed="isSidebarCollapsed = $event"
      />

      <section class="workspace" :inert="isMobileNavOpen || undefined">
        <AppTopbar
          :mobile-nav-open="isMobileNavOpen"
          :appearance-open="opened"
          :top-navigation="topNavigation"
          @toggle-mobile-nav="toggleMobileNav"
          @open-appearance="openAppearance"
        />
        <AppContent ref="contentRef">
          <slot />
        </AppContent>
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
      <AppearanceDrawer
        v-if="hasOpenedAppearance"
        :show="opened"
        :value="effective"
        @update="update"
        @reset="reset"
        @apply="apply"
        @cancel="cancelAppearance"
      />
    </NConfigProvider>
  </div>
</template>
