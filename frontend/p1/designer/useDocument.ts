import { computed, nextTick, onBeforeUnmount, provide, ref, shallowRef, watch, type Ref } from 'vue'
import { systemEditorKey } from './systemEditor'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { useEventListener } from '@vueuse/core'
import { useMessage } from 'naive-ui'
import {
  canEdit,
  persist,
  projects,
  saveError,
  saving,
  snapshot,
  recoverProject,
  downloadProject,
  type Project,
} from '../studio'
import { createHistory, makeNode, type ProjectStyleEdit } from './engine'
import { useSelection } from './useSelection'
import { canvasKeysBlocked } from './canvasKeys'
import { makeBlock, startDesign, type BlockKind } from './presets'
import type { Command, Destination, DesignDoc, DesignNode, Device, NodeKind, NodePatch } from './model'

export function useDocument(id: string, device: Readonly<Ref<Device>>) {
  const project = computed(() => projects.value.find((p) => p.id === id))
  const message = useMessage()
  const initial = project.value
  saveError.value = ''
  const valid = initial && !initial.archived && canEdit.value
  let history: ReturnType<typeof createHistory> | undefined
  try {
    if (valid) history = createHistory(startDesign(snapshot(initial)))
  } catch {
    saveError.value = 'invalidProject'
  }
  const doc = shallowRef(history?.doc)
  if (doc.value?.schemaVersion === 1)
    message.warning('页面已达到图层上限，释放一个图层并重新打开项目后可迁移预约组件。')
  const saved = shallowRef(initial?.design ? doc.value : undefined)
  const dirty = computed(() => doc.value !== saved.value)
  const pageId = ref(doc.value?.pages[0].id)
  const page = computed(() => doc.value?.pages.find((p) => p.id === pageId.value))
  const selection = useSelection(page, doc, device, execute)
  provide(systemEditorKey, { execute, selected: selection.selected, locked: selection.locked })
  const { selectedId, multiple, position, node, siblings, select, operate, copy, paste, canPaste } = selection
  const canUndo = ref(false)
  const canRedo = ref(false)
  const preview = ref(false)
  const inline = ref(false)
  const viewport = ref<HTMLElement>()
  let timer: number | undefined
  let writing: Promise<boolean> | undefined
  let disposed = false

  // 页面名称和顺序也是项目蓝图的一部分，必须与同一版设计树原子保存。
  function snapshotWithPages(source: Project, version: DesignDoc): Project {
    return { ...source, design: version, pages: version.pages.map((p) => p.name) }
  }

  async function flush() {
    window.clearTimeout(timer)
    while (writing) if (!(await writing)) return false
    if (!dirty.value || !doc.value || !project.value || disposed) return true
    const version = doc.value
    history?.endGroup()
    const draft = snapshotWithPages({ ...project.value, updated: Date.now() }, version)
    // 只确认这次发出的快照。请求期间的修改继续留在历史栈中，使用新修订号串行写入。
    writing = (async () => {
      const ok = await persist(draft)
      if (!ok && saveError.value === 'expired')
        recoverProject.value = snapshotWithPages(draft, doc.value ?? version)
      await nextTick()
      if (!ok && saveError.value === 'tooLarge' && doc.value !== version) schedule()
      if (!ok) return false
      saved.value = version
      return true
    })()
    const ok = await writing
    writing = undefined
    return ok
  }
  function schedule() {
    window.clearTimeout(timer)
    // 仅在用户已改动或撤销快照时重试体积错误；冲突、会话和权限错误仍需明确处理。
    if (saveError.value === 'tooLarge') saveError.value = ''
    if (!saveError.value && !disposed) timer = window.setTimeout(() => void flush(), 850)
  }
  watch(doc, schedule)
  watch([selectedId, pageId, preview], () => history?.endGroup(), { flush: 'sync' })
  useEventListener(window, 'focusout', () => history?.endGroup())
  function commitInline() {
    viewport.value?.querySelector<HTMLElement>('.yk-canvas-input')?.blur()
  }
  // 初始布局要在首次保存时固化，后续升级不重建已保存的设计。
  if (dirty.value) schedule()
  async function leave() {
    commitInline()
    if (!dirty.value && !saving.value) return true
    while (writing || dirty.value) {
      if (!(await flush())) return window.confirm('更改尚未保存，仍要离开设计器吗？')
    }
    return true
  }
  onBeforeRouteLeave(leave)
  onBeforeRouteUpdate((to, from) => to.params.id === from.params.id || leave())
  useEventListener(window, 'beforeunload', (e) => {
    if (dirty.value || writing || viewport.value?.querySelector('.yk-canvas-input')) {
      e.preventDefault()
      e.returnValue = true
    }
  })
  onBeforeUnmount(() => {
    disposed = true
    window.clearTimeout(timer)
  })
  function backup() {
    if (project.value && doc.value) downloadProject(snapshotWithPages(project.value, doc.value))
  }
  function navigate(target: string) {
    if (!doc.value?.pages.some((p) => p.id === target)) return message.warning('目标页面不存在')
    pageId.value = target
    select(null)
    viewport.value?.scrollTo(0, 0)
  }
  function reveal(target: string | null, extend = false) {
    select(target, extend)
    if (!target) return
    // 从画布发起的复制、撤销和重做要让 F2 命中新选区，不抢走图层搜索或属性输入焦点。
    const origin = document.activeElement
    const fromCanvas = origin?.matches('.yk-canvas-node') && viewport.value?.contains(origin)
    nextTick(() => {
      const layer = viewport.value?.querySelector<HTMLElement>('.yk-canvas-selected')
      if (!layer || layer.dataset.nodeId !== target) return
      if (fromCanvas && (document.activeElement === origin || document.activeElement === document.body))
        layer.focus({ preventScroll: true })
      layer.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
  }
  // 视图状态只随当前历史快照存活，不写入作品，也不依赖可变的页面下标。
  const cursor = () => ({ pageId: pageId.value, selectedId: selectedId.value, multiple: multiple.value })
  type Cursor = ReturnType<typeof cursor>
  const transitions = new WeakMap<DesignDoc, { before: Cursor; after: Cursor }>()
  function refresh() {
    if (!history) return
    doc.value = history.doc
    canUndo.value = history.canUndo
    canRedo.value = history.canRedo
    if (!dirty.value && (saveError.value === 'writeFailed' || saveError.value === 'tooLarge')) saveError.value = ''
  }
  function rewind(action: 'undo' | 'redo') {
    if (preview.value || !history) return
    const before = history.doc
    history[action]()
    if (before === history.doc) return
    refresh()
    const target = action === 'undo' ? transitions.get(before)?.before : transitions.get(history.doc)?.after
    if (target?.pageId && target.pageId !== pageId.value) navigate(target.pageId)
    reveal(target?.selectedId ?? null)
    multiple.value = target?.multiple ?? []
  }
  function execute(command: Command | ProjectStyleEdit, mergeKey?: string) {
    if (!page.value || !history || preview.value) return false
    if (command.type === 'projectStyles' && (!canEdit.value || !project.value || project.value.archived)) return false
    const current = position.value
    try {
      const before = history.doc
      const previous = cursor()
      history.dispatch(page.value.id, command, mergeKey)
      if (before === history.doc) return true
      refresh()
      const pages = history.doc.pages
      if (command.type === 'addPage') navigate(command.page.id)
      if (command.type === 'transferRoot') {
        navigate(command.destination)
        reveal(command.id)
      }
      if (command.type === 'duplicatePage') navigate(pages[pages.findIndex((p) => p.id === command.id) + 1].id)
      if (command.type === 'removePage' && !page.value) {
        const index = before.pages.findIndex((p) => p.id === command.id)
        navigate(pages[Math.min(index, pages.length - 1)].id)
      }
      if (command.type === 'insert') reveal(command.node.id)
      else if (command.type === 'group') reveal(command.id)
      else if (command.type === 'ungroup') reveal(current?.node.children[0]?.id ?? null)
      else if (command.type === 'batch' && !command.commands.every((item) => item.type === 'patch')) {
        const first = command.commands[0]
        if (first?.type === 'addPage') navigate(first.page.id)
        else {
          const ids = command.commands.flatMap((item) => (item.type === 'insert' ? [item.node.id] : []))
          reveal(ids.at(-1) ?? null)
          if (ids.length > 1) multiple.value = ids
        }
      } else if (command.type === 'move') reveal(command.id)
      else if (command.type === 'duplicate' && current) reveal(siblings.value[current.index + 1].id)
      else if (command.type === 'remove') reveal(null)
      if (!transitions.has(history.doc)) transitions.set(history.doc, { before: previous, after: cursor() })
      return true
    } catch (e) {
      message.error(e instanceof Error ? e.message : '无法应用本次修改')
      return false
    }
  }
  function insertBlock(kind: BlockKind) {
    if (!page.value || !doc.value || !project.value) return false
    let root = position.value
    while (root?.parent) root = root.parent
    return execute({
      type: 'insert',
      node: makeBlock(kind, project.value, doc.value, page.value),
      to: {
        parentId: null,
        index: root ? root.index + 1 : page.value.nodes.length,
      },
    })
  }
  function insert(kind: NodeKind, to?: Destination) {
    return insertNode(makeNode(kind), to)
  }
  function insertNode(item: DesignNode, to?: Destination) {
    const current = position.value
    const dest =
      to ??
      (current?.node.kind === 'section'
        ? { parentId: current.node.id, index: current.node.children.length }
        : {
            parentId: current?.parent?.node.id ?? null,
            index: current ? current.index + 1 : siblings.value.length,
          })
    return execute({ type: 'insert', node: item, to: dest })
  }
  function move(delta: number) {
    const current = position.value
    if (current)
      execute({
        type: 'move',
        id: current.node.id,
        to: { parentId: current.parent?.node.id ?? null, index: current.index + delta },
      })
  }
  function patch(patch: NodePatch, key?: string) {
    if (node.value) execute({ type: 'patch', id: node.value.id, patch }, key)
  }
  useEventListener(window, 'keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || !(e.target instanceof HTMLElement)) return
    const meta = e.ctrlKey || e.metaKey
    const key = e.key.toLowerCase()
    if (!meta && key !== 'delete' && key !== 'backspace' && key !== 'escape') return
    const el = e.target
    const savingFrom = meta && key === 's' ? el.closest('.design-properties')?.closest('[role="dialog"]') : null
    if (canvasKeysBlocked(el.ownerDocument, savingFrom)) return
    if (preview.value) {
      if (e.key === 'Escape') preview.value = false
      return
    }
    if (meta && key === 's') {
      e.preventDefault()
      if (el.isContentEditable || el.matches('input,textarea')) el.blur()
      void flush()
      return
    }
    if (el.closest('input,textarea,select,[contenteditable],[role="spinbutton"],[role="combobox"]')) return
    const treeTarget = el.dataset.layerTarget
    const inTree = treeTarget !== undefined && treeTarget === selectedId.value
    if (treeTarget !== undefined && !inTree && key !== 'z') return
    if (meta && key === 'z') {
      e.preventDefault()
      rewind(e.shiftKey ? 'redo' : 'undo')
    } else if (node.value && ((meta && key === 'd') || key === 'delete' || key === 'backspace')) {
      // Tab 移动焦点不会自动更改选区；长按也不能把下一层一起删掉。
      const focused = el.closest<HTMLElement>('.yk-canvas-node')
      if (e.repeat || (focused ? focused.dataset.nodeId !== node.value.id : !inTree)) return
      e.preventDefault()
      operate(key === 'd' ? 'duplicate' : 'remove')
    } else if (meta && !e.repeat && (el === document.body || inTree || el.matches('.yk-canvas-node'))) {
      if (e.altKey) {
        // macOS 的 Option 组合键会产生特殊字符，使用物理键码。
        if (e.code === 'KeyC' && node.value && !multiple.value.length) selection.copyStyle()
        else if (e.code === 'KeyV' && selection.canPasteStyle.value) selection.pasteStyle()
        else return
      } else if (key === 'c' && node.value && !window.getSelection()?.toString()) copy()
      else if (key === 'v' && canPaste.value) paste()
      else if (key === 'g' && e.shiftKey && node.value?.kind === 'section' && !multiple.value.length)
        operate('ungroup')
      else if (key === 'g' && multiple.value.length) operate('group')
      else return
      e.preventDefault()
    }
  })
  return {
    project,
    doc,
    page,
    ...selection,
    canUndo,
    canRedo,
    preview,
    viewport,
    inline,
    dirty,
    flush,
    backup,
    navigate,
    reveal,
    rewind,
    execute,
    insertBlock,
    insert,
    insertNode,
    move,
    patch,
  }
}
