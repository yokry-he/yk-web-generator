// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { workbenchTheme } from './naiveTheme'
import { appearanceOptions } from './useAppearance'

const cssText = ['../../styles.css', '../../studio.css', './workbench-skins.css']
  .map(file => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n')
let sheet: HTMLStyleElement
let shell: HTMLElement

beforeAll(() => {
  sheet = document.createElement('style')
  sheet.textContent = cssText
  document.head.append(sheet)
})
afterAll(() => sheet.remove())

beforeEach(() => {
  shell = document.createElement('section')
  shell.className = 'app-shell studio-shell'
  shell.innerHTML = '<button class="primary-action"></button><div class="records-row"></div><div class="records-row records-head"></div>'
  document.body.append(shell)
})

afterEach(() => shell.remove())

describe.each(appearanceOptions.style)('工作台 %s', style => {
  it('原生表面、前景、操作和选中态与组件库一致', () => {
    shell.dataset.style = style
    const css = getComputedStyle(shell)
    const { common, DataTable, Pagination, Dropdown } = workbenchTheme(style, 'comfortable')
    for (const [token, native] of [
      ['--bg', common?.bodyColor], ['--surface', common?.cardColor], ['--surface-2', common?.hoverColor],
      ['--ink', common?.textColor1], ['--muted', common?.textColor3], ['--accent', common?.primaryColor],
      ['--wb-action-hover', common?.primaryColorHover], ['--wb-field-line', common?.borderColor],
      ['--wb-table-head', DataTable?.thColor], ['--surface', DataTable?.tdColor], ['--line-soft', DataTable?.borderColor],
      ['--wb-selection', Pagination?.itemColorActive], ['--wb-selection', Dropdown?.optionColorActive],
      ['--wb-success', common?.successColor], ['--wb-warning', common?.warningColor], ['--danger', common?.errorColor],
    ] as const) {
      expect(css.getPropertyValue(token), token).toBe(native)
    }
    expect(getComputedStyle(shell.querySelector('.primary-action')!).backgroundColor).toBe(common?.primaryColor)
    expect(getComputedStyle(shell.querySelector('.records-head')!).backgroundColor).toBe(DataTable?.thColor)
  })

  it.each(appearanceOptions.density)('%s 控件、分页及表格尺寸', density => {
    shell.dataset.style = style
    shell.dataset.density = density
    const compact = density === 'compact'
    const { common, DataTable, Pagination } = workbenchTheme(style, density)
    const button = getComputedStyle(shell.querySelector('.primary-action')!)
    const row = getComputedStyle(shell.querySelector('.records-row')!)
    const header = getComputedStyle(shell.querySelector('.records-head')!)
    expect(button.minHeight).toBe(compact ? '32px' : '38px')
    expect(common?.heightMedium).toBe(button.minHeight)
    expect(Pagination?.itemSizeMedium).toBe(compact ? '26px' : '32px')
    expect(Pagination?.itemSizeMedium).toBe(common?.heightSmall)
    expect(row.minHeight).toBe(compact ? '36px' : '48px')
    expect(header.minHeight).toBe(button.minHeight)
    const cellPadding = row.padding
    expect(cellPadding).toBe(compact ? '6px 10px' : '12px 16px')
    expect(DataTable?.thPaddingMedium).toBe(header.padding)
    expect(DataTable?.tdPaddingMedium).toBe(cellPadding)
  })
})

it('默认使用纸白；切换时表面、主操作与表头都有区别', () => {
  const tokens = ['--bg', '--accent', '--wb-table-head']
  const read = () => tokens.map(key => getComputedStyle(shell).getPropertyValue(key))
  const defaults = read()
  const skins = appearanceOptions.style.map(style => {
    shell.dataset.style = style
    return read()
  })
  expect(skins[appearanceOptions.style.indexOf('paper')]).toEqual(defaults)
  tokens.forEach((token, i) => expect(new Set(skins.map(skin => skin[i])).size, token).toBe(3))
})

it('独立预览即使带有外观属性也不取得工作台色板或密度', () => {
  shell.className = 'app-shell standalone-page'
  shell.dataset.style = 'mint'
  shell.dataset.density = 'compact'
  expect(getComputedStyle(shell).getPropertyValue('--wb-control')).toBe('')
  expect(getComputedStyle(shell).getPropertyValue('--wb-selection')).toBe('')
})
