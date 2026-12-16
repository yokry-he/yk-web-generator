<script setup lang="ts">
/**
 * Theme Studio P0-3：主题编辑器（standalone 路由 /themes/:id/edit）。
 *
 * 左：名称/描述 + 语义色 9 色 + radius/shadow/fontBody + primary 500/600 锚点
 *    + 色阶预览条 + 其余令牌组简表；
 * 中：组件库画廊预览（ComponentThemePreview）；
 * 右：导出目标 + 导出内容、保存、服务端 warnings、对比度检查、冲突/只读引导。
 * 全部逻辑在 features/themes/editorModel.ts，本组件只做接线与渲染。
 */
import { computed, onMounted, ref, watch } from "vue";
import { NButton, NInput, NPopover, NSelect } from "naive-ui";
import { ColorPicker } from "vue3-colorpicker";
import "vue3-colorpicker/style.css";
import ComponentThemePreview from "../theme/ComponentThemePreview.vue";
import { componentLibraries, type ContrastCheck } from "../theme/colorTheme";
import { authSession } from "../features/auth/session";
import { createThemesApi } from "../features/themes/api";
import {
  createThemeEditorModel,
  NEW_THEME_ROUTE_ID,
  THEME_EXPORT_TARGETS,
} from "../features/themes/editorModel";
import { THEME_V2_COLOR_KEYS } from "../features/themes/v2";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import type { MessageKey } from "../i18n";

const { liveMessage, platformSession, route, router, t } = useWorkspaceContext();

const routeThemeId = computed(() => {
  const raw = route.params.id;
  return Array.isArray(raw) ? raw[0] : raw || NEW_THEME_ROUTE_ID;
});

const model = createThemeEditorModel({
  api: createThemesApi(authSession),
  themeId: routeThemeId.value,
  currentUserId: platformSession.value?.user.id ?? "",
  navigate: (path, options) => {
    if (options?.replace) void router.replace(path);
    else void router.push(path);
  },
});

onMounted(() => {
  void model.load();
});

watch(routeThemeId, (id) => {
  void model.open(id);
});

const SEMANTIC_COLOR_LABEL_KEYS: Record<string, MessageKey> = {
  bg: "background",
  surface: "surface",
  ink: "textColor",
  muted: "themeTokenMuted",
  line: "themeTokenLine",
  accent: "accent",
  accent2: "themeTokenAccent2",
  focus: "themeTokenFocus",
  danger: "themeTokenDanger",
};

const pageTitle = computed(() =>
  model.isNew.value ? t("themeEditorCreateTitle") : t("themeEditorEditTitle")
);

const previewLibraryLabel = computed(
  () =>
    componentLibraries.find((library) => library.id === model.previewLibraryId.value)?.label ??
    model.previewLibraryId.value
);

const exportTargetOptions = THEME_EXPORT_TARGETS.map((target) => ({
  label: target,
  value: target,
}));

const canSave = computed(
  () =>
    !model.readonly.value &&
    !model.saving.value &&
    model.meta.name.trim().length > 0 &&
    (model.isNew.value || model.dirty.value)
);

/** 颜色输入只接受 #rrggbb；草稿中的非法值回退为 #000000 显示。 */
function colorInputValue(key: string): string {
  const value = model.draft.value?.semantic.light[key] ?? "";
  return /^#[0-9a-fA-F]{6}$/.test(value) ? value : "#000000";
}

function primaryAnchorValue(step: string): string {
  const value = model.draft.value?.color.primary[step] ?? "";
  return /^#[0-9a-fA-F]{6}$/.test(value) ? value : "#000000";
}

function seedColorValue(): string {
  return /^#[0-9a-fA-F]{6}$/.test(model.meta.seedColor)
    ? model.meta.seedColor
    : "#2563eb";
}

/** 与颜色主题构建器一致的拾色器交互：手动弹层，单开单关。 */
const openPickerKey = ref<string | null>(null);

function togglePicker(key: string) {
  openPickerKey.value = openPickerKey.value === key ? null : key;
}

const OTHER_TOKEN_GROUPS = ["typography", "space", "radius", "elevation", "motion"] as const;

function otherTokenEntries(group: (typeof OTHER_TOKEN_GROUPS)[number]): Array<[string, string]> {
  const section = model.draft.value?.[group];
  if (!section) return [];
  return Object.entries(section)
    .filter((entry): entry is [string, string | number] => typeof entry[1] === "string" || typeof entry[1] === "number")
    .map(([key, value]) => [key, String(value)]);
}

async function handleSave() {
  if (await model.save()) {
    liveMessage.value = t("themeEditorSaved");
  }
}

async function handleClone() {
  try {
    await model.cloneAndEdit();
  } catch {
    liveMessage.value = t("themeActionFailed");
  }
}

function handleBack() {
  void router.push({ name: "themes", query: { type: "source" } });
}

function contrastClass(check: ContrastCheck): string {
  return check.status === "pass" ? "theme-editor-contrast__item--pass" : "theme-editor-contrast__item--warn";
}
</script>

<template>
  <div class="theme-editor-page">
    <header class="theme-editor-header">
      <button class="ghost-action" type="button" @click="handleBack">
        ← {{ t("themeEditorBack") }}
      </button>
      <h1>{{ pageTitle }}</h1>
      <span v-if="model.dirty.value && !model.isNew.value" class="theme-editor-dirty">
        {{ t("themeEditorUnsavedChanges") }}
      </span>
    </header>

    <div v-if="model.status.value === 'loading'" class="theme-editor-state">
      {{ t("themeLibraryLoading") }}
    </div>
    <div v-else-if="model.status.value === 'error'" class="theme-editor-state">
      <p>{{ model.error.value || t("themeEditorLoadFailed") }}</p>
      <button class="ghost-action" type="button" @click="model.reload">
        {{ t("themeEditorReload") }}
      </button>
    </div>

    <template v-else>
      <div v-if="model.conflict.value" class="theme-editor-banner theme-editor-banner--conflict" role="alert">
        <span>{{ t("themeEditorConflict") }}</span>
        <button class="ghost-action" type="button" @click="model.reload">
          {{ t("themeEditorReload") }}
        </button>
      </div>
      <div v-else-if="model.readonly.value" class="theme-editor-banner">
        <span>{{ t("themeEditorReadonly") }}</span>
        <button class="primary-action" type="button" @click="handleClone">
          {{ t("themeEditorCloneAction") }}
        </button>
      </div>
      <p v-if="model.error.value" class="theme-editor-error" role="alert">{{ model.error.value }}</p>

      <div class="theme-editor-grid">
        <section class="theme-editor-column" aria-label="tokens">
          <label class="theme-editor-field">
            <span>{{ t("themeEditorName") }}</span>
            <NInput
              :value="model.meta.name"
              :disabled="model.readonly.value"
              :placeholder="t('themeEditorNameRequired')"
              @update:value="(value: string) => (model.meta.name = value)"
            />
          </label>
          <label class="theme-editor-field">
            <span>{{ t("themeEditorDescription") }}</span>
            <NInput
              :value="model.meta.description"
              :disabled="model.readonly.value"
              @update:value="(value: string) => (model.meta.description = value)"
            />
          </label>
          <div class="theme-editor-field">
            <span>{{ t("themeEditorSeedColor") }}</span>
            <div class="theme-editor-seed">
              <NInput
                :value="model.meta.seedColor"
                :disabled="model.readonly.value"
                class="hex-input"
                inputmode="text"
                autocomplete="off"
                @update:value="(value: string) => (model.meta.seedColor = value)"
              >
                <template #suffix>
                  <NPopover
                    trigger="manual"
                    placement="bottom-end"
                    :show="openPickerKey === 'seed'"
                    :show-arrow="false"
                    :disabled="model.readonly.value"
                    @clickoutside="openPickerKey = null"
                  >
                    <template #trigger>
                      <button
                        class="color-picker-trigger"
                        type="button"
                        :disabled="model.readonly.value"
                        :aria-label="t('openColorPicker')"
                        @mousedown.stop
                        @click.stop="togglePicker('seed')"
                      >
                        <span
                          class="color-picker-trigger__swatch"
                          :style="{ backgroundColor: seedColorValue() }"
                        />
                      </button>
                    </template>
                    <div class="color-picker-popover">
                      <ColorPicker
                        :pure-color="seedColorValue()"
                        format="hex6"
                        picker-type="chrome"
                        shape="square"
                        theme="white"
                        lang="ZH-cn"
                        :is-widget="true"
                        :disable-alpha="true"
                        :disable-history="true"
                        @update:pure-color="(value: string) => (model.meta.seedColor = value)"
                      />
                    </div>
                  </NPopover>
                </template>
              </NInput>
              <button
                class="primary-action"
                type="button"
                :disabled="model.readonly.value"
                @click="model.applySeedColor(seedColorValue())"
              >
                {{ t("themeEditorApplySeed") }}
              </button>
            </div>
          </div>

          <h3>{{ t("themeEditorSemanticColors") }}</h3>
          <div class="theme-editor-colors">
            <label v-for="key in THEME_V2_COLOR_KEYS" :key="key" class="theme-editor-color">
              <span class="theme-editor-color__label">{{ t(SEMANTIC_COLOR_LABEL_KEYS[key]) }}</span>
              <NInput
                :value="model.draft.value?.semantic.light[key] ?? ''"
                :disabled="model.readonly.value"
                class="hex-input"
                inputmode="text"
                autocomplete="off"
                @update:value="(value: string) => model.setSemanticValue(key, value)"
              >
                <template #suffix>
                  <NPopover
                    trigger="manual"
                    placement="bottom-end"
                    :show="openPickerKey === `semantic.${key}`"
                    :show-arrow="false"
                    :disabled="model.readonly.value"
                    @clickoutside="openPickerKey = null"
                  >
                    <template #trigger>
                      <button
                        class="color-picker-trigger"
                        type="button"
                        :disabled="model.readonly.value"
                        :aria-label="t('openColorPicker')"
                        @mousedown.stop
                        @click.stop="togglePicker(`semantic.${key}`)"
                      >
                        <span
                          class="color-picker-trigger__swatch"
                          :style="{ backgroundColor: colorInputValue(key) }"
                        />
                      </button>
                    </template>
                    <div class="color-picker-popover">
                      <ColorPicker
                        :pure-color="colorInputValue(key)"
                        format="hex6"
                        picker-type="chrome"
                        shape="square"
                        theme="white"
                        lang="ZH-cn"
                        :is-widget="true"
                        :disable-alpha="true"
                        :disable-history="true"
                        @update:pure-color="(value: string) => model.setSemanticValue(key, value)"
                      />
                    </div>
                  </NPopover>
                </template>
              </NInput>
            </label>
          </div>

          <label class="theme-editor-field">
            <span>{{ t("themeEditorRadius") }}</span>
            <NInput
              :value="model.draft.value?.semantic.light.radius ?? ''"
              :disabled="model.readonly.value"
              @update:value="(value: string) => model.setSemanticValue('radius', value)"
            />
          </label>
          <label class="theme-editor-field">
            <span>{{ t("themeEditorShadow") }}</span>
            <NInput
              :value="model.draft.value?.semantic.light.shadow ?? ''"
              :disabled="model.readonly.value"
              @update:value="(value: string) => model.setSemanticValue('shadow', value)"
            />
          </label>
          <label class="theme-editor-field">
            <span>{{ t("themeEditorFontBody") }}</span>
            <NInput
              :value="model.draft.value?.semantic.light.fontBody ?? ''"
              :disabled="model.readonly.value"
              @update:value="(value: string) => model.setSemanticValue('fontBody', value)"
            />
          </label>

          <h3>{{ t("themeEditorPrimaryAnchors") }}</h3>
          <div class="theme-editor-colors">
            <label v-for="step in ['500', '600']" :key="step" class="theme-editor-color">
              <span class="theme-editor-color__label">primary{{ step }}</span>
              <NInput
                :value="model.draft.value?.color.primary[step] ?? ''"
                :disabled="model.readonly.value"
                class="hex-input"
                inputmode="text"
                autocomplete="off"
                @update:value="(value: string) => model.setPrimaryAnchor(step, value)"
              >
                <template #suffix>
                  <NPopover
                    trigger="manual"
                    placement="bottom-end"
                    :show="openPickerKey === `primary.${step}`"
                    :show-arrow="false"
                    :disabled="model.readonly.value"
                    @clickoutside="openPickerKey = null"
                  >
                    <template #trigger>
                      <button
                        class="color-picker-trigger"
                        type="button"
                        :disabled="model.readonly.value"
                        :aria-label="t('openColorPicker')"
                        @mousedown.stop
                        @click.stop="togglePicker(`primary.${step}`)"
                      >
                        <span
                          class="color-picker-trigger__swatch"
                          :style="{ backgroundColor: primaryAnchorValue(step) }"
                        />
                      </button>
                    </template>
                    <div class="color-picker-popover">
                      <ColorPicker
                        :pure-color="primaryAnchorValue(step)"
                        format="hex6"
                        picker-type="chrome"
                        shape="square"
                        theme="white"
                        lang="ZH-cn"
                        :is-widget="true"
                        :disable-alpha="true"
                        :disable-history="true"
                        @update:pure-color="(value: string) => model.setPrimaryAnchor(step, value)"
                      />
                    </div>
                  </NPopover>
                </template>
              </NInput>
            </label>
          </div>

          <h3>{{ t("themeEditorScalePreview") }}</h3>
          <div class="theme-editor-scale" aria-hidden="true">
            <span
              v-for="entry in model.scalePreview.value"
              :key="entry.step"
              :style="{ backgroundColor: entry.value }"
              :title="`primary${entry.step} ${entry.value}`"
            />
          </div>

          <template v-if="OTHER_TOKEN_GROUPS.some((group) => otherTokenEntries(group).length)">
            <h3>{{ t("themeEditorOtherTokens") }}</h3>
            <div v-for="group in OTHER_TOKEN_GROUPS" :key="group">
              <table v-if="otherTokenEntries(group).length" class="theme-editor-token-table">
                <tbody>
                  <tr v-for="entry in otherTokenEntries(group)" :key="entry[0]">
                    <td>{{ group }}.{{ entry[0] }}</td>
                    <td>{{ entry[1] }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </template>
        </section>

        <section class="theme-editor-column" aria-label="preview">
          <h3>{{ t("themeEditorPreview") }}</h3>
          <ComponentThemePreview
            :library-id="model.previewLibraryId.value"
            :library-label="previewLibraryLabel"
            :theme-name="model.meta.name"
            mode="light"
            :colors="model.previewColors.value"
            variant="full"
          />
        </section>

        <section class="theme-editor-column" aria-label="export">
          <h3>{{ t("themeEditorExport") }}</h3>
          <template v-if="model.isNew.value">
            <p class="muted">{{ t("themeEditorSaveFirst") }}</p>
          </template>
          <template v-else>
            <label class="theme-editor-field">
              <span>{{ t("themeEditorExportTarget") }}</span>
              <NSelect
                :value="model.exportTarget.value"
                :options="exportTargetOptions"
                @update:value="(value: string) => (model.exportTarget.value = value as typeof model.exportTarget.value)"
              />
            </label>
            <NButton secondary :loading="model.exporting.value" @click="model.runExport">
              {{ t("themeEditorExport") }}
            </NButton>
            <div v-if="model.exportResult.value" class="theme-editor-export-result">
              <p><code>{{ model.exportResult.value.fileName }}</code></p>
              <pre>{{ model.exportResult.value.content }}</pre>
            </div>
          </template>

          <h3>{{ t("themeEditorContrast") }}</h3>
          <ul class="theme-editor-contrast">
            <li
              v-for="check in model.contrastResults.value"
              :key="check.id"
              :class="contrastClass(check)"
            >
              {{ check.label }} {{ check.ratio }}:1
            </li>
          </ul>

          <template v-if="model.warnings.value.length">
            <h3>{{ t("themeEditorWarnings") }}</h3>
            <ul class="theme-editor-warnings">
              <li v-for="warning in model.warnings.value" :key="warning">{{ warning }}</li>
            </ul>
          </template>

          <div class="theme-editor-actions">
            <NButton
              type="primary"
              :disabled="!canSave"
              :loading="model.saving.value"
              @click="handleSave"
            >
              {{ t("saveTheme") }}
            </NButton>
            <p v-if="!model.meta.name.trim()" class="muted">{{ t("themeEditorNameRequired") }}</p>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.theme-editor-page {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  max-width: 1440px;
  margin: 0 auto;
  padding: 1.5rem;
}

.theme-editor-header {
  display: flex;
  align-items: center;
  gap: 1rem;
}

.theme-editor-header h1 {
  margin: 0;
  font-size: 1.375rem;
}

.theme-editor-dirty {
  font-size: 0.8125rem;
  color: #b45309;
}

.theme-editor-state {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-height: 8rem;
  color: var(--yk-text-muted, #475569);
}

.theme-editor-banner {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem 1rem;
  border-radius: 0.75rem;
  background: var(--yk-surface-accent, #eef6ff);
}

.theme-editor-banner--conflict {
  background: #fef3c7;
  color: #92400e;
}

.theme-editor-error {
  color: #b42318;
}

.theme-editor-grid {
  display: grid;
  grid-template-columns: minmax(300px, 380px) minmax(0, 1fr) minmax(280px, 360px);
  gap: 1.25rem;
  align-items: start;
}

@media (max-width: 1100px) {
  .theme-editor-grid {
    grid-template-columns: 1fr;
  }
}

.theme-editor-column {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.theme-editor-column h3 {
  margin: 0.5rem 0 0;
  font-size: 0.9375rem;
}

.theme-editor-field {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  font-size: 0.875rem;
}

.theme-editor-seed {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.theme-editor-colors {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
}

.theme-editor-color {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  font-size: 0.875rem;
}

.theme-editor-color__label {
  flex: 0 0 4.5rem;
  overflow: hidden;
  color: var(--yk-text-muted, #475569);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.theme-editor-color :deep(.n-input),
.theme-editor-seed :deep(.n-input) {
  flex: 1 1 auto;
}

.theme-editor-scale {
  display: flex;
  height: 2rem;
  overflow: hidden;
  border-radius: 0.5rem;
  border: 1px solid var(--yk-border, #e2e8f0);
}

.theme-editor-scale span {
  flex: 1 1 0;
}

.theme-editor-token-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.8125rem;
}

.theme-editor-token-table td {
  padding: 0.25rem 0.5rem;
  border-bottom: 1px solid var(--yk-border, #e2e8f0);
}

.theme-editor-export-result pre {
  max-height: 320px;
  overflow: auto;
  padding: 0.75rem;
  border-radius: 0.5rem;
  background: var(--yk-surface-muted, #f8fafc);
  font-size: 0.75rem;
}

.theme-editor-contrast {
  display: flex;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.theme-editor-contrast li {
  padding: 0.25rem 0.625rem;
  border-radius: 999px;
  font-size: 0.8125rem;
}

.theme-editor-contrast__item--pass {
  background: #dcfce7;
  color: #166534;
}

.theme-editor-contrast__item--warn {
  background: #fef3c7;
  color: #92400e;
}

.theme-editor-warnings {
  margin: 0;
  padding-left: 1.25rem;
  font-size: 0.8125rem;
  color: #92400e;
}

.theme-editor-actions {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.muted {
  color: var(--yk-text-muted, #64748b);
  font-size: 0.8125rem;
}
</style>
