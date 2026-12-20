import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { useMessage } from 'naive-ui'
import { cloneManyForPaste } from './engine'
import { deviceStyle } from './canvasStyle'
import { constrainCopy, copyPoint, placeCopy, type CopyOffset, type CopyPoint } from './copyPlacement'
import { sourcesFor } from './instances'
import { indexLayers } from './layerMove'
import { captureAppearance, pasteAppearance } from './styleClipboard'
import type { Command, DesignDoc, DesignNode, DesignPage, Destination, Device } from './model'

// 源和令牌都是不可变快照。除了引用，还保留顺序语义，避免重排后继续展示旧顺序。
function sameEntries<T>(a: ReadonlyMap<string, T>, b: ReadonlyMap<string, T>) {
  if (a.size !== b.size) return false
  const previous = a.values()
  for (const item of b.values()) if (previous.next().value !== item) return false
  return true
}

export function useSelection(
  page: Readonly<Ref<DesignPage | undefined>>,
  doc: Readonly<Ref<DesignDoc | undefined>>,
  device: Readonly<Ref<Device>>,
  execute: (command: Command) => boolean,
) {
  const message = useMessage()
  const selectedId = ref<string | null>(page.value?.nodes[1]?.children[0]?.id ?? null)
  const multiple = ref<string[]>([])
  // 与图层面板共用当前快照的父链和槽位。逐项跳转时不再从当前页首行重新遍历。
  const layerIndex = computed(() => indexLayers(page.value?.nodes ?? []))
  const position = computed(() => (selectedId.value ? layerIndex.value.get(selectedId.value) : undefined))
  const node = computed(() => position.value?.node)
  const siblings = computed(() => position.value?.parent?.node.children ?? page.value?.nodes ?? [])
  const mixed = computed(() =>
    multiple.value.some((id) => layerIndex.value.get(id)?.parent !== position.value?.parent),
  )
  const selected = computed(() => {
    if (!multiple.value.length) return node.value ? [node.value] : []
    const ids = new Set(multiple.value)
    if (mixed.value)
      return Array.from(layerIndex.value.values(), (entry) => entry.node).filter((item) => ids.has(item.id))
    return siblings.value.filter((item) => ids.has(item.id))
  })
  const parentLock = computed(() => {
    let current = position.value?.parent
    while (current) {
      if (current.node.locked) return current.node
      current = current.parent
    }
  })
  const locked = computed(
    () => !!parentLock.value || selected.value.some((item) => layerIndex.value.get(item.id)?.locked),
  )
  const clipboard = shallowRef<DesignNode[]>([])
  const canPaste = computed(() => clipboard.value.length > 0 && !locked.value && !mixed.value)
  const sources = computed<ReturnType<typeof sourcesFor>>((previous) => {
    const next = sourcesFor(doc.value)
    // 普通图层改字不应把页面内所有关联实例的画布一并刷新。
    return previous && sameEntries(previous, next) && sameEntries(previous.tokens, next.tokens) ? previous : next
  })
  const appearance = shallowRef<ReturnType<typeof captureAppearance>>()
  const canPasteStyle = computed(() => !!appearance.value && !!node.value && !locked.value)

  function copyStyle() {
    const target = node.value
    if (!target || multiple.value.length) return
    const source = target.sourceId ? sources.value.get(target.sourceId) : undefined
    appearance.value = captureAppearance(target, source, device.value)
    message.success('已复制样式')
  }

  function pasteStyle() {
    if (!appearance.value || !canPasteStyle.value) return
    const command = pasteAppearance(appearance.value, selected.value, device.value, sources.value)
    if (!command) return message.info('可应用的样式已一致')
    if (execute(command)) message.success('已粘贴样式')
  }
  function selectMany(keys: readonly string[], extend = false) {
    const ids = new Set(extend ? selected.value.map((item) => item.id) : [])
    const index = layerIndex.value
    for (const key of keys) if (index.has(key)) ids.add(key)
    // 父子不能同时作为批量命令根，否则删除、复制和移动都会重复处理同一棵子树。
    for (const key of ids) {
      for (let parent = index.get(key)?.parent; parent; parent = parent.parent) {
        if (ids.has(parent.node.id)) {
          ids.delete(key)
          break
        }
      }
    }
    const all = Array.from(ids)
    selectedId.value = all.at(-1) ?? null
    multiple.value = all.length > 1 ? all : []
  }
  function select(id: string | null, extend = false) {
    if (!extend || !selectedId.value || !id) {
      selectedId.value = id
      // 保持空集合引用稳定，避免普通单选让整个画布重新计算多选样式。
      if (multiple.value.length) multiple.value = []
      return
    }
    const ids = new Set(multiple.value.length ? multiple.value : [selectedId.value])
    if (!ids.delete(id)) {
      let target = layerIndex.value.get(id)
      if (!target) return
      while (target.parent) {
        target = target.parent
        ids.delete(target.node.id)
      }
      ids.add(id)
    }
    selectMany([...ids])
  }

  function copy() {
    if (!selected.value.length) return
    clipboard.value = selected.value
    message.success('已复制 ' + clipboard.value.length + ' 个图层')
  }
  function insertCopies(items: DesignNode[], { parentId, index }: Destination) {
    const commands = items.map<Command>((node, i) => ({
      type: 'insert',
      node,
      to: { parentId, index: index + i },
    }))
    return execute(commands.length === 1 ? commands[0] : { type: 'batch', commands })
  }
  function paste(source = clipboard.value) {
    const target = page.value
    if (!source.length || !target || locked.value || mixed.value) return
    const current = position.value
    const into = current?.node.kind === 'section' && !multiple.value.length
    const parentId = into ? current.node.id : (current?.parent?.node.id ?? null)
    const start = into
      ? current.node.children.length
      : current
        ? siblings.value.lastIndexOf(selected.value[selected.value.length - 1]) + 1
        : siblings.value.length
    // 把所选图层当成一个子树克隆，使被同时复制的按钮和容器仍互相指向。
    insertCopies(cloneManyForPaste(source, target, doc.value?.pages), { parentId, index: start })
  }

  // 只记本次选区的起点。副本被微移后再次复制，采用调整后的实际间隔。
  let previous: { origin: CopyPoint; offset: CopyOffset } | undefined
  watch([selectedId, multiple, () => device.value, () => page.value?.id], () => { previous = undefined }, { flush: 'sync' })
  function copyOrigin(id: string, free: boolean) {
    const layer = layerIndex.value.get(id)
    if (layer && !layer.locked) return copyPoint(layer.node, layer.index, device.value, sources.value, free)
  }
  function duplicateLayers(ids: string[], drag?: CopyOffset, to?: Destination) {
    const target = page.value
    const index = layerIndex.value
    const first = index.get(ids[0])
    if (!target || !first || first.locked) return
    const parent = first.parent
    const free = !!parent && !!deviceStyle(parent.node, device.value).freeLayout
    if (drag && drag.free !== free) return
    const roots: DesignNode[] = []
    const points: CopyPoint[] = []
    let start = 0
    for (const id of ids) {
      const layer = index.get(id)
      if (!layer || layer.locked || layer.parent !== parent || layer.index < start) return
      roots.push(layer.node)
      start = layer.index + 1
      const point = copyOrigin(id, free)
      if (point) points.push(point)
    }
    if (drag && points.length !== roots.length) return
    const items = cloneManyForPaste(roots, target, doc.value?.pages)
    let offset: CopyOffset | undefined
    if (!to && points.length === roots.length) {
      const last = previous?.offset.free === free ? previous : undefined
      const step = last
        ? { ...last.offset, dx: points[0].x - Math.min(last.origin.x, last.offset.limit), dy: points[0].y - last.origin.y }
        : { free, dx: free ? 16 : 2, dy: 16, limit: free ? 3200 : 100 }
      offset = constrainCopy(points, drag ?? step)
      if (drag && !offset.dx && !offset.dy) return
      for (const [i, item] of items.entries()) placeCopy(item, device.value, points[i], offset)
      // 默认自由位置依赖兄弟序号，追加到末尾才不会挤走未选中的原件。
      if (free && parent) start = parent.node.children.length
    }
    if (insertCopies(items, to ?? { parentId: parent?.node.id ?? null, index: start }) && offset)
      previous = { origin: points[0], offset }
  }
  function operate(action: 'remove' | 'duplicate' | 'group' | 'ungroup' | 'lock') {
    const current = node.value
    if (!current || parentLock.value) return
    if (mixed.value && (action === 'group' || action === 'duplicate')) {
      message.info('组合或创建副本需要选择同一容器下的图层')
      return
    }
    const id = current.id
    if (action === 'lock' && !multiple.value.length) {
      execute({ type: 'patch', id, patch: { locked: !current.locked } })
    } else if (!locked.value) {
      if (action === 'group')
        execute({ type: 'group', ids: selected.value.map((item) => item.id), id: crypto.randomUUID() })
      else if (action === 'ungroup') execute({ type: 'ungroup', id })
      else if (action === 'duplicate') duplicateLayers(selected.value.map((item) => item.id))
      else if (action === 'remove' && multiple.value.length)
        execute({ type: 'batch', commands: selected.value.map((item) => ({ type: 'remove', id: item.id })) })
      else if (action === 'remove') execute({ type: action, id })
    }
  }
  return {
    selectedId,
    mixed,
    selectMany,
    layerIndex,
    selected,
    multiple,
    position,
    node,
    siblings,
    parentLock,
    locked,
    select,
    copy,
    duplicateLayers,
    copyOrigin,
    paste,
    canPaste,
    sources,
    copyStyle,
    pasteStyle,
    canPasteStyle,
    operate,
  }
}
