<script setup lang="ts">
import { computed, ref } from 'vue'
import { ColorPicker } from 'vue3-colorpicker'
import 'vue3-colorpicker/style.css'
import { NButton, NForm, NFormItem, NInput, NPopover, NSelect } from 'naive-ui'
import ComponentThemePreview from './ComponentThemePreview.vue'
import type { ComponentThemeVariable, ContrastCheck } from './colorTheme'
import type { ComponentLibraryOption } from './colorTheme'
import type { MessageKey } from '../i18n'
import type { ThemeOption } from '../types'

const props = defineProps<{
  colorThemeForm: {
    label: string
    seedColor: string
    seedColors: string[]
    mode: string
    frontendStack: string
    componentLibrary: string
    componentLibraries: string[]
  }
  disabled: boolean
  t: (key: MessageKey) => string
  selectedColorThemeStackOption?: { description: string }
  colorThemeStackSelectOptions: Array<{ label: string; value: string; description?: string }>
  themeGenerationSelectOptions: Array<{ label: string; value: string }>
  colorComponentLibraryOptions: Array<{ label: string; value: string }>
  selectedComponentLibrary?: ComponentLibraryOption
  selectedComponentLibraries: ComponentLibraryOption[]
  componentLibraryDescription: () => string
  generatedColorTheme: ThemeOption
  generatedColorThemes: ThemeOption[]
  generatedColorTokens: Record<string, string>
  componentThemeExampleColors: Record<string, string>
  generatedComponentFiles: Array<{ path: string; purpose: string; content?: string }>
  generatedComponentThemeVariables: ComponentThemeVariable[]
  generatedComponentThemeCodeLines: string[]
  generatedContrastChecks: ContrastCheck[]
  componentThemeColorSwatch: (value: string) => string
  normalizeSeedColorInput: () => void
  handleComponentThemeColorInput: (variableId: string, event: Event) => void
  updateComponentThemeVariable: (variableId: string, value: string) => void
  normalizeComponentThemeVariable: (variable: ComponentThemeVariable) => void
  openThemePreviewPage: () => void
}>()

const primaryScaleSteps = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900']
const copiedColor = ref('')
const isColorPickerOpen = ref(false)

const primaryScale = computed(() =>
  primaryScaleSteps.map((step) => ({
    step,
    value: props.generatedColorTokens[`primary${step}`] ?? '',
  }))
)

function handlePrimarySeedInput(value: string) {
  props.colorThemeForm.seedColor = value
  props.colorThemeForm.seedColors = [value, ...props.colorThemeForm.seedColors.slice(1)]
}

function toggleColorPicker() {
  if (props.disabled) return
  isColorPickerOpen.value = !isColorPickerOpen.value
}

function handleComponentLibraryUpdate(value: string | null) {
  const libraryId = value ?? ''
  props.colorThemeForm.componentLibrary = libraryId
  props.colorThemeForm.componentLibraries = libraryId ? [libraryId] : []
}

async function copyColorValue(value: string) {
  if (!value) return

  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value)
    } else {
      const textarea = document.createElement('textarea')
      textarea.value = value
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      document.body.removeChild(textarea)
    }
    copiedColor.value = value
    window.setTimeout(() => {
      if (copiedColor.value === value) copiedColor.value = ''
    }, 1400)
  } catch {
    copiedColor.value = ''
  }
}
</script>

<template>
  <div class="theme-editor-scroll">
    <p class="theme-section-title">{{ t('singleColorGenerator') }}</p>

    <div class="theme-builder-layout">
      <NForm
        class="custom-theme-form color-theme-form"
        label-placement="top"
        :disabled="disabled"
      >
        <NFormItem :label="t('themeLabel')">
          <NInput
            v-model:value="colorThemeForm.label"
            autocomplete="off"
          />
        </NFormItem>
        <NFormItem :label="t('primaryColor')">
          <NInput
            v-model:value="colorThemeForm.seedColor"
            class="hex-input"
            inputmode="text"
            pattern="^#[0-9a-fA-F]{6}$"
            autocomplete="off"
            @blur="normalizeSeedColorInput"
          >
            <template #suffix>
              <NPopover
                trigger="manual"
                placement="bottom-end"
                :show="isColorPickerOpen"
                :show-arrow="false"
                :disabled="disabled"
                @clickoutside="isColorPickerOpen = false"
              >
                <template #trigger>
                  <button
                    class="color-picker-trigger"
                    type="button"
                    :disabled="disabled"
                    :aria-label="t('openColorPicker')"
                    @mousedown.stop
                    @click.stop="toggleColorPicker"
                  >
                    <span
                      class="color-picker-trigger__swatch"
                      :style="{ backgroundColor: colorThemeForm.seedColor }"
                    />
                  </button>
                </template>
                <div class="color-picker-popover">
                  <ColorPicker
                    v-model:pureColor="colorThemeForm.seedColor"
                    format="hex6"
                    picker-type="chrome"
                    shape="square"
                    theme="white"
                    lang="ZH-cn"
                    :is-widget="true"
                    :disable-alpha="true"
                    :disable-history="true"
                    @update:pure-color="handlePrimarySeedInput"
                  />
                </div>
              </NPopover>
            </template>
          </NInput>
        </NFormItem>
        <NFormItem :label="t('generationMode')">
          <NSelect
            v-model:value="colorThemeForm.mode"
            :options="themeGenerationSelectOptions"
          />
        </NFormItem>

        <NFormItem
          :label="t('frontend')"
          class="stack-link-grid"
        >
          <NSelect
            v-model:value="colorThemeForm.frontendStack"
            :options="colorThemeStackSelectOptions"
          />
          <small v-if="selectedColorThemeStackOption">
            {{ selectedColorThemeStackOption.description }}
          </small>
        </NFormItem>

        <NFormItem
          :label="t('componentLibrary')"
          class="component-library-field"
        >
          <NSelect
            :value="colorThemeForm.componentLibrary"
            :options="colorComponentLibraryOptions"
            @update:value="handleComponentLibraryUpdate"
          />
          <small v-if="selectedComponentLibrary">
            {{ componentLibraryDescription() }}
          </small>
        </NFormItem>
      </NForm>
    </div>

    <section class="theme-scale-panel-section">
      <div class="theme-scale-panel">
        <div class="theme-section-heading theme-scale-heading">
          <h3 class="theme-section-title">
            {{ t('themeColorScale') }}
          </h3>
          <span>{{ t('themeColorScaleCopyHint') }}</span>
        </div>
        <div class="theme-scale-strip">
          <button
            v-for="item in primaryScale"
            :key="item.step"
            class="theme-scale-segment"
            type="button"
            :style="{ backgroundColor: item.value }"
            :title="`${item.step} ${item.value}`"
            :aria-label="`${t('copyColorValue')} ${item.step} ${item.value}`"
            @click="copyColorValue(item.value)"
          >
            <span>{{ item.step }}</span>
            <code>{{ item.value }}</code>
          </button>
        </div>
        <p
          v-if="copiedColor"
          class="theme-scale-copy-feedback"
        >
          {{ t('copiedColorValue') }} {{ copiedColor }}
        </p>
      </div>
    </section>

    <div class="theme-output-grid">
      <article class="component-code-panel">
        <div class="theme-section-heading code-panel-heading">
          <div>
            <h3 class="theme-section-title">
              {{ t('componentThemeOutput') }}
            </h3>
            <span v-if="selectedComponentLibrary">
              {{ selectedComponentLibrary.label }} ·
              {{ selectedComponentLibrary.outputKind }}
            </span>
          </div>
          <strong
            >{{ generatedComponentFiles.length }}
            {{ t('items') }}</strong
          >
        </div>
        <div class="component-variable-editor">
          <h4 class="theme-section-title">
            {{ t('componentThemeVariables') }}
          </h4>
          <div
            v-for="variable in generatedComponentThemeVariables"
            :key="variable.id"
            class="component-variable-row"
          >
            <label
              class="component-variable-swatch"
              :style="{
                backgroundColor: componentThemeColorSwatch(
                  variable.value
                ),
              }"
            >
              <input
                type="color"
                :value="
                  componentThemeColorSwatch(variable.value)
                "
                :aria-label="variable.name"
                :disabled="disabled"
                @input="
                  handleComponentThemeColorInput(
                    variable.id,
                    $event
                  )
                "
              />
            </label>
            <span class="component-variable-name">{{
              variable.name
            }}</span>
            <NInput
              class="component-variable-value"
              :value="variable.value"
              size="small"
              :disabled="disabled"
              @update:value="
                updateComponentThemeVariable(
                  variable.id,
                  $event
                )
              "
              @blur="normalizeComponentThemeVariable(variable)"
            />
          </div>
        </div>
        <div
          class="component-code-editor"
          role="region"
          :aria-label="t('componentThemeOutput')"
        >
          <div
            v-for="(
              line, index
            ) in generatedComponentThemeCodeLines"
            :key="`${index}-${line}`"
            class="code-editor-line"
          >
            <span>{{ index + 1 }}</span>
            <code>{{ line || ' ' }}</code>
          </div>
        </div>
      </article>
      <article>
        <h3 class="theme-section-title">
          {{ t('contrastChecks') }}
        </h3>
        <div class="contrast-list">
          <span
            v-for="check in generatedContrastChecks"
            :key="check.id"
            class="status-badge"
            :data-status="
              check.status === 'pass' ? 'success' : 'planned'
            "
          >
            {{ check.label }} {{ check.ratio }}
          </span>
        </div>
      </article>
    </div>

    <section
      v-if="selectedComponentLibraries.length"
      class="theme-example-section"
      aria-labelledby="component-theme-example-title"
    >
      <div class="theme-section-heading code-panel-heading">
        <div>
          <h3
            id="component-theme-example-title"
            class="theme-section-title"
          >
            {{ t('componentThemeExample') }}
          </h3>
          <span>{{ t('componentThemeExampleSummary') }}</span>
        </div>
        <NButton
          secondary
          type="primary"
          @click="openThemePreviewPage"
        >
          {{ t('openFullPreview') }}
        </NButton>
      </div>
      <div class="theme-example-preview-list">
        <ComponentThemePreview
          v-for="library in selectedComponentLibraries"
          :key="library.id"
          :library-id="library.id"
          :library-label="library.label"
          :theme-name="generatedColorTheme.label"
          :mode="generatedColorTheme.mode"
          :colors="componentThemeExampleColors"
          variant="compact"
        />
      </div>
    </section>
  </div>
</template>
