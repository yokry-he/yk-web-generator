<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";

const {
  activeTemplate,
  availableThemes,
  blueprint,
  canGenerate,
  catalog,
  downloadBlueprint,
  error,
  exportProject,
  form,
  generate,
  industryPacks,
  isIndustryCompatible,
  isLoading,
  lc,
  listPreview,
  localizedSummary,
  pendingQualityGate,
  selectedPresetText,
  selectedTemplateFamily,
  t,
  themeTypeLabel,
  toggleFeature,
  togglePreset,
  toggleProjectTheme,
} = useWorkspaceContext();
const step = ref(0);
const includeStarters = ref(false);
const templateOptions = computed(() => (catalog.value?.templates ?? []).filter(item =>
  includeStarters.value || item.sourceDir || item.id === form.template));
const steps = ["studio.basics", "studio.configure", "studio.deliver"] as const;
const stepHeading = ref<HTMLElement | null>(null);
const nameField = ref<HTMLInputElement | null>(null);
const resultHeading = ref<HTMLElement | null>(null);
const submitButton = ref<HTMLButtonElement | null>(null);
const submitError = ref<HTMLElement | null>(null);
const attemptedBasics = ref(false);
const nameInvalid = computed(() => attemptedBasics.value && !form.name.trim());
const generatedRequest = ref("");
const currentRequest = computed(() => JSON.stringify(form));
const generatedId = ref("");
const currentResult = computed(() => blueprint.value && blueprint.value.id === generatedId.value && currentRequest.value === generatedRequest.value ? blueprint.value : null);
const delivery = ref<"idle" | "requested" | "done">("idle");
const delivering = computed(() => isLoading.value && delivery.value === "requested");

function validateBasics() {
  if (form.name.trim()) return true;
  attemptedBasics.value = true;
  step.value = 0;
  void nextTick(() => nameField.value?.focus());
  return false;
}

function moveTo(target: number) {
  if (target > step.value && !validateBasics()) return;
  step.value = target;
  void nextTick(() => stepHeading.value?.focus());
}

async function submitStep() {
  if (isLoading.value) return;
  if (step.value < steps.length - 1) { moveTo(step.value + 1); return; }
  if (!validateBasics() || !canGenerate.value) return;
  delivery.value = "idle";
  const input = currentRequest.value;
  const previous = blueprint.value;
  await generate();
  // 蓝图已生成时，刷新记录的独立错误不应使用户重复创建项目。
  if (blueprint.value && blueprint.value !== previous) {
    generatedRequest.value = input;
    generatedId.value = blueprint.value.id;
  }
  await nextTick();
  if (step.value === 2 && currentRequest.value === input &&
      (document.activeElement === document.body || document.activeElement === submitButton.value)) {
    (submitError.value ?? resultHeading.value)?.focus();
  }
}

function deliver() {
  if (!currentResult.value || isLoading.value) return;
  delivery.value = "requested";
  void exportProject();
}

watch(currentResult, () => { delivery.value = "idle"; });
// 质量门的确认重试在共享对话框中执行；只有实际请求结束才显示成功状态。
watch(isLoading, busy => {
  if (!busy && delivery.value === "requested" && !pendingQualityGate.value) {
    delivery.value = error.value ? "idle" : "done";
  }
}, { flush: "sync" });
</script>

<template>
<div class="management-view studio-generator">
  <header class="studio-page-head"><div><h1>{{ t('studio.generator') }}</h1><p>{{ t('studio.generatorHint') }}</p></div></header>
  <nav class="generator-steps" :aria-label="t('studio.generatorFlow.steps')">
    <button v-for="(label, index) in steps" :key="label" class="generator-step" type="button"
      :aria-current="step === index ? 'step' : undefined" aria-controls="generator" @click="moveTo(index)">
      <span class="generator-step-number">{{ index + 1 }}</span>
      <span>{{ t(label) }}</span>
    </button>
  </nav>
  <div class="studio-generator-main">
    <form
      id="generator"
      class="panel intake blueprint-intake"
      @submit.prevent="submitStep"
    >
      <div class="panel-heading generator-heading">
        <h2 ref="stepHeading" tabindex="-1" aria-describedby="generator-progress">{{ t(steps[step]) }}</h2>
        <span id="generator-progress" class="generator-progress">{{ t('studio.generatorFlow.progress', { current: String(step + 1), total: String(steps.length) }) }}</span>
      </div>
      <div v-if="step === 0" class="studio-form-step">
      <div class="field">
        <label for="generator-name"><span>{{ t("projectName") }}</span> <b class="generator-required" aria-hidden="true">*</b></label>
        <input
          v-model="form.name"
          ref="nameField"
          id="generator-name"
          name="name"
          autocomplete="off"
          required
          :aria-invalid="nameInvalid || undefined"
          :aria-describedby="nameInvalid ? 'generator-name-error' : undefined"
          @invalid.prevent="validateBasics"
        />
        <small v-if="nameInvalid" id="generator-name-error" class="generator-field-error" role="alert">{{ t('studio.generatorFlow.nameRequired') }}</small>
      </div>

      <label class="field">
        <span>{{ t("projectDescription") }}</span>
        <textarea
          v-model="form.description"
          name="description"
          rows="4"
        />
      </label>

      <fieldset class="template-grid">
        <legend>{{ t("projectType") }}</legend>
        <label
          v-for="template in templateOptions"
          :key="template.id"
          class="template-card"
        >
          <input
            v-model="form.template"
            type="radio"
            name="template"
            :value="template.id"
          />
          <span>
            <strong>{{
              lc(`template.${template.id}.label`, template.label)
            }}</strong>
            <small>{{ t(template.sourceDir ? "sourceProject" : "starterProject") }}</small>
            <small>{{
              lc(
                `template.${template.id}.description`,
                template.description
              )
            }}</small>
          </span>
        </label>
      </fieldset>
      <label class="studio-more-templates"><input v-model="includeStarters" type="checkbox" /> {{ t('studio.showStarters') }}</label>

      </div>
      <div v-else-if="step === 1" class="studio-form-step">
      <fieldset v-if="!activeTemplate?.sourceStack" class="template-grid">
        <legend>{{ t("industryPacks") }}</legend>
        <label class="template-card">
          <input
            v-model="form.industryPack"
            type="radio"
            name="industryPack"
            value=""
          />
          <span>
            <strong>{{ t("noIndustryPack") }}</strong>
            <small>{{
              selectedTemplateFamily?.label ?? t("projectType")
            }}</small>
          </span>
        </label>
        <label
          v-for="pack in industryPacks"
          :key="pack.id"
          class="template-card"
          :class="{ disabled: !isIndustryCompatible(pack.id) }"
        >
          <input
            v-model="form.industryPack"
            type="radio"
            name="industryPack"
            :value="pack.id"
            :disabled="!isIndustryCompatible(pack.id)"
          />
          <span>
            <strong>{{ pack.label }}</strong>
            <small>{{ listPreview(pack.sections, 3) }}</small>
          </span>
        </label>
      </fieldset>

      <fieldset v-if="!activeTemplate?.sourceStack" class="preset-grid">
        <legend>{{ t("presetFeatures") }}</legend>
        <div class="panel-heading compact-heading">
          <span>{{ selectedPresetText }}</span>
        </div>
        <label
          v-for="preset in catalog?.presets ?? []"
          :key="preset.id"
          class="preset-card"
        >
          <input
            type="checkbox"
            :checked="form.presets.includes(preset.id)"
            @change="togglePreset(preset.id)"
          />
          <span>
            <strong>{{
              lc(`preset.${preset.id}.label`, preset.label)
            }}</strong>
            <small>{{
              lc(`preset.${preset.id}.preview`, preset.preview)
            }}</small>
          </span>
        </label>
      </fieldset>

      <fieldset class="theme-select-grid">
        <legend>{{ t("projectThemes") }}</legend>
        <label
          v-for="theme in availableThemes"
          :key="theme.id"
          class="theme-select-card"
        >
          <input
            type="checkbox"
            :value="theme.id"
            :checked="form.themeIds.includes(theme.id)"
            @change="toggleProjectTheme(theme.id)"
          />
          <span
            class="theme-mini-swatch"
            :style="{ backgroundColor: theme.tokens.accent }"
            aria-hidden="true"
          />
          <span>
            <strong>{{
              lc(`theme.${theme.id}.name`, theme.label)
            }}</strong>
            <small
              >{{ themeTypeLabel(theme.type) }} ·
              {{
                lc(`theme.${theme.id}.description`, theme.description)
              }}</small
            >
          </span>
        </label>
      </fieldset>

      <fieldset class="variable-grid">
        <legend>{{ t("variables") }}</legend>
        <label
          v-for="variable in catalog?.variables.filter(v => !activeTemplate?.sourceStack || [...activeTemplate.variables, ...activeTemplate.optionalVariables].includes(v.key)) ?? []"
          :key="variable.key"
          class="field"
        >
          <span>{{
            lc(`variable.${variable.key}.label`, variable.label)
          }}</span>
          <input
            v-model="form.variables[variable.key]"
            :name="variable.key"
            :placeholder="variable.placeholder"
            autocomplete="off"
          />
        </label>
      </fieldset>

      <fieldset class="choice-group">
        <legend>{{ t("frontend") }}</legend>
        <label
          v-for="option in catalog?.frontends.filter(v => !activeTemplate?.sourceStack || v.id === activeTemplate.sourceStack.frontend) ?? []"
          :key="option.id"
          class="choice-card"
        >
          <input
            v-model="form.frontend"
            type="radio"
            name="frontend"
            :value="option.id"
          />
          <span>
            <strong>{{ option.label }}</strong>
            <small>{{
              lc(`stack.${option.id}.description`, option.description)
            }}</small>
          </span>
        </label>
      </fieldset>

      <fieldset class="choice-group">
        <legend>{{ t("backend") }}</legend>
        <label
          v-for="option in catalog?.backends.filter(v => activeTemplate?.sourceStack ? v.id === activeTemplate.sourceStack.backend : !['none', 'nestjs'].includes(v.id)) ?? []"
          :key="option.id"
          class="choice-card"
        >
          <input
            v-model="form.backend"
            type="radio"
            name="backend"
            :value="option.id"
          />
          <span>
            <strong>{{ option.label }}</strong>
            <small>{{
              lc(`stack.${option.id}.description`, option.description)
            }}</small>
          </span>
        </label>
      </fieldset>

      <fieldset v-if="!activeTemplate?.sourceStack" class="feature-grid">
        <legend>{{ t("featureCapabilities") }}</legend>
        <label
          v-for="feature in catalog?.features ?? []"
          :key="feature.id"
          class="feature-toggle"
        >
          <input
            type="checkbox"
            :checked="form.features.includes(feature.id)"
            @change="toggleFeature(feature.id)"
          />
          <span>{{
            lc(`feature.${feature.id}.label`, feature.label)
          }}</span>
        </label>
      </fieldset>

      <label class="field">
        <span>{{ t("designMode") }}</span>
        <select v-model="form.designMode" name="designMode">
          <option value="operational">
            {{ lc("designMode.operational", "Operational") }}
          </option>
          <option value="minimal">
            {{ lc("designMode.minimal", "Minimal") }}
          </option>
          <option value="expressive">
            {{ lc("designMode.expressive", "Expressive") }}
          </option>
        </select>
      </label>

      </div>
      <div v-else class="studio-form-step">
      <div class="studio-summary generator-summary"><h3>{{ form.name }}</h3><p>{{ activeTemplate ? lc(`template.${activeTemplate.id}.label`, activeTemplate.label) : '' }} · {{ form.frontend }} / {{ form.backend }}</p></div>
      <fieldset class="delivery-grid">
        <legend>{{ t("delivery") }}</legend>
        <label class="feature-toggle">
          <input
            v-model="form.deliveryMode"
            type="radio"
            name="deliveryMode"
            value="download"
          />
          <span>{{ t("downloadPackage") }}</span>
        </label>
        <label class="feature-toggle">
          <input
            v-model="form.deliveryMode"
            type="radio"
            name="deliveryMode"
            value="local"
          />
          <span>{{ t("targetDirectory") }}</span>
        </label>
      </fieldset>

      <label v-if="form.deliveryMode === 'local'" class="field">
        <span>{{ t("projectDirectory") }}</span>
        <input
          v-model="form.targetDir"
          name="targetDir"
          autocomplete="off"
        />
      </label>

      </div>
      <p v-if="error" ref="submitError" class="error" role="alert" tabindex="-1">{{ error }}</p>
      <div class="studio-actions generator-actions">
        <button v-if="step > 0" class="secondary-action" type="button" @click="moveTo(step - 1)">{{ t('studio.previous') }}</button>
        <button ref="submitButton" class="primary-action" type="submit" :disabled="isLoading">{{ t(step < 2 ? 'studio.next' : isLoading && !delivering ? 'generating' : 'generateBlueprint') }}</button>
      </div>
    </form>
    <section v-if="currentResult && step === 2" class="panel studio-panel generator-result" aria-labelledby="blueprint-title">
      <div class="studio-panel-head"><h2 ref="resultHeading" id="blueprint-title" tabindex="-1">{{ t('generatedStatus', { name: currentResult.name }) }}</h2><span>{{ currentResult.files.length }} {{ t("files") }}</span></div>
      <p>{{ localizedSummary(currentResult.summary) }}</p>
      <div class="studio-actions">
        <button class="primary-action export-action" :disabled="isLoading" @click="deliver">{{ t(delivering ? 'studio.generatorFlow.delivering' : form.deliveryMode === 'local' ? 'writeLocal' : 'downloadPackage') }}</button>
        <RouterLink class="secondary-action" :to="{name:'projects',query:{type:'source',project:currentResult.id}}">{{ t('studio.openProject') }}</RouterLink>
        <button class="secondary-action" @click="downloadBlueprint">{{ t('downloadJson') }}</button>
      </div>
      <p v-if="delivery === 'done'" class="generator-delivery-notice">{{ t(form.deliveryMode === 'local' ? 'studio.generatorFlow.written' : 'studio.generatorFlow.downloaded') }}</p>
      <details class="studio-disclosure"><summary>{{ t('qualityChecks') }}</summary><ul>
        <li v-for="check in currentResult.quality" :key="check.id">{{ lc(`quality.${check.id}.label`,check.label) }} · {{ lc(`qualityStatus.${check.status}`,check.status) }}</li></ul></details>
    </section>
  </div>
</div>
</template>

<style scoped>
.generator-steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--wb-gap);
  max-width: 940px;
}
.generator-step {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: max(44px, var(--wb-row));
  padding: var(--wb-control-py) 4px;
  border: 0;
  border-bottom: 2px solid var(--line);
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: .9rem;
  line-height: 1.35;
  text-align: start;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.generator-step:hover { background: var(--surface-2); }
.generator-step[aria-current="step"] {
  border-color: var(--accent);
  color: var(--ink);
  font-weight: 700;
}
.generator-step-number {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 1.6rem;
  height: 1.6rem;
  border: 1px solid var(--wb-field-line);
  border-radius: 50%;
  font-variant-numeric: tabular-nums;
}
.generator-step[aria-current="step"] .generator-step-number {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--wb-selection);
}
.studio-generator .generator-heading { flex-flow: row wrap; align-items: center; margin-bottom: 0; }
.generator-progress { font-variant-numeric: tabular-nums; }
.generator-required, .generator-field-error { color: var(--danger); }
.generator-actions { justify-content: flex-end; padding-top: var(--wb-gap); border-top: 1px solid var(--line-soft); }
.generator-summary, .generator-result { overflow-wrap: anywhere; }
.generator-delivery-notice { color: var(--wb-success); font-weight: 600; }
@media (max-width: 600px) {
  .generator-steps { gap: 6px; }
  .generator-step { flex-direction: column; align-items: flex-start; gap: 5px; }
}
</style>
