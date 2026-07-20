import type { ProjectRequest, ThemeOption } from '../types'

export type ThemeAssetTab = 'library' | 'color' | 'layout' | 'style'
export type ThemeGenerationMode = 'standard' | 'soft' | 'contrast' | 'dark'

export interface ComponentLibraryOption {
  id: string
  label: string
  stack: ProjectRequest['frontend']
  description: string
  outputKind: string
}

export interface ComponentThemeVariable {
  id: string
  name: string
  value: string
}

export interface ColorThemeBuilderInput {
  id: string
  label: string
  seedColor?: string
  seedColors?: string[]
  mode: ThemeGenerationMode
  frontendStack: ProjectRequest['frontend']
  componentLibrary?: string
  componentLibraries?: string[]
}

export interface ContrastCheck {
  id: string
  label: string
  ratio: string
  status: 'pass' | 'warn'
}

type Rgb = {
  r: number
  g: number
  b: number
}

type Hsl = {
  h: number
  s: number
  l: number
}

const scaleSteps = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'] as const
type ColorScale = Record<(typeof scaleSteps)[number], string>

export const themeAssetTabs: Array<{ id: ThemeAssetTab; labelKey: string }> = [
  { id: 'library', labelKey: 'themeLibrary' },
  { id: 'color', labelKey: 'colorThemeTab' },
  { id: 'layout', labelKey: 'layoutThemeTab' },
  { id: 'style', labelKey: 'styleThemeTab' },
]

export const themeGenerationModes: Array<{ id: ThemeGenerationMode; labelKey: string }> = [
  { id: 'standard', labelKey: 'themeModeStandard' },
  { id: 'soft', labelKey: 'themeModeSoft' },
  { id: 'contrast', labelKey: 'themeModeContrast' },
  { id: 'dark', labelKey: 'themeModeDark' },
]

export const componentLibraries: ComponentLibraryOption[] = [
  {
    id: 'element-plus',
    label: 'Element Plus',
    stack: 'vue',
    description: 'CSS variables / SCSS variable bridge for Vue admin and portal templates.',
    outputKind: 'CSS variables',
  },
  {
    id: 'naive-ui',
    label: 'Naive UI',
    stack: 'vue',
    description: 'ConfigProvider themeOverrides for Vue applications.',
    outputKind: 'themeOverrides',
  },
  {
    id: 'arco-vue',
    label: 'Arco Design Vue',
    stack: 'vue',
    description: 'Brand color CSS variables for Arco Vue projects.',
    outputKind: 'CSS variables',
  },
  {
    id: 'tdesign-vue',
    label: 'TDesign Vue Next',
    stack: 'vue',
    description: 'TDesign brand and status CSS variables.',
    outputKind: 'CSS variables',
  },
  {
    id: 'ant-design-vue',
    label: 'Ant Design Vue',
    stack: 'vue',
    description: 'ConfigProvider theme token and algorithm export for Vue applications.',
    outputKind: 'ConfigProvider token',
  },
  {
    id: 'ant-design',
    label: 'Ant Design',
    stack: 'react',
    description: 'ConfigProvider theme token and algorithm export.',
    outputKind: 'ConfigProvider token',
  },
  {
    id: 'mui',
    label: 'MUI',
    stack: 'react',
    description: 'createTheme palette with CSS theme variables enabled.',
    outputKind: 'createTheme',
  },
  {
    id: 'chakra-ui',
    label: 'Chakra UI',
    stack: 'react',
    description: 'defineConfig tokens and semanticTokens for Chakra v3.',
    outputKind: 'system config',
  },
  {
    id: 'mantine',
    label: 'Mantine',
    stack: 'react',
    description: 'createTheme colors array and primaryColor mapping.',
    outputKind: '10-step color array',
  },
  {
    id: 'arco-react',
    label: 'Arco Design React',
    stack: 'react',
    description: 'Brand color CSS variables for Arco React projects.',
    outputKind: 'CSS variables',
  },
]

export function buildColorThemeOption(input: ColorThemeBuilderInput): ThemeOption {
  const seedColor = sanitizeHex(input.seedColor ?? input.seedColors?.[0] ?? '#2563eb')
  const tokens = createColorTokens(seedColor, input.mode)
  const id = normalizeThemeId(input.id || input.label || 'custom-brand')
  const libraries = normalizeComponentLibraries(input, input.frontendStack)
  const primaryLibrary = libraries[0]
  const componentThemes = libraries.map((library) => ({
    libraryId: library.id,
    libraryLabel: library.label,
    stack: library.stack,
    files: [
      {
        path: componentThemeFilePath(id, library.id),
        purpose: `${library.label} component theme generated from the universal color tokens.`,
      },
    ],
  }))

  return {
    id,
    label: input.label.trim() || titleFromId(id),
    description: `${libraries.map((library) => library.label).join(' + ')} ready theme generated from ${seedColor}.`,
    mode: input.mode === 'dark' ? 'dark' : 'light',
    type: 'custom',
    seedColor,
    frontendStack: input.frontendStack,
    componentLibrary: primaryLibrary.id,
    componentLibraries: libraries.map((library) => library.id),
    componentTheme: componentThemes[0],
    componentThemes,
    tags: ['custom', 'generated', input.mode, input.frontendStack, ...libraries.map((library) => library.id)],
    tokens,
  }
}

export function buildColorThemeOptions(input: ColorThemeBuilderInput): ThemeOption[] {
  const seeds = normalizedSeedColors(input)
  const baseId = normalizeThemeId(input.id || input.label || 'custom-brand')
  return seeds.map((seedColor, index) =>
    buildColorThemeOption({
      ...input,
      id: seeds.length === 1 ? baseId : `${baseId}-${index + 1}`,
      label: seeds.length === 1 ? input.label : `${input.label.trim() || titleFromId(baseId)} ${index + 1}`,
      seedColor,
      seedColors: [seedColor],
    }),
  )
}

export function createThemeInternalId() {
  const cryptoApi = globalThis.crypto
  if (typeof cryptoApi?.randomUUID === 'function') {
    return `theme-${cryptoApi.randomUUID()}`
  }

  if (typeof cryptoApi?.getRandomValues === 'function') {
    const bytes = new Uint8Array(16)
    cryptoApi.getRandomValues(bytes)
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    return `theme-${uuidFromBytes(bytes)}`
  }

  return `theme-${Date.now().toString(36)}`
}

export function contrastChecks(theme: ThemeOption): ContrastCheck[] {
  const tokens = theme.tokens
  const checks = [
    { id: 'body', label: 'Body', foreground: tokens.ink, background: tokens.bg },
    { id: 'muted', label: 'Muted', foreground: tokens.muted, background: tokens.bg },
    { id: 'button', label: 'Button', foreground: tokens.onPrimary, background: tokens.accent },
  ]

  return checks.map((check) => {
    const ratio = contrastRatio(check.foreground, check.background)
    return {
      id: check.id,
      label: check.label,
      ratio: ratio.toFixed(1),
      status: ratio >= 4.5 ? 'pass' : 'warn',
    }
  })
}

export function componentThemeFilePath(themeId: string, libraryId: string) {
  switch (libraryId) {
    case 'element-plus':
      return `frontend/src/theme/${themeId}.element-plus.css`
    case 'naive-ui':
      return `frontend/src/theme/${themeId}.naive-theme.ts`
    case 'vuetify':
      return `frontend/src/theme/${themeId}.vuetify-theme.ts`
    case 'ant-design-vue':
      return `frontend/src/theme/${themeId}.ant-design-vue-theme.ts`
    case 'ant-design':
      return `frontend/src/theme/${themeId}.antd-theme.ts`
    case 'mui':
      return `frontend/src/theme/${themeId}.mui-theme.ts`
    case 'chakra-ui':
      return `frontend/src/theme/${themeId}.chakra-theme.ts`
    case 'mantine':
      return `frontend/src/theme/${themeId}.mantine-theme.ts`
    default:
      return `frontend/src/theme/${themeId}.${libraryId}.css`
  }
}

export function buildComponentThemeVariables(theme: ThemeOption, libraryId: string): ComponentThemeVariable[] {
  const bg = themeToken(theme, 'bg')
  const surface = themeToken(theme, 'surface')
  const surfaceElevated = themeTokenOr(theme, 'surfaceElevated', surface)
  const ink = themeToken(theme, 'ink')
  const muted = themeToken(theme, 'muted')
  const line = themeToken(theme, 'line')
  const accent = themeToken(theme, 'accent')
  const accent2 = themeToken(theme, 'accent2')
  const success = themeTokenOr(theme, 'success', '#16a34a')
  const warning = themeTokenOr(theme, 'warning', '#d97706')
  const danger = themeToken(theme, 'danger')
  const info = themeTokenOr(theme, 'info', '#0284c7')
  const onPrimary = themeTokenOr(theme, 'onPrimary', '#ffffff')
  const primary50 = themeTokenOr(theme, 'primary50', accent)
  const primary100 = themeTokenOr(theme, 'primary100', accent)
  const primary200 = themeTokenOr(theme, 'primary200', accent)
  const primary300 = themeTokenOr(theme, 'primary300', accent)
  const primary400 = themeTokenOr(theme, 'primary400', accent)
  const primary500 = themeTokenOr(theme, 'primary500', accent)
  const neutral50 = themeTokenOr(theme, 'neutral50', surface)
  const neutral100 = themeTokenOr(theme, 'neutral100', surface)
  const neutral200 = themeTokenOr(theme, 'neutral200', line)
  const neutral300 = themeTokenOr(theme, 'neutral300', line)
  const neutral400 = themeTokenOr(theme, 'neutral400', muted)
  const neutral500 = themeTokenOr(theme, 'neutral500', muted)
  const neutral600 = themeTokenOr(theme, 'neutral600', muted)
  const neutral800 = themeTokenOr(theme, 'neutral800', ink)
  const focus = themeTokenOr(theme, 'focus', accent)
  const link = themeTokenOr(theme, 'link', accent)

  switch (libraryId) {
    case 'element-plus':
      return [
        variable('--el-color-primary', accent),
        variable('--el-color-primary-light-3', primary300),
        variable('--el-color-primary-light-5', primary200),
        variable('--el-color-primary-light-7', primary100),
        variable('--el-color-primary-light-8', primary100),
        variable('--el-color-primary-light-9', primary50),
        variable('--el-color-primary-dark-2', accent2),
        variable('--el-color-success', success),
        variable('--el-color-success-light-9', mixHex(success, '#ffffff', 0.88)),
        variable('--el-color-success-dark-2', mixHex(success, '#000000', 0.18)),
        variable('--el-color-warning', warning),
        variable('--el-color-warning-light-9', mixHex(warning, '#ffffff', 0.88)),
        variable('--el-color-warning-dark-2', mixHex(warning, '#000000', 0.18)),
        variable('--el-color-danger', danger),
        variable('--el-color-danger-light-9', mixHex(danger, '#ffffff', 0.88)),
        variable('--el-color-danger-dark-2', mixHex(danger, '#000000', 0.18)),
        variable('--el-color-error', danger),
        variable('--el-color-info', info),
        variable('--el-color-info-light-9', mixHex(info, '#ffffff', 0.88)),
        variable('--el-color-info-dark-2', mixHex(info, '#000000', 0.18)),
        variable('--el-bg-color', surface),
        variable('--el-bg-color-page', bg),
        variable('--el-bg-color-overlay', surfaceElevated),
        variable('--el-text-color-primary', ink),
        variable('--el-text-color-regular', muted),
        variable('--el-text-color-secondary', neutral600),
        variable('--el-text-color-placeholder', neutral500),
        variable('--el-text-color-disabled', neutral400),
        variable('--el-border-color', line),
        variable('--el-border-color-light', neutral200),
        variable('--el-border-color-lighter', neutral100),
        variable('--el-border-color-extra-light', neutral50),
        variable('--el-border-color-dark', neutral300),
        variable('--el-fill-color', neutral100),
        variable('--el-fill-color-light', neutral50),
        variable('--el-fill-color-lighter', mixHex(neutral50, '#ffffff', 0.5)),
        variable('--el-fill-color-extra-light', mixHex(neutral50, '#ffffff', 0.76)),
        variable('--el-fill-color-dark', neutral200),
        variable('--el-fill-color-blank', surface),
        variable('--el-disabled-bg-color', neutral100),
        variable('--el-disabled-text-color', neutral400),
        variable('--el-disabled-border-color', neutral200),
        variable('--el-table-header-bg-color', primary50),
        variable('--el-table-header-text-color', ink),
        variable('--el-table-tr-bg-color', surface),
        variable('--el-table-row-hover-bg-color', neutral50),
      ]
    case 'naive-ui':
      return [
        variable('primaryColor', accent),
        variable('primaryColorHover', primary500),
        variable('primaryColorPressed', accent2),
        variable('primaryColorSuppl', primary400),
        variable('infoColor', info),
        variable('infoColorHover', mixHex(info, '#ffffff', 0.16)),
        variable('infoColorPressed', mixHex(info, '#000000', 0.16)),
        variable('successColor', success),
        variable('successColorHover', mixHex(success, '#ffffff', 0.16)),
        variable('successColorPressed', mixHex(success, '#000000', 0.16)),
        variable('warningColor', warning),
        variable('warningColorHover', mixHex(warning, '#ffffff', 0.16)),
        variable('warningColorPressed', mixHex(warning, '#000000', 0.16)),
        variable('errorColor', danger),
        variable('errorColorHover', mixHex(danger, '#ffffff', 0.16)),
        variable('errorColorPressed', mixHex(danger, '#000000', 0.16)),
        variable('bodyColor', bg),
        variable('cardColor', surface),
        variable('modalColor', surfaceElevated),
        variable('popoverColor', surfaceElevated),
        variable('tableColor', surface),
        variable('hoverColor', neutral50),
        variable('inputColor', surface),
        variable('textColorBase', ink),
        variable('textColor1', ink),
        variable('textColor2', muted),
        variable('textColor3', neutral500),
        variable('placeholderColor', neutral500),
        variable('borderColor', line),
        variable('dividerColor', neutral200),
        variable('railColor', neutral200),
      ]
    case 'vuetify':
      return [
        variable('primary', accent),
        variable('secondary', themeTokenOr(theme, 'accent500', accent2)),
        variable('background', bg),
        variable('surface', surface),
        variable('error', danger),
        variable('info', info),
        variable('success', success),
        variable('warning', warning),
        variable('onPrimary', onPrimary),
      ]
    case 'ant-design-vue':
    case 'ant-design':
      return [
        variable('colorPrimary', accent),
        variable('colorPrimaryHover', primary500),
        variable('colorPrimaryActive', accent2),
        variable('colorPrimaryBg', primary50),
        variable('colorPrimaryBgHover', primary100),
        variable('colorInfo', info),
        variable('colorSuccess', success),
        variable('colorWarning', warning),
        variable('colorError', danger),
        variable('colorBgLayout', bg),
        variable('colorBgContainer', surface),
        variable('colorBgElevated', surfaceElevated),
        variable('colorBgContainerDisabled', neutral100),
        variable('colorText', ink),
        variable('colorTextSecondary', muted),
        variable('colorTextTertiary', neutral500),
        variable('colorTextDisabled', neutral400),
        variable('colorBorder', line),
        variable('colorBorderSecondary', neutral200),
        variable('colorFillSecondary', neutral100),
        variable('colorFillTertiary', neutral50),
        variable('colorLink', link),
        variable('colorLinkHover', primary500),
        variable('colorLinkActive', accent2),
        variable('colorSplit', neutral200),
        variable('controlItemBgHover', neutral50),
        variable('controlOutline', focus),
      ]
    case 'mui':
      return [
        variable('primary.main', accent),
        variable('primary.dark', accent2),
        variable('primary.light', primary300),
        variable('primary.contrastText', onPrimary),
        variable('secondary.main', themeTokenOr(theme, 'accent500', accent2)),
        variable('secondary.light', themeTokenOr(theme, 'accent300', accent2)),
        variable('secondary.dark', themeTokenOr(theme, 'accent700', accent2)),
        variable('background.default', bg),
        variable('background.paper', surface),
        variable('text.primary', ink),
        variable('text.secondary', muted),
        variable('divider', line),
        variable('action.hover', neutral50),
        variable('action.selected', neutral100),
        variable('action.disabled', neutral400),
        variable('action.disabledBackground', neutral100),
        variable('error.main', danger),
        variable('info.main', info),
        variable('success.main', success),
        variable('warning.main', warning),
      ]
    case 'chakra-ui':
      return [
        ...scaleSteps.map((step) => variable(`brand.${step}`, themeTokenOr(theme, `primary${step}`, accent))),
        variable('bg', bg),
        variable('fg', ink),
        variable('muted', muted),
        variable('border', line),
        variable('primary', accent),
      ]
    case 'mantine':
      return ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900'].map((step, index) =>
        variable(`brand.${index}`, themeTokenOr(theme, `primary${step}`, accent)),
      )
    default:
      return [
        variable('--color-primary', accent),
        variable('--color-primary-hover', accent2),
        variable('--color-primary-text', onPrimary),
        variable('--color-bg', bg),
        variable('--color-surface', surface),
        variable('--color-text', ink),
        variable('--color-muted', muted),
        variable('--color-border', line),
        variable('--color-success', success),
        variable('--color-warning', warning),
        variable('--color-danger', danger),
        variable('--color-info', info),
      ]
  }
}

export function buildComponentThemeCode(
  theme: ThemeOption,
  libraryId: string,
  overrides: Record<string, string> = {},
) {
  const variables = buildComponentThemeVariables(theme, libraryId).map((item) => ({
    ...item,
    value: overrides[item.id] ?? item.value,
  }))
  const values = new Map(variables.map((item) => [item.id, item.value]))
  const get = (id: string) => values.get(id) ?? '#2563eb'

  switch (libraryId) {
    case 'element-plus':
      return `:root {
${variables.map((item) => `  ${item.name}: ${item.value};`).join('\n')}
}`
    case 'naive-ui':
      return `export const naiveThemeOverrides = {
  common: {
${variables.map((item) => `    ${item.name}: ${quote(item.value)},`).join('\n')}
  },
}`
    case 'vuetify':
      return `export const vuetifyTheme = {
  defaultTheme: ${quote(theme.id)},
  themes: {
    ${quote(theme.id)}: {
      dark: ${theme.mode === 'dark'},
      colors: {
${variables.map((item) => `        ${item.name}: ${quote(item.value)},`).join('\n')}
      },
    },
  },
}`
    case 'ant-design-vue':
      return `import { theme } from 'ant-design-vue'

export const antDesignVueTheme = {
  algorithm: ${theme.mode === 'dark' ? 'theme.darkAlgorithm' : 'theme.defaultAlgorithm'},
  token: {
${variables.map((item) => `    ${item.name}: ${quote(item.value)},`).join('\n')}
  },
}`
    case 'ant-design':
      return `import { theme } from 'antd'

export const antdTheme = {
  algorithm: ${theme.mode === 'dark' ? 'theme.darkAlgorithm' : 'theme.defaultAlgorithm'},
  token: {
${variables.map((item) => `    ${item.name}: ${quote(item.value)},`).join('\n')}
  },
}`
    case 'mui':
      return `import { createTheme } from '@mui/material/styles'

export const muiTheme = createTheme({
  cssVariables: true,
  palette: {
    mode: ${quote(theme.mode)},
    primary: { main: ${quote(get('primary.main'))}, light: ${quote(get('primary.light'))}, dark: ${quote(get('primary.dark'))}, contrastText: ${quote(get('primary.contrastText'))} },
    secondary: { main: ${quote(get('secondary.main'))}, light: ${quote(get('secondary.light'))}, dark: ${quote(get('secondary.dark'))} },
    background: { default: ${quote(get('background.default'))}, paper: ${quote(get('background.paper'))} },
    text: { primary: ${quote(get('text.primary'))}, secondary: ${quote(get('text.secondary'))} },
    divider: ${quote(get('divider'))},
    action: {
      hover: ${quote(get('action.hover'))},
      selected: ${quote(get('action.selected'))},
      disabled: ${quote(get('action.disabled'))},
      disabledBackground: ${quote(get('action.disabledBackground'))},
    },
    error: { main: ${quote(get('error.main'))} },
    info: { main: ${quote(get('info.main'))} },
    success: { main: ${quote(get('success.main'))} },
    warning: { main: ${quote(get('warning.main'))} },
  },
})`
    case 'chakra-ui':
      return `const config = defineConfig({
  theme: {
    tokens: {
      colors: {
        brand: {
${variables
  .filter((item) => item.id.startsWith('brand.'))
  .map((item) => `          ${quote(item.id.replace('brand.', ''))}: { value: ${quote(item.value)} },`)
  .join('\n')}
        },
      },
    },
    semanticTokens: {
      colors: {
${variables
  .filter((item) => !item.id.startsWith('brand.'))
  .map((item) => `        ${item.name}: { value: ${quote(item.value)} },`)
  .join('\n')}
      },
    },
  },
})`
    case 'mantine':
      return `export const mantineTheme = createTheme({
  colors: {
    brand: [${variables.map((item) => quote(item.value)).join(', ')}],
  },
  primaryColor: 'brand',
  primaryShade: { light: 6, dark: 7 },
  autoContrast: true,
})`
    default:
      return `:root {
${variables.map((item) => `  ${item.name}: ${item.value};`).join('\n')}
}`
  }
}

export function findComponentLibrary(libraryId: string, stack: ProjectRequest['frontend']) {
  return (
    componentLibraries.find((library) => library.id === libraryId && library.stack === stack) ??
    componentLibraries.find((library) => library.stack === stack) ??
    componentLibraries[0]
  )
}

export function componentLibraryIdsForTheme(theme: ThemeOption) {
  const ids = [theme.componentLibrary, ...(theme.componentLibraries ?? []), theme.componentTheme?.libraryId]
  for (const componentTheme of theme.componentThemes ?? []) {
    ids.push(componentTheme.libraryId)
  }
  return [...new Set(ids.filter((id): id is string => Boolean(id?.trim())))]
}

function normalizeComponentLibraries(input: ColorThemeBuilderInput, stack: ProjectRequest['frontend']) {
  const ids = [
    input.componentLibrary,
    ...(input.componentLibraries ?? []),
  ].filter((id): id is string => Boolean(id?.trim()))
  const normalized = ids
    .map((id) => componentLibraries.find((library) => library.id === id && library.stack === stack))
    .filter((library): library is ComponentLibraryOption => Boolean(library))
  const unique = normalized.filter(
    (library, index, items) => items.findIndex((item) => item.id === library.id) === index,
  )
  return unique.length ? unique : [findComponentLibrary('', stack)]
}

function normalizedSeedColors(input: ColorThemeBuilderInput) {
  const values = input.seedColors?.length ? input.seedColors : [input.seedColor ?? '#2563eb']
  return [...new Set(values.map(sanitizeHex))]
}

function variable(name: string, value: string): ComponentThemeVariable {
  return { id: name, name, value }
}

function themeToken(theme: ThemeOption, key: string) {
  return theme.tokens[key]?.trim() || fallbackTokens()[key] || '#2563eb'
}

function themeTokenOr(theme: ThemeOption, key: string, fallback: string) {
  return theme.tokens[key]?.trim() || fallback
}

function fallbackTokens() {
  return createColorTokens('#2563eb', 'standard')
}

function quote(value: string) {
  return JSON.stringify(value)
}

function createColorTokens(seedColor: string, mode: ThemeGenerationMode) {
  const primary = createScale(seedColor)
  const accentSeed = mode === 'soft' ? mixHex(seedColor, '#14b8a6', 0.24) : mixHex(seedColor, '#06b6d4', 0.14)
  const accent = createScale(accentSeed)
  const neutral = createScale(mixHex(seedColor, '#64748b', 0.82))
  const isDark = mode === 'dark'
  const isSoft = mode === 'soft'
  const isContrast = mode === 'contrast'

  const bg = isDark ? mixHex(primary['950'], '#020617', 0.52) : isSoft ? mixHex(primary['50'], '#ffffff', 0.76) : primary['50']
  const surface = isDark ? mixHex(primary['900'], '#0f172a', 0.64) : '#ffffff'
  const surfaceElevated = isDark ? mixHex(primary['800'], '#111827', 0.56) : mixHex(primary['50'], '#ffffff', 0.52)
  const ink = isDark ? '#f8fafc' : isContrast ? '#0f172a' : neutral['950']
  const muted = isDark ? mixHex(neutral['300'], '#94a3b8', 0.38) : isContrast ? '#334155' : neutral['700']
  const line = isDark ? mixHex(primary['800'], '#334155', 0.42) : isContrast ? neutral['300'] : neutral['200']
  const accentBase = isContrast ? primary['700'] : primary['600']
  const onPrimary = readableTextOn(accentBase)
  const semantic = createSemanticColors(seedColor, accentBase)

  const tokens: Record<string, string> = {
    bg,
    surface,
    surfaceElevated,
    ink,
    muted,
    line,
    accent: accentBase,
    accent2: isContrast ? primary['800'] : primary['700'],
    link: accent['700'],
    primaryButtonBg: accentBase,
    primaryButtonText: onPrimary,
    onPrimary,
    success: semantic.success,
    warning: semantic.warning,
    danger: semantic.danger,
    error: semantic.danger,
    info: semantic.info,
    radius: '8px',
    shadow: isDark ? '0 18px 50px rgb(0 0 0 / 26%)' : '0 18px 50px rgb(24 33 29 / 10%)',
    focus: primary['500'],
    fontBody: 'Inter, ui-sans-serif, system-ui, sans-serif',
  }

  for (const step of scaleSteps) {
    tokens[`primary${step}`] = primary[step]
    tokens[`accent${step}`] = accent[step]
    tokens[`neutral${step}`] = neutral[step]
  }

  return tokens
}

function createSemanticColors(seedColor: string, primaryColor: string) {
  return {
    info: primaryColor,
    success: brandSemanticColor(seedColor, '#16a34a', {
      hueWeight: 0.24,
      saturationWeight: 0.16,
      lightnessWeight: 0.1,
      minSaturation: 0.45,
      maxSaturation: 0.82,
      minLightness: 0.34,
      maxLightness: 0.48,
    }),
    warning: brandSemanticColor(seedColor, '#d97706', {
      hueWeight: 0.03,
      saturationWeight: 0.1,
      lightnessWeight: 0.05,
      minSaturation: 0.58,
      maxSaturation: 0.9,
      minLightness: 0.42,
      maxLightness: 0.56,
    }),
    danger: brandSemanticColor(seedColor, '#dc2626', {
      hueWeight: 0.03,
      saturationWeight: 0.1,
      lightnessWeight: 0.06,
      minSaturation: 0.58,
      maxSaturation: 0.88,
      minLightness: 0.42,
      maxLightness: 0.55,
    }),
  }
}

function brandSemanticColor(
  seedColor: string,
  semanticBase: string,
  options: {
    hueWeight: number
    saturationWeight: number
    lightnessWeight: number
    minSaturation: number
    maxSaturation: number
    minLightness: number
    maxLightness: number
  },
) {
  const seed = rgbToHsl(hexToRgb(seedColor))
  const base = rgbToHsl(hexToRgb(semanticBase))
  const blended: Hsl = {
    h: mixHue(base.h, seed.h, options.hueWeight),
    s: clamp(
      base.s * (1 - options.saturationWeight) + seed.s * options.saturationWeight,
      options.minSaturation,
      options.maxSaturation,
    ),
    l: clamp(
      base.l * (1 - options.lightnessWeight) + seed.l * options.lightnessWeight,
      options.minLightness,
      options.maxLightness,
    ),
  }
  return rgbToHex(hslToRgb(blended))
}

function createScale(hex: string): ColorScale {
  return {
    '50': mixHex(hex, '#ffffff', 0.93),
    '100': mixHex(hex, '#ffffff', 0.84),
    '200': mixHex(hex, '#ffffff', 0.70),
    '300': mixHex(hex, '#ffffff', 0.52),
    '400': mixHex(hex, '#ffffff', 0.28),
    '500': hex,
    '600': mixHex(hex, '#000000', 0.12),
    '700': mixHex(hex, '#000000', 0.25),
    '800': mixHex(hex, '#000000', 0.40),
    '900': mixHex(hex, '#000000', 0.55),
    '950': mixHex(hex, '#000000', 0.68),
  }
}

function normalizeThemeId(value: string) {
  const id = value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
  return id || 'custom-brand'
}

function titleFromId(value: string) {
  return value
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function uuidFromBytes(bytes: Uint8Array) {
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function sanitizeHex(value: string) {
  const hex = value.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) return hex.toLowerCase()
  if (/^#[0-9a-fA-F]{3}$/.test(hex)) {
    return `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`.toLowerCase()
  }
  return '#2563eb'
}

function mixHex(first: string, second: string, weightSecond: number) {
  const a = hexToRgb(sanitizeHex(first))
  const b = hexToRgb(sanitizeHex(second))
  const weight = clamp(weightSecond, 0, 1)
  return rgbToHex({
    r: Math.round(a.r * (1 - weight) + b.r * weight),
    g: Math.round(a.g * (1 - weight) + b.g * weight),
    b: Math.round(a.b * (1 - weight) + b.b * weight),
  })
}

function mixHue(first: number, second: number, weightSecond: number) {
  const weight = clamp(weightSecond, 0, 1)
  const delta = ((((second - first) % 360) + 540) % 360) - 180
  return (first + delta * weight + 360) % 360
}

function readableTextOn(background: string) {
  return contrastRatio('#ffffff', background) >= contrastRatio('#0f172a', background) ? '#ffffff' : '#0f172a'
}

function contrastRatio(foreground: string, background: string) {
  const light = relativeLuminance(hexToRgb(sanitizeHex(foreground))) + 0.05
  const dark = relativeLuminance(hexToRgb(sanitizeHex(background))) + 0.05
  return Math.max(light, dark) / Math.min(light, dark)
}

function relativeLuminance(color: Rgb) {
  const values = [color.r, color.g, color.b].map((channel) => {
    const normalized = channel / 255
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
  })
  return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722
}

function hexToRgb(hex: string): Rgb {
  const value = hex.replace('#', '')
  return {
    r: Number.parseInt(value.slice(0, 2), 16),
    g: Number.parseInt(value.slice(2, 4), 16),
    b: Number.parseInt(value.slice(4, 6), 16),
  }
}

function rgbToHsl(color: Rgb): Hsl {
  const r = color.r / 255
  const g = color.g / 255
  const b = color.b / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2

  if (max === min) {
    return { h: 0, s: 0, l }
  }

  const delta = max - min
  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min)
  let h = 0

  if (max === r) {
    h = (g - b) / delta + (g < b ? 6 : 0)
  } else if (max === g) {
    h = (b - r) / delta + 2
  } else {
    h = (r - g) / delta + 4
  }

  return { h: h * 60, s, l }
}

function hslToRgb(color: Hsl): Rgb {
  const h = (((color.h % 360) + 360) % 360) / 360
  const s = clamp(color.s, 0, 1)
  const l = clamp(color.l, 0, 1)

  if (s === 0) {
    const value = l * 255
    return { r: value, g: value, b: value }
  }

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const channels = [h + 1 / 3, h, h - 1 / 3].map((channel) => hueToRgb(p, q, channel))

  return {
    r: channels[0] * 255,
    g: channels[1] * 255,
    b: channels[2] * 255,
  }
}

function hueToRgb(p: number, q: number, value: number) {
  let t = value
  if (t < 0) t += 1
  if (t > 1) t -= 1
  if (t < 1 / 6) return p + (q - p) * 6 * t
  if (t < 1 / 2) return q
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
  return p
}

function rgbToHex(color: Rgb) {
  return `#${toHex(color.r)}${toHex(color.g)}${toHex(color.b)}`
}

function toHex(value: number) {
  return Math.round(clamp(value, 0, 255)).toString(16).padStart(2, '0')
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}
