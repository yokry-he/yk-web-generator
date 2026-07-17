import { PERSONAL_THEME_BY_ID, type PersonalThemeId } from '../catalog/themes'
import {
  SEMANTIC_THEME_TOKENS,
  type PersonalThemeDescriptor,
  type SemanticThemeToken,
} from '../catalog/types'

export const FOLLOW_SYSTEM_THEME = 'follow-system' as const
export const SAFE_PERSONAL_THEME_ID: PersonalThemeId = 'editorial-minimal'
export const SYSTEM_DARK_THEME_ID: PersonalThemeId = 'dark-terminal'

const TOKEN_VARIABLES: Record<SemanticThemeToken, `--personal-${string}`> = {
  colorCanvas: '--personal-color-canvas',
  colorSurface: '--personal-color-surface',
  colorElevated: '--personal-color-elevated',
  colorText: '--personal-color-text',
  colorMuted: '--personal-color-muted',
  colorBorder: '--personal-color-border',
  colorAccent: '--personal-color-accent',
  colorFocus: '--personal-color-focus',
  fontDisplay: '--personal-font-display',
  fontBody: '--personal-font-body',
  fontMono: '--personal-font-mono',
  spaceScale: '--personal-space-scale',
  containerContent: '--personal-container-content',
  containerWide: '--personal-container-wide',
  radiusCard: '--personal-radius-card',
  shadowCard: '--personal-shadow-card',
}

export interface VisitorThemeInput {
  saved: string | null | undefined
  systemDark: boolean
  project: string | null | undefined
}

export function themeTokenCssVariable(
  token: SemanticThemeToken,
): `--personal-${string}` {
  return TOKEN_VARIABLES[token]
}

function isPersonalThemeId(value: string | null | undefined): value is PersonalThemeId {
  return typeof value === 'string' && PERSONAL_THEME_BY_ID.has(value as PersonalThemeId)
}

/** Resolves an already-read visitor preference without accessing browser storage. */
export function resolveVisitorTheme(input: VisitorThemeInput): PersonalThemeId {
  if (isPersonalThemeId(input.saved)) return input.saved
  if (input.saved === FOLLOW_SYSTEM_THEME) {
    return input.systemDark ? SYSTEM_DARK_THEME_ID : SAFE_PERSONAL_THEME_ID
  }
  if (isPersonalThemeId(input.project)) return input.project
  return SAFE_PERSONAL_THEME_ID
}

/** Applies documented theme variables to one explicit personal-site root. */
export function applyTheme(root: HTMLElement, theme: PersonalThemeDescriptor): void {
  root.dataset.theme = theme.id
  for (const token of SEMANTIC_THEME_TOKENS) {
    root.style.setProperty(themeTokenCssVariable(token), theme.tokens[token])
  }
  root.style.setProperty('--personal-motion-scale', String(theme.motionScale))
  root.style.setProperty('--personal-background-effect', theme.backgroundEffect ?? 'none')
}
