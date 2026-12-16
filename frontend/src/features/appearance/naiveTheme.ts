import type { GlobalThemeOverrides } from 'naive-ui'
import type { Appearance } from './useAppearance'

// 与 workbench-skins.css 的同名色板保持一致。Naive UI 会混色，且浮层可
// Teleport 到 body，所以传入实色而不是依赖 shell 继承的 CSS 变量。
const palettes = {
  paper: {
    action: '#254ec6', hover: '#193fa9', ink: '#202633', muted: '#535f70',
    canvas: '#f6f7f8', surface: '#ffffff', subtle: '#f0f2f5', head: '#edf0f5',
    selected: '#e8eefe', line: '#dfe3e9', field: '#828c9a', radius: '6px',
  },
  mint: {
    action: '#09687a', hover: '#075665', ink: '#183b39', muted: '#476560',
    canvas: '#edf6f2', surface: '#fdfffe', subtle: '#e4f1ec', head: '#daede4',
    selected: '#d5eeef', line: '#cfe3da', field: '#728d82', radius: '8px',
  },
  precision: {
    action: '#16499d', hover: '#103977', ink: '#1d2734', muted: '#4e5e72',
    canvas: '#eff2f6', surface: '#ffffff', subtle: '#e8ecf2', head: '#dce3ec',
    selected: '#dce9ff', line: '#cdd5df', field: '#788698', radius: '3px',
  },
} as const

export function workbenchTheme(style: Appearance['style'], density: Appearance['density']): GlobalThemeOverrides {
  const p = palettes[style]
  const compact = density === 'compact'
  const medium = compact ? '32px' : '38px'
  const small = compact ? '26px' : '32px'
  const cell = compact ? '6px 10px' : '12px 16px'
  const smallCell = compact ? '4px 8px' : '8px 12px'

  return {
    common: {
      primaryColor: p.action, primaryColorHover: p.hover, primaryColorPressed: p.hover, primaryColorSuppl: p.action,
      infoColor: '#245dab', infoColorHover: '#204e8c', infoColorPressed: '#183e75', infoColorSuppl: '#245dab',
      successColor: '#246348', successColorHover: '#20573e', successColorPressed: '#194630', successColorSuppl: '#246348',
      warningColor: '#85521c', warningColorHover: '#704419', warningColorPressed: '#613814', warningColorSuppl: '#85521c',
      errorColor: '#ac3441', errorColorHover: '#962d38', errorColorPressed: '#84242f', errorColorSuppl: '#ac3441',
      textColorBase: p.ink, textColor1: p.ink, textColor2: p.ink, textColor3: p.muted,
      placeholderColor: p.muted, iconColor: p.muted, borderColor: p.field, dividerColor: p.line,
      bodyColor: p.canvas, cardColor: p.surface, popoverColor: p.surface, modalColor: p.surface,
      inputColor: p.surface, actionColor: p.subtle, hoverColor: p.subtle, pressedColor: p.selected,
      tableHeaderColor: p.head, tableColorHover: p.subtle, tableColorStriped: p.canvas,
      borderRadius: p.radius, fontWeightStrong: '650',
      heightTiny: compact ? '24px' : '26px', heightSmall: small, heightMedium: medium,
      heightLarge: compact ? '38px' : '44px',
    },
    Button: { color: p.surface, colorSecondary: p.subtle, colorSecondaryHover: p.selected },
    Form: { labelTextColor: p.ink, labelFontWeight: '600', labelPaddingVertical: compact ? '0 0 3px 0' : '0 0 6px 0' },
    Dropdown: { optionColorActive: p.selected, optionTextColorActive: p.action, optionHeightMedium: medium },
    Menu: {
      itemHeight: compact ? '34px' : '42px', itemColorActive: p.selected,
      itemColorActiveHover: p.selected, itemColorHover: p.subtle,
    },
    DataTable: {
      thTextColor: p.ink, thFontWeight: '650', thColor: p.head,
      tdTextColor: p.ink, tdColor: p.surface, borderColor: p.line,
      thPaddingSmall: smallCell, tdPaddingSmall: smallCell,
      thPaddingMedium: cell, tdPaddingMedium: cell,
      thPaddingLarge: compact ? '8px 12px' : '14px 18px',
      tdPaddingLarge: compact ? '8px 12px' : '14px 18px',
    },
    Pagination: {
      itemColorActive: p.selected, itemColorActiveHover: p.selected,
      itemTextColorActive: p.action, itemBorderActive: `1px solid ${p.action}`,
      itemColorHover: p.subtle, itemSizeMedium: small, itemSizeLarge: medium,
    },
  }
}
