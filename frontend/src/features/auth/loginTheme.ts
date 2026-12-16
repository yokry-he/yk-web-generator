import catalog from '../../../../backend/internal/authn/login-themes.json'
import type { GlobalThemeOverrides } from 'naive-ui'

export type LoginThemeMode = 'light' | 'dark'

interface LoginThemeTokens {
  accent: string
  accentHover: string
  text: string
  onAccent: string
  muted: string
  surface: string
  surfaceSoft: string
  field: string
  border: string
  focus: string
  error: string
  errorSurface: string
  glassTint: string
  glassBorder: string
  glassBlur: number
  glassBrightness: number
  glassContrast: number
  /** 卡片透明度（%）。0 为实色，100 时仅保留背景滤镜。 */
  glassTransparency: number
}

export interface LoginTheme {
  mode: LoginThemeMode
  tokens: Readonly<LoginThemeTokens>
}

const baseTokens = catalog.defaults

export function defineLoginTheme(mode: LoginThemeMode, palette: Partial<LoginThemeTokens> & Pick<LoginThemeTokens, 'accent' | 'accentHover'>): LoginTheme {
  const tokens = Object.freeze({ ...baseTokens[mode], focus: palette.accent, ...palette })
  return { mode, tokens }
}

export function loginThemeStyle({ mode, tokens }: LoginTheme) {
  return {
    '--auth-mode': mode,
    '--auth-accent': tokens.accent,
    '--auth-accent-hover': tokens.accentHover,
    '--auth-ink': tokens.text,
    '--auth-on-accent': tokens.onAccent,
    '--auth-muted': tokens.muted,
    '--auth-surface': tokens.surface,
    '--auth-surface-soft': tokens.surfaceSoft,
    '--auth-field': tokens.field,
    '--auth-line': tokens.border,
    '--auth-focus': tokens.focus,
    '--auth-error': tokens.error,
    '--auth-error-surface': tokens.errorSurface,
    '--auth-glass-tint': tokens.glassTint,
    '--auth-glass-line': tokens.glassBorder,
    '--auth-glass-blur': tokens.glassBlur + 'px',
    '--auth-glass-light': String(tokens.glassBrightness),
    '--auth-glass-contrast': String(tokens.glassContrast),
    '--auth-fill': (100 - tokens.glassTransparency) + '%',
  }
}

export function loginThemeOverrides({ tokens: t }: LoginTheme) {
  // 下拉菜单会传送到 body。直接传入主题颜色，使浮层与表单使用同一套值。
  const field = {
    color: t.field, textColor: t.text, placeholderColor: t.muted,
    border: '1px solid ' + t.border, borderHover: '1px solid ' + t.accent,
    borderFocus: '1px solid ' + t.focus,
    boxShadowFocus: '0 0 0 2px ' + t.focus,
  }
  return {
    common: {
      primaryColor: t.accent, primaryColorHover: t.accentHover,
      primaryColorPressed: t.accentHover, primaryColorSuppl: t.accent,
      textColor1: t.text, textColor2: t.text, textColor3: t.muted, placeholderColor: t.muted,
      errorColor: t.error, borderColor: t.border, dividerColor: t.border,
      inputColor: t.field, popoverColor: t.surface, hoverColor: t.surfaceSoft,
    },
    Input: { ...field, colorFocus: t.field, borderRadius: '10px' },
    Button: {
      color: t.field, textColor: t.text,
      colorPrimary: t.accent, colorHoverPrimary: t.accentHover,
      colorFocusPrimary: t.accentHover, colorPressedPrimary: t.accentHover,
      textColorPrimary: t.onAccent, textColorHoverPrimary: t.onAccent,
      textColorFocusPrimary: t.onAccent, textColorPressedPrimary: t.onAccent,
      textColorDisabledPrimary: t.onAccent,
    },
    Select: {
      peers: {
        InternalSelection: { ...field, colorActive: t.field, arrowColor: t.muted },
        InternalSelectMenu: {
          color: t.surface, optionTextColor: t.text, optionTextColorActive: t.accentHover,
          optionColorPending: t.surfaceSoft, optionColorActive: t.surfaceSoft,
          optionColorActivePending: t.surfaceSoft, optionCheckColor: t.accent,
        },
      },
    },
  } satisfies GlobalThemeOverrides
}
