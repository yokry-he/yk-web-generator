import { computed, ref, watch, watchEffect, type Ref } from "vue";
import type { Router } from "vue-router";
import type { useApi } from "../../composables/useApi";
import { routePathForView } from "../../router/routes";
import type {
  AssetSchema,
  ProjectRequest,
  StackCatalog,
} from "../../types";
import { createEnsureLoader } from "./ensureLoader";
import type { WorkspaceLc, WorkspaceT } from "./localization";

export interface WorkspaceCatalogDeps {
  api: ReturnType<typeof useApi>;
  form: ProjectRequest;
  error: Ref<string>;
  liveMessage: Ref<string>;
  router: Router;
  t: WorkspaceT;
  lc: WorkspaceLc;
}

/**
 * Template catalog domain: stack catalog, asset schema, template families,
 * industry packs, and the currently selected template. The catalog is loaded
 * lazily via `ensureCatalogLoaded` the first time a view needs it.
 */
export function createWorkspaceCatalog(deps: WorkspaceCatalogDeps) {
  const { api, form, error, liveMessage, router, t, lc } = deps;

  const catalog = ref<StackCatalog | null>(null);
  const assetSchema = ref<AssetSchema | null>(null);

  const catalogThemes = computed(() => catalog.value?.themes ?? []);
  const activeTemplate = computed(() => {
    return (
      catalog.value?.templates.find(
        (template) => template.id === form.template
      ) ?? catalog.value?.templates[0]
    );
  });
  watch(activeTemplate, (template) => {
    if (template?.sourceStack) {
      Object.assign(form, template.sourceStack)
      form.features = []
      form.presets = [...template.requiredPresets]
      form.industryPack = ""
    } else if (form.backend === "none" || form.backend === "nestjs") {
      form.backend = "go"
    }
  }, { flush: "sync" })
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

  watchEffect(() => {
    if (!form.industryPack || !activeTemplate.value) return;
    if (!isIndustryCompatible(form.industryPack)) {
      form.industryPack = "";
    }
  });

  async function loadCatalog() {
    try {
      const [stackCatalog, schema] = await Promise.all([
        api.getStacks(),
        api.getAssetSchema(),
      ]);
      catalog.value = stackCatalog;
      assetSchema.value = schema;
      for (const variable of stackCatalog.variables) {
        form.variables[variable.key] ??= variable.value;
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : t("loadStacksError");
      throw err;
    }
  }

  const ensureCatalogLoaded = createEnsureLoader(loadCatalog);

  function familyLabel(familyId: string) {
    const family = templateFamilyById.value.get(familyId);
    return family ? `${family.category} · ${family.label}` : familyId;
  }

  function isIndustryCompatible(industryId: string) {
    if (!activeTemplate.value) return true;
    return activeTemplate.value.compatibleIndustries.includes(industryId);
  }

  function applyTemplate(templateId: string) {
    form.template = templateId;
    void router.push(routePathForView("generator"));
    liveMessage.value = t("templateApplied");
  }

  return {
    catalog,
    assetSchema,
    catalogThemes,
    activeTemplate,
    templateFamilies,
    industryPacks,
    templateFamilyById,
    selectedTemplateFamily,
    selectedIndustryPack,
    fallbackColorThemeStacks,
    colorThemeStackOptions,
    colorThemeStackSelectOptions,
    selectedTemplateVariableText,
    templateGovernanceStats,
    ensureCatalogLoaded,
    familyLabel,
    isIndustryCompatible,
    applyTemplate,
  };
}
