import {
  computed,
  h,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  watchEffect,
} from "vue";
import { useLocalStorage } from "@vueuse/core";
import { useRoute, useRouter } from "vue-router";
import { NTag } from "naive-ui";
import type { DataTableColumns } from "naive-ui";
import TableActionGroup, {
  type TableActionItem,
} from "../../components/TableActionGroup.vue";
import { useApi } from "../../composables/useApi";
import { formatMessage, languages, messages, setI18nLanguage } from "../../i18n";
import {
  appRouteMeta,
  isViewId,
  routePathForView,
  type ViewId,
} from "../../router/routes";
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
import type {
  AssetSchema,
  AuditEvent,
  Blueprint,
  DeploymentRun,
  DeployTarget,
  GenerationRecord,
  PlatformRole,
  PlatformSession,
  PlatformUser,
  PreviewSession,
  ProjectArtifactsResponse,
  ProjectRecord,
  ProjectRequest,
  StackCatalog,
  TemplateScanResponse,
  ThemeOption,
} from "../../types";
import type { LanguageId, MessageKey } from "../../i18n";

export function useWorkspace() {
  type ThemeId = "mist" | "sage" | "sky" | "lilac" | "rose" | "sand";
  type PopoverId = "language" | "theme";
  const themePreviewSnapshotStorageKey = "yk-theme-preview-snapshot";

  const api = useApi();
  const route = useRoute();
  const router = useRouter();

  const catalog = ref<StackCatalog | null>(null);
  const assetSchema = ref<AssetSchema | null>(null);
  const blueprint = ref<Blueprint | null>(null);
  const platformSession = ref<PlatformSession | null>(null);
  const platformUsers = ref<PlatformUser[]>([]);
  const platformRoles = ref<PlatformRole[]>([]);
  const auditEvents = ref<AuditEvent[]>([]);
  const projectRecords = ref<ProjectRecord[]>([]);
  const projectArtifacts = ref<ProjectArtifactsResponse | null>(null);
  const previewSession = ref<PreviewSession | null>(null);
  const previewLogs = ref("");
  const deployTargets = ref<DeployTarget[]>([]);
  const deploymentRuns = ref<DeploymentRun[]>([]);
  const deploymentRun = ref<DeploymentRun | null>(null);
  const deploymentLogs = ref("");
  const selectedDeployProjectId = ref("");
  const selectedDeployTargetId = ref("local-static");
  const activeProjectId = ref("");
  const isPreviewing = ref(false);
  const isDeploying = ref(false);
  const isLoading = ref(false);
  const error = ref("");
  const liveMessage = ref("");
  const migrationMessage = ref("");
  const deploymentMessage = ref("");
  const authMessage = ref("");
  const openPopover = ref<PopoverId | null>(null);
  const themeAssetTab = ref<ThemeAssetTab>("color");
  const generationRecords = ref<GenerationRecord[]>([]);
  const scanResult = ref<TemplateScanResponse | null>(null);
  const isMigrating = ref(false);
  const isAuthLoading = ref(false);
  const scanSample = ref(`<template>
    <h1>{{ title }}</h1>
    <p>$M{brand.headline}</p>
    <button>$M{brand.primaryCta}</button>
  </template>`);

  const savedRequestStorageKey = "yk-generator-requests";
  const savedRequestLimit = 3;
  const savedRequests = ref<ProjectRequest[]>(readSavedRequests());
  const platformToken = useLocalStorage("yk-platform-token", "");
  const activeTheme = useLocalStorage<ThemeId>("yk-generator-theme", "mist");
  const activeLanguage = useLocalStorage<LanguageId>(
    "yk-generator-language",
    "zh-CN"
  );
  const customThemes = useLocalStorage<ThemeOption[]>(
    "yk-generator-custom-themes",
    []
  );
  function compactSavedRequestSnapshot(request: ProjectRequest): ProjectRequest {
    return {
      ...request,
      features: [...request.features],
      presets: [...request.presets],
      themeIds: [...request.themeIds],
      // Request history is only used as a lightweight recent-intent trail.
      // Full custom theme payloads are persisted separately in yk-generator-custom-themes.
      customThemes: [],
      variables: Object.fromEntries(
        Object.entries(request.variables)
          .slice(0, 40)
          .map(([key, value]) => [key, value.slice(0, 240)])
      ),
      description: request.description.slice(0, 500),
      targetDir: request.targetDir.slice(0, 240),
    };
  }

  function rememberRequestSnapshot() {
    writeSavedRequests([
      compactSavedRequestSnapshot({ ...form, customThemes: [] }),
      ...savedRequests.value.map(compactSavedRequestSnapshot),
    ].slice(0, savedRequestLimit));
  }

  function readSavedRequests(): ProjectRequest[] {
    if (typeof window === "undefined") return [];

    try {
      const raw = window.localStorage.getItem(savedRequestStorageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map((request) => compactSavedRequestSnapshot(request as ProjectRequest))
        .slice(0, savedRequestLimit);
    } catch {
      window.localStorage.removeItem(savedRequestStorageKey);
      return [];
    }
  }

  function writeSavedRequests(nextRequests: ProjectRequest[]) {
    const compactRequests = nextRequests
      .map(compactSavedRequestSnapshot)
      .slice(0, savedRequestLimit);
    savedRequests.value = compactRequests;

    if (typeof window === "undefined") return;

    try {
      window.localStorage.setItem(
        savedRequestStorageKey,
        JSON.stringify(compactRequests)
      );
    } catch {
      window.localStorage.removeItem(savedRequestStorageKey);
      try {
        window.localStorage.setItem(
          savedRequestStorageKey,
          JSON.stringify(compactRequests.slice(0, 1))
        );
      } catch {
        window.localStorage.removeItem(savedRequestStorageKey);
      }
    }
  }

  const themes: Array<{
    id: ThemeId;
    name: string;
    tone: string;
    swatch: string;
  }> = [
    {
      id: "mist",
      name: "Garden",
      tone: "Mint · Peach · Sky",
      swatch: "linear-gradient(135deg, #a9dec9 0 34%, #f2c8b5 34% 67%, #b9dcf0 67% 100%)",
    },
    {
      id: "sage",
      name: "Tea Room",
      tone: "Sage · Butter · Rose",
      swatch: "linear-gradient(135deg, #b8d8ad 0 34%, #f6dd91 34% 67%, #e8b9c7 67% 100%)",
    },
    {
      id: "sky",
      name: "Cloud Desk",
      tone: "Sky · Mint · Apricot",
      swatch: "linear-gradient(135deg, #a9d8f2 0 34%, #bde8cf 34% 67%, #f4c7a8 67% 100%)",
    },
    {
      id: "lilac",
      name: "Lavender",
      tone: "Lilac · Aqua · Lemon",
      swatch: "linear-gradient(135deg, #d7c5ef 0 34%, #bfe7df 34% 67%, #f5e7a5 67% 100%)",
    },
    {
      id: "rose",
      name: "Peach Note",
      tone: "Peach · Blue · Mint",
      swatch: "linear-gradient(135deg, #f1b9a8 0 34%, #b8d8ee 34% 67%, #bddfc8 67% 100%)",
    },
    {
      id: "sand",
      name: "Sunny Paper",
      tone: "Butter · Coral · Aqua",
      swatch: "linear-gradient(135deg, #f7df82 0 34%, #efb49d 34% 67%, #b6dfd5 67% 100%)",
    },
  ];

  const localizedCopy: Record<LanguageId, Record<string, string>> = {
    "zh-CN": {
      "theme.mist.name": "花园",
      "theme.mist.tone": "薄荷 · 蜜桃 · 浅蓝",
      "theme.sage.name": "茶室",
      "theme.sage.tone": "鼠尾草 · 奶油黄 · 玫瑰",
      "theme.sky.name": "云桌",
      "theme.sky.tone": "天空蓝 · 薄荷 · 杏色",
      "theme.lilac.name": "薰衣草",
      "theme.lilac.tone": "丁香紫 · 水绿 · 柠檬",
      "theme.rose.name": "蜜桃笔记",
      "theme.rose.tone": "蜜桃 · 浅蓝 · 薄荷",
      "theme.sand.name": "晴纸",
      "theme.sand.tone": "奶黄 · 珊瑚 · 水绿",
      "theme.mist.description": "薄荷、蜜桃和浅蓝组成的清新多色工作台主题。",
      "theme.sage.description": "鼠尾草绿、奶油黄和浅玫瑰构成的温柔浅色主题。",
      "theme.sky.description": "天空蓝、薄荷和杏色搭配的轻快多色主题。",
      "theme.lilac.description": "丁香紫、水绿和柠檬黄组成的轻柔多色主题。",
      "theme.rose.description": "蜜桃、浅蓝和薄荷组合的柔和内容型主题。",
      "theme.sand.description": "奶黄、珊瑚和水绿组合的明亮纸感主题。",
      "themeType.built-in": "内置",
      "themeType.custom": "自定义",
      "status.published": "已发布",
      "status.draft": "草稿",
      "status.completed": "已完成",
      "status.active": "可用",
      "status.planned": "规划中",
      "status.running": "运行中",
      "status.stopped": "已停止",
      "deployTarget.local-static.label": "本地静态",
      "deployTarget.local-docker.label": "本地 Docker",
      "deployTarget.ssh.label": "SSH 服务器",
      "risk.low": "低风险",
      "risk.medium": "中风险",
      "risk.high": "高风险",
      "source.built-in": "内置模板包",
      "quality.macro-render.label": "变量渲染",
      "quality.file-count.label": "生成文件",
      "quality.theme-selection.label": "主题选择",
      "quality.variables.label": "变量覆盖",
      "qualityStatus.pass": "通过",
      "qualityStatus.warn": "提醒",
      "qualityStatus.fail": "失败",
      "mode.generate": "生成",
      "mode.download": "下载",
      "mode.local": "本地写入",
      "language.zh-CN.label": "中文",
      "language.en.label": "英文",
      "language.ja.label": "日语",
      "template.official-site.label": "官网",
      "template.official-site.description":
        "包含首屏、内容区和转化动作的品牌官网。",
      "template.personal-homepage.label": "个人主页",
      "template.personal-homepage.description":
        "包含个人简介、作品和联系方式的作品集主页。",
      "template.admin-system.label": "后台管理系统",
      "template.admin-system.description":
        "包含数据看板、表格、筛选和设置页的管理后台。",
      "template.tool-site.label": "工具网站",
      "template.tool-site.description":
        "围绕输入、输出和历史记录构建的专注型工具界面。",
      "template.fun-site.label": "趣味网站",
      "template.fun-site.description": "适合轻量互动实验和分享玩法的趣味页面。",
      "preset.theme-switch.label": "主题切换",
      "preset.theme-switch.preview": "增加右上角主题控制和 CSS 变量。",
      "preset.i18n.label": "语言切换",
      "preset.i18n.preview": "增加中文、英文、日语界面切换。",
      "preset.responsive-nav.label": "响应式导航",
      "preset.responsive-nav.preview": "桌面导航在移动端折叠为紧凑布局。",
      "preset.auth-shell.label": "登录外壳",
      "preset.auth-shell.preview": "增加登录状态、受保护页面和账号入口。",
      "preset.data-table.label": "数据表格",
      "preset.data-table.preview": "增加表头操作、筛选和空状态。",
      "preset.analytics-cards.label": "指标卡片",
      "preset.analytics-cards.preview": "增加 KPI 卡片和趋势摘要。",
      "feature.auth.label": "登录认证",
      "feature.dashboard.label": "数据看板",
      "feature.api-client.label": "接口客户端",
      "feature.admin.label": "管理设置",
      "feature.docs.label": "文档",
      "feature.auth.description": "登录、会话处理和按角色展示导航。",
      "feature.dashboard.description": "运营概览、指标和最近活动。",
      "feature.api-client.description": "类型化前端请求和错误处理。",
      "feature.admin.description": "设置、用户管理和审计友好的操作。",
      "feature.docs.description": "生成项目说明和接口文档。",
      "stack.vue.description": "Composition API、TypeScript、Vite、VueUse。",
      "stack.react.description": "基于 TypeScript 的组件化单页应用。",
      "componentLibrary.element-plus.description":
        "适用于 Vue 管理后台和门户模板的 CSS 变量 / SCSS 变量桥接。",
      "componentLibrary.naive-ui.description":
        "适用于 Vue 应用的 ConfigProvider themeOverrides 配置。",
      "componentLibrary.vuetify.description":
        "包含语义颜色的 createVuetify 主题对象。",
      "componentLibrary.arco-vue.description":
        "适用于 Arco Vue 项目的品牌色 CSS 变量。",
      "componentLibrary.tdesign-vue.description":
        "TDesign 品牌色与状态色 CSS 变量。",
      "componentLibrary.ant-design-vue.description":
        "适用于 Vue 应用的 ConfigProvider theme token 与算法导出配置。",
      "componentLibrary.ant-design.description":
        "ConfigProvider theme token 与算法导出配置。",
      "componentLibrary.mui.description":
        "启用 CSS theme variables 的 createTheme palette 配置。",
      "componentLibrary.chakra-ui.description":
        "Chakra v3 defineConfig tokens 与 semanticTokens 配置。",
      "componentLibrary.mantine.description":
        "createTheme colors 数组与 primaryColor 映射。",
      "componentLibrary.arco-react.description":
        "适用于 Arco React 项目的品牌色 CSS 变量。",
      "stack.go.description": "快速、清晰的 Go 标准库 API 服务。",
      "stack.python.description": "适合数据密集型应用的 FastAPI 服务。",
      "stack.java.description": "适合企业流程的 Spring Boot 后端。",
      "variable.brand.name.label": "品牌名称",
      "variable.brand.headline.label": "主标题",
      "variable.brand.tagline.label": "副标题",
      "variable.brand.primaryCta.label": "主按钮文案",
      "variable.brand.contactEmail.label": "联系邮箱",
      "designMode.operational": "运营型",
      "designMode.minimal": "极简型",
      "designMode.expressive": "表现型",
      "delivery.download": "下载安装包",
      "delivery.local": "写入本地目录",
      "preview.Hero": "首屏",
      "preview.Highlights": "亮点",
      "preview.Contact": "联系",
      "preview.Dashboard": "看板",
      "preview.Records": "记录",
      "preview.Settings": "设置",
      "preview.Input": "输入",
      "preview.Output": "输出",
      "preview.History": "历史",
      "preview.Profile": "简介",
      "preview.Work": "作品",
      "preview.Play": "玩法",
      "preview.Variants": "变体",
      "preview.Share": "分享",
      "access.public": "公开",
      "access.member": "成员",
      "access.admin": "管理员",
      "file.README.md": "运行说明和项目约定。",
      "file.frontend/package.json": "生成后的前端依赖清单。",
      "file.frontend/index.html": "前端 HTML 入口。",
      "file.frontend/src/main.ts": "前端启动入口。",
      "file.frontend/src/main.tsx": "前端启动入口。",
      "file.backend/cmd/server/main.go": "后端入口和 HTTP API。",
      "file.frontend/src/App.vue": "生成后的模板应用入口。",
      "file.frontend/src/App.tsx": "生成后的模板应用入口。",
      "file.frontend/src/styles.css": "主题和预设样式。",
      "file.frontend/src/presets.ts": "已启用的功能预设元数据。",
      "file.frontend/src/composables/useApi.ts": "类型化接口请求工具。",
      "file.docs/API.md": "生成后的接口文档。",
      "module.project-intake.name": "需求输入",
      "module.blueprint-engine.name": "蓝图引擎",
      "module.preview-workbench.name": "预览工作台",
      "module.typed-api-client.name": "类型化接口客户端",
      "module.identity.name": "身份模块",
    },
    en: {
      "themeType.built-in": "Built-in",
      "themeType.custom": "Custom",
      "status.published": "Published",
      "status.draft": "Draft",
      "status.completed": "Completed",
      "risk.low": "Low risk",
      "risk.medium": "Medium risk",
      "risk.high": "High risk",
      "source.built-in": "Built-in pack",
      "quality.macro-render.label": "Macro render",
      "quality.file-count.label": "Generated files",
      "quality.theme-selection.label": "Theme selection",
      "status.active": "Active",
      "status.planned": "Planned",
      "status.running": "Running",
      "status.stopped": "Stopped",
      "deployTarget.local-static.label": "Local static",
      "deployTarget.local-docker.label": "Local Docker",
      "deployTarget.ssh.label": "SSH server",
      "quality.variables.label": "Variable coverage",
      "qualityStatus.pass": "Pass",
      "qualityStatus.warn": "Warn",
      "qualityStatus.fail": "Fail",
      "mode.generate": "Generate",
      "mode.download": "Download",
      "mode.local": "Local write",
      "componentLibrary.element-plus.description":
        "CSS variables / SCSS variable bridge for Vue admin and portal templates.",
      "componentLibrary.naive-ui.description":
        "ConfigProvider themeOverrides for Vue applications.",
      "componentLibrary.vuetify.description":
        "createVuetify theme object with semantic colors.",
      "componentLibrary.arco-vue.description":
        "Brand color CSS variables for Arco Vue projects.",
      "componentLibrary.tdesign-vue.description":
        "TDesign brand and status CSS variables.",
      "componentLibrary.ant-design-vue.description":
        "ConfigProvider theme token and algorithm export for Vue applications.",
      "componentLibrary.ant-design.description":
        "ConfigProvider theme token and algorithm export.",
      "componentLibrary.mui.description":
        "createTheme palette with CSS theme variables enabled.",
      "componentLibrary.chakra-ui.description":
        "defineConfig tokens and semanticTokens for Chakra v3.",
      "componentLibrary.mantine.description":
        "createTheme colors array and primaryColor mapping.",
      "componentLibrary.arco-react.description":
        "Brand color CSS variables for Arco React projects.",
    },
    ja: {
      "theme.mist.name": "ガーデン",
      "theme.mist.tone": "ミント · ピーチ · スカイ",
      "theme.sage.name": "ティールーム",
      "theme.sage.tone": "セージ · バター · ローズ",
      "theme.sky.name": "クラウドデスク",
      "theme.sky.tone": "スカイ · ミント · アプリコット",
      "theme.lilac.name": "ラベンダー",
      "theme.lilac.tone": "ライラック · アクア · レモン",
      "theme.rose.name": "ピーチノート",
      "theme.rose.tone": "ピーチ · ブルー · ミント",
      "theme.sand.name": "サニーペーパー",
      "theme.sand.tone": "バター · コーラル · アクア",
      "theme.mist.description":
        "ミント、ピーチ、スカイを合わせた明るい多色ワークスペーステーマ。",
      "theme.sage.description":
        "セージ、バター、ローズを合わせたやわらかなライトテーマ。",
      "theme.sky.description": "スカイ、ミント、アプリコットを合わせた軽い多色テーマ。",
      "theme.lilac.description": "ライラック、アクア、レモンを合わせた軽やかな多色テーマ。",
      "theme.rose.description": "ピーチ、ブルー、ミントを合わせたやさしいコンテンツ向けテーマ。",
      "theme.sand.description": "バター、コーラル、アクアを合わせた明るい紙感テーマ。",
      "themeType.built-in": "組み込み",
      "themeType.custom": "カスタム",
      "status.published": "公開済み",
      "status.draft": "下書き",
      "status.completed": "完了",
      "risk.low": "低リスク",
      "risk.medium": "中リスク",
      "risk.high": "高リスク",
      "source.built-in": "組み込みパック",
      "quality.macro-render.label": "変数展開",
      "quality.file-count.label": "生成ファイル",
      "quality.theme-selection.label": "テーマ選択",
      "status.active": "利用可能",
      "status.planned": "計画中",
      "status.running": "実行中",
      "status.stopped": "停止済み",
      "deployTarget.local-static.label": "ローカル静的",
      "deployTarget.local-docker.label": "ローカル Docker",
      "deployTarget.ssh.label": "SSH サーバー",
      "quality.variables.label": "変数カバレッジ",
      "qualityStatus.pass": "合格",
      "qualityStatus.warn": "警告",
      "qualityStatus.fail": "失敗",
      "mode.generate": "生成",
      "mode.download": "ダウンロード",
      "mode.local": "ローカル書き込み",
      "componentLibrary.element-plus.description":
        "Vue 管理画面やポータル向けの CSS 変数 / SCSS 変数ブリッジ。",
      "componentLibrary.naive-ui.description":
        "Vue アプリ向けの ConfigProvider themeOverrides 設定。",
      "componentLibrary.vuetify.description":
        "セマンティックカラーを含む createVuetify テーマオブジェクト。",
      "componentLibrary.arco-vue.description":
        "Arco Vue プロジェクト向けのブランドカラー CSS 変数。",
      "componentLibrary.tdesign-vue.description":
        "TDesign のブランドカラーとステータスカラー CSS 変数。",
      "componentLibrary.ant-design-vue.description":
        "Vue アプリ向けの ConfigProvider theme token と algorithm のエクスポート。",
      "componentLibrary.ant-design.description":
        "ConfigProvider theme token と algorithm のエクスポート。",
      "componentLibrary.mui.description":
        "CSS theme variables を有効化した createTheme palette 設定。",
      "componentLibrary.chakra-ui.description":
        "Chakra v3 の defineConfig tokens と semanticTokens 設定。",
      "componentLibrary.mantine.description":
        "createTheme colors 配列と primaryColor マッピング。",
      "componentLibrary.arco-react.description":
        "Arco React プロジェクト向けのブランドカラー CSS 変数。",
      "template.official-site.label": "公式サイト",
      "template.personal-homepage.label": "個人ホームページ",
      "template.admin-system.label": "管理システム",
      "template.tool-site.label": "ツールサイト",
      "template.fun-site.label": "楽しいサイト",
    },
  };

  const form = reactive<ProjectRequest>({
    name: "ops-portal",
    description: "面向内部运营团队的客户项目管理系统",
    frontend: "vue",
    backend: "go",
    features: ["dashboard", "api-client"],
    designMode: "operational",
    template: "official-site",
    industryPack: "",
    presets: ["theme-switch", "i18n", "responsive-nav"],
    themeIds: ["sky"],
    customThemes: [],
    variables: {
      "brand.name": "有空工作室",
      "brand.headline": "更快生成可落地的网页项目",
      "brand.tagline": "带有合理默认值的模板化项目生成器。",
      "brand.primaryCta": "开始使用",
      "brand.contactEmail": "hello@example.com",
    },
    deliveryMode: "download",
    targetDir: "generated/ops-portal",
  });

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

  const authForm = reactive({
    email: "admin@example.local",
    password: "",
  });

  const selectedFeatureText = computed(() => {
    if (!form.features.length) return t("noneSelected");
    return form.features
      .map((feature) => lc(`feature.${feature}.label`, feature))
      .join(", ");
  });

  const selectedPresetText = computed(() => {
    if (!form.presets.length) return t("noneSelected");
    return form.presets
      .map((preset) => lc(`preset.${preset}.label`, preset))
      .join(", ");
  });

  const activeThemeName = computed(() => {
    return lc(
      `theme.${activeTheme.value}.name`,
      themes.find((theme) => theme.id === activeTheme.value)?.name ?? "Mist"
    );
  });

  const activeLanguageOption = computed(() => {
    return (
      languages.find((language) => language.id === activeLanguage.value) ??
      languages[0]
    );
  });

  const catalogThemes = computed(() => catalog.value?.themes ?? []);
  const availableThemes = computed(() => [
    ...catalogThemes.value,
    ...customThemes.value,
  ]);
  const activeView = computed<ViewId>(() => {
    const activeViewFromRoute = route.meta.activeView;
    if (isViewId(activeViewFromRoute)) return activeViewFromRoute;
    return isViewId(route.name) ? route.name : "generator";
  });
  const activeRouteMeta = computed(
    () => {
      const baseMeta =
        appRouteMeta.find((item) => item.id === activeView.value) ??
        appRouteMeta[0];
      const routeLabelKey = route.meta.labelKey;
      const routeSectionKey = route.meta.sectionKey;
      if (typeof routeLabelKey !== "string") return baseMeta;
      return {
        ...baseMeta,
        labelKey: routeLabelKey,
        sectionKey:
          typeof routeSectionKey === "string"
            ? routeSectionKey
            : baseMeta.sectionKey,
      };
    }
  );
  const activeSectionRoute = computed(
    () =>
      appRouteMeta.find(
        (item) => item.sectionKey === activeRouteMeta.value.sectionKey
      ) ?? activeRouteMeta.value
  );
  const breadcrumbItems = computed(() => {
    const sectionLabel = t(activeRouteMeta.value.sectionKey as MessageKey);
    const currentLabel = t(activeRouteMeta.value.labelKey as MessageKey);
    if (sectionLabel === currentLabel) {
      return [
        {
          label: currentLabel,
          to: routePathForView(activeRouteMeta.value.id),
          current: true,
        },
      ];
    }
    return [
      {
        label: sectionLabel,
        to: routePathForView(activeSectionRoute.value.id),
        current: false,
      },
      {
        label: currentLabel,
        to: routePathForView(activeRouteMeta.value.id),
        current: true,
      },
    ];
  });
  const navigationSections = computed(() => {
    const groups = new Map<string, typeof appRouteMeta>();
    for (const item of appRouteMeta) {
      groups.set(item.sectionKey, [...(groups.get(item.sectionKey) ?? []), item]);
    }
    return [...groups.entries()].map(([sectionKey, items]) => ({
      sectionKey,
      items,
    }));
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
  const activeTemplate = computed(() => {
    return (
      catalog.value?.templates.find(
        (template) => template.id === form.template
      ) ?? catalog.value?.templates[0]
    );
  });
  const templateFamilies = computed(() => catalog.value?.templateFamilies ?? []);
  const industryPacks = computed(() => catalog.value?.industryPacks ?? []);
  const templateFamilyById = computed(() => {
    return new Map(templateFamilies.value.map((family) => [family.id, family]));
  });
  const selectedTemplateFamily = computed(() => {
    if (!activeTemplate.value) return null;
    return templateFamilyById.value.get(activeTemplate.value.familyId) ?? null;
  });
  const selectedIndustryPack = computed(() => {
    if (!form.industryPack) return null;
    return (
      industryPacks.value.find((pack) => pack.id === form.industryPack) ?? null
    );
  });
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
  const fallbackColorThemeStacks = [
    {
      id: "vue" as const,
      label: "Vue 3",
      description: "Composition API, TypeScript, Vite, VueUse.",
      tags: ["recommended"],
    },
    {
      id: "react" as const,
      label: "React",
      description: "TypeScript SPA with component-first architecture.",
      tags: ["supported"],
    },
  ];
  const colorThemeStackOptions = computed(() => {
    const options = catalog.value?.frontends?.length
      ? catalog.value.frontends
      : fallbackColorThemeStacks;
    return options.filter(
      (option) => option.id === "vue" || option.id === "react"
    );
  });
  const colorThemeStackSelectOptions = computed(() => {
    return colorThemeStackOptions.value.map((option) => ({
      label: option.label,
      value: option.id,
      description: lc(`stack.${option.id}.description`, option.description),
    }));
  });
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
  const selectedTemplateVariableText = computed(() => {
    if (!activeTemplate.value?.variables.length) return t("noneSelected");
    return activeTemplate.value.variables.join(", ");
  });
  const templateGovernanceStats = computed(() => {
    if (!activeTemplate.value) {
      return {
        requiredFiles: "0",
        optionalFiles: "0",
        compatibility: "-",
        industries: "-",
      };
    }
    const requiredFiles = activeTemplate.value.files.filter(
      (file) => file.required
    ).length;
    const optionalFiles = activeTemplate.value.files.length - requiredFiles;
    return {
      requiredFiles: String(requiredFiles),
      optionalFiles: String(optionalFiles),
      compatibility: activeTemplate.value.compatibility.join(" / "),
      industries: activeTemplate.value.compatibleIndustries.join(" / "),
    };
  });
  const generationStats = computed(() => {
    const totalFiles = generationRecords.value.reduce(
      (sum, record) => sum + record.fileCount,
      0
    );
    return {
      runs: String(generationRecords.value.length),
      files: String(totalFiles),
    };
  });
  const projectStats = computed(() => {
    const totalFiles = projectRecords.value.reduce(
      (sum, record) => sum + record.fileCount,
      0
    );
    return {
      projects: String(projectRecords.value.length),
      files: String(totalFiles),
    };
  });
  const platformStats = computed(() => ({
    users: String(platformUsers.value.length),
    roles: String(platformRoles.value.length),
    permissions: String(platformSession.value?.permissions.length ?? 0),
    audits: String(auditEvents.value.length),
  }));

  const canGenerate = computed(
    () => form.name.trim().length > 0 && !isLoading.value
  );
  const generatedJson = computed(() => {
    if (!blueprint.value) return "";
    return JSON.stringify(blueprint.value, null, 2);
  });

  watchEffect(() => {
    setI18nLanguage(activeLanguage.value);
    document.documentElement.lang = activeLanguageOption.value.htmlLang;
  });

  watchEffect(() => {
    if (!form.industryPack || !activeTemplate.value) return;
    if (!isIndustryCompatible(form.industryPack)) {
      form.industryPack = "";
    }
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

  onMounted(async () => {
    window.addEventListener("keydown", handleGlobalKeydown);
    writeSavedRequests(savedRequests.value);
    try {
      const [stackCatalog, schema] = await Promise.all([
        api.getStacks(),
        api.getAssetSchema(),
      ]);
      catalog.value = stackCatalog;
      assetSchema.value = schema;
      for (const variable of catalog.value.variables) {
        form.variables[variable.key] ??= variable.value;
      }
      await Promise.all([
        refreshGenerationRecords(),
        refreshProjects(),
        refreshDeploymentConsole(),
        restorePlatformSession(),
      ]);
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("loadStacksError");
    }
  });

  onUnmounted(() => {
    window.removeEventListener("keydown", handleGlobalKeydown);
  });

  function t(key: MessageKey, values?: Record<string, string>) {
    return formatMessage(messages[activeLanguage.value][key], values);
  }

  function lc(key: string, fallback: string) {
    return localizedCopy[activeLanguage.value][key] ?? fallback;
  }

  function localizeExact(value: string) {
    if (activeLanguage.value !== "zh-CN") return value;
    if (value.startsWith("Provide a ready-to-run ") && blueprint.value) {
      return `提供可直接运行的${lc(
        `template.${blueprint.value.template.id}.label`,
        blueprint.value.template.label
      )}项目结构。`;
    }
    const exact: Record<string, string> = {
      "Project overview and primary workspace entry.":
        "项目概览和主要工作台入口。",
      "Project requirements, stack choices, and generation review.":
        "项目需求、技术栈选择和生成结果确认。",
      "Official homepage and hero.": "官网首页和首屏内容。",
      "Brand story and proof points.": "品牌故事和信任背书。",
      "Lead capture and contact details.": "线索收集和联系方式。",
      "Personal introduction and featured work.": "个人介绍和精选作品。",
      "Portfolio projects and case studies.": "作品项目和案例研究。",
      "Contact and social links.": "联系方式和社交链接。",
      "Dashboard overview.": "看板概览。",
      "Data table and management actions.": "数据表格和管理操作。",
      "Workspace configuration.": "工作区配置。",
      "Tool input and output workspace.": "工具输入和输出工作区。",
      "Recent tool runs and saved outputs.": "最近运行记录和已保存输出。",
      "Interactive playful experience.": "互动趣味体验。",
      "Saved variants and shareable results.": "保存的变体和可分享结果。",
      "Metrics, recent generated projects, and operational status.":
        "指标、最近生成项目和运行状态。",
      "Users, templates, permissions, and audit settings.":
        "用户、模板、权限和审计设置。",
      "Generated implementation notes and API references.":
        "生成后的实现说明和接口参考。",
      "Capture requirements and normalize stack decisions.":
        "收集需求并规范化技术栈决策。",
      "Convert intent into routes, modules, files, and next actions.":
        "将意图转换为路由、模块、文件和下一步动作。",
      "Review template output before exporting or scaffolding.":
        "导出或脚手架生成前检查模板输出。",
      "Protect generated projects and personalize saved work.":
        "保护生成项目并个性化已保存内容。",
      "Keep frontend requests typed and predictable.":
        "保持前端请求类型化且行为可预期。",
      "Run instructions and project conventions.": "运行说明和项目约定。",
      "Generated frontend package manifest.": "生成后的前端依赖清单。",
      "Frontend HTML entry.": "前端 HTML 入口。",
      "Frontend bootstrap entry.": "前端启动入口。",
      "Backend entrypoint and HTTP API.": "后端入口和 HTTP API。",
      "Generated template application entry.": "生成后的模板应用入口。",
      "Theme and preset styling.": "主题和预设样式。",
      "Enabled feature preset metadata.": "已启用的功能预设元数据。",
      "Typed API request helper.": "类型化接口请求工具。",
      "Generated API endpoint documentation.": "生成后的接口文档。",
      "Frontend package manifest.": "前端依赖清单。",
      "Selected theme CSS tokens.": "已选择主题的 CSS 令牌。",
      "Selected theme metadata.": "已选择主题的元数据。",
      "Management table module.": "管理表格模块。",
      "Workspace settings module.": "工作区设置模块。",
      "Tool run history module.": "工具运行历史模块。",
      "Landing page sections.": "落地页内容区块。",
      "Backend entrypoint and health API.": "后端入口和健康检查接口。",
      "Template is ready for commercial generation.":
        "模板已准备好用于商用生成。",
      "Template is not published yet.": "模板尚未发布。",
      "Review route map and remove screens that do not support the core generation workflow.":
        "检查路由图，移除不服务于核心生成流程的页面。",
      "Add template packs for common Vue project types.":
        "为常见 Vue 项目类型添加模板包。",
      "Add template packs for common React project types.":
        "为常见 React 项目类型添加模板包。",
      "Persist generated blueprints from the Go API.":
        "持久化 Go API 生成的项目蓝图。",
      "Persist generated blueprints from the Python API.":
        "持久化 Python API 生成的项目蓝图。",
      "Persist generated blueprints from the Java API.":
        "持久化 Java API 生成的项目蓝图。",
      "Use one h1 per view and landmark regions for navigation, main content, and complementary panels.":
        "每个视图使用一个 h1，并为导航、主内容和辅助面板设置地标区域。",
      "Keep all generator controls keyboard reachable with visible focus states.":
        "确保所有生成器控件可通过键盘访问，并具备清晰焦点状态。",
      "Attach validation errors to form fields and announce generation status updates.":
        "将校验错误关联到表单字段，并播报生成状态更新。",
      "Maintain AA contrast for text and UI component boundaries.":
        "保持文本和 UI 边界达到 AA 对比度。",
      "Operational workspace: dense, calm layout optimized for repeated project generation and comparison.":
        "运营型工作台：信息密度高、视觉克制，适合重复生成和对比项目。",
      "Minimal workspace: restrained surfaces, compact controls, and typography-led hierarchy.":
        "极简型工作台：克制界面、紧凑控件，并用排版建立层级。",
      "Expressive workspace: higher contrast accents and a stronger preview reveal for creative teams.":
        "表现型工作台：更强的强调色和预览展示，适合创意团队。",
      "All generator macros were rendered.": "所有生成变量已完成渲染。",
      "Required variables are present.": "必填变量均已提供。",
    };
    const filesMatch = value.match(/^(\d+) files planned\.$/);
    if (filesMatch) return `计划生成 ${filesMatch[1]} 个文件。`;
    const themesMatch = value.match(/^(\d+) theme\(s\) selected\.$/);
    if (themesMatch) return `已选择 ${themesMatch[1]} 个主题。`;
    return exact[value] ?? value;
  }

  function localizedModuleName(name: string) {
    if (
      activeLanguage.value === "zh-CN" &&
      name.endsWith("-template") &&
      blueprint.value
    ) {
      return `${lc(
        `template.${blueprint.value.template.id}.label`,
        blueprint.value.template.label
      )}模板`;
    }
    return lc(`module.${name}.name`, name);
  }

  function localizedSummary(value: string) {
    if (!blueprint.value || activeLanguage.value !== "zh-CN") return value;
    return `${
      form.description || form.variables["brand.tagline"]
    }，使用 ${labelStack(blueprint.value.stack.frontend)} 前端、${labelStack(
      blueprint.value.stack.backend
    )} 后端和 ${lc(
      `template.${blueprint.value.template.id}.label`,
      blueprint.value.template.label
    )} 模板。`;
  }

  function familyLabel(familyId: string) {
    const family = templateFamilyById.value.get(familyId);
    return family ? `${family.category} · ${family.label}` : familyId;
  }

  function isIndustryCompatible(industryId: string) {
    if (!activeTemplate.value) return true;
    return activeTemplate.value.compatibleIndustries.includes(industryId);
  }

  function listPreview(items: string[], limit = 4) {
    if (!items.length) return t("noneSelected");
    const visible = items.slice(0, limit).join(" / ");
    const extra = items.length - limit;
    return extra > 0 ? `${visible} +${extra}` : visible;
  }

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

  function labelStack(id: string) {
    const labels: Record<string, string> = {
      vue: "Vue",
      react: "React",
      go: "Go",
      python: "Python",
      java: "Java",
    };
    return labels[id] ?? id;
  }

  function toggleFeature(featureId: string) {
    if (form.features.includes(featureId)) {
      form.features = form.features.filter((item) => item !== featureId);
      return;
    }
    form.features = [...form.features, featureId];
  }

  function togglePreset(presetId: string) {
    if (form.presets.includes(presetId)) {
      form.presets = form.presets.filter((item) => item !== presetId);
      return;
    }
    form.presets = [...form.presets, presetId];
  }

  function toggleProjectTheme(themeId: string) {
    if (form.themeIds.includes(themeId)) {
      form.themeIds = form.themeIds.filter((item) => item !== themeId);
      return;
    }
    form.themeIds = [...form.themeIds, themeId];
  }

  function applyTemplate(templateId: string) {
    form.template = templateId;
    void router.push(routePathForView("generator"));
    liveMessage.value = t("templateApplied");
  }

  function toggleManagedPreset(presetId: string) {
    togglePreset(presetId);
    liveMessage.value = form.presets.includes(presetId)
      ? t("presetEnabled")
      : t("presetDisabled");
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

  async function scanTemplateContent() {
    error.value = "";
    try {
      scanResult.value = await api.scanTemplate(scanSample.value, form.template);
      liveMessage.value = t("templateScanCompleted");
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
      liveMessage.value = error.value;
    }
  }

  async function runPrivateMigration() {
    isMigrating.value = true;
    migrationMessage.value = "";
    try {
      const result = await api.runPrivateMigration();
      migrationMessage.value = t("migrationFinished", {
        tables: String(result.tables),
        seeds: String(result.seedStatements),
      });
      liveMessage.value = migrationMessage.value;
    } catch (err) {
      migrationMessage.value =
        err instanceof Error ? err.message : t("submitError");
    } finally {
      isMigrating.value = false;
    }
  }

  async function restorePlatformSession() {
    if (!platformToken.value) return;
    await refreshPlatformConsole();
  }

  async function loginPlatform() {
    isAuthLoading.value = true;
    authMessage.value = "";
    try {
      const session = await api.login({
        email: authForm.email,
        password: authForm.password,
      });
      platformToken.value = session.token;
      platformSession.value = session;
      authForm.password = "";
      await refreshPlatformConsole();
      authMessage.value = t("signInSuccess");
      liveMessage.value = authMessage.value;
    } catch (err) {
      authMessage.value = err instanceof Error ? err.message : t("loginFailed");
    } finally {
      isAuthLoading.value = false;
    }
  }

  async function logoutPlatform() {
    isAuthLoading.value = true;
    try {
      if (platformToken.value) {
        await api.logout(platformToken.value);
      }
    } catch {
      // Local session state is still cleared if the server-side token is already gone.
    } finally {
      clearPlatformSession();
      authMessage.value = t("signedOut");
      liveMessage.value = authMessage.value;
      isAuthLoading.value = false;
    }
  }

  async function refreshPlatformConsole() {
    if (!platformToken.value) return;
    isAuthLoading.value = true;
    try {
      const [session, users, roles, events] = await Promise.all([
        api.getCurrentUser(platformToken.value),
        api.getUsers(platformToken.value),
        api.getRoles(platformToken.value),
        api.getAuditEvents(platformToken.value),
      ]);
      platformSession.value = session;
      platformUsers.value = users;
      platformRoles.value = roles;
      auditEvents.value = events;
    } catch (err) {
      clearPlatformSession();
      authMessage.value =
        err instanceof Error ? err.message : t("sessionExpired");
    } finally {
      isAuthLoading.value = false;
    }
  }

  function clearPlatformSession() {
    platformToken.value = "";
    platformSession.value = null;
    platformUsers.value = [];
    platformRoles.value = [];
    auditEvents.value = [];
  }

  async function refreshGenerationRecords() {
    try {
      generationRecords.value = await api.getGenerationRecords();
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
    }
  }

  async function refreshProjects() {
    try {
      projectRecords.value = await api.getProjects();
      if (!selectedDeployProjectId.value && projectRecords.value.length) {
        selectedDeployProjectId.value = projectRecords.value[0].id;
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
    }
  }

  async function refreshDeploymentConsole() {
    try {
      const [targets, runs] = await Promise.all([
        api.getDeployTargets(),
        api.getDeploymentRuns(),
      ]);
      deployTargets.value = targets;
      deploymentRuns.value = runs;
      const activeTarget =
        targets.find((target) => target.status === "active") ?? targets[0];
      if (
        activeTarget &&
        !targets.some((target) => target.id === selectedDeployTargetId.value)
      ) {
        selectedDeployTargetId.value = activeTarget.id;
      }
      if (!deploymentRun.value && runs.length) {
        deploymentRun.value = runs[0];
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
    }
  }

  async function openProject(projectId: string) {
    error.value = "";
    try {
      const [projectBlueprint, artifacts] = await Promise.all([
        api.getProjectBlueprint(projectId),
        api.getProjectArtifacts(projectId),
      ]);
      blueprint.value = projectBlueprint;
      projectArtifacts.value = artifacts;
      previewSession.value = null;
      previewLogs.value = "";
      activeProjectId.value = projectId;
      selectedDeployProjectId.value = projectId;
      liveMessage.value = t("projectOpened", { name: projectBlueprint.name });
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
      liveMessage.value = error.value;
    }
  }

  async function startPreview(projectId: string) {
    error.value = "";
    isPreviewing.value = true;
    try {
      const session = await api.startProjectPreview(projectId);
      previewSession.value = session;
      activeProjectId.value = projectId;
      previewLogs.value = await api.getJobLogs(session.id);
      liveMessage.value = t("previewReady", { name: projectId });
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("previewFailed");
      liveMessage.value = error.value;
    } finally {
      isPreviewing.value = false;
    }
  }

  async function refreshPreviewLogs() {
    if (!previewSession.value) return;
    try {
      previewLogs.value = await api.getJobLogs(previewSession.value.id);
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
    }
  }

  async function stopPreview() {
    if (!previewSession.value) return;
    error.value = "";
    try {
      const stopped = await api.stopPreview(previewSession.value.id);
      previewSession.value = stopped;
      previewLogs.value = await api.getJobLogs(stopped.id);
      liveMessage.value = t("previewStopped");
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
      liveMessage.value = error.value;
    }
  }

  async function deploySelectedProject() {
    const projectId =
      selectedDeployProjectId.value ||
      activeProjectId.value ||
      blueprint.value?.id;
    if (!projectId) {
      error.value = t("selectProjectToDeploy");
      liveMessage.value = error.value;
      return;
    }

    error.value = "";
    deploymentMessage.value = "";
    isDeploying.value = true;
    try {
      const run = await api.deployProject(
        projectId,
        selectedDeployTargetId.value || "local-static"
      );
      deploymentRun.value = run;
      deploymentLogs.value = await api.getJobLogs(run.id);
      deploymentMessage.value = t("deploymentReady", { name: projectId });
      liveMessage.value = deploymentMessage.value;
      await refreshDeploymentConsole();
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("deploymentFailed");
      liveMessage.value = error.value;
    } finally {
      isDeploying.value = false;
    }
  }

  async function refreshDeploymentLogs() {
    if (!deploymentRun.value) return;
    try {
      deploymentLogs.value = await api.getJobLogs(deploymentRun.value.id);
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
    }
  }

  async function stopDeployment() {
    if (!deploymentRun.value) return;
    error.value = "";
    try {
      const stopped = await api.stopDeployment(deploymentRun.value.id);
      deploymentRun.value = stopped;
      deploymentLogs.value = await api.getJobLogs(stopped.id);
      deploymentMessage.value = t("deploymentStopped");
      liveMessage.value = deploymentMessage.value;
      await refreshDeploymentConsole();
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
      liveMessage.value = error.value;
    }
  }

  function formatRecordDate(value: string) {
    return new Intl.DateTimeFormat(activeLanguage.value, {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));
  }

  function detailText(detail: Record<string, string>) {
    const entries = Object.entries(detail);
    if (!entries.length) return "-";
    return entries.map(([key, value]) => `${key}: ${value}`).join(" / ");
  }

  function statusLabel(status: string) {
    return lc(`status.${status}`, status);
  }

  function modeLabel(mode: string) {
    return lc(`mode.${mode}`, mode);
  }

  function themeTypeLabel(type: string) {
    return lc(`themeType.${type}`, type);
  }

  function riskLabel(riskLevel: string) {
    return lc(`risk.${riskLevel}`, riskLevel);
  }

  function sourceLabel(source: string) {
    return lc(`source.${source}`, source);
  }

  function macroLabel(key: string) {
    return `$M{${key}}`;
  }

  function selectTheme(themeId: ThemeId) {
    activeTheme.value = themeId;
    liveMessage.value = t("themeChanged", { theme: activeThemeName.value });
    closePopover();
  }

  function selectLanguage(languageId: LanguageId) {
    activeLanguage.value = languageId;
    liveMessage.value = t("languageChanged", {
      language: activeLanguageOption.value.nativeName,
    });
    closePopover();
  }

  function showPopover(popoverId: PopoverId) {
    openPopover.value = popoverId;
  }

  function togglePopover(popoverId: PopoverId) {
    openPopover.value = openPopover.value === popoverId ? null : popoverId;
  }

  function closePopover() {
    openPopover.value = null;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  function closePopoverAfterFocusLeaves(event: FocusEvent) {
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && event.currentTarget instanceof Node) {
      if (event.currentTarget.contains(nextTarget)) return;
    }
    openPopover.value = null;
  }

  async function generate() {
    if (!canGenerate.value) return;

    isLoading.value = true;
    error.value = "";
    liveMessage.value = t("generatingStatus");

    try {
      blueprint.value = await api.generateProject({
        ...form,
        features: [...form.features],
        presets: [...form.presets],
        themeIds: [...form.themeIds],
        customThemes: [...customThemes.value],
        variables: { ...form.variables },
      });
      rememberRequestSnapshot();
      liveMessage.value = t("generatedStatus", { name: blueprint.value.name });
      await Promise.all([refreshGenerationRecords(), refreshProjects()]);
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
      liveMessage.value = error.value;
    } finally {
      isLoading.value = false;
    }
  }

  async function exportProject() {
    if (!blueprint.value) {
      await generate();
    }

    isLoading.value = true;
    error.value = "";

    try {
      if (form.deliveryMode === "local") {
        const result = await api.writeProject({
          ...form,
          features: [...form.features],
          presets: [...form.presets],
          themeIds: [...form.themeIds],
          customThemes: [...customThemes.value],
          variables: { ...form.variables },
        });
        liveMessage.value = t("localWriteSuccess", { path: result.path });
        await Promise.all([refreshGenerationRecords(), refreshProjects()]);
        return;
      }

      const blob = await api.packageProject({
        ...form,
        features: [...form.features],
        presets: [...form.presets],
        themeIds: [...form.themeIds],
        customThemes: [...customThemes.value],
        variables: { ...form.variables },
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = blueprint.value?.delivery.zipName ?? `${form.name}.zip`;
      link.click();
      URL.revokeObjectURL(url);
      liveMessage.value = t("packageDownloadSuccess", { name: link.download });
      await Promise.all([refreshGenerationRecords(), refreshProjects()]);
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("submitError");
      liveMessage.value = error.value;
    } finally {
      isLoading.value = false;
    }
  }

  function downloadBlueprint() {
    if (!blueprint.value) return;

    const blob = new Blob([generatedJson.value], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${blueprint.value.id}-blueprint.json`;
    link.click();
    URL.revokeObjectURL(url);
    liveMessage.value = t("savedBlueprint", { name: blueprint.value.name });
  }

  return {
    activeLanguage,
    activeLanguageOption,
    activeProjectId,
    activeRouteMeta,
    activeSectionRoute,
    activeTemplate,
    activeTheme,
    activeThemeName,
    activeView,
    api,
    applyTemplate,
    assetSchema,
    auditEvents,
    authForm,
    authMessage,
    availableThemes,
    blueprint,
    breadcrumbItems,
    canGenerate,
    catalog,
    catalogThemes,
    clearComponentThemeVariableOverrides,
    clearPlatformSession,
    closeColorThemeDialog,
    closePopover,
    closePopoverAfterFocusLeaves,
    colorComponentLibraries,
    colorComponentLibraryOptions,
    colorThemeDialogTitle,
    colorThemeDrawerMode,
    colorThemeForm,
    colorThemeStackOptions,
    colorThemeStackSelectOptions,
    colorThemeTableColumns,
    componentLibraryDescription,
    componentLibraryLabel,
    componentThemeColorSwatch,
    componentThemeExampleColors,
    componentThemeVariableOverrideKey,
    componentThemeVariableOverrides,
    componentThemeVariableValue,
    customThemes,
    deploySelectedProject,
    deployTargets,
    deploymentLogs,
    deploymentMessage,
    deploymentRun,
    deploymentRuns,
    detailText,
    downloadBlueprint,
    editingColorThemeId,
    error,
    exportProject,
    fallbackColorThemeStacks,
    familyLabel,
    fillColorThemeForm,
    form,
    formatRecordDate,
    generate,
    generatedColorTheme,
    generatedColorThemes,
    generatedColorTokens,
    generatedComponentFiles,
    generatedComponentThemeBaseVariables,
    generatedComponentThemeCode,
    generatedComponentThemeCodeLines,
    generatedComponentThemeVariableOverrides,
    generatedComponentThemeVariables,
    generatedContrastChecks,
    generatedJson,
    generationRecords,
    generationStats,
    handleComponentThemeColorInput,
    handleGlobalKeydown,
    handleThemeTableAction,
    industryPacks,
    isAuthLoading,
    isColorThemeDialogOpen,
    isDeploying,
    isEditingColorTheme,
    isIndustryCompatible,
    isLoading,
    isMigrating,
    isPreviewing,
    isViewingColorTheme,
    labelStack,
    languages,
    lc,
    listPreview,
    liveMessage,
    localizeExact,
    localizedModuleName,
    localizedSummary,
    loginPlatform,
    logoutPlatform,
    macroLabel,
    migrationMessage,
    modeLabel,
    navigationSections,
    normalizeComponentThemeVariable,
    normalizeHexColor,
    normalizeSeedColorInput,
    openCreateColorThemeDialog,
    openEditColorThemeDialog,
    openPopover,
    openThemePreviewPage,
    openProject,
    openViewColorThemeDialog,
    platformRoles,
    platformSession,
    platformStats,
    platformToken,
    platformUsers,
    previewLogs,
    previewSession,
    projectArtifacts,
    projectRecords,
    projectStats,
    refreshDeploymentConsole,
    refreshDeploymentLogs,
    refreshGenerationRecords,
    refreshPlatformConsole,
    refreshPreviewLogs,
    refreshProjects,
    removeCustomTheme,
    removeEditingColorTheme,
    resetColorThemeForm,
    restorePlatformSession,
    riskLabel,
    route,
    routePathForView,
    router,
    runPrivateMigration,
    saveColorTheme,
    savedRequests,
    scanResult,
    scanSample,
    scanTemplateContent,
    selectLanguage,
    selectTheme,
    selectedColorThemeStackOption,
    selectedComponentLibrary,
    selectedComponentLibraries,
    selectedDeployProjectId,
    selectedDeployTargetId,
    selectedFeatureText,
    selectedIndustryPack,
    selectedPresetText,
    selectedTemplateFamily,
    selectedTemplateVariableText,
    selectedThemeText,
    showPopover,
    sourceLabel,
    startPreview,
    statusLabel,
    stopDeployment,
    stopPreview,
    t,
    templateFamilies,
    templateFamilyById,
    templateGovernanceStats,
    themeAssetTab,
    themeAssetTabOptions,
    themeGenerationModeFromTheme,
    themeGenerationModeOptions,
    themeGenerationSelectOptions,
    themeStackFromTheme,
    themeTypeLabel,
    themes,
    toggleFeature,
    toggleManagedPreset,
    toggleManagedTheme,
    togglePopover,
    togglePreset,
    toggleProjectTheme,
    updateColorThemeDialogOpen,
    updateComponentThemeVariable,
  };
}
