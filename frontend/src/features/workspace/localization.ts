import type { Ref } from "vue";
import { i18n, languages } from "../../i18n";
import type { LanguageId, MessageKey } from "../../i18n";
import type { Blueprint, ProjectRequest } from "../../types";

export type WorkspaceT = (key: MessageKey, values?: Record<string, string>) => string;
export type WorkspaceLc = (key: string, fallback: string) => string;

export interface WorkspaceLocalizationDeps {
  activeLanguage: Ref<LanguageId>;
  blueprint: Ref<Blueprint | null>;
  form: ProjectRequest;
}

/**
 * Translation and backend-string localization helpers.
 *
 * `t` delegates to the registered vue-i18n instance. `lc` resolves domain
 * keys from the current locale's message table only, falling back to the
 * provided backend English original when no translation exists. Dynamic
 * backend sentences (file purposes, module names, blueprint summaries) are
 * translated through locale keys; English sessions keep the backend original
 * text byte-for-byte.
 */
export function createWorkspaceLocalization(deps: WorkspaceLocalizationDeps) {
  const { activeLanguage, blueprint, form } = deps;

  function t(key: MessageKey, values?: Record<string, string>) {
    return values ? i18n.global.t(key, values) : i18n.global.t(key);
  }

  function lc(key: string, fallback: string) {
    const language = activeLanguage.value;
    return i18n.global.te(key, language)
      ? i18n.global.t(key, {}, language)
      : fallback;
  }

  function localizeExact(value: string) {
    if (activeLanguage.value === "en") return value;
    if (value.startsWith("Provide a ready-to-run ") && blueprint.value) {
      return t("backendText.readyToRun", {
        template: lc(
          `template.${blueprint.value.template.id}.label`,
          blueprint.value.template.label
        ),
      });
    }
    const filesMatch = value.match(/^(\d+) files planned\.$/);
    if (filesMatch) return t("backendText.filesPlanned", { count: filesMatch[1] });
    const themesMatch = value.match(/^(\d+) theme\(s\) selected\.$/);
    if (themesMatch) return t("backendText.themesSelected", { count: themesMatch[1] });
    return lc(value, value);
  }

  function localizedModuleName(name: string) {
    if (
      activeLanguage.value !== "en" &&
      name.endsWith("-template") &&
      blueprint.value
    ) {
      return t("backendText.templateModule", {
        label: lc(
          `template.${blueprint.value.template.id}.label`,
          blueprint.value.template.label
        ),
      });
    }
    return lc(`module.${name}.name`, name);
  }

  function localizedSummary(value: string) {
    if (!blueprint.value || activeLanguage.value === "en") return value;
    return t("backendText.blueprintSummary", {
      lead: form.description || form.variables["brand.tagline"],
      frontend: labelStack(blueprint.value.stack.frontend),
      backend: labelStack(blueprint.value.stack.backend),
      template: lc(
        `template.${blueprint.value.template.id}.label`,
        blueprint.value.template.label
      ),
    });
  }

  function listPreview(items: string[], limit = 4) {
    if (!items.length) return t("noneSelected");
    const visible = items.slice(0, limit).join(" / ");
    const extra = items.length - limit;
    return extra > 0 ? `${visible} +${extra}` : visible;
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

  return {
    languages,
    t,
    lc,
    localizeExact,
    localizedModuleName,
    localizedSummary,
    listPreview,
    labelStack,
    formatRecordDate,
    detailText,
    statusLabel,
    modeLabel,
    themeTypeLabel,
    riskLabel,
    sourceLabel,
    macroLabel,
  };
}
