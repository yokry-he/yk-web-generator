<script setup lang="ts">
import { RouterLink } from "vue-router";
import IconFolder from "@arco-design/web-vue/es/icon/icon-folder";
import IconLayout from "@arco-design/web-vue/es/icon/icon-layout";
import IconCode from "@arco-design/web-vue/es/icon/icon-code";
import IconPalette from "@arco-design/web-vue/es/icon/icon-palette";
import IconLayers from "@arco-design/web-vue/es/icon/icon-layers";
import IconSend from "@arco-design/web-vue/es/icon/icon-send";
import IconHistory from "@arco-design/web-vue/es/icon/icon-history";
import IconSettings from "@arco-design/web-vue/es/icon/icon-settings";
import type { ViewId } from "../router/routes";
import { ref, type Component } from "vue";
import { NTooltip } from "naive-ui";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import type { MessageKey } from "../i18n";

const props = defineProps<{
  collapsed: boolean;
  collapsible: boolean;
  mobileOpen: boolean;
}>();

const menuIcons = {
  projects: IconFolder, templates: IconLayout, generator: IconCode, themes: IconPalette,
  presets: IconLayers, deployment: IconSend, runs: IconHistory, settings: IconSettings,
} satisfies Record<ViewId, Component>;

const emit = defineEmits<{
  "update:collapsed": [value: boolean];
  "update:mobileOpen": [value: boolean];
}>();

const {
  activeView,
  navigationSections,
  routePathForView,
  t,
} = useWorkspaceContext();

function toggleCollapsed() {
  emit("update:collapsed", !props.collapsed);
}

function toggleMobileOpen() {
  emit("update:mobileOpen", !props.mobileOpen);
}

function closeMobileNavigation() {
  emit("update:mobileOpen", false);
}

const hoveredMenu = ref<ViewId | null>(null);
const focusedMenu = ref<ViewId | null>(null);
function showFocusedMenu(event: FocusEvent, id: ViewId) {
  const target = event.currentTarget;
  focusedMenu.value = target instanceof HTMLElement && target.matches(":focus-visible") ? id : null;
}
function dismissTooltip() {
  hoveredMenu.value = focusedMenu.value = null;
}
</script>

<template>
  <aside class="sidebar" id="app-sidebar" :aria-label="t('globalNavigation')"
    :role="mobileOpen ? 'dialog' : undefined" :aria-modal="mobileOpen || undefined">
    <div class="sidebar-header">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">YK</span>
        <div class="brand-copy">
          <span class="studio-brand-name">YK Studio</span>
        </div>
      </div>

      <button
        class="sidebar-icon-button mobile-nav-button"
        type="button"
        :aria-label="mobileOpen ? t('closeNavigation') : t('openNavigation')"
        :aria-expanded="mobileOpen"
        @click="toggleMobileOpen"
      >
        <span class="menu-glyph" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      </button>
    </div>

    <nav class="nav-list">
      <div
        v-for="section in navigationSections"
        :key="section.sectionKey"
        class="nav-section"
      >
        <span class="nav-section-title">{{
          t(section.sectionKey as MessageKey)
        }}</span>
        <NTooltip
          v-for="item in section.items"
          :key="item.id"
          placement="right"
          trigger="manual"
          :show="collapsed && (hoveredMenu ?? focusedMenu) === item.id"
        >
          <template #trigger>
            <RouterLink
              class="nav-item"
              :class="{ active: activeView === item.id }"
              :to="routePathForView(item.id)"
              :aria-label="t(item.labelKey as MessageKey)"
              @mouseenter="hoveredMenu = item.id"
              @mouseleave="hoveredMenu = null"
              @focus="showFocusedMenu($event, item.id)"
              @blur="focusedMenu = null"
              @keydown.esc="dismissTooltip"
              @click="dismissTooltip(); closeMobileNavigation()"
            >
              <component :is="menuIcons[item.id]" class="workbench-menu-icon" aria-hidden="true" />
              <span class="nav-label">{{ t(item.labelKey as MessageKey) }}</span>
            </RouterLink>
          </template>
          <span role="tooltip">{{ t(item.labelKey as MessageKey) }}</span>
        </NTooltip>
      </div>
    </nav>

    <button
      v-if="collapsible"
      class="sidebar-icon-button sidebar-collapse-button"
      type="button"
      :aria-label="collapsed ? t('expandNavigation') : t('collapseNavigation')"
      :aria-pressed="collapsed"
      @click="toggleCollapsed"
    >
      <span class="collapse-glyph" aria-hidden="true" />
    </button>
  </aside>
</template>
