<script setup lang="ts">
import ProjectTypeSwitch from "../components/ProjectTypeSwitch.vue";
import { computed } from "vue";
import PaginatedDataTable from "../components/PaginatedDataTable.vue";
import ColorThemeSwitcherBuilder from "../theme/ColorThemeSwitcherBuilder.vue";
import ThemeLibraryPanel from "../features/themes/ThemeLibraryPanel.vue";
import { NButton, NDrawer, NDrawerContent, NSpace } from "naive-ui";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import { PERSONAL_THEMES } from "../features/builder/packages/personal-site/catalog/themes";

const {
  availableThemes,
  catalog,
  cloneTheme,
  closeColorThemeDialog,
  colorComponentLibraryOptions,
  colorThemeDialogTitle,
  colorThemeForm,
  colorThemeStackSelectOptions,
  colorThemeTableColumns,
  componentLibraryDescription,
  componentLibraryLabel,
  componentThemeColorSwatch,
  componentThemeExampleColors,
  deleteTheme,
  error,
  form,
  generatedColorTheme,
  generatedColorThemes,
  generatedColorTokens,
  generatedComponentFiles,
  generatedComponentThemeCodeLines,
  generatedComponentThemeVariables,
  generatedContrastChecks,
  handleComponentThemeColorInput,
  isColorThemeDialogOpen,
  isEditingColorTheme,
  isViewingColorTheme,
  lc,
  liveMessage,
  normalizeComponentThemeVariable,
  normalizeSeedColorInput,
  openCreateColorThemeDialog,
  openThemePreviewPage,
  platformSession,
  refreshThemeLibrary,
  removeEditingColorTheme,
  route,
  router,
  saveColorTheme,
  selectedColorThemeStackOption,
  selectedComponentLibrary,
  selectedComponentLibraries,
  selectedThemeText,
  t,
  themeAssetTab,
  themeAssetTabOptions,
  themeGenerationSelectOptions,
  themeLibraryError,
  themeLibraryMigration,
  themeLibraryOptions,
  themeLibraryStatus,
  themeTypeLabel,
  toggleProjectTheme,
  updateColorThemeDialogOpen,
  updateComponentThemeVariable,
} = useWorkspaceContext();

const currentUserId = computed(() => platformSession.value?.user.id ?? "");
const migrationNoticeVisible = computed(
  () => (themeLibraryMigration.value?.migrated.length ?? 0) > 0
);

function reportThemeActionFailure() {
  liveMessage.value = t("themeActionFailed");
}

async function handleCloneLibraryTheme(id: string) {
  try {
    const created = await cloneTheme(id);
    liveMessage.value = t("themeCloned");
    void router.push(`/themes/${created.id}/edit`);
  } catch {
    reportThemeActionFailure();
  }
}

async function handleDeleteLibraryTheme(id: string) {
  try {
    await deleteTheme(id);
    liveMessage.value = t("themeDeleted");
  } catch {
    reportThemeActionFailure();
  }
}

function handleEditLibraryTheme(id: string) {
  void router.push(`/themes/${id}/edit`);
}

function handleCreateLibraryTheme() {
  void router.push("/themes/new/edit");
}
</script>

<template>

<div class="management-view"><header class="studio-page-head"><div><h1>{{ t('studio.styles') }}</h1><p>{{ t('studio.themesHint') }}</p></div></header>
  <ProjectTypeSwitch />
  <section v-show="route.query.type !== 'source'" class="panel management-panel personal-site-theme-catalog" aria-labelledby="personal-site-themes-title">
    <div class="panel-heading">
      <div>
        <p class="eyebrow">Personal Site</p>
        <h2 id="personal-site-themes-title">个人主页内置主题</h2>
      </div>
      <span>{{ t('studio.themeCount', {count:String(PERSONAL_THEMES.length)}) }}</span>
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
          <span class="studio-swatch-dots" aria-hidden="true"><i v-for="color in [theme.tokens.colorText,theme.tokens.colorAccent,theme.tokens.colorBorder]" :key="color" :style="{background:color}" /></span>
          <strong>{{ theme.name }}</strong>
        </div>
        <p class="personal-site-theme-card__meta">{{ theme.mode === 'light' ? '浅色' : '深色' }}</p>
        <button type="button" class="secondary-action" @click="router.push({name:'templates', query:{theme:theme.id}})">{{ t('studio.useStyle') }}</button>
      </article>
    </div>
  </section>

  <template v-if="route.query.type === 'source'">
  <section class="theme-tabs" :aria-label="t('themeTabs')">
    <button
      v-for="tab in themeAssetTabOptions.filter(item => item.id === 'library' || item.id === 'color')"
      :key="tab.id"
      class="theme-tab"
      type="button"
      :class="{ active: themeAssetTab === tab.id }"
      @click="themeAssetTab = tab.id"
    >
      {{ tab.label }}
    </button>
  </section>

  <template v-if="themeAssetTab === 'library'">
    <section
      class="panel management-panel"
      aria-labelledby="theme-library-title"
    >
      <div class="panel-heading">
        <div>
          <p class="eyebrow">{{ t("designTokens") }}</p>
          <h2 id="theme-library-title">{{ t("themeLibrary") }}</h2>
        </div>
        <div class="panel-actions">
          <span>{{ selectedThemeText }}</span>
          <button
            class="primary-action"
            type="button"
            @click="handleCreateLibraryTheme"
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
        @clone="handleCloneLibraryTheme"
        @edit="handleEditLibraryTheme"
        @remove="handleDeleteLibraryTheme"
        @toggle-project="toggleProjectTheme"
        @create-new="handleCreateLibraryTheme"
        @retry="refreshThemeLibrary"
      />
    </section>
  </template>

  <template v-else-if="themeAssetTab === 'color'">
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
            @click="openCreateColorThemeDialog"
          >
            {{ t("createColorTheme") }}
          </button>
        </div>
      </div>

      <div class="theme-list-table">
        <PaginatedDataTable
          :columns="colorThemeTableColumns"
          :data="availableThemes"
          :scroll-x="1220"
          :row-key="(theme) => theme.id"
          :item-label="t('items')"
        />
      </div>
    </section>

    <NDrawer
      to=".studio-shell"
      :show="isColorThemeDialogOpen"
      class="theme-editor-dialog"
      placement="right"
      :width="'min(1180px, calc(100vw - 72px))'"
      :mask-closable="true"
      @update:show="updateColorThemeDialogOpen"
    >
      <NDrawerContent
        class="theme-editor-drawer"
        :title="colorThemeDialogTitle"
        :native-scrollbar="false"
        closable
      >
        <ColorThemeSwitcherBuilder
          :color-theme-form="colorThemeForm"
          :disabled="isViewingColorTheme"
          :t="t"
          :selected-color-theme-stack-option="selectedColorThemeStackOption"
          :color-theme-stack-select-options="colorThemeStackSelectOptions"
          :theme-generation-select-options="themeGenerationSelectOptions"
          :color-component-library-options="colorComponentLibraryOptions"
          :selected-component-library="selectedComponentLibrary"
          :selected-component-libraries="selectedComponentLibraries"
          :component-library-description="componentLibraryDescription"
          :generated-color-theme="generatedColorTheme"
          :generated-color-themes="generatedColorThemes"
          :generated-color-tokens="generatedColorTokens"
          :component-theme-example-colors="componentThemeExampleColors"
          :generated-component-files="generatedComponentFiles"
          :generated-component-theme-variables="generatedComponentThemeVariables"
          :generated-component-theme-code-lines="generatedComponentThemeCodeLines"
          :generated-contrast-checks="generatedContrastChecks"
          :component-theme-color-swatch="componentThemeColorSwatch"
          :normalize-seed-color-input="normalizeSeedColorInput"
          :handle-component-theme-color-input="handleComponentThemeColorInput"
          :update-component-theme-variable="updateComponentThemeVariable"
          :normalize-component-theme-variable="normalizeComponentThemeVariable"
          :open-theme-preview-page="openThemePreviewPage"
        />
        <template #footer>
          <NSpace class="modal-actions">
            <NButton secondary @click="closeColorThemeDialog">{{
              isViewingColorTheme ? t("close") : t("cancel")
            }}</NButton>
            <NButton
              v-if="isEditingColorTheme"
              secondary
              type="error"
              @click="removeEditingColorTheme"
            >
              {{ t("removeTheme") }}
            </NButton>
            <NButton
              v-if="!isViewingColorTheme"
              type="primary"
              @click="saveColorTheme"
            >
              {{
                isEditingColorTheme
                  ? t("saveTheme")
                  : t("createColorTheme")
              }}
            </NButton>
          </NSpace>
        </template>
      </NDrawerContent>
    </NDrawer>
  </template>

  </template>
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
