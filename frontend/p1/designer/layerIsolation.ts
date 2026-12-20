import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import type { indexLayers, LayerMove } from './layerMove'

type Layers = ReturnType<typeof indexLayers>

interface Frame {
  root: string
  query: string
  collapsed: Set<string>
  selected: string | null
  top: number
}

// 只裁剪可见索引，仍使用全页的父链、锁定状态和移动槽位。不能把隔离根当成真正的页面根。
export function useLayerIsolation(
  index: Readonly<Ref<Layers>>,
  selection: Readonly<Ref<Set<string>>>,
  primary: () => string | null,
) {
  const history = shallowRef<Frame[]>([])
  const query = ref('')
  const collapsed = ref(new Set<string>())
  const root = computed(() => history.value.at(-1)?.root)
  const previous = computed(() => history.value.at(-2)?.root)
  const visible = computed(() => {
    const all = index.value
    const branch = root.value && all.get(root.value)
    if (!branch) return all
    const result: Layers = new Map()
    function add(id: string) {
      const layer = all.get(id)!
      result.set(id, layer)
      for (const child of layer.node.children) add(child.id)
    }
    add(branch.node.id)
    return result
  })
  const outside = computed(() => {
    if (!root.value) return 0
    let count = 0
    for (const id of selection.value) if (!visible.value.has(id)) count++
    return count
  })

  let top = 0
  let restoreTop: number | undefined
  function recordScroll(event: Event) {
    if (event.target instanceof HTMLElement) top = event.target.scrollTop
  }
  function takeScroll() {
    const value = restoreTop
    restoreTop = undefined
    return value
  }
  function reset() {
    history.value = []
    collapsed.value = new Set()
    query.value = ''
    top = 0
    restoreTop = undefined
  }
  function enter(id: string) {
    if (root.value === id || visible.value.get(id)?.node.kind !== 'section') return
    const frame = { root: id, query: query.value, collapsed: collapsed.value, selected: primary(), top }
    history.value = [...history.value, frame]
    collapsed.value = new Set(collapsed.value)
    collapsed.value.delete(id)
    query.value = ''
    top = 0
    restoreTop = undefined
  }
  function exit(all = false) {
    const depth = all ? 0 : history.value.length - 1
    const frame = history.value[depth]
    if (!frame) return
    history.value = history.value.slice(0, depth)
    collapsed.value = frame.collapsed
    query.value = frame.query
    // 用户在分支内主动改选后，优先展开并定位新选区，不把焦点拉回旧行。
    restoreTop = primary() === frame.selected ? frame.top : undefined
    top = restoreTop ?? 0
  }

  // 进入本身不发 select，也不清空已有多选。画布随后改选到分支外时回到全页。
  watch(selection, () => {
    if (outside.value) exit(true)
  })
  watch(index, (layers, old) => {
    if (!root.value) return
    const invalid = history.value.some(({ root: id }) => {
      const layer = layers.get(id)
      return layer?.node.kind !== 'section' || layer.parent?.node.id !== old.get(id)?.parent?.node.id
    })
    if (invalid || [...selection.value].some(id => old.has(id) && !layers.has(id))) exit(true)
  })

  function allows(command: LayerMove) {
    if (!root.value) return true
    return command.id !== root.value && visible.value.has(command.id) &&
      command.to.parentId !== null && visible.value.has(command.to.parentId)
  }
  return { root, previous, visible, outside, query, collapsed, enter, exit, reset, allows, recordScroll, takeScroll }
}
