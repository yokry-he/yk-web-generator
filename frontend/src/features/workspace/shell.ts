import { computed, ref, type Ref } from "vue";
import { useLocalStorage } from "@vueuse/core";
import type { RouteLocationNormalizedLoaded } from "vue-router";
import { languages } from "../../i18n";
import type { LanguageId, MessageKey } from "../../i18n";
import {
  appRouteMeta,
  isViewId,
  routePathForView,
  type ViewId,
} from "../../router/routes";
import type { WorkspaceLc, WorkspaceT } from "./localization";

export type ThemeId = "mist" | "sage" | "sky" | "lilac" | "rose" | "sand";
export type PopoverId = "language" | "theme";

export interface WorkspaceShellDeps {
  route: RouteLocationNormalizedLoaded;
  activeLanguage: Ref<LanguageId>;
  liveMessage: Ref<string>;
  t: WorkspaceT;
  lc: WorkspaceLc;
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

/**
 * Shell domain: workspace chrome state — active view/route metadata,
 * breadcrumbs, navigation sections, the app theme picker, and the language
 * picker popovers.
 */
export function createWorkspaceShell(deps: WorkspaceShellDeps) {
  const { route, activeLanguage, liveMessage, t, lc } = deps;

  const activeTheme = useLocalStorage<ThemeId>("yk-generator-theme", "mist");
  const openPopover = ref<PopoverId | null>(null);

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

  return {
    themes,
    activeTheme,
    activeThemeName,
    activeLanguageOption,
    openPopover,
    activeView,
    activeRouteMeta,
    activeSectionRoute,
    breadcrumbItems,
    navigationSections,
    selectTheme,
    selectLanguage,
    showPopover,
    togglePopover,
    closePopover,
    closePopoverAfterFocusLeaves,
  };
}
