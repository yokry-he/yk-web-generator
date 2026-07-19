<script setup lang="ts">
import { RouterLink } from "vue-router";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import type { MessageKey } from "../i18n";

const props = defineProps<{
  collapsed: boolean;
  mobileOpen: boolean;
}>();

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
</script>

<template>
  <aside class="sidebar" id="app-sidebar" :aria-label="t('globalNavigation')">
    <div class="sidebar-header">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">YK</span>
        <div class="brand-copy">
          <p class="eyebrow">{{ t("brandEyebrow") }}</p>
          <h1>{{ t("appTitle") }}</h1>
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
        <RouterLink
          v-for="item in section.items"
          :key="item.id"
          class="nav-item"
          :class="{ active: activeView === item.id }"
          :to="routePathForView(item.id)"
          :aria-label="t(item.labelKey as MessageKey)"
          :data-label="t(item.labelKey as MessageKey)"
          @click="closeMobileNavigation"
        >
          <span
            class="nav-icon"
            :class="`nav-icon--${item.id}`"
            aria-hidden="true"
          />
          <span class="nav-label">{{ t(item.labelKey as MessageKey) }}</span>
        </RouterLink>
      </div>
    </nav>

    <button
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
