<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import 'element-plus/dist/index.css'
import 'ant-design-vue/dist/reset.css'
import 'vuetify/styles'
import '@arco-design/web-vue/dist/arco.css'
import 'tdesign-vue-next/es/style/index.css'
import {
  NAlert,
  NBadge,
  NBreadcrumb,
  NBreadcrumbItem,
  NButton,
  NCard,
  NCheckbox,
  NConfigProvider,
  NDataTable,
  NDatePicker,
  NDescriptions,
  NDescriptionsItem,
  NDivider,
  NDropdown,
  NEmpty,
  NInput,
  NPagination,
  NPopover,
  NProgress,
  NRadio,
  NRadioGroup,
  NRate,
  NResult,
  NSelect,
  NSkeleton,
  NSlider,
  NStep,
  NSteps,
  NSwitch,
  NTabPane,
  NTabs,
  NTag,
  NText,
  NTimeline,
  NTimelineItem,
} from 'naive-ui'
import {
  ElAffix,
  ElAlert,
  ElAside,
  ElAutocomplete,
  ElAvatar,
  ElBacktop,
  ElBadge,
  ElBreadcrumb,
  ElBreadcrumbItem,
  ElButton,
  ElCalendar,
  ElCard,
  ElCarousel,
  ElCarouselItem,
  ElCascader,
  ElCheckbox,
  ElCollapse,
  ElCollapseItem,
  ElColorPicker,
  ElContainer,
  ElDatePicker,
  ElDescriptions,
  ElDescriptionsItem,
  ElDivider,
  ElDialog,
  ElDropdown,
  ElDropdownItem,
  ElDropdownMenu,
  ElDrawer,
  ElEmpty,
  ElFooter,
  ElForm,
  ElFormItem,
  ElHeader,
  ElImage,
  ElInput,
  ElInputNumber,
  ElMain,
  ElMention,
  ElMenu,
  ElMenuItem,
  ElOption,
  ElPageHeader,
  ElPagination,
  ElPopconfirm,
  ElPopover,
  ElProgress,
  ElRate,
  ElRadio,
  ElRadioGroup,
  ElResult,
  ElScrollbar,
  ElSegmented,
  ElSelect,
  ElSelectV2,
  ElSkeleton,
  ElSlider,
  ElSpace,
  ElStep,
  ElSteps,
  ElStatistic,
  ElSubMenu,
  ElSwitch,
  ElTable,
  ElTableColumn,
  ElTabPane,
  ElTabs,
  ElTag,
  ElText,
  ElTimeline,
  ElTimelineItem,
  ElTooltip,
  ElTransfer,
  ElTree,
  ElTreeSelect,
  ElTimePicker,
  ElTimeSelect,
  ElUpload,
  ElWatermark,
} from 'element-plus'
import {
  Alert as AAlert,
  Button as AButton,
  Card as ACard,
  Checkbox as ACheckbox,
  ConfigProvider as AConfigProvider,
  Input as AInput,
  Pagination as APagination,
  Radio as ARadio,
  Select as ASelect,
  Switch as ASwitch,
  Table as ATable,
  Tabs as ATabs,
  Tag as ATag,
} from 'ant-design-vue'
import {
  VAlert,
  VBtn,
  VCard,
  VCheckbox,
  VChip,
  VPagination,
  VRadio,
  VRadioGroup,
  VSelect,
  VSwitch,
  VTab,
  VTable,
  VTabs,
  VTextField,
} from 'vuetify/components'
import {
  Alert as ArcoAlert,
  Button as ArcoButton,
  Card as ArcoCard,
  Checkbox as ArcoCheckbox,
  ConfigProvider as ArcoConfigProvider,
  Input as ArcoInput,
  Pagination as ArcoPagination,
  Radio as ArcoRadio,
  Select as ArcoSelect,
  Switch as ArcoSwitch,
  Table as ArcoTable,
  Tabs as ArcoTabs,
  Tag as ArcoTag,
} from '@arco-design/web-vue'
import {
  Alert as TAlert,
  Button as TButton,
  Card as TCard,
  Checkbox as TCheckbox,
  ConfigProvider as TConfigProvider,
  Input as TInput,
  Pagination as TPagination,
  Radio as TRadio,
  Select as TSelect,
  Switch as TSwitch,
  Table as TTable,
  Tabs as TTabs,
  Tag as TTag,
} from 'tdesign-vue-next'

const { t } = useI18n()

const props = defineProps<{
  libraryId: string
  libraryLabel: string
  themeName: string
  mode: string
  colors: Record<string, string>
  variant?: 'compact' | 'full'
}>()

const selectOptions = [
  { label: 'Vue', value: 'vue' },
  { label: 'React', value: 'react' },
  { label: 'Design System', value: 'design-system' },
]

const tableRows = [
  { key: '1', name: 'Theme tokens', status: 'Ready', value: '18' },
  { key: '2', name: 'Component preview', status: 'Live', value: '32' },
  { key: '3', name: 'Contrast checks', status: 'Pass', value: '3' },
]

const tableColumns = [
  { title: 'Name', key: 'name', dataIndex: 'name' },
  { title: 'Status', key: 'status', dataIndex: 'status' },
  { title: 'Value', key: 'value', dataIndex: 'value' },
]

const dropdownOptions = [
  { label: 'Export adapter', key: 'export' },
  { label: 'Copy tokens', key: 'copy' },
  { label: 'Open docs', key: 'docs' },
]

const elementDialogVisible = ref(false)
const elementDrawerVisible = ref(false)
const activeCollapse = ref(['brief', 'rules'])
const transferValue = ref([1, 4])
const timePickerValue = ref(new Date(2026, 5, 27, 9, 30, 0))
const segmentedValue = ref('tokens')
const complexForm = {
  name: 'Theme adapter',
  region: 'vue',
  count: 3,
}

const autocompleteSuggestions = [
  { value: 'Element Plus theme adapter' },
  { value: 'Element Plus CSS variables' },
  { value: 'Element Plus provider bridge' },
]

const mentionOptions = [
  { label: 'designer', value: 'designer' },
  { label: 'frontend', value: 'frontend' },
  { label: 'generator', value: 'generator' },
]

const selectV2Options = [
  { label: 'Element Plus', value: 'element-plus' },
  { label: 'Naive UI', value: 'naive-ui' },
  { label: 'Ant Design Vue', value: 'ant-design-vue' },
]

const segmentedOptions = ['tokens', 'components', 'adapters']

const carouselPreviewItems = [
  {
    kicker: 'Palette',
    title: '10-step theme scale',
    description: 'Primary color expands into light, base, hover, active and dark tokens.',
  },
  {
    kicker: 'Components',
    title: 'Interactive state coverage',
    description: 'Buttons, fields, tables, overlays and feedback states share the same theme source.',
  },
  {
    kicker: 'Adapters',
    title: 'Library-ready output',
    description: 'Element Plus variables stay aligned with universal theme tokens.',
  },
]

function queryAutocomplete(query: string, callback: (suggestions: typeof autocompleteSuggestions) => void) {
  const normalizedQuery = query.trim().toLowerCase()
  callback(
    normalizedQuery
      ? autocompleteSuggestions.filter((item) => item.value.toLowerCase().includes(normalizedQuery))
      : autocompleteSuggestions,
  )
}

const complexTableRows = [
  {
    key: '1',
    name: 'Primary tokens',
    status: 'Ready',
    value: '18',
    children: [{ key: '1-1', name: 'Hover / active', status: 'Generated', value: '6' }],
  },
  {
    key: '2',
    name: 'Component preview',
    status: 'Live',
    value: '32',
    children: [{ key: '2-1', name: 'Provider adapters', status: 'Mapped', value: '4' }],
  },
  { key: '3', name: 'Contrast checks', status: 'Pass', value: '3' },
]

const treeData = [
  {
    id: 1,
    label: 'Theme package',
    children: [
      { id: 11, label: 'CSS variables' },
      { id: 12, label: 'Provider theme' },
    ],
  },
  {
    id: 2,
    label: 'Component coverage',
    children: [
      { id: 21, label: 'Data entry' },
      { id: 22, label: 'Feedback' },
    ],
  },
]

const cascaderOptions = [
  {
    value: 'vue',
    label: 'Vue',
    children: [
      { value: 'element-plus', label: 'Element Plus' },
      { value: 'naive-ui', label: 'Naive UI' },
    ],
  },
  {
    value: 'react',
    label: 'React',
    children: [
      { value: 'antd', label: 'Ant Design' },
      { value: 'mui', label: 'MUI' },
    ],
  },
]

const transferData = [
  { key: 1, label: 'Button', disabled: false },
  { key: 2, label: 'Table', disabled: false },
  { key: 3, label: 'Dialog', disabled: false },
  { key: 4, label: 'Upload', disabled: false },
  { key: 5, label: 'Tree', disabled: false },
]

const uploadFileList = [
  { name: 'tokens.css', url: '#' },
  { name: 'element-theme.ts', url: '#' },
]

function normalizeHex(value: string | undefined, fallback = '#000000') {
  const raw = (value || fallback).trim().replace('#', '')
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw.split('').map((char) => `${char}${char}`).join('')}`.toLowerCase()
  }
  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return `#${raw}`.toLowerCase()
  }
  return fallback
}

function hexToRgbParts(value: string | undefined, fallback = '#000000') {
  const hex = normalizeHex(value, fallback).slice(1)
  return {
    r: Number.parseInt(hex.slice(0, 2), 16),
    g: Number.parseInt(hex.slice(2, 4), 16),
    b: Number.parseInt(hex.slice(4, 6), 16),
  }
}

function toRgbCss(value: string | undefined, fallback = '#000000') {
  const { r, g, b } = hexToRgbParts(value, fallback)
  return `${r}, ${g}, ${b}`
}

function toHexChannel(value: number) {
  return Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0')
}

function mixColor(first: string | undefined, second: string, secondWeight: number) {
  const a = hexToRgbParts(first)
  const b = hexToRgbParts(second)
  const weight = Math.min(1, Math.max(0, secondWeight))
  return `#${toHexChannel(a.r * (1 - weight) + b.r * weight)}${toHexChannel(
    a.g * (1 - weight) + b.g * weight,
  )}${toHexChannel(a.b * (1 - weight) + b.b * weight)}`
}

const previewImage = computed(() => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
    <rect width="640" height="360" fill="${props.colors.bg}"/>
    <circle cx="120" cy="120" r="68" fill="${props.colors.primary}"/>
    <rect x="220" y="88" width="320" height="42" rx="12" fill="${props.colors.primaryHover}"/>
    <rect x="220" y="156" width="260" height="30" rx="10" fill="${props.colors.primary}" opacity="0.28"/>
    <rect x="220" y="208" width="220" height="30" rx="10" fill="${props.colors.primary}" opacity="0.16"/>
  </svg>`

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
})

const coverageTokens = computed(() => [
  { label: 'Primary', value: props.colors.primary },
  { label: 'Primary hover', value: props.colors.primaryHover },
  { label: 'Info', value: props.colors.info },
  { label: 'Success', value: props.colors.success },
  { label: 'Warning', value: props.colors.warning },
  { label: 'Danger', value: props.colors.danger },
  { label: 'Background', value: props.colors.bg },
  { label: 'Surface', value: props.colors.surface },
  { label: 'Text', value: props.colors.text },
  { label: 'Muted', value: props.colors.muted },
  { label: 'Border', value: props.colors.border },
  { label: 'On primary', value: props.colors.onPrimary },
])

const componentCoverageGroups = [
  {
    title: 'Basic',
    items: ['Button', 'Icon color', 'Link', 'Typography', 'Divider'],
  },
  {
    title: 'Form',
    items: ['Input', 'Select', 'Checkbox', 'Radio', 'Switch', 'Slider', 'Rate', 'Date picker'],
  },
  {
    title: 'Data',
    items: ['Table', 'Pagination', 'Tag', 'Badge', 'Progress', 'Descriptions'],
  },
  {
    title: 'Navigation',
    items: ['Tabs', 'Breadcrumb', 'Steps', 'Dropdown'],
  },
  {
    title: 'Feedback',
    items: ['Alert', 'Popover', 'Result', 'Empty', 'Skeleton', 'Timeline'],
  },
]

const naiveThemeOverrides = computed(() => ({
  common: {
    primaryColor: props.colors.primary,
    primaryColorHover: props.colors.primaryHover,
    primaryColorPressed: props.colors.primaryHover,
    infoColor: props.colors.info,
    successColor: props.colors.success,
    warningColor: props.colors.warning,
    errorColor: props.colors.danger,
    bodyColor: props.colors.bg,
    cardColor: props.colors.surface,
    textColorBase: props.colors.text,
    textColor2: props.colors.muted,
    borderColor: props.colors.border,
  },
}))

const antTheme = computed(() => ({
  token: {
    colorPrimary: props.colors.primary,
    colorInfo: props.colors.info,
    colorSuccess: props.colors.success,
    colorWarning: props.colors.warning,
    colorError: props.colors.danger,
    colorBgLayout: props.colors.bg,
    colorBgContainer: props.colors.surface,
    colorText: props.colors.text,
    colorTextSecondary: props.colors.muted,
    colorBorder: props.colors.border,
  },
}))

const vuetifyTheme = computed(() => ({
  dark: props.mode === 'dark',
  colors: {
    primary: props.colors.primary,
    secondary: props.colors.primaryHover,
    background: props.colors.bg,
    surface: props.colors.surface,
    error: props.colors.danger,
    info: props.colors.info,
    success: props.colors.success,
    warning: props.colors.warning,
    onPrimary: props.colors.onPrimary,
  },
}))

const vuetifyStyle = computed(() => ({
  '--v-theme-primary': toRgbCss(props.colors.primary),
  '--v-theme-on-primary': toRgbCss(props.colors.onPrimary, '#ffffff'),
  '--v-theme-secondary': toRgbCss(props.colors.primaryHover),
  '--v-theme-on-secondary': toRgbCss(props.colors.onPrimary, '#ffffff'),
  '--v-theme-info': toRgbCss(props.colors.info),
  '--v-theme-on-info': toRgbCss(props.colors.onPrimary, '#ffffff'),
  '--v-theme-success': toRgbCss(props.colors.success),
  '--v-theme-on-success': toRgbCss(props.colors.onPrimary, '#ffffff'),
  '--v-theme-warning': toRgbCss(props.colors.warning),
  '--v-theme-on-warning': toRgbCss(props.colors.onPrimary, '#ffffff'),
  '--v-theme-error': toRgbCss(props.colors.danger),
  '--v-theme-on-error': toRgbCss(props.colors.onPrimary, '#ffffff'),
  '--v-theme-background': toRgbCss(props.colors.bg, '#ffffff'),
  '--v-theme-on-background': toRgbCss(props.colors.text),
  '--v-theme-surface': toRgbCss(props.colors.surface, '#ffffff'),
  '--v-theme-surface-light': toRgbCss(props.colors.bg, '#ffffff'),
  '--v-theme-surface-variant': toRgbCss(props.colors.bg, '#ffffff'),
  '--v-theme-on-surface': toRgbCss(props.colors.text),
  '--v-theme-on-surface-variant': toRgbCss(props.colors.muted),
  '--v-theme-outline': toRgbCss(props.colors.border),
}))

const arcoStyle = computed(() => ({
  '--color-primary': props.colors.primary,
  '--color-primary-hover': props.colors.primaryHover,
  '--primary-1': toRgbCss(mixColor(props.colors.primary, '#ffffff', 0.92)),
  '--primary-2': toRgbCss(mixColor(props.colors.primary, '#ffffff', 0.82)),
  '--primary-3': toRgbCss(mixColor(props.colors.primary, '#ffffff', 0.68)),
  '--primary-4': toRgbCss(mixColor(props.colors.primary, '#ffffff', 0.46)),
  '--primary-5': toRgbCss(mixColor(props.colors.primary, '#ffffff', 0.22)),
  '--primary-6': toRgbCss(props.colors.primary),
  '--primary-7': toRgbCss(props.colors.primaryHover),
  '--primary-8': toRgbCss(mixColor(props.colors.primary, '#000000', 0.24)),
  '--primary-9': toRgbCss(mixColor(props.colors.primary, '#000000', 0.38)),
  '--primary-10': toRgbCss(mixColor(props.colors.primary, '#000000', 0.52)),
  '--color-primary-light-1': mixColor(props.colors.primary, '#ffffff', 0.9),
  '--color-primary-light-2': mixColor(props.colors.primary, '#ffffff', 0.76),
  '--color-primary-light-3': props.colors.primary,
  '--color-primary-light-4': props.colors.primaryHover,
  '--color-bg-1': props.colors.surface,
  '--color-bg-2': props.colors.bg,
  '--color-text-1': props.colors.text,
  '--color-text-2': props.colors.muted,
  '--color-border-2': props.colors.border,
}))

const tdesignStyle = computed(() => ({
  '--color-primary': props.colors.primary,
  '--color-primary-hover': props.colors.primaryHover,
  '--td-brand-color-1': mixColor(props.colors.primary, '#ffffff', 0.92),
  '--td-brand-color-2': mixColor(props.colors.primary, '#ffffff', 0.82),
  '--td-brand-color-3': mixColor(props.colors.primary, '#ffffff', 0.68),
  '--td-brand-color-4': mixColor(props.colors.primary, '#ffffff', 0.52),
  '--td-brand-color-5': mixColor(props.colors.primary, '#ffffff', 0.34),
  '--td-brand-color-6': mixColor(props.colors.primary, '#ffffff', 0.16),
  '--td-brand-color-7': props.colors.primary,
  '--td-brand-color-8': props.colors.primaryHover,
  '--td-brand-color-9': mixColor(props.colors.primary, '#000000', 0.34),
  '--td-brand-color-10': mixColor(props.colors.primary, '#000000', 0.48),
  '--td-brand-color': props.colors.primary,
  '--td-brand-color-hover': props.colors.primaryHover,
  '--td-brand-color-active': props.colors.primaryHover,
  '--td-brand-color-focus': mixColor(props.colors.primary, '#ffffff', 0.84),
  '--td-brand-color-light': mixColor(props.colors.primary, '#ffffff', 0.9),
  '--td-brand-color-disabled': mixColor(props.colors.primary, '#ffffff', 0.68),
  '--td-success-color': props.colors.success,
  '--td-success-color-hover': mixColor(props.colors.success, '#000000', 0.12),
  '--td-success-color-focus': mixColor(props.colors.success, '#ffffff', 0.88),
  '--td-success-color-light': mixColor(props.colors.success, '#ffffff', 0.9),
  '--td-warning-color': props.colors.warning,
  '--td-warning-color-hover': mixColor(props.colors.warning, '#000000', 0.12),
  '--td-warning-color-focus': mixColor(props.colors.warning, '#ffffff', 0.88),
  '--td-warning-color-light': mixColor(props.colors.warning, '#ffffff', 0.9),
  '--td-error-color': props.colors.danger,
  '--td-error-color-hover': mixColor(props.colors.danger, '#000000', 0.12),
  '--td-error-color-focus': mixColor(props.colors.danger, '#ffffff', 0.88),
  '--td-error-color-light': mixColor(props.colors.danger, '#ffffff', 0.9),
  '--td-bg-color-page': props.colors.bg,
  '--td-bg-color-container': props.colors.surface,
  '--td-text-color-primary': props.colors.text,
  '--td-text-color-secondary': props.colors.muted,
  '--td-text-color-brand': props.colors.primary,
  '--td-text-color-link': props.colors.primaryHover,
  '--td-border-level-1-color': props.colors.border,
}))

const tdesignGlobalConfig = computed(() => ({
  classPrefix: 't',
}))

const elementStyle = computed(() => ({
  '--el-color-primary': props.colors.primary,
  '--el-color-primary-dark-2': props.colors.primaryHover,
  '--el-color-primary-light-3': props.colors.primaryHover,
  '--el-color-primary-light-5': props.colors.info,
  '--el-color-primary-light-7': props.colors.bg,
  '--el-color-primary-light-8': props.colors.bg,
  '--el-color-primary-light-9': props.colors.bg,
  '--el-color-success': props.colors.success,
  '--el-color-warning': props.colors.warning,
  '--el-color-danger': props.colors.danger,
  '--el-color-error': props.colors.danger,
  '--el-color-info': props.colors.info,
  '--el-bg-color': props.colors.surface,
  '--el-bg-color-page': props.colors.bg,
  '--el-bg-color-overlay': props.colors.surface,
  '--el-text-color-primary': props.colors.text,
  '--el-text-color-regular': props.colors.muted,
  '--el-text-color-secondary': props.colors.muted,
  '--el-text-color-placeholder': props.colors.muted,
  '--el-fill-color': props.colors.bg,
  '--el-fill-color-light': props.colors.bg,
  '--el-fill-color-lighter': props.colors.surface,
  '--el-fill-color-extra-light': props.colors.surface,
  '--el-fill-color-blank': props.colors.surface,
  '--el-disabled-bg-color': props.colors.bg,
  '--el-disabled-text-color': props.colors.muted,
  '--el-disabled-border-color': props.colors.border,
  '--el-border-color': props.colors.border,
  '--el-border-color-light': props.colors.border,
  '--el-border-color-lighter': props.colors.border,
  '--el-border-color-extra-light': props.colors.border,
  '--el-table-header-bg-color': props.colors.bg,
  '--el-table-header-text-color': props.colors.text,
  '--el-table-tr-bg-color': props.colors.surface,
  '--el-table-row-hover-bg-color': props.colors.bg,
}))

function toThemeVarRecord(style: Record<string, string>) {
  return style
}

const globalOverlayThemeStyle = computed<Record<string, string>>(() => {
  if (props.variant !== 'full') {
    return {}
  }

  if (props.libraryId === 'element-plus') {
    return toThemeVarRecord(elementStyle.value)
  }
  if (props.libraryId === 'arco-vue') {
    return toThemeVarRecord(arcoStyle.value)
  }
  if (props.libraryId === 'tdesign-vue') {
    return toThemeVarRecord(tdesignStyle.value)
  }
  if (props.libraryId === 'vuetify') {
    return toThemeVarRecord(vuetifyStyle.value)
  }

  return toThemeVarRecord({
    '--preview-primary': props.colors.primary,
    '--preview-primary-hover': props.colors.primaryHover,
    '--preview-on-primary': props.colors.onPrimary,
    '--preview-surface': props.colors.surface,
    '--preview-bg': props.colors.bg,
    '--preview-text': props.colors.text,
    '--preview-muted': props.colors.muted,
    '--preview-border': props.colors.border,
  })
})

const globalOverlayOriginalVars = new WeakMap<HTMLElement, Map<string, string>>()
let globalOverlayAppliedKeys = new Set<string>()

function restoreGlobalOverlayVar(target: HTMLElement, key: string) {
  const targetOriginalVars = globalOverlayOriginalVars.get(target)
  const originalValue = targetOriginalVars?.get(key) ?? ''
  if (originalValue) {
    target.style.setProperty(key, originalValue)
    return
  }
  target.style.removeProperty(key)
}

function getGlobalOverlayThemeTargets() {
  return [document.documentElement, document.body]
}

function applyGlobalOverlayTheme(themeVars: Record<string, string>) {
  if (typeof document === 'undefined') {
    return
  }

  const targets = getGlobalOverlayThemeTargets()
  const nextKeys = new Set(Object.keys(themeVars))

  for (const key of globalOverlayAppliedKeys) {
    if (!nextKeys.has(key)) {
      for (const target of targets) {
        restoreGlobalOverlayVar(target, key)
        globalOverlayOriginalVars.get(target)?.delete(key)
      }
    }
  }

  for (const [key, value] of Object.entries(themeVars)) {
    for (const target of targets) {
      let targetOriginalVars = globalOverlayOriginalVars.get(target)
      if (!targetOriginalVars) {
        targetOriginalVars = new Map<string, string>()
        globalOverlayOriginalVars.set(target, targetOriginalVars)
      }

      if (!targetOriginalVars.has(key)) {
        targetOriginalVars.set(key, target.style.getPropertyValue(key))
      }
      target.style.setProperty(key, value)
    }
  }

  globalOverlayAppliedKeys = nextKeys
}

function clearGlobalOverlayTheme() {
  if (typeof document === 'undefined') {
    return
  }

  for (const target of getGlobalOverlayThemeTargets()) {
    for (const key of globalOverlayAppliedKeys) {
      restoreGlobalOverlayVar(target, key)
    }
  }
  globalOverlayAppliedKeys.clear()
}

watch(globalOverlayThemeStyle, applyGlobalOverlayTheme, { deep: true, immediate: true })
onBeforeUnmount(clearGlobalOverlayTheme)
</script>

<template>
  <section
    class="real-component-preview"
    :class="{ 'real-component-preview--full': variant === 'full' }"
    :style="{
      '--preview-primary': colors.primary,
      '--preview-primary-hover': colors.primaryHover,
      '--preview-on-primary': colors.onPrimary,
      '--preview-surface': colors.surface,
      '--preview-bg': colors.bg,
      '--preview-text': colors.text,
      '--preview-muted': colors.muted,
      '--preview-border': colors.border,
      backgroundColor: colors.bg,
      color: colors.text,
      borderColor: colors.border,
    }"
  >
    <header class="real-preview-header">
      <div>
        <span class="real-preview-kicker">{{ libraryLabel }}</span>
        <h3 class="real-preview-title">{{ t('themePreview.title') }}</h3>
      </div>
      <strong class="real-preview-live-badge" :style="{ backgroundColor: colors.info, color: colors.onPrimary }">Live</strong>
    </header>

    <NConfigProvider v-if="libraryId === 'naive-ui'" :theme-overrides="naiveThemeOverrides">
      <div class="real-preview-surface">
        <NAlert type="info" title="Theme tokens are applied" />
        <div class="real-preview-controls">
          <NButton type="primary">Primary</NButton>
          <NButton secondary>Secondary</NButton>
          <NTag type="success">Success</NTag>
          <NTag type="warning">Warning</NTag>
          <NTag type="error">Error</NTag>
        </div>
        <NInput :value="themeName" />
        <NSelect :value="'vue'" :options="selectOptions" />
        <div class="real-preview-controls">
          <NSwitch :value="true" />
          <NCheckbox :checked="true">Checked</NCheckbox>
          <NRadioGroup value="a"><NRadio value="a">Option A</NRadio><NRadio value="b">Option B</NRadio></NRadioGroup>
        </div>
        <NTabs type="line"><NTabPane name="tokens" tab="Tokens" /><NTabPane name="components" tab="Components" /></NTabs>
        <NDataTable size="small" :columns="tableColumns" :data="tableRows" />
        <NPagination class="component-pagination" :page="1" :page-count="4" />
        <div v-if="variant === 'full'" class="library-doc-preview">
          <section class="library-doc-category">
            <header class="library-doc-category-header">
              <span>Category 1</span>
              <h4>{{ t('themePreview.sections.interactiveForms') }}</h4>
            </header>
            <div class="library-doc-flow">
              <article class="component-example-card">
                <span class="real-preview-catalog-kicker">Button</span>
                <h5>{{ t('themePreview.categories.buttonVariants') }}</h5>
                <div class="real-preview-controls">
                  <NButton type="primary">Primary</NButton>
                  <NButton type="info">Info</NButton>
                  <NButton type="success">Success</NButton>
                  <NButton type="warning">Warning</NButton>
                  <NButton type="error">Error</NButton>
                  <NButton text type="primary">Text link</NButton>
                </div>
              </article>
              <article class="component-example-card">
                <span class="real-preview-catalog-kicker">Icon color</span>
                <h5>{{ t('themePreview.categories.iconAccent') }}</h5>
                <div class="component-icon-row">
                  <span class="component-icon-dot" :style="{ backgroundColor: colors.primary }" />
                  <span class="component-icon-dot" :style="{ backgroundColor: colors.success }" />
                  <span class="component-icon-dot" :style="{ backgroundColor: colors.warning }" />
                  <span class="component-icon-dot" :style="{ backgroundColor: colors.danger }" />
                </div>
              </article>
              <article class="component-example-card">
                <span class="real-preview-catalog-kicker">Typography / Link / Divider</span>
                <h5>{{ t('themePreview.categories.textLinksDividers') }}</h5>
                <NText strong>{{ themeName }}</NText>
                <NButton text type="primary">Open theme tokens</NButton>
                <NDivider title-placement="left">Themed divider</NDivider>
              </article>
              <article class="component-example-card">
                <span class="real-preview-catalog-kicker">Input / Select / Date picker</span>
                <h5>{{ t('themePreview.categories.inputsSelectsDates') }}</h5>
                <div class="real-preview-form-grid">
                  <NInput :value="themeName" />
                  <NSelect :value="'vue'" :options="selectOptions" />
                  <NDatePicker :value="1782518400000" type="date" />
                </div>
              </article>
              <article class="component-example-card">
                <span class="real-preview-catalog-kicker">Checkbox / Radio / Switch / Slider / Rate</span>
                <h5>{{ t('themePreview.categories.selectionNumeric') }}</h5>
                <div class="real-preview-controls">
                  <NCheckbox :checked="true">Checked</NCheckbox>
                  <NRadioGroup value="a"><NRadio value="a">Option A</NRadio><NRadio value="b">Option B</NRadio></NRadioGroup>
                  <NSwitch :value="true" />
                </div>
                <div class="real-preview-form-grid">
                  <NSlider :value="62" />
                  <NRate :value="4" />
                </div>
              </article>
            </div>
          </section>

          <section class="library-doc-category">
            <header class="library-doc-category-header">
              <span>Category 2</span>
              <h4>{{ t('themePreview.sections.dataNavFeedback') }}</h4>
            </header>
            <div class="library-doc-flow">
              <article class="component-example-card">
                <span class="real-preview-catalog-kicker">DataTable / Pagination</span>
                <h5>{{ t('themePreview.categories.tablePagination') }}</h5>
                <NDataTable size="small" :columns="tableColumns" :data="tableRows" />
                <NPagination class="component-pagination" :page="1" :page-count="4" />
              </article>
              <article class="component-example-card">
                <span class="real-preview-catalog-kicker">Tag / Badge / Progress</span>
                <h5>{{ t('themePreview.categories.tagsBadgesProgress') }}</h5>
                <div class="real-preview-controls">
                  <NTag type="success">Ready</NTag>
                  <NTag type="warning">Review</NTag>
                  <NBadge :value="8"><NButton circle>YK</NButton></NBadge>
                </div>
                <NProgress type="line" :percentage="72" />
              </article>
              <article class="component-example-card">
                <span class="real-preview-catalog-kicker">Descriptions</span>
                <h5>{{ t('themePreview.categories.descriptions') }}</h5>
                <NDescriptions label-placement="left" bordered :column="1">
                  <NDescriptionsItem label="Library">Naive UI</NDescriptionsItem>
                  <NDescriptionsItem label="Theme">{{ themeName }}</NDescriptionsItem>
                </NDescriptions>
              </article>
              <article class="component-example-card">
                <span class="real-preview-catalog-kicker">Tabs / Breadcrumb / Steps / Dropdown</span>
                <h5>{{ t('themePreview.categories.tabsBreadcrumbsStepsDropdown') }}</h5>
                <NTabs type="segment"><NTabPane name="tokens" tab="Tokens" /><NTabPane name="components" tab="Components" /></NTabs>
                <NBreadcrumb>
                  <NBreadcrumbItem>Theme</NBreadcrumbItem>
                  <NBreadcrumbItem>Library</NBreadcrumbItem>
                  <NBreadcrumbItem>Preview</NBreadcrumbItem>
                </NBreadcrumb>
                <NSteps :current="2" status="process">
                  <NStep title="Select" />
                  <NStep title="Generate" />
                  <NStep title="Preview" />
                </NSteps>
                <NDropdown :options="dropdownOptions">
                  <NButton type="primary">Theme actions</NButton>
                </NDropdown>
              </article>
              <article class="component-example-card">
                <span class="real-preview-catalog-kicker">Alert / Popover / Result / Empty / Skeleton / Timeline</span>
                <h5>{{ t('themePreview.categories.feedbackEmptySkeletonTimeline') }}</h5>
                <NAlert type="success" title="Theme ready" />
                <NPopover trigger="hover">
                  <template #trigger>
                    <NButton>Popover</NButton>
                  </template>
                  Theme token driven popover
                </NPopover>
                <NResult status="success" title="Theme ready" description="All selected component tokens are available." />
                <NEmpty description="Empty state uses themed text and border colors." />
                <NSkeleton text :repeat="2" />
                <NTimeline>
                  <NTimelineItem title="Generated palette" content="Token" />
                  <NTimelineItem title="Component variables" content="Adapter" />
                </NTimeline>
              </article>
            </div>
          </section>
        </div>
      </div>
    </NConfigProvider>

    <div v-else-if="libraryId === 'element-plus'" class="real-preview-surface" :style="elementStyle">
      <ElAlert title="Theme tokens are applied" type="info" show-icon :closable="false" />
      <div class="real-preview-controls">
        <ElButton type="primary">Primary</ElButton>
        <ElButton>Secondary</ElButton>
        <ElTag type="success">Success</ElTag>
        <ElTag type="warning">Warning</ElTag>
        <ElTag type="danger">Error</ElTag>
      </div>
      <ElInput :model-value="themeName" />
      <ElSelect model-value="vue"><ElOption label="Vue" value="vue" /><ElOption label="React" value="react" /></ElSelect>
      <div class="real-preview-controls">
        <ElSwitch :model-value="true" />
        <ElCheckbox :model-value="true">Checked</ElCheckbox>
        <ElRadioGroup model-value="a"><ElRadio value="a">Option A</ElRadio><ElRadio value="b">Option B</ElRadio></ElRadioGroup>
      </div>
      <ElTabs model-value="tokens"><ElTabPane label="Tokens" name="tokens" /><ElTabPane label="Components" name="components" /></ElTabs>
      <ElCard shadow="never"><ElTable :data="tableRows" size="small"><ElTableColumn prop="name" label="Name" /><ElTableColumn prop="status" label="Status" /><ElTableColumn prop="value" label="Value" /></ElTable></ElCard>
      <ElPagination
        class="component-pagination"
        background
        :current-page="1"
        :page-size="10"
        :total="40"
        layout="total, prev, pager, next"
      />
      <nav class="real-preview-mini-pagination" aria-label="Element Plus table pagination">
        <button type="button" disabled>Prev</button>
        <button type="button" class="is-active">1</button>
        <button type="button">2</button>
        <button type="button">3</button>
        <button type="button">Next</button>
      </nav>
      <div v-if="variant === 'full'" class="library-doc-preview">
        <section class="library-doc-category">
          <header class="library-doc-category-header">
            <span>Category 1</span>
            <h4>{{ t('themePreview.sections.interactiveForms') }}</h4>
          </header>
          <div class="library-doc-flow">
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Button</span>
              <h5>{{ t('themePreview.categories.commonSemanticLinkButtons') }}</h5>
              <div class="real-preview-controls">
                <ElButton type="primary">Primary</ElButton>
                <ElButton type="success">Success</ElButton>
                <ElButton type="warning">Warning</ElButton>
                <ElButton type="danger">Danger</ElButton>
                <ElButton type="info">Info</ElButton>
                <ElButton link type="primary">Link action</ElButton>
              </div>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Icon color</span>
              <h5>{{ t('themePreview.categories.iconState') }}</h5>
              <div class="component-icon-row">
                <span class="component-icon-dot" :style="{ backgroundColor: colors.primary }" />
                <span class="component-icon-dot" :style="{ backgroundColor: colors.success }" />
                <span class="component-icon-dot" :style="{ backgroundColor: colors.warning }" />
                <span class="component-icon-dot" :style="{ backgroundColor: colors.danger }" />
              </div>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Typography / Link / Divider</span>
              <h5>{{ t('themePreview.categories.textLinksDividers') }}</h5>
              <ElText tag="p" size="large">{{ themeName }}</ElText>
              <ElButton link type="primary">Open theme tokens</ElButton>
              <ElDivider content-position="left">Element Plus themed divider</ElDivider>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Input / Select / Date picker</span>
              <h5>{{ t('themePreview.categories.inputsSelectsDates') }}</h5>
              <div class="real-preview-form-grid">
                <ElInput model-value="Theme field" />
                <ElSelect model-value="vue"><ElOption label="Vue" value="vue" /><ElOption label="React" value="react" /></ElSelect>
                <ElDatePicker model-value="2026-06-27" type="date" />
              </div>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Checkbox / Radio / Switch / Slider / Rate</span>
              <h5>{{ t('themePreview.categories.selectionNumeric') }}</h5>
              <div class="real-preview-controls">
                <ElCheckbox :model-value="true">Checked</ElCheckbox>
                <ElRadioGroup model-value="a"><ElRadio value="a">Option A</ElRadio><ElRadio value="b">Option B</ElRadio></ElRadioGroup>
                <ElSwitch :model-value="true" />
              </div>
              <div class="real-preview-form-grid">
                <ElSlider :model-value="62" />
                <ElRate :model-value="4" />
              </div>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Cascader / Color Picker / Input Number</span>
              <h5>{{ t('themePreview.categories.cascadeColorNumber') }}</h5>
              <div class="real-preview-form-grid real-preview-form-grid--single">
                <ElCascader :options="cascaderOptions" placeholder="Choose stack" />
                <ElColorPicker :model-value="colors.primary" show-alpha />
                <ElInputNumber :model-value="complexForm.count" :min="1" :max="8" />
              </div>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Autocomplete / Mention</span>
              <h5>{{ t('themePreview.categories.remoteMention') }}</h5>
              <div class="real-preview-form-grid real-preview-form-grid--single">
                <ElAutocomplete
                  model-value="Element"
                  :fetch-suggestions="queryAutocomplete"
                  placeholder="Search theme adapter"
                />
                <ElMention
                  model-value="@frontend Please review component tokens."
                  :options="mentionOptions"
                  placeholder="Mention collaborators"
                />
              </div>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Select V2 / Tree Select</span>
              <h5>{{ t('themePreview.categories.virtualTreeSelect') }}</h5>
              <div class="real-preview-form-grid real-preview-form-grid--single">
                <ElSelectV2
                  model-value="element-plus"
                  :options="selectV2Options"
                  placeholder="Virtualized select"
                />
                <ElTreeSelect
                  model-value="css"
                  :data="treeData"
                  check-strictly
                  default-expand-all
                  node-key="id"
                  placeholder="Tree select token"
                />
              </div>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Time Picker / Time Select</span>
              <h5>{{ t('themePreview.categories.timeQuickRange') }}</h5>
              <div class="real-preview-form-grid real-preview-form-grid--single">
                <ElTimePicker v-model="timePickerValue" placeholder="Pick a time" />
                <ElTimeSelect
                  model-value="09:30"
                  start="08:30"
                  step="00:15"
                  end="18:30"
                  placeholder="Select time"
                />
              </div>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Form / Validation Layout</span>
              <h5>{{ t('themePreview.categories.complexFormLayout') }}</h5>
              <ElForm :model="complexForm" label-width="82px" size="small">
                <ElFormItem :label="t('themePreview.form.name')">
                  <ElInput :model-value="complexForm.name" />
                </ElFormItem>
                <ElFormItem :label="t('themePreview.form.library')">
                  <ElSelect :model-value="complexForm.region">
                    <ElOption label="Vue" value="vue" />
                    <ElOption label="React" value="react" />
                  </ElSelect>
                </ElFormItem>
                <ElFormItem :label="t('themePreview.form.quantity')">
                  <ElInputNumber :model-value="complexForm.count" :min="1" :max="8" />
                </ElFormItem>
              </ElForm>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Upload / Transfer</span>
              <h5>{{ t('themePreview.categories.dragUploadTransfer') }}</h5>
              <ElUpload drag action="#" :file-list="uploadFileList" :auto-upload="false">
                <div class="component-upload-drop">Drop theme files here</div>
              </ElUpload>
              <ElTransfer v-model="transferValue" class="component-transfer" :data="transferData" filterable />
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Container / Space / Scrollbar</span>
              <h5>{{ t('themePreview.categories.layoutSpacingScrollbar') }}</h5>
              <ElContainer class="component-layout-shell">
                <ElHeader class="component-layout-header">Header</ElHeader>
                <ElContainer>
                  <ElAside class="component-layout-aside" width="92px">Aside</ElAside>
                  <ElMain class="component-layout-main">
                    <ElScrollbar height="86px">
                      <ElSpace wrap>
                        <ElTag v-for="item in 8" :key="item" type="info">Token {{ item }}</ElTag>
                      </ElSpace>
                    </ElScrollbar>
                  </ElMain>
                </ElContainer>
              </ElContainer>
            </article>
          </div>
        </section>

        <section class="library-doc-category">
          <header class="library-doc-category-header">
            <span>Category 2</span>
            <h4>{{ t('themePreview.sections.dataNavFeedback') }}</h4>
          </header>
          <div class="library-doc-flow">
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Table / Pagination</span>
              <h5>{{ t('themePreview.categories.treeTableFixedFullPagination') }}</h5>
              <ElTable class="component-data-table" :data="complexTableRows" row-key="key" size="small" border default-expand-all>
                <ElTableColumn prop="name" label="Name" />
                <ElTableColumn prop="status" label="Status" />
                <ElTableColumn prop="value" label="Value" />
                <ElTableColumn fixed="right" label="Action" width="92">
                  <template #default>
                    <ElButton link type="primary" size="small">Edit</ElButton>
                  </template>
                </ElTableColumn>
              </ElTable>
              <ElPagination
                class="component-pagination"
                background
                :current-page="1"
                :page-size="10"
                :total="40"
                layout="total, sizes, prev, pager, next, jumper"
              />
              <nav class="real-preview-mini-pagination" aria-label="Element Plus table pagination">
                <button type="button" disabled>Prev</button>
                <button type="button" class="is-active">1</button>
                <button type="button">2</button>
                <button type="button">3</button>
                <button type="button">Next</button>
              </nav>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Tree / Collapse</span>
              <h5>{{ t('themePreview.categories.checkTreeCollapse') }}</h5>
              <ElTree :data="treeData" show-checkbox default-expand-all node-key="id" :default-checked-keys="[11, 21]" />
              <ElCollapse v-model="activeCollapse">
                <ElCollapseItem title="Theme brief" name="brief">Seed color generates semantic tokens.</ElCollapseItem>
                <ElCollapseItem title="Adapter rules" name="rules">CSS variables and provider configs stay aligned.</ElCollapseItem>
              </ElCollapse>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Tag / Badge / Progress</span>
              <h5>{{ t('themePreview.categories.tagsBadgesProgress') }}</h5>
              <div class="real-preview-controls">
                <ElTag type="success">Ready</ElTag>
                <ElTag type="warning">Review</ElTag>
                <ElBadge value="8"><ElAvatar :size="36">YK</ElAvatar></ElBadge>
              </div>
              <ElProgress :percentage="72" :color="colors.primary" />
              <ElProgress type="circle" :percentage="86" :width="76" :color="colors.primary" />
              <ElStatistic title="Token count" :value="32" />
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Card / Watermark / Segmented</span>
              <h5>{{ t('themePreview.categories.cardWatermarkSegmented') }}</h5>
              <ElWatermark content="Theme">
                <ElCard shadow="hover" class="component-watermark-card">
                  <template #header>{{ themeName }}</template>
                  <ElSegmented v-model="segmentedValue" :options="segmentedOptions" />
                </ElCard>
              </ElWatermark>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Descriptions</span>
              <h5>{{ t('themePreview.categories.descriptions') }}</h5>
              <ElDescriptions :column="1" border>
                <ElDescriptionsItem label="Library">Element Plus</ElDescriptionsItem>
                <ElDescriptionsItem label="Theme">{{ themeName }}</ElDescriptionsItem>
              </ElDescriptions>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Menu / Page Header</span>
              <h5>{{ t('themePreview.categories.navMenuPageHeader') }}</h5>
              <ElMenu mode="horizontal" default-active="tokens" class="component-preview-menu">
                <ElMenuItem index="tokens">Tokens</ElMenuItem>
                <ElSubMenu index="adapters">
                  <template #title>Adapters</template>
                  <ElMenuItem index="element">Element Plus</ElMenuItem>
                  <ElMenuItem index="naive">Naive UI</ElMenuItem>
                </ElSubMenu>
              </ElMenu>
              <ElPageHeader title="Back" content="Theme preview" />
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Tabs / Breadcrumb / Steps / Dropdown</span>
              <h5>{{ t('themePreview.categories.tabsBreadcrumbsStepsDropdown') }}</h5>
              <ElTabs model-value="tokens"><ElTabPane label="Tokens" name="tokens" /><ElTabPane label="Components" name="components" /></ElTabs>
              <ElBreadcrumb separator="/">
                <ElBreadcrumbItem>Theme</ElBreadcrumbItem>
                <ElBreadcrumbItem>Library</ElBreadcrumbItem>
                <ElBreadcrumbItem>Preview</ElBreadcrumbItem>
              </ElBreadcrumb>
              <ElSteps :active="2" finish-status="success">
                <ElStep title="Select" />
                <ElStep title="Generate" />
                <ElStep title="Preview" />
              </ElSteps>
              <ElDropdown>
                <ElButton type="primary">Theme actions</ElButton>
                <template #dropdown>
                  <ElDropdownMenu>
                    <ElDropdownItem>Export adapter</ElDropdownItem>
                    <ElDropdownItem>Copy tokens</ElDropdownItem>
                  </ElDropdownMenu>
                </template>
              </ElDropdown>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Dialog / Drawer</span>
              <h5>{{ t('themePreview.categories.nestedTableForm') }}</h5>
              <div class="real-preview-controls">
                <ElButton type="primary" plain @click="elementDialogVisible = true">Open table dialog</ElButton>
                <ElButton plain @click="elementDrawerVisible = true">Open form drawer</ElButton>
                <ElPopconfirm title="Apply generated theme adapter?">
                  <template #reference>
                    <ElButton type="danger" plain>Popconfirm</ElButton>
                  </template>
                </ElPopconfirm>
              </div>
              <ElDialog v-model="elementDialogVisible" title="Nested table dialog" width="640px">
                <ElTable :data="tableRows" size="small">
                  <ElTableColumn prop="name" label="Name" />
                  <ElTableColumn prop="status" label="Status" />
                  <ElTableColumn prop="value" label="Value" />
                </ElTable>
                <ElPagination
                  class="component-pagination"
                  background
                  :current-page="1"
                  :page-size="10"
                  :total="40"
                  layout="total, prev, pager, next"
                />
                <nav class="real-preview-mini-pagination" aria-label="Element Plus dialog table pagination">
                  <button type="button" disabled>Prev</button>
                  <button type="button" class="is-active">1</button>
                  <button type="button">2</button>
                  <button type="button">3</button>
                  <button type="button">Next</button>
                </nav>
              </ElDialog>
              <ElDrawer v-model="elementDrawerVisible" title="Nested form drawer" size="420px">
                <ElForm :model="complexForm" label-width="86px">
                  <ElFormItem label="Name"><ElInput :model-value="complexForm.name" /></ElFormItem>
                  <ElFormItem label="Count"><ElInputNumber :model-value="complexForm.count" /></ElFormItem>
                </ElForm>
              </ElDrawer>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Image / Carousel / Tooltip</span>
              <h5>{{ t('themePreview.categories.imageCarouselTooltip') }}</h5>
              <ElTooltip content="Theme image preview">
                <ElImage class="component-preview-image" :src="previewImage" fit="cover" />
              </ElTooltip>
              <ElCarousel height="132px" indicator-position="outside">
                <ElCarouselItem v-for="item in carouselPreviewItems" :key="item.title">
                  <div class="component-carousel-panel">
                    <span>{{ item.kicker }}</span>
                    <strong>{{ item.title }}</strong>
                    <small>{{ item.description }}</small>
                  </div>
                </ElCarouselItem>
              </ElCarousel>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Calendar</span>
              <h5>{{ t('themePreview.categories.datePanel') }}</h5>
              <div class="component-calendar-shell">
                <ElCalendar />
              </div>
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Affix / Backtop</span>
              <h5>{{ t('themePreview.categories.affixBackTop') }}</h5>
              <ElAffix :offset="0">
                <ElButton type="primary" plain>Sticky token toolbar</ElButton>
              </ElAffix>
              <p class="component-helper-copy">Backtop follows the page scroll threshold in the standalone preview.</p>
              <ElBacktop :right="24" :bottom="24" />
            </article>
            <article class="component-example-card">
              <span class="real-preview-catalog-kicker">Alert / Popover / Result / Empty / Skeleton / Timeline</span>
              <h5>{{ t('themePreview.categories.feedbackEmptySkeletonTimeline') }}</h5>
              <ElAlert title="Theme ready" type="success" show-icon :closable="false" />
              <ElPopover content="Theme token driven popover" trigger="hover">
                <template #reference>
                  <ElButton>Popover</ElButton>
                </template>
              </ElPopover>
              <ElResult icon="success" title="Theme ready" sub-title="All selected component tokens are available." />
              <ElEmpty description="Empty state uses themed text and border colors." />
              <ElSkeleton :rows="2" animated />
              <ElTimeline>
                <ElTimelineItem timestamp="Token">Generated palette</ElTimelineItem>
                <ElTimelineItem timestamp="Adapter">Component variables</ElTimelineItem>
              </ElTimeline>
            </article>
          </div>
        </section>
      </div>
    </div>

    <AConfigProvider v-else-if="libraryId === 'ant-design-vue'" :theme="antTheme">
      <div class="real-preview-surface">
        <AAlert message="Theme tokens are applied" type="info" show-icon />
        <div class="real-preview-controls">
          <AButton type="primary">Primary</AButton>
          <AButton>Secondary</AButton>
          <ATag color="success">Success</ATag>
          <ATag color="warning">Warning</ATag>
          <ATag color="error">Error</ATag>
        </div>
        <AInput :value="themeName" />
        <ASelect value="vue" :options="selectOptions" />
        <div class="real-preview-controls">
          <ASwitch :checked="true" />
          <ACheckbox :checked="true">Checked</ACheckbox>
          <ARadio.Group value="a"><ARadio value="a">Option A</ARadio><ARadio value="b">Option B</ARadio></ARadio.Group>
        </div>
        <ATabs active-key="tokens" :items="[{ key: 'tokens', label: 'Tokens' }, { key: 'components', label: 'Components' }]" />
        <ACard size="small"><ATable size="small" :pagination="false" :columns="tableColumns" :data-source="tableRows" /></ACard>
        <APagination class="component-pagination" :current="1" :total="40" />
      </div>
    </AConfigProvider>

    <div v-else-if="libraryId === 'vuetify'" class="real-preview-surface vuetify-preview" :style="vuetifyStyle">
      <VCard
        variant="outlined"
        :style="[vuetifyStyle, { backgroundColor: vuetifyTheme.colors.surface, color: colors.text, borderColor: colors.border }]"
      >
        <div class="real-preview-stack">
          <VAlert type="info" text="Theme tokens are applied" :style="vuetifyStyle" />
          <div class="real-preview-controls">
            <VBtn color="primary" :style="vuetifyStyle">Primary</VBtn>
            <VBtn color="primary" variant="outlined" :style="vuetifyStyle">Secondary</VBtn>
            <VChip color="success" :style="vuetifyStyle">Success</VChip>
            <VChip color="warning" :style="vuetifyStyle">Warning</VChip>
            <VChip color="error" :style="vuetifyStyle">Error</VChip>
          </div>
          <VTextField :model-value="themeName" density="compact" label="Theme name" hide-details :style="vuetifyStyle" />
          <VSelect model-value="vue" :items="['vue', 'react', 'design-system']" density="compact" label="Stack" hide-details :style="vuetifyStyle" />
          <div class="real-preview-controls">
            <VSwitch :model-value="true" color="primary" density="compact" hide-details :style="vuetifyStyle" />
            <VCheckbox :model-value="true" color="primary" density="compact" label="Checked" hide-details :style="vuetifyStyle" />
            <VRadioGroup model-value="a" color="primary" inline hide-details :style="vuetifyStyle"><VRadio value="a" label="Option A" /><VRadio value="b" label="Option B" /></VRadioGroup>
          </div>
          <VTabs model-value="tokens" color="primary" :style="vuetifyStyle"><VTab value="tokens">Tokens</VTab><VTab value="components">Components</VTab></VTabs>
          <VTable density="compact"><tbody><tr v-for="row in tableRows" :key="row.key"><td>{{ row.name }}</td><td>{{ row.status }}</td><td>{{ row.value }}</td></tr></tbody></VTable>
          <VPagination class="component-pagination" :model-value="1" :length="4" color="primary" density="compact" :style="vuetifyStyle" />
        </div>
      </VCard>
    </div>

    <ArcoConfigProvider v-else-if="libraryId === 'arco-vue'">
      <div class="real-preview-surface" :style="arcoStyle">
        <ArcoAlert type="info">Theme tokens are applied</ArcoAlert>
        <div class="real-preview-controls">
          <ArcoButton type="primary">Primary</ArcoButton>
          <ArcoButton>Secondary</ArcoButton>
          <ArcoTag color="green">Success</ArcoTag>
          <ArcoTag color="orange">Warning</ArcoTag>
          <ArcoTag color="red">Error</ArcoTag>
        </div>
        <ArcoInput :model-value="themeName" />
        <ArcoSelect model-value="vue" :options="selectOptions" />
        <div class="real-preview-controls">
          <ArcoSwitch :model-value="true" />
          <ArcoCheckbox :model-value="true">Checked</ArcoCheckbox>
          <ArcoRadio.Group model-value="a"><ArcoRadio value="a">Option A</ArcoRadio><ArcoRadio value="b">Option B</ArcoRadio></ArcoRadio.Group>
        </div>
        <ArcoTabs active-key="tokens"><ArcoTabs.TabPane key="tokens" title="Tokens" /><ArcoTabs.TabPane key="components" title="Components" /></ArcoTabs>
        <ArcoCard><ArcoTable size="small" :pagination="false" :columns="tableColumns" :data="tableRows" /></ArcoCard>
        <ArcoPagination class="component-pagination" :current="1" :total="40" />
      </div>
    </ArcoConfigProvider>

    <TConfigProvider v-else-if="libraryId === 'tdesign-vue'" :global-config="tdesignGlobalConfig">
      <div class="real-preview-surface" :style="tdesignStyle">
        <TAlert theme="info" message="Theme tokens are applied" />
        <div class="real-preview-controls">
          <TButton theme="primary">Primary</TButton>
          <TButton variant="outline">Secondary</TButton>
          <TTag theme="success">Success</TTag>
          <TTag theme="warning">Warning</TTag>
          <TTag theme="danger">Error</TTag>
        </div>
        <TInput :model-value="themeName" />
        <TSelect model-value="vue" :options="selectOptions" />
        <div class="real-preview-controls">
          <TSwitch :model-value="true" />
          <TCheckbox :model-value="true">Checked</TCheckbox>
          <TRadio.Group model-value="a"><TRadio value="a">Option A</TRadio><TRadio value="b">Option B</TRadio></TRadio.Group>
        </div>
        <TTabs value="tokens" :list="[{ value: 'tokens', label: 'Tokens' }, { value: 'components', label: 'Components' }]" />
        <TCard><TTable size="small" row-key="key" :columns="tableColumns" :data="tableRows" /></TCard>
        <TPagination class="component-pagination" :current="1" :page-size="10" :total="40" />
      </div>
    </TConfigProvider>

    <div
      v-if="variant === 'full' && libraryId !== 'element-plus' && libraryId !== 'naive-ui'"
      class="real-preview-catalog"
    >
      <article class="real-preview-catalog-card">
        <span class="real-preview-catalog-kicker">Actions</span>
        <h4 class="real-preview-catalog-title">{{ t('themePreview.sections.buttonsTagsStatus') }}</h4>
        <div class="real-preview-controls">
          <button
            class="real-preview-action-button real-preview-action-button--primary"
            type="button"
            :style="{ backgroundColor: colors.primary, color: colors.onPrimary }"
          >
            Primary action
          </button>
          <button
            class="real-preview-action-button"
            type="button"
            :style="{ borderColor: colors.border, color: colors.text }"
          >
            Secondary
          </button>
          <strong class="real-preview-status" :style="{ color: colors.success }">Success</strong>
          <strong class="real-preview-status" :style="{ color: colors.warning }">Warning</strong>
          <strong class="real-preview-status" :style="{ color: colors.danger }">Error</strong>
        </div>
      </article>
      <article class="real-preview-catalog-card">
        <span class="real-preview-catalog-kicker">Inputs</span>
        <h4 class="real-preview-catalog-title">{{ t('themePreview.sections.inputsSelectsSwitches') }}</h4>
        <div class="real-preview-form-grid">
          <label class="real-preview-field-label">
            <small class="real-preview-field-caption">Theme name</small>
            <input class="real-preview-field" :value="themeName" readonly />
          </label>
          <label class="real-preview-field-label">
            <small class="real-preview-field-caption">Component stack</small>
            <select class="real-preview-field" value="vue">
              <option>Vue</option>
              <option>Design System</option>
            </select>
          </label>
          <label class="real-preview-inline-control">
            <input type="checkbox" checked readonly />
            <small class="real-preview-field-caption">Checked state</small>
          </label>
        </div>
      </article>
      <article class="real-preview-catalog-card">
        <span class="real-preview-catalog-kicker">Data</span>
        <h4 class="real-preview-catalog-title">{{ t('themePreview.sections.tablesPaginationMetrics') }}</h4>
        <div class="real-preview-mini-table">
          <div class="real-preview-mini-table-head">Name</div>
          <div class="real-preview-mini-table-head">Status</div>
          <div class="real-preview-mini-table-head">Value</div>
          <template
            v-for="row in tableRows"
            :key="`catalog-${row.key}`"
          >
            <strong class="real-preview-mini-table-name">{{ row.name }}</strong>
            <span class="real-preview-mini-table-cell">{{ row.status }}</span>
            <span class="real-preview-mini-table-cell">{{ row.value }}</span>
          </template>
        </div>
        <nav class="real-preview-mini-pagination" aria-label="Table pagination">
          <button type="button" disabled>Prev</button>
          <button type="button" class="is-active">1</button>
          <button type="button">2</button>
          <button type="button">3</button>
          <button type="button">Next</button>
        </nav>
      </article>
      <article class="real-preview-catalog-card">
        <span class="real-preview-catalog-kicker">Feedback</span>
        <h4 class="real-preview-catalog-title">{{ t('themePreview.sections.alertsCardsBorders') }}</h4>
        <p
          class="real-preview-feedback-note"
          :style="{
            backgroundColor: colors.surface,
            borderColor: colors.border,
          }"
        >
          Theme tokens drive surfaces, borders, text, semantic colors, and
          interactive states across this component library.
        </p>
      </article>
      <article class="real-preview-catalog-card real-preview-catalog-card--wide">
        <span class="real-preview-catalog-kicker">Theme token coverage</span>
        <h4 class="real-preview-catalog-title">{{ t('themePreview.sections.semanticColors') }}</h4>
        <div class="real-preview-token-grid">
          <div
            v-for="token in coverageTokens"
            :key="token.label"
            class="real-preview-token-cell"
          >
            <span
              class="real-preview-token-swatch"
              :style="{ backgroundColor: token.value }"
            />
            <strong class="real-preview-token-label">{{ token.label }}</strong>
            <small class="real-preview-token-value">{{ token.value }}</small>
          </div>
        </div>
      </article>
      <article class="real-preview-catalog-card real-preview-catalog-card--wide">
        <span class="real-preview-catalog-kicker">Component coverage</span>
        <h4 class="real-preview-catalog-title">{{ t('themePreview.sections.coveredCategories') }}</h4>
        <div class="real-preview-coverage-grid">
          <section
            v-for="group in componentCoverageGroups"
            :key="group.title"
            class="real-preview-coverage-group"
          >
            <strong class="real-preview-coverage-title">{{ group.title }}</strong>
            <div class="real-preview-coverage-items">
              <span
                v-for="item in group.items"
                :key="item"
                class="real-preview-coverage-pill"
                :data-tooltip="item"
                :title="item"
              >
                {{ item }}
              </span>
            </div>
          </section>
        </div>
      </article>
    </div>
  </section>
</template>
