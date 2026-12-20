import { computed, ref, shallowRef, type Ref } from 'vue'
import { useMessage } from 'naive-ui'
import { cloneManyForPaste, locate } from './engine'
import { sourcesFor } from './instances'
import { captureAppearance, pasteAppearance } from './styleClipboard'
import type { Command, DesignDoc, DesignNode, DesignPage, Device } from './model'

export function useSelection(
  page: Readonly<Ref<DesignPage | undefined>>,
  doc: Readonly<Ref<DesignDoc | undefined>>,
  device: Readonly<Ref<Device>>,
  execute: (command: Command) => boolean,
) {
  const message = useMessage()
  const selectedId = ref<string | null>(page.value?.nodes[1]?.children[0]?.id ?? null)
  const multiple = ref<string[]>([])
  const position = computed(() =>
    page.value && selectedId.value ? locate(page.value.nodes, selectedId.value) : undefined,
  )
  const node = computed(() => position.value?.node)
  const siblings = computed(() => position.value?.parent?.node.children ?? page.value?.nodes ?? [])
  const selected = computed(() => {
    if (!multiple.value.length) return node.value ? [node.value] : []
    const ids = new Set(multiple.value)
    return siblings.value.filter((item) => ids.has(item.id))
  })
  const parentLock = computed(() => {
    let current = position.value?.parent
    while (current) {
      if (current.node.locked) return current.node
      current = current.parent
    }
  })
  const locked = computed(() => !!parentLock.value || selected.value.some((item) => item.locked))
  const clipboard = shallowRef<DesignNode[]>([])
  const canPaste = computed(() => clipboard.value.length > 0 && !locked.value)
  const sources = computed(() => sourcesFor(doc.value))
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
  function select(id: string | null, extend = false) {
    if (!extend || !selectedId.value || !id) {
      selectedId.value = id
      // 保持空集合引用稳定，避免普通单选让整个画布重新计算多选样式。
      if (multiple.value.length) multiple.value = []
      return
    }
    if (!siblings.value.some((item) => item.id === id)) {
      message.info('只能同时选择同一容器下的图层')
      return
    }
    const ids = new Set(multiple.value.length ? multiple.value : [selectedId.value])
    if (ids.has(id)) ids.delete(id)
    else ids.add(id)
    const all = [...ids]
    selectedId.value = all.at(-1) ?? null
    multiple.value = all.length > 1 ? all : []
  }

  function copy() {
    if (!selected.value.length) return
    clipboard.value = selected.value
    message.success('已复制 ' + clipboard.value.length + ' 个图层')
  }
  function paste(source = clipboard.value, after = false) {
    const target = page.value
    if (!source.length || !target || locked.value) return
    const current = position.value
    const into = current?.node.kind === 'section' && !after && !multiple.value.length
    const parentId = into ? current.node.id : (current?.parent?.node.id ?? null)
    const start = into
      ? current.node.children.length
      : current
        ? siblings.value.lastIndexOf(selected.value[selected.value.length - 1]) + 1
        : siblings.value.length
    // 把所选图层当成一个子树克隆，使被同时复制的按钮和容器仍互相指向。
    const items = cloneManyForPaste(source, target, doc.value?.pages)
    const commands = items.map<Command>((node, i) => ({
      type: 'insert',
      node,
      to: { parentId, index: start + i },
    }))
    execute(commands.length === 1 ? commands[0] : { type: 'batch', commands })
  }
  function operate(action: 'remove' | 'duplicate' | 'group' | 'ungroup' | 'lock') {
    const current = node.value
    if (!current || parentLock.value) return
    const id = current.id
    if (action === 'lock' && !multiple.value.length) {
      execute({ type: 'patch', id, patch: { locked: !current.locked } })
    } else if (!locked.value) {
      if (action === 'group')
        execute({ type: 'group', ids: selected.value.map((item) => item.id), id: crypto.randomUUID() })
      else if (action === 'ungroup') execute({ type: 'ungroup', id })
      else if (action === 'duplicate' && multiple.value.length) paste(selected.value, true)
      else if (action === 'remove' && multiple.value.length)
        execute({ type: 'batch', commands: selected.value.map((item) => ({ type: 'remove', id: item.id })) })
      else if (action === 'remove' || action === 'duplicate') execute({ type: action, id })
    }
  }
  return {
    selectedId,
    selected,
    multiple,
    position,
    node,
    siblings,
    parentLock,
    locked,
    select,
    copy,
    paste,
    canPaste,
    sources,
    copyStyle,
    pasteStyle,
    canPasteStyle,
    operate,
  }
}
