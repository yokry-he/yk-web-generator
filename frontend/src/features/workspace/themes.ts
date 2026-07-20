import {
  computed,
  h,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  watchEffect,
  type ComputedRef,
  type Ref,
} from "vue";
import { useLocalStorage } from "@vueuse/core";
import type { Router } from "vue-router";
import { NTag } from "naive-ui";
import type { DataTableColumns } from "naive-ui";
import TableActionGroup, {
  type TableActionItem,
} from "../../components/TableActionGroup.vue";
import {
  buildColorThemeOption,
  buildColorThemeOptions,
  buildComponentThemeCode,
  buildComponentThemeVariables,
  componentLibraryIdsForTheme,
  componentLibraries,
  contrastChecks,
  createThemeInternalId,
  themeAssetTabs,
  themeGenerationModes,
  type ComponentLibraryOption,
  type ComponentThemeVariable,
  type ThemeAssetTab,
  type ThemeGenerationMode,
} from "../../theme/colorTheme";
import type { ProjectRequest, TemplateOption, ThemeOption } from "../../types";
import type { MessageKey } from "../../i18n";
import type { WorkspaceLc, WorkspaceT } from "./localization";

export interface WorkspaceThemesDeps {
  form: ProjectRequest;
  router: Router;
  liveMessage: Ref<string>;
  t: WorkspaceT;
  lc: WorkspaceLc;
  themeTypeLabel: (type: string) => string;
  activeTemplate: ComputedRef<TemplateOption | undefined>;
  catalogThemes: ComputedRef<ThemeOption[]>;
  /** Theme Studio P0-3：/api/themes 驱动的主题库选项；非空时优先于本地目录。 */
  libraryThemeOptions?: ComputedRef<ThemeOption[]>;
  colorThemeStackSelectOptions: ComputedRef<
    Array<{ label: string; value: string; description: string }>
  >;
}

const themePreviewSnapshotStorageKey = "yk-theme-preview-snapshot";

/**
 * Theme library domain: custom color themes, the color theme drawer/editor,
 * component library adaptation, and theme selection for the project form.
 */
export function createWorkspaceThemes(deps: WorkspaceThemesDeps) {
  const {
    form,
    router,
    liveMessage,
    t,
    lc,
    themeTypeLabel,
    activeTemplate,
    catalogThemes,
    libraryThemeOptions,
    colorThemeStackSelectOptions,
  } = deps;

  const customThemes = useLocalStorage<ThemeOption[]>(
    "yk-generator-custom-themes",
    []
  );
  const themeAssetTab = ref<ThemeAssetTab>("color");
  const colorThemeForm = reactive({
    id: createThemeInternalId(),
    label: "Custom Brand",
    seedColor: "#2563eb",
    seedColors: ["#2563eb"],
    mode: "soft" as ThemeGenerationMode,
    frontendStack: "vue" as ProjectRequest["frontend"],
    componentLibrary: "element-plus",
    componentLibraries: ["element-plus"],
  });
  const componentThemeVariableOverrides = reactive<Record<string, string>>({});
  const isColorThemeDialogOpen = ref(false);
  const editingColorThemeId = ref<string | null>(null);
  const colorThemeDrawerMode = ref<"create" | "edit" | "view">("create");

  // Theme Studio P0-3：主题库（/api/themes）就绪后优先使用 DB 记录；
  // 未加载或失败时回退到内置目录 + localStorage 自定义主题，保证离线可用。
  const availableThemes = computed(() =>
    libraryThemeOptions?.value.length
      ? libraryThemeOptions.value
      : [...catalogThemes.value, ...customThemes.value]
  );
  const selectedThemeText = computed(() => {
    if (!form.themeIds.length) return t("noneSelected");
    return form.themeIds
      .map(
        (themeId) =>
          availableThemes.value.find((theme) => theme.id === themeId)?.label ??
          themeId
      )
      .join(", ");
  });
  const colorThemeTableColumns = computed<DataTableColumns<ThemeOption>>(() => [
    {
      title: t("themeName"),
      key: "label",
      width: 300,
      render(theme) {
        return h("div", { class: "theme-list-name" }, [
          h("div", { class: "theme-list-swatch-strip", "aria-hidden": "true" }, [
            h("span", { style: { backgroundColor: theme.tokens.accent } }),
            h("span", { style: { backgroundColor: theme.tokens.surface } }),
            h("span", { style: { backgroundColor: theme.tokens.ink } }),
          ]),
          h("strong", lc(`theme.${theme.id}.name`, theme.label)),
          h("small", lc(`theme.${theme.id}.description`, theme.description)),
        ]);
      },
    },
    {
      title: t("themeType"),
      key: "type",
      width: 130,
      render(theme) {
        return h("div", { class: "theme-table-tags" }, [
          h(
            NTag,
            {
              size: "small",
              round: true,
              type: theme.type === "custom" ? "success" : "default",
            },
            { default: () => themeTypeLabel(theme.type) }
          ),
          form.themeIds.includes(theme.id)
            ? h(
                NTag,
                { size: "small", round: true, type: "primary" },
                { default: () => t("selected") }
              )
            : null,
        ]);
      },
    },
    {
      title: t("componentLibrary"),
      key: "componentTheme",
      width: 240,
      render(theme) {
        const libraryIds = componentLibraryIdsForTheme(theme);
        if (!libraryIds.length) return h("span", { class: "muted" }, "-");
        return h(
          "div",
          { class: "theme-table-tags" },
          libraryIds.map((libraryId) =>
            h(
              NTag,
              { size: "small", round: true, type: "success" },
              { default: () => componentLibraryLabel(libraryId) }
            )
          )
        );
      },
    },
    {
      title: t("themeTokens"),
      key: "tokens",
      width: 420,
      render(theme) {
        const tokens = [
          [t("background"), theme.tokens.bg],
          [t("surface"), theme.tokens.surface],
          [t("accent"), theme.tokens.accent],
          [t("textColor"), theme.tokens.ink],
        ];
        return h(
          "div",
          { class: "theme-token-list" },
          tokens.map(([label, value]) =>
            h("span", { class: "theme-token-chip" }, [
              h("i", { style: { backgroundColor: value } }),
              h("span", `${label} ${value}`),
            ])
          )
        );
      },
    },
    {
      title: t("actions"),
      key: "actions",
      width: 220,
      fixed: "right",
      render(theme) {
        const actions: TableActionItem[] = [
          { key: "view", label: t("viewDetail") },
          {
            key: "toggle-project",
            label: form.themeIds.includes(theme.id)
              ? t("removeFromProject")
              : t("addToProject"),
            type: form.themeIds.includes(theme.id) ? "default" : "primary",
          },
          {
            key: "edit",
            label: t("editColorTheme"),
            disabled: theme.type !== "custom",
          },
          {
            key: "delete",
            label: t("removeTheme"),
            type: "error",
            disabled: theme.type !== "custom",
            confirm: t("confirmDeleteTheme"),
          },
        ];
        return h(TableActionGroup, {
          actions,
          negativeText: t("cancel"),
          onAction: (key: string) => handleThemeTableAction(key, theme),
        });
      },
    },
  ]);
  const selectedColorThemeStackOption = computed(() => {
    return colorThemeStackSelectOptions.value.find(
      (option) => option.value === colorThemeForm.frontendStack
    );
  });
  const colorComponentLibraries = computed(() => {
    const supported = new Set(activeTemplate.value?.supportedComponentLibraries ?? []);
    return componentLibraries.filter((library) => {
      if (library.stack !== colorThemeForm.frontendStack) return false;
      return !supported.size || supported.has(library.id);
    });
  });
  const colorComponentLibraryOptions = computed(() => {
    return colorComponentLibraries.value.map((library) => ({
      label: library.label,
      value: library.id,
    }));
  });
  const selectedComponentLibrary = computed(() => {
    return (
      colorComponentLibraries.value.find(
        (library) => library.id === colorThemeForm.componentLibrary
      ) ??
      colorComponentLibraries.value.find((library) =>
        colorThemeForm.componentLibraries.includes(library.id)
      ) ??
      colorComponentLibraries.value[0]
    );
  });
  const selectedComponentLibraries = computed(() => {
    const selectedIds = [colorThemeForm.componentLibrary].filter(Boolean);
    const selected = selectedIds
      .map((libraryId) =>
        colorComponentLibraries.value.find((library) => library.id === libraryId)
      )
      .filter((library): library is ComponentLibraryOption => Boolean(library));
    return selected.length
      ? selected
      : selectedComponentLibrary.value
        ? [selectedComponentLibrary.value]
        : [];
  });
  const themeAssetTabOptions = computed(() => {
    return themeAssetTabs.map((tab) => ({
      ...tab,
      label: t(tab.labelKey as MessageKey),
    }));
  });
  const themeGenerationModeOptions = computed(() => {
    return themeGenerationModes.map((mode) => ({
      ...mode,
      label: t(mode.labelKey as MessageKey),
    }));
  });
  const themeGenerationSelectOptions = computed(() => {
    return themeGenerationModeOptions.value.map((mode) => ({
      label: mode.label,
      value: mode.id,
    }));
  });
  const isEditingColorTheme = computed(
    () =>
      colorThemeDrawerMode.value === "edit" && editingColorThemeId.value !== null
  );
  const isViewingColorTheme = computed(
    () => colorThemeDrawerMode.value === "view"
  );
  const colorThemeDialogTitle = computed(() => {
    if (isViewingColorTheme.value) return t("themeDetail");
    return isEditingColorTheme.value
      ? t("editColorTheme")
      : t("createColorTheme");
  });
  const generatedColorThemes = computed(() =>
    buildColorThemeOptions(colorThemeForm)
  );
  const generatedColorTheme = computed(() =>
    generatedColorThemes.value[0] ?? buildColorThemeOption(colorThemeForm)
  );
  const generatedColorTokens = computed(() => generatedColorTheme.value.tokens);
  const generatedContrastChecks = computed(() =>
    contrastChecks(generatedColorTheme.value)
  );
  const generatedComponentFiles = computed(
    () =>
      (generatedColorTheme.value.componentThemes ?? [])
        .flatMap((componentTheme) => componentTheme.files)
  );
  const generatedComponentThemeBaseVariables = computed(() =>
    buildComponentThemeVariables(
      generatedColorTheme.value,
      colorThemeForm.componentLibrary
    )
  );
  const generatedComponentThemeVariables = computed(() =>
    generatedComponentThemeBaseVariables.value.map((variable) => ({
      ...variable,
      value:
        componentThemeVariableOverrides[
          componentThemeVariableOverrideKey(variable.id)
        ] ?? variable.value,
    }))
  );
  const generatedComponentThemeVariableOverrides = computed(() =>
    Object.fromEntries(
      generatedComponentThemeVariables.value.map((variable) => [
        variable.id,
        variable.value,
      ])
    )
  );
  const componentThemeExampleColors = computed(() => ({
    primary: componentThemeVariableValue(
      [
        "--el-color-primary",
        "primaryColor",
        "primary",
        "colorPrimary",
        "primary.main",
        "brand.6",
        "--color-primary",
      ],
      generatedColorTokens.value.accent
    ),
    primaryHover: componentThemeVariableValue(
      [
        "--el-color-primary-dark-2",
        "primaryColorHover",
        "secondary",
        "colorLink",
        "secondary.main",
        "brand.7",
        "--color-primary-hover",
      ],
      generatedColorTokens.value.accent2
    ),
    onPrimary: componentThemeVariableValue(
      ["primary.contrastText", "onPrimary", "--color-primary-text"],
      generatedColorTokens.value.onPrimary
    ),
    bg: componentThemeVariableValue(
      [
        "--el-bg-color-page",
        "bodyColor",
        "background",
        "colorBgLayout",
        "background.default",
        "bg",
        "--color-bg",
      ],
      generatedColorTokens.value.bg
    ),
    surface: componentThemeVariableValue(
      [
        "--el-bg-color",
        "cardColor",
        "surface",
        "colorBgContainer",
        "background.paper",
        "--color-surface",
      ],
      generatedColorTokens.value.surface
    ),
    text: componentThemeVariableValue(
      [
        "--el-text-color-primary",
        "textColorBase",
        "colorText",
        "text.primary",
        "fg",
        "--color-text",
      ],
      generatedColorTokens.value.ink
    ),
    muted: componentThemeVariableValue(
      [
        "--el-text-color-regular",
        "textColor2",
        "colorTextSecondary",
        "text.secondary",
        "muted",
        "--color-muted",
      ],
      generatedColorTokens.value.muted
    ),
    border: componentThemeVariableValue(
      [
        "--el-border-color",
        "borderColor",
        "colorBorder",
        "divider",
        "border",
        "--color-border",
      ],
      generatedColorTokens.value.line
    ),
    success: componentThemeVariableValue(
      [
        "--el-color-success",
        "successColor",
        "success",
        "colorSuccess",
        "success.main",
        "--color-success",
      ],
      generatedColorTokens.value.success
    ),
    warning: componentThemeVariableValue(
      [
        "--el-color-warning",
        "warningColor",
        "warning",
        "colorWarning",
        "warning.main",
        "--color-warning",
      ],
      generatedColorTokens.value.warning
    ),
    danger: componentThemeVariableValue(
      [
        "--el-color-danger",
        "errorColor",
        "error",
        "colorError",
        "error.main",
        "--color-danger",
      ],
      generatedColorTokens.value.danger
    ),
    info: componentThemeVariableValue(
      [
        "--el-color-info",
        "infoColor",
        "info",
        "colorInfo",
        "info.main",
        "--color-info",
      ],
      generatedColorTokens.value.info
    ),
  }));
  const generatedComponentThemeCode = computed(() =>
    buildComponentThemeCode(
      generatedColorTheme.value,
      colorThemeForm.componentLibrary,
      generatedComponentThemeVariableOverrides.value
    )
  );
  const generatedComponentThemeCodeLines = computed(() =>
    generatedComponentThemeCode.value.split("\n")
  );

  onMounted(() => {
    window.addEventListener("keydown", handleGlobalKeydown);
  });

  onUnmounted(() => {
    window.removeEventListener("keydown", handleGlobalKeydown);
  });

  watchEffect(() => {
    const allowed = new Set(colorComponentLibraries.value.map((library) => library.id));
    if (!allowed.has(colorThemeForm.componentLibrary)) {
      colorThemeForm.componentLibrary = colorComponentLibraries.value[0]?.id ?? "";
    }
    const nextComponentLibraries = colorThemeForm.componentLibrary
      ? [colorThemeForm.componentLibrary]
      : [];
    if (!arraysEqual(colorThemeForm.componentLibraries, nextComponentLibraries)) {
      colorThemeForm.componentLibraries = nextComponentLibraries;
    }
  });

  function arraysEqual(first: string[], second: string[]) {
    return first.length === second.length && first.every((value, index) => value === second[index]);
  }

  function componentLibraryDescription() {
    if (!selectedComponentLibrary.value) return "";
    return lc(
      `componentLibrary.${selectedComponentLibrary.value.id}.description`,
      selectedComponentLibrary.value.description
    );
  }

  function componentLibraryLabel(libraryId: string) {
    return componentLibraries.find((library) => library.id === libraryId)?.label ?? libraryId;
  }

  function componentThemeVariableOverrideKey(variableId: string) {
    return `${colorThemeForm.componentLibrary}:${variableId}`;
  }

  function openThemePreviewPage() {
    const previewId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const previewSnapshot = {
      id: previewId,
      createdAt: new Date().toISOString(),
      theme: generatedColorTheme.value,
      themeCount: generatedColorThemes.value.length,
      libraries: selectedComponentLibraries.value.map((library) => ({
        id: library.id,
        label: library.label,
        stack: library.stack,
      })),
      colors: componentThemeExampleColors.value,
    };
    window.localStorage.setItem(
      themePreviewSnapshotStorageKey,
      JSON.stringify(previewSnapshot)
    );

    const previewRoute = router.resolve({
      path: "/themes/preview",
      query: { previewId },
    });
    const previewUrl = new URL(previewRoute.href, window.location.origin);
    const previewWindow = window.open("", "_blank");
    if (previewWindow) {
      previewWindow.opener = null;
      previewWindow.location.href = previewUrl.toString();
    }
  }

  function componentThemeVariableOverridesForLibrary(libraryId: string) {
    const prefix = `${libraryId}:`;
    return Object.fromEntries(
      Object.entries(componentThemeVariableOverrides)
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => [key.slice(prefix.length), value])
    );
  }

  function componentThemeVariableValue(variableIds: string[], fallback: string) {
    const match = generatedComponentThemeVariables.value.find((variable) =>
      variableIds.includes(variable.id)
    );
    return match?.value || fallback;
  }

  function updateComponentThemeVariable(variableId: string, value: string) {
    componentThemeVariableOverrides[
      componentThemeVariableOverrideKey(variableId)
    ] = value.trim();
  }

  function handleComponentThemeColorInput(variableId: string, event: Event) {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    updateComponentThemeVariable(variableId, target.value);
  }

  function normalizeComponentThemeVariable(variable: ComponentThemeVariable) {
    const key = componentThemeVariableOverrideKey(variable.id);
    const normalized = normalizeHexColor(
      componentThemeVariableOverrides[key] ?? variable.value
    );
    componentThemeVariableOverrides[key] = normalized ?? variable.value;
  }

  function componentThemeColorSwatch(value: string) {
    return normalizeHexColor(value) ?? "#000000";
  }

  function clearComponentThemeVariableOverrides() {
    for (const key of Object.keys(componentThemeVariableOverrides)) {
      delete componentThemeVariableOverrides[key];
    }
  }

  function normalizeHexColor(value: string) {
    const next = value.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(next)) return next.toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(next)) {
      return `#${next[1]}${next[1]}${next[2]}${next[2]}${next[3]}${next[3]}`.toLowerCase();
    }
    return null;
  }

  function toggleProjectTheme(themeId: string) {
    if (form.themeIds.includes(themeId)) {
      form.themeIds = form.themeIds.filter((item) => item !== themeId);
      return;
    }
    form.themeIds = [...form.themeIds, themeId];
  }

  function toggleManagedTheme(themeId: string) {
    const wasSelected = form.themeIds.includes(themeId);
    toggleProjectTheme(themeId);
    liveMessage.value = wasSelected
      ? t("themeRemovedFromProject")
      : t("themeAddedToProject");
  }

  function handleThemeTableAction(actionKey: string, theme: ThemeOption) {
    if (actionKey === "view") {
      openViewColorThemeDialog(theme);
      return;
    }
    if (actionKey === "toggle-project") {
      toggleManagedTheme(theme.id);
      return;
    }
    if (actionKey === "edit" && theme.type === "custom") {
      openEditColorThemeDialog(theme);
      return;
    }
    if (actionKey === "delete" && theme.type === "custom") {
      removeCustomTheme(theme.id);
    }
  }

  function resetColorThemeForm() {
    clearComponentThemeVariableOverrides();
    const frontendStack = form.frontend === "react" ? "react" : "vue";
    const defaultLibraries = defaultComponentLibraryIds(frontendStack);
    colorThemeForm.id = createThemeInternalId();
    colorThemeForm.label = "Custom Brand";
    colorThemeForm.seedColor = "#2563eb";
    colorThemeForm.seedColors = ["#2563eb"];
    colorThemeForm.mode = "soft";
    colorThemeForm.frontendStack = frontendStack;
    colorThemeForm.componentLibrary = defaultLibraries[0] ?? "";
    colorThemeForm.componentLibraries = colorThemeForm.componentLibrary
      ? [colorThemeForm.componentLibrary]
      : [];
  }

  function defaultComponentLibraryIds(frontendStack: ProjectRequest["frontend"]) {
    const templateDefaults = [
      ...(activeTemplate.value?.defaultComponentLibraries ?? []),
      activeTemplate.value?.defaultComponentLibrary,
    ].filter((libraryId): libraryId is string => Boolean(libraryId));
    const supported = new Set(activeTemplate.value?.supportedComponentLibraries ?? []);
    const defaults = templateDefaults.filter((libraryId) =>
      componentLibraries.some((library) => {
        if (library.id !== libraryId || library.stack !== frontendStack) return false;
        return !supported.size || supported.has(library.id);
      })
    );
    if (defaults.length) return [[...new Set(defaults)][0]];
    const firstLibrary = componentLibraries.find((library) => library.stack === frontendStack);
    return firstLibrary ? [firstLibrary.id] : [];
  }

  function themeGenerationModeFromTheme(theme: ThemeOption): ThemeGenerationMode {
    const mode = theme.tags?.find((tag): tag is ThemeGenerationMode => {
      return themeGenerationModes.some((option) => option.id === tag);
    });
    if (mode) return mode;
    return theme.mode === "dark" ? "dark" : "standard";
  }

  function themeStackFromTheme(theme: ThemeOption): ProjectRequest["frontend"] {
    if (theme.frontendStack === "vue" || theme.frontendStack === "react")
      return theme.frontendStack;
    if (
      theme.componentTheme?.stack === "vue" ||
      theme.componentTheme?.stack === "react"
    )
      return theme.componentTheme.stack;
    return form.frontend === "react" ? "react" : "vue";
  }

  function openCreateColorThemeDialog() {
    editingColorThemeId.value = null;
    colorThemeDrawerMode.value = "create";
    resetColorThemeForm();
    isColorThemeDialogOpen.value = true;
  }

  function fillColorThemeForm(theme: ThemeOption) {
    const frontendStack = themeStackFromTheme(theme);
    const componentLibraryIds = componentLibraryIdsForTheme(theme).filter((libraryId) =>
      componentLibraries.some(
        (library) => library.id === libraryId && library.stack === frontendStack
      )
    );
    const componentLibraryId = componentLibraryIds[0];
    clearComponentThemeVariableOverrides();
    colorThemeForm.id = theme.id;
    colorThemeForm.label = theme.label;
    colorThemeForm.seedColor =
      theme.seedColor || theme.tokens.accent || "#2563eb";
    colorThemeForm.seedColors = [colorThemeForm.seedColor];
    colorThemeForm.mode = themeGenerationModeFromTheme(theme);
    colorThemeForm.frontendStack = frontendStack;
    colorThemeForm.componentLibrary =
      componentLibraryId ||
      componentLibraries.find((library) => library.stack === frontendStack)?.id ||
      "";
    colorThemeForm.componentLibraries = colorThemeForm.componentLibrary
      ? [colorThemeForm.componentLibrary]
      : [];
  }

  function openViewColorThemeDialog(theme: ThemeOption) {
    fillColorThemeForm(theme);
    editingColorThemeId.value = theme.id;
    colorThemeDrawerMode.value = "view";
    isColorThemeDialogOpen.value = true;
  }

  function openEditColorThemeDialog(theme: ThemeOption) {
    fillColorThemeForm(theme);
    editingColorThemeId.value = theme.id;
    colorThemeDrawerMode.value = "edit";
    isColorThemeDialogOpen.value = true;
  }

  function closeColorThemeDialog() {
    isColorThemeDialogOpen.value = false;
    editingColorThemeId.value = null;
    colorThemeDrawerMode.value = "create";
    resetColorThemeForm();
  }

  function updateColorThemeDialogOpen(value: boolean) {
    if (value) {
      isColorThemeDialogOpen.value = true;
      return;
    }
    closeColorThemeDialog();
  }

  function handleGlobalKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || !isColorThemeDialogOpen.value) return;
    closeColorThemeDialog();
  }

  function saveColorTheme() {
    if (!colorThemeForm.id) {
      colorThemeForm.id = createThemeInternalId();
    }
    const themesToSave = buildColorThemeOptions(colorThemeForm).map((theme) =>
      attachComponentThemeContent(theme)
    );
    const ids = themesToSave.map((theme) => theme.id).filter(Boolean);
    if (!ids.length) return;

    customThemes.value = [
      ...themesToSave,
      ...customThemes.value.filter((item) => !ids.includes(item.id)),
    ];
    if (editingColorThemeId.value) {
      const firstId = ids[0];
      form.themeIds = form.themeIds.map((item) =>
        item === editingColorThemeId.value ? firstId : item
      );
      liveMessage.value = t("customThemeUpdated", { theme: themesToSave[0].label });
    } else {
      form.themeIds = [...new Set([...form.themeIds, ...ids])];
      liveMessage.value = t("customThemeCreated", { theme: themesToSave.map((theme) => theme.label).join(", ") });
    }
    closeColorThemeDialog();
  }

  function attachComponentThemeContent(theme: ThemeOption): ThemeOption {
    const componentThemes = (theme.componentThemes ?? []).map((componentTheme) => ({
      ...componentTheme,
      files: componentTheme.files.map((file, index) =>
        index === 0
          ? {
              ...file,
              content: buildComponentThemeCode(
                theme,
                componentTheme.libraryId,
                componentThemeVariableOverridesForLibrary(componentTheme.libraryId)
              ),
            }
          : file
      ),
    }));
    return {
      ...theme,
      componentThemes,
      componentTheme: componentThemes[0],
      componentLibraries: componentThemes.map((componentTheme) => componentTheme.libraryId),
      componentLibrary: componentThemes[0]?.libraryId ?? theme.componentLibrary,
    };
  }

  function removeEditingColorTheme() {
    if (!editingColorThemeId.value) return;
    removeCustomTheme(editingColorThemeId.value);
    closeColorThemeDialog();
  }

  function normalizeSeedColorInput() {
    const value = colorThemeForm.seedColor.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(value)) {
      colorThemeForm.seedColor = value.toLowerCase();
      colorThemeForm.seedColors = [
        colorThemeForm.seedColor,
        ...colorThemeForm.seedColors.slice(1),
      ];
      return;
    }
    if (/^#[0-9a-fA-F]{3}$/.test(value)) {
      colorThemeForm.seedColor =
        `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`.toLowerCase();
      colorThemeForm.seedColors = [
        colorThemeForm.seedColor,
        ...colorThemeForm.seedColors.slice(1),
      ];
      return;
    }
    colorThemeForm.seedColor = generatedColorTheme.value.seedColor ?? "#2563eb";
    colorThemeForm.seedColors = [
      colorThemeForm.seedColor,
      ...colorThemeForm.seedColors.slice(1),
    ];
  }

  function removeCustomTheme(themeId: string) {
    customThemes.value = customThemes.value.filter(
      (theme) => theme.id !== themeId
    );
    form.themeIds = form.themeIds.filter((id) => id !== themeId);
    liveMessage.value = t("customThemeRemoved");
  }

  return {
    customThemes,
    themeAssetTab,
    colorThemeForm,
    componentThemeVariableOverrides,
    isColorThemeDialogOpen,
    editingColorThemeId,
    colorThemeDrawerMode,
    availableThemes,
    selectedThemeText,
    colorThemeTableColumns,
    selectedColorThemeStackOption,
    colorComponentLibraries,
    colorComponentLibraryOptions,
    selectedComponentLibrary,
    selectedComponentLibraries,
    themeAssetTabOptions,
    themeGenerationModeOptions,
    themeGenerationSelectOptions,
    isEditingColorTheme,
    isViewingColorTheme,
    colorThemeDialogTitle,
    generatedColorThemes,
    generatedColorTheme,
    generatedColorTokens,
    generatedContrastChecks,
    generatedComponentFiles,
    generatedComponentThemeBaseVariables,
    generatedComponentThemeVariables,
    generatedComponentThemeVariableOverrides,
    componentThemeExampleColors,
    generatedComponentThemeCode,
    generatedComponentThemeCodeLines,
    componentLibraryDescription,
    componentLibraryLabel,
    componentThemeVariableOverrideKey,
    openThemePreviewPage,
    componentThemeVariableValue,
    updateComponentThemeVariable,
    handleComponentThemeColorInput,
    normalizeComponentThemeVariable,
    componentThemeColorSwatch,
    clearComponentThemeVariableOverrides,
    normalizeHexColor,
    toggleProjectTheme,
    toggleManagedTheme,
    handleThemeTableAction,
    resetColorThemeForm,
    themeGenerationModeFromTheme,
    themeStackFromTheme,
    openCreateColorThemeDialog,
    fillColorThemeForm,
    openViewColorThemeDialog,
    openEditColorThemeDialog,
    closeColorThemeDialog,
    updateColorThemeDialogOpen,
    handleGlobalKeydown,
    saveColorTheme,
    removeEditingColorTheme,
    normalizeSeedColorInput,
    removeCustomTheme,
  };
}
