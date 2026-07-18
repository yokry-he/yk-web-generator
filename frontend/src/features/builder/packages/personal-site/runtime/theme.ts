import { getPersonalTheme, type PersonalThemeId } from '../catalog/themes'
import {
  SEMANTIC_THEME_TOKENS,
  type SemanticThemeToken,
} from '../catalog/types'

export const FOLLOW_SYSTEM_THEME = 'follow-system' as const
export const SAFE_PERSONAL_THEME_ID: PersonalThemeId = 'editorial-minimal'
export const SYSTEM_DARK_THEME_ID: PersonalThemeId = 'dark-terminal'
export const PERSONAL_SITE_VISITOR_THEME_KEY = 'yk.personal-site.theme'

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
  typeScale: '--personal-type-scale',
  spaceScale: '--personal-space-scale',
  spaceXs: '--personal-space-xs',
  spaceSm: '--personal-space-sm',
  spaceMd: '--personal-space-md',
  spaceLg: '--personal-space-lg',
  spaceXl: '--personal-space-xl',
  containerContent: '--personal-container-content',
  containerWide: '--personal-container-wide',
  radiusControl: '--personal-radius-control',
  radiusCard: '--personal-radius-card',
  radiusPill: '--personal-radius-pill',
  borderWidth: '--personal-border-width',
  borderStyle: '--personal-border-style',
  shadowCard: '--personal-shadow-card',
  shadowElevated: '--personal-shadow-elevated',
  shadowFocus: '--personal-shadow-focus',
  cardPadding: '--personal-card-padding',
  cardGap: '--personal-card-gap',
  cardBackdropFilter: '--personal-card-backdrop-filter',
  imageRadius: '--personal-image-radius',
  imageFilter: '--personal-image-filter',
  imageAspectRatio: '--personal-image-aspect-ratio',
  motionDuration: '--personal-motion-duration',
  motionIntensity: '--personal-motion-intensity',
}

const MOTION_SCALE_VARIABLE = '--personal-motion-scale'
const BACKGROUND_EFFECT_VARIABLE = '--personal-background-effect'
const OWNED_PROPERTIES = Object.freeze([
  ...SEMANTIC_THEME_TOKENS.map((token) => TOKEN_VARIABLES[token]),
  MOTION_SCALE_VARIABLE,
  BACKGROUND_EFFECT_VARIABLE,
])

interface StyleSnapshot {
  value: string
  priority: string
}

interface RootSnapshot {
  hadThemeAttribute: boolean
  themeAttribute: string | null
  styles: Map<string, StyleSnapshot>
}

interface ThemeWriteSnapshot {
  themeId: PersonalThemeId
  styles: ReadonlyArray<readonly [string, string]>
}

interface ThemeFrame {
  active: boolean
  writes: ThemeWriteSnapshot
}

interface RootThemeState {
  baseline: RootSnapshot
  frames: ThemeFrame[]
}

export interface AppliedTheme {
  dispose(): void
}

export interface VisitorThemeInput {
  saved: string | null | undefined
  systemDark: boolean
  project: string | null | undefined
}

export interface VisitorThemePreferenceOptions {
  root: HTMLElement
  storage: Pick<Storage, 'getItem' | 'setItem'>
  projectThemeId: string | null | undefined
  systemDark: boolean
  systemColorScheme?: {
    readonly matches: boolean
    addEventListener(type: 'change', listener: (event: { readonly matches: boolean }) => void): void
    removeEventListener(type: 'change', listener: (event: { readonly matches: boolean }) => void): void
  }
  key?: string
}

export interface VisitorThemePreference {
  readonly themeId: PersonalThemeId
  readonly preference: string
  select(preference: PersonalThemeId | typeof FOLLOW_SYSTEM_THEME): void
  dispose(): void
}

const ROOT_APPLICATIONS = new WeakMap<HTMLElement, RootThemeState>()

export function themeTokenCssVariable(
  token: SemanticThemeToken,
): `--personal-${string}` {
  return TOKEN_VARIABLES[token]
}

function isPersonalThemeId(value: string | null | undefined): value is PersonalThemeId {
  return typeof value === 'string' && getPersonalTheme(value) !== undefined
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

/** Owns visitor theme application and explicit selection persistence. */
export function createVisitorThemePreference(
  options: VisitorThemePreferenceOptions,
): VisitorThemePreference {
  const key = options.key ?? PERSONAL_SITE_VISITOR_THEME_KEY
  let saved: string | null = null
  try { saved = options.storage.getItem(key) } catch { saved = null }
  const currentSystemDark = (): boolean => {
    try { return options.systemColorScheme?.matches ?? options.systemDark } catch { return options.systemDark }
  }
  let themeId = resolveVisitorTheme({
    saved,
    systemDark: currentSystemDark(),
    project: options.projectThemeId,
  })
  let preference = isPersonalThemeId(saved) || saved === FOLLOW_SYSTEM_THEME ? saved : themeId
  let application = applyTheme(options.root, themeId)
  let active = true
  let listenerState: 'absent' | 'present' | 'unknown' = 'absent'
  const handleSystemChange = (event: { readonly matches: boolean }): void => {
    if (!active || preference !== FOLLOW_SYSTEM_THEME) return
    const nextThemeId = event.matches ? SYSTEM_DARK_THEME_ID : SAFE_PERSONAL_THEME_ID
    if (nextThemeId === themeId) return
    try {
      const next = applyTheme(options.root, nextThemeId)
      application.dispose()
      application = next
      themeId = nextThemeId
    } catch {
      // A host DOM failure leaves the last successfully applied theme active.
    }
  }
  const synchronizeSystemListener = (): void => {
    const colorScheme = options.systemColorScheme
    const shouldListen = active && preference === FOLLOW_SYSTEM_THEME && colorScheme !== undefined
    if (colorScheme === undefined) return
    if (shouldListen && listenerState !== 'absent') return
    if (!shouldListen && listenerState === 'absent') return
    try {
      if (shouldListen) {
        // Some hosts install the listener before throwing. Mark the outcome
        // uncertain first so disposal still attempts a best-effort removal.
        listenerState = 'unknown'
        colorScheme.addEventListener('change', handleSystemChange)
        listenerState = 'present'
      } else {
        colorScheme.removeEventListener('change', handleSystemChange)
        listenerState = 'absent'
      }
    } catch {
		// Keep present/unknown state so a later lifecycle boundary retries
		// cleanup rather than assuming a throwing host made no side effect.
    }
  }
  synchronizeSystemListener()
  return {
    get themeId() { return themeId },
    get preference() { return preference },
    select(nextPreference) {
      if (!active) throw new Error('personal-site visitor theme preference is disposed')
      if (!isPersonalThemeId(nextPreference) && nextPreference !== FOLLOW_SYSTEM_THEME) throw new Error(`Unknown personal-site theme ${String(nextPreference)}`)
      const nextThemeId = nextPreference === FOLLOW_SYSTEM_THEME
        ? (currentSystemDark() ? SYSTEM_DARK_THEME_ID : SAFE_PERSONAL_THEME_ID)
        : nextPreference
      const next = applyTheme(options.root, nextThemeId)
      try { options.storage.setItem(key, nextPreference) } catch { /* Current-session switching remains available. */ }
      application.dispose()
      application = next
      themeId = nextThemeId
      preference = nextPreference
      synchronizeSystemListener()
    },
    dispose() {
      const shouldDisposeApplication = active
      active = false
      synchronizeSystemListener()
      if (shouldDisposeApplication) application.dispose()
    },
  }
}

function assertSafeCssValue(value: unknown, context: string): asserts value is string {
  if (
    typeof value !== 'string' ||
    value === '' ||
    value.trim() !== value ||
    /[;{}\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new Error(`${context} is not a safe CSS value`)
  }
}

function snapshotThemeWrites(themeId: unknown, root: HTMLElement): ThemeWriteSnapshot {
  if (typeof themeId !== 'string') throw new Error('personal-site theme ID must be a string')
  const theme = getPersonalTheme(themeId)
  if (theme === undefined) throw new Error(`Unknown personal-site theme ${themeId}`)

  const probe = root.ownerDocument.createElement('span').style
  const styles: Array<readonly [string, string]> = []
  for (const token of SEMANTIC_THEME_TOKENS) {
    const property = TOKEN_VARIABLES[token]
    const value = theme.tokens[token]
    assertSafeCssValue(value, `theme ${themeId} token ${token}`)
    probe.setProperty(property, value)
    if (probe.getPropertyValue(property) !== value) {
      throw new Error(`theme ${themeId} token ${token} is not accepted by CSS`)
    }
    styles.push([property, value])
  }
  if (!Number.isFinite(theme.motionScale) || theme.motionScale < 0) {
    throw new Error(`theme ${themeId} has invalid motion scale`)
  }
  const motionScale = String(theme.motionScale)
  assertSafeCssValue(motionScale, `theme ${themeId} motion scale`)
  const backgroundEffect = theme.backgroundEffect ?? 'none'
  if (!/^(?:none|[a-z0-9]+(?:-[a-z0-9]+)*)$/.test(backgroundEffect)) {
    throw new Error(`theme ${themeId} has invalid background effect`)
  }
  styles.push([MOTION_SCALE_VARIABLE, motionScale])
  styles.push([BACKGROUND_EFFECT_VARIABLE, backgroundEffect])
  return { themeId: theme.id, styles }
}

function snapshotRoot(root: HTMLElement): RootSnapshot {
  return {
    hadThemeAttribute: root.hasAttribute('data-theme'),
    themeAttribute: root.getAttribute('data-theme'),
    styles: new Map(OWNED_PROPERTIES.map((property) => [property, {
      value: root.style.getPropertyValue(property),
      priority: root.style.getPropertyPriority(property),
    }])),
  }
}

function restoreRoot(root: HTMLElement, snapshot: RootSnapshot): void {
  if (snapshot.hadThemeAttribute) root.setAttribute('data-theme', snapshot.themeAttribute ?? '')
  else root.removeAttribute('data-theme')
  for (const property of OWNED_PROPERTIES) {
    const previous = snapshot.styles.get(property)!
    if (previous.value === '') root.style.removeProperty(property)
    else root.style.setProperty(property, previous.value, previous.priority)
  }
}

function writeTheme(root: HTMLElement, writes: ThemeWriteSnapshot): void {
  const before = snapshotRoot(root)
  try {
    root.setAttribute('data-theme', writes.themeId)
    for (const [property, value] of writes.styles) root.style.setProperty(property, value)
  } catch (error) {
    restoreRoot(root, before)
    throw error
  }
}

function transitionOwnedTheme(
  root: HTMLElement,
  owner: ThemeWriteSnapshot,
  next: ThemeWriteSnapshot | undefined,
  baseline: RootSnapshot,
): void {
  const before = snapshotRoot(root)
  const nextStyles = next === undefined ? undefined : new Map(next.styles)
  try {
    if (root.getAttribute('data-theme') === owner.themeId) {
      if (next !== undefined) root.setAttribute('data-theme', next.themeId)
      else if (baseline.hadThemeAttribute) root.setAttribute('data-theme', baseline.themeAttribute ?? '')
      else root.removeAttribute('data-theme')
    }
    for (const [property, ownedValue] of owner.styles) {
      if (
        root.style.getPropertyValue(property) !== ownedValue ||
        root.style.getPropertyPriority(property) !== ''
      ) {
        continue
      }
      const nextValue = nextStyles?.get(property)
      if (nextValue !== undefined) {
        root.style.setProperty(property, nextValue)
        continue
      }
      const original = baseline.styles.get(property)!
      if (original.value === '') root.style.removeProperty(property)
      else root.style.setProperty(property, original.value, original.priority)
    }
  } catch (error) {
    restoreRoot(root, before)
    throw error
  }
}

/**
 * Applies one trusted catalog theme to a personal-site root. The returned
 * owner must be disposed when its consumer unmounts; out-of-order disposal
 * cannot overwrite a newer active theme.
 */
export function applyTheme(root: HTMLElement, themeId: PersonalThemeId): AppliedTheme {
  if (!(root instanceof root.ownerDocument.defaultView!.HTMLElement)) {
    throw new Error('personal-site theme root must be an HTMLElement')
  }
  const writes = snapshotThemeWrites(themeId, root)
  let state = ROOT_APPLICATIONS.get(root)
  const isNewState = state === undefined
  state ??= { baseline: snapshotRoot(root), frames: [] }

  writeTheme(root, writes)
  const frame: ThemeFrame = { active: true, writes }
  state.frames.push(frame)
  if (isNewState) ROOT_APPLICATIONS.set(root, state)

  return {
    dispose(): void {
      if (!frame.active) return
      frame.active = false
      if (state.frames.at(-1) !== frame) return
      while (state.frames.at(-1)?.active === false) state.frames.pop()
      const previous = state.frames.at(-1)
      transitionOwnedTheme(root, frame.writes, previous?.writes, state.baseline)
      if (previous === undefined) ROOT_APPLICATIONS.delete(root)
    },
  }
}
