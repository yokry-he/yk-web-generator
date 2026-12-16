<script setup lang="ts">
import { computed } from "vue";
import { NButton } from "naive-ui";
import ComponentThemePreview from "../theme/ComponentThemePreview.vue";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import type { ComponentLibraryOption } from "../theme/colorTheme";
import type { ThemeOption } from "../types";

const themePreviewSnapshotStorageKey = "yk-theme-preview-snapshot";

interface ThemePreviewSnapshot {
  id: string;
  createdAt: string;
  theme: ThemeOption;
  themeCount: number;
  libraries: Array<Pick<ComponentLibraryOption, "id" | "label" | "stack">>;
  colors: Record<string, string>;
}

const {
  componentThemeExampleColors,
  generatedColorTheme,
  generatedColorThemes,
  route,
  router,
  selectedComponentLibraries,
  t,
} = useWorkspaceContext();

const previewSnapshot = computed<ThemePreviewSnapshot | null>(() => {
  const previewId = Array.isArray(route.query.previewId)
    ? route.query.previewId[0]
    : route.query.previewId;
  if (!previewId) return null;
  const rawSnapshot = window.localStorage.getItem(
    themePreviewSnapshotStorageKey
  );
  if (!rawSnapshot) return null;
  try {
    const snapshot = JSON.parse(rawSnapshot) as ThemePreviewSnapshot;
    return snapshot.id === previewId ? snapshot : null;
  } catch {
    return null;
  }
});

const previewTheme = computed(
  () => previewSnapshot.value?.theme ?? generatedColorTheme.value
);
const previewThemeCount = computed(
  () => previewSnapshot.value?.themeCount ?? generatedColorThemes.value.length
);
const previewLibraries = computed(() => {
  if (previewSnapshot.value?.libraries.length) {
    return previewSnapshot.value.libraries;
  }
  return selectedComponentLibraries.value;
});
const previewColors = computed(
  () => previewSnapshot.value?.colors ?? componentThemeExampleColors.value
);

function backToThemes() {
  void router.push({ name: "themes", query: { type: "source" } });
}
</script>

<template>
  <div class="management-view theme-preview-page">
    <section class="panel management-panel">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">{{ t("componentThemeExample") }}</p>
          <h2>{{ t("themeComponentPreviewPage") }}</h2>
          <p class="panel-summary">
            {{ t("fullComponentPreviewIntro") }}
          </p>
        </div>
        <div class="panel-actions">
          <span>
            {{ previewTheme.label }} ·
            {{ previewThemeCount }} {{ t("themeCount") }}
          </span>
          <NButton secondary @click="backToThemes">
            {{ t("backToThemeEditor") }}
          </NButton>
        </div>
      </div>

      <div class="theme-preview-summary">
        <div>
          <span>{{ t("previewingTheme") }}</span>
          <strong>{{ previewTheme.label }}</strong>
          <small>{{ previewTheme.seedColor }}</small>
        </div>
        <div>
          <span>{{ t("selectedLibraries") }}</span>
          <strong>
            {{
              previewLibraries
                .map((library) => library.label)
                .join(" / ")
            }}
          </strong>
        </div>
      </div>
    </section>

    <section class="theme-full-preview-list">
      <ComponentThemePreview
        v-for="library in previewLibraries"
        :key="library.id"
        :library-id="library.id"
        :library-label="library.label"
        :theme-name="previewTheme.label"
        :mode="previewTheme.mode"
        :colors="previewColors"
        variant="full"
      />
    </section>
  </div>
</template>
