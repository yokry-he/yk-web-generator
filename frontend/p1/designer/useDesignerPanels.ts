import { computed, ref, type Ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import { useMessage } from 'naive-ui'

export type PanelSide = 'left' | 'right'
export type PanelSize = { min: number; max: number; width: number }
type Preferences = Partial<Record<PanelSide, number>>

const limits = {
  left: { min: 224, max: 440, ratio: 0.16, initialMax: 300 },
  right: { min: 278, max: 520, ratio: 0.19, initialMax: 340 },
}
const divider = 8
const canvas = 640

export function parsePanelWidths(raw: string | null): Preferences {
  const values: unknown = raw && JSON.parse(raw)
  if (!values || typeof values !== 'object') return {}
  const result: Preferences = {}
  for (const side of ['left', 'right'] as const) {
    const value = (values as Preferences)[side]
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) result[side] = Math.round(value)
  }
  return result
}

export function panelSize(side: PanelSide, body: number, both: boolean, preferred?: number): PanelSize {
  const { min, max, ratio, initialMax } = limits[side]
  // 两栏平分最小宽度以外的余量，调一侧不会挤动另一侧。隐藏一侧则释放它的整份空间。
  const room = both
    ? min + Math.floor((body - canvas - divider * 2 - limits.left.min - limits.right.min) / 2)
    : Math.floor(body - canvas - divider)
  const upper = Math.max(min, Math.min(max, room))
  const target = preferred ?? Math.min(initialMax, Math.round(body * ratio))
  return { min, max: upper, width: Math.max(min, Math.min(target, upper)) }
}

export function useDesignerPanels(left: Ref<boolean>, right: Ref<boolean>, owner: string) {
  const body = ref<HTMLElement>()
  const { width } = useElementSize(body)
  const key = 'yk-designer-panels-v1:' + owner
  const message = useMessage()
  const saved = ref<Preferences>({})
  const draft = ref<Preferences>({})
  let warned = false
  try {
    saved.value = parsePanelWidths(localStorage.getItem(key))
  } catch {
    message.warning('无法读取面板宽度，已使用默认布局')
  }

  function size(side: PanelSide) {
    return panelSize(side, width.value, left.value && right.value, draft.value[side] ?? saved.value[side])
  }
  const panels = computed(() => ({ left: size('left'), right: size('right') }))
  function persist() {
    try {
      if (Object.keys(saved.value).length) localStorage.setItem(key, JSON.stringify(saved.value))
      else localStorage.removeItem(key)
    } catch {
      if (!warned) message.warning('无法保存面板宽度，本次编辑仍可调整')
      warned = true
    }
  }
  function resize(side: PanelSide, value?: number, temporary = false) {
    if (temporary) {
      draft.value[side] = value
      return
    }
    delete draft.value[side]
    if (value === undefined) delete saved.value[side]
    else saved.value[side] = value
    persist()
  }
  function reset() {
    saved.value = {}
    persist()
  }
  return { body, panels, resize, reset }
}
