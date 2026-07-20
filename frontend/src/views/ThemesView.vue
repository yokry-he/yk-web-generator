<script setup lang="ts">
import { computed } from "vue";
import ThemeLibraryPanel from "../features/themes/ThemeLibraryPanel.vue";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import { PERSONAL_THEMES } from "../features/builder/packages/personal-site/catalog/themes";

const {
  cloneTheme,
  componentLibraryLabel,
  deleteTheme,
  form,
  lc,
  liveMessage,
  platformSession,
  refreshThemeLibrary,
  router,
  selectedThemeText,
  t,
  themeAssetTab,
  themeAssetTabOptions,
  themeLibraryError,
  themeLibraryMigration,
  themeLibraryOptions,
  themeLibraryStatus,
  themeTypeLabel,
  toggleProjectTheme,
} = useWorkspaceContext();

const currentUserId = computed(() => platformSession.value?.user.id ?? "");
const migrationNoticeVisible = computed(
  () => (themeLibraryMigration.value?.migrated.length ?? 0) > 0
);

function reportThemeActionFailure() {
  liveMessage.value = t("themeActionFailed");
}

async function handleCloneTheme(id: string) {
  try {
    const created = await cloneTheme(id);
    liveMessage.value = t("themeCloned");
    void router.push(`/themes/${created.id}/edit`);
  } catch {
    reportThemeActionFailure();
  }
}

async function handleDeleteTheme(id: string) {
  try {
    await deleteTheme(id);
    liveMessage.value = t("themeDeleted");
  } catch {
    reportThemeActionFailure();
  }
}

function handleEditTheme(id: string) {
  void router.push(`/themes/${id}/edit`);
}

function handleCreateTheme() {
  void router.push("/themes/new/edit");
}
</script>

<template>

<div class="management-view">
  <section class="panel management-panel personal-site-theme-catalog" aria-labelledby="personal-site-themes-title">
    <div class="panel-heading">
      <div>
        <p class="eyebrow">Personal Site</p>
        <h2 id="personal-site-themes-title">个人主页内置主题</h2>
      </div>
      <span>{{ PERSONAL_THEMES.length }} 个主题，可在个人主页内随时切换</span>
    </div>
    <div class="asset-grid" role="list">
      <article
        v-for="theme in PERSONAL_THEMES"
        :key="theme.id"
        class="asset-card personal-site-theme-card"
        role="listitem"
        :data-personal-theme="theme.id"
      >
        <div class="personal-site-theme-card__swatch" :style="{ background: theme.tokens.colorCanvas, color: theme.tokens.colorText, borderColor: theme.tokens.colorBorder }">
          <span class="personal-site-theme-card__accent" :style="{ background: theme.tokens.colorAccent }" aria-hidden="true" />
          <strong>{{ theme.name }}</strong>
        </div>
        <p class="personal-site-theme-card__meta">{{ theme.mode === 'light' ? '浅色' : '深色' }} · {{ theme.id }}</p>
      </article>
    </div>
  </section>

  <section class="theme-tabs" :aria-label="t('themeTabs')">
    <button
      v-for="tab in themeAssetTabOptions"
      :key="tab.id"
      class="theme-tab"
      type="button"
      :class="{ active: themeAssetTab === tab.id }"
      @click="themeAssetTab = tab.id"
    >
      {{ tab.label }}
    </button>
  </section>

  <template v-if="themeAssetTab === 'color'">
    <section
      class="panel management-panel"
      aria-labelledby="themes-title"
    >
      <div class="panel-heading">
        <div>
          <p class="eyebrow">{{ t("designTokens") }}</p>
          <h2 id="themes-title">{{ t("colorThemeLibrary") }}</h2>
        </div>
        <div class="panel-actions">
          <span>{{ selectedThemeText }}</span>
          <button
            class="primary-action"
            type="button"
            @click="handleCreateTheme"
          >
            {{ t("createTheme") }}
          </button>
        </div>
      </div>

      <ThemeLibraryPanel
        :themes="themeLibraryOptions"
        :status="themeLibraryStatus"
        :error="themeLibraryError"
        :current-user-id="currentUserId"
        :form-theme-ids="form.themeIds"
        :migration-notice-visible="migrationNoticeVisible"
        :t="t"
        :lc="lc"
        :theme-type-label="themeTypeLabel"
        :component-library-label="componentLibraryLabel"
        @clone="handleCloneTheme"
        @edit="handleEditTheme"
        @remove="handleDeleteTheme"
        @toggle-project="toggleProjectTheme"
        @create-new="handleCreateTheme"
        @retry="refreshThemeLibrary"
      />
    </section>
  </template>

  <section
    v-else-if="themeAssetTab === 'layout'"
    class="panel management-panel"
    aria-labelledby="layout-theme-title"
  >
    <div class="panel-heading">
      <div>
        <p class="eyebrow">{{ t("layoutThemeTab") }}</p>
        <h2 id="layout-theme-title">{{ t("layoutThemeLibrary") }}</h2>
      </div>
      <span>{{ t("planned") }}</span>
    </div>
    <div class="asset-grid">
      <article class="asset-card">
        <h3>{{ t("layoutNavigation") }}</h3>
        <p>{{ t("layoutNavigationSummary") }}</p>
      </article>
      <article class="asset-card">
        <h3>{{ t("layoutDensity") }}</h3>
        <p>{{ t("layoutDensitySummary") }}</p>
      </article>
      <article class="asset-card">
        <h3>{{ t("layoutWidth") }}</h3>
        <p>{{ t("layoutWidthSummary") }}</p>
      </article>
    </div>
  </section>

  <section
    v-else
    class="panel management-panel"
    aria-labelledby="style-theme-title"
  >
    <div class="panel-heading">
      <div>
        <p class="eyebrow">{{ t("styleThemeTab") }}</p>
        <h2 id="style-theme-title">{{ t("styleThemeLibrary") }}</h2>
      </div>
      <span>{{ t("planned") }}</span>
    </div>
    <div class="asset-grid">
      <article class="asset-card">
        <h3>{{ t("styleRadius") }}</h3>
        <p>{{ t("styleRadiusSummary") }}</p>
      </article>
      <article class="asset-card">
        <h3>{{ t("styleTypography") }}</h3>
        <p>{{ t("styleTypographySummary") }}</p>
      </article>
      <article class="asset-card">
        <h3>{{ t("styleSurface") }}</h3>
        <p>{{ t("styleSurfaceSummary") }}</p>
      </article>
    </div>
  </section>
</div>
</template>

<style scoped>
.personal-site-theme-card__swatch {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-height: 4.5rem;
  padding: 1rem;
  border: 1px solid;
  border-radius: 0.75rem;
}

.personal-site-theme-card__accent {
  flex: 0 0 auto;
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 999px;
}

.personal-site-theme-card__meta {
  overflow-wrap: anywhere;
}
</style>
