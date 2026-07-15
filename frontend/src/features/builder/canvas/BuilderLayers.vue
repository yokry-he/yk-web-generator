<script setup lang="ts">
import { computed, h, nextTick, ref, watch, type VNode } from 'vue'
import { NButton, NDropdown, type DropdownOption } from 'naive-ui'

import type { BuilderNode, BuilderPage } from '../core/types'

const props = defineProps<{
  page: BuilderPage
  selectedNodeId: string | null
}>()

const emit = defineEmits<{
  select: [nodeId: string]
  action: [nodeId: string, action: string]
}>()

const collapsed = ref(new Set<string>())
const focusedNodeId = ref(props.selectedNodeId ?? props.page.root.id)
const treeRoot = ref<HTMLElement | null>(null)
const activeMenuNodeId = ref<string | null>(null)
const menuOptions: DropdownOption[] = [
  { label: '复制', key: 'duplicate' },
  { label: '删除', key: 'remove' },
]

function childrenOf(node: BuilderNode): BuilderNode[] {
  return Object.values(node.children).flat()
}

const visibleNodes = computed(() => {
  const result: BuilderNode[] = []
  const stack = [props.page.root]
  while (stack.length > 0) {
    const node = stack.pop()!
    result.push(node)
    if (collapsed.value.has(node.id)) continue
    const children = childrenOf(node)
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]!)
    }
  }
  return result
})

const parentIds = computed(() => {
  const result = new Map<string, string>()
  const stack = [props.page.root]
  while (stack.length > 0) {
    const node = stack.pop()!
    for (const child of childrenOf(node)) {
      result.set(child.id, node.id)
      stack.push(child)
    }
  }
  return result
})

watch(
  [visibleNodes, () => props.selectedNodeId, () => props.page.root.id],
  ([nodes, selectedNodeId, rootId]) => {
    const visibleIds = new Set(nodes.map((node) => node.id))
    if (selectedNodeId !== null && visibleIds.has(selectedNodeId)) {
      focusedNodeId.value = selectedNodeId
    } else if (!visibleIds.has(focusedNodeId.value)) {
      focusedNodeId.value = rootId
    }
    if (
      activeMenuNodeId.value !== null &&
      !visibleIds.has(activeMenuNodeId.value)
    ) {
      activeMenuNodeId.value = null
    }
  },
  { immediate: true },
)

function labelOf(node: BuilderNode): string {
  return node.editor.label?.trim() || node.componentType
}

function setCollapsed(nodeId: string, value: boolean): void {
  if (value) collapsed.value.add(nodeId)
  else collapsed.value.delete(nodeId)
  if (
    value &&
    !visibleNodes.value.some((node) => node.id === focusedNodeId.value)
  ) {
    focusedNodeId.value = nodeId
    void nextTick(() => focusNode(nodeId))
  }
}

function focusNode(nodeId: string): void {
  focusedNodeId.value = nodeId
  const target = [...(treeRoot.value?.querySelectorAll<HTMLElement>('[data-layer-node-id]') ?? [])].find(
    (element) => element.dataset.layerNodeId === nodeId,
  )
  target?.focus()
}

function handleKeydown(event: KeyboardEvent, node: BuilderNode): void {
  if (
    activeMenuNodeId.value === node.id &&
    ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape'].includes(
      event.key,
    )
  ) {
    // NDropdown owns these keys while its manual popup is open.
    return
  }
  const index = visibleNodes.value.findIndex((candidate) => candidate.id === node.id)
  const children = childrenOf(node)
  let target: string | undefined
  switch (event.key) {
    case 'ArrowDown':
      target = visibleNodes.value[index + 1]?.id
      break
    case 'ArrowUp':
      target = visibleNodes.value[index - 1]?.id
      break
    case 'Home':
      target = visibleNodes.value[0]?.id
      break
    case 'End':
      target = visibleNodes.value.at(-1)?.id
      break
    case 'ArrowRight':
      if (children.length > 0 && collapsed.value.has(node.id)) {
        setCollapsed(node.id, false)
      } else {
        target = children[0]?.id
      }
      break
    case 'ArrowLeft':
      if (children.length > 0 && !collapsed.value.has(node.id)) {
        setCollapsed(node.id, true)
      } else {
        target = parentIds.value.get(node.id)
      }
      break
    case 'F10':
      if (!event.shiftKey) return
      activeMenuNodeId.value = node.id
      break
    case 'ContextMenu':
      activeMenuNodeId.value = node.id
      break
    case 'Enter':
    case ' ':
      emit('select', node.id)
      break
    default:
      return
  }
  event.preventDefault()
  if (target !== undefined) focusNode(target)
}

function renderNode(node: BuilderNode): VNode {
  const children = childrenOf(node)
  const isCollapsed = collapsed.value.has(node.id)
  const label = labelOf(node)
  return h(
    'li',
    {
      key: node.id,
      class: 'builder-layers__item',
      role: 'treeitem',
      tabindex: focusedNodeId.value === node.id ? 0 : -1,
      'aria-selected': props.selectedNodeId === node.id ? 'true' : 'false',
      'aria-expanded': children.length > 0 ? String(!isCollapsed) : undefined,
      'aria-keyshortcuts': 'Shift+F10',
      'data-layer-node-id': node.id,
      onClick: () => {
        focusedNodeId.value = node.id
        emit('select', node.id)
      },
      onFocus: () => {
        focusedNodeId.value = node.id
      },
      onKeydown: (event: KeyboardEvent) => handleKeydown(event, node),
    },
    [
      h('div', { class: 'builder-layers__row' }, [
        children.length > 0
          ? h(
              NButton,
              {
                quaternary: true,
                size: 'tiny',
                tabindex: -1,
                'aria-label': `${isCollapsed ? '展开' : '折叠'} ${label}`,
                onClick: (event: MouseEvent) => {
                  event.stopPropagation()
                  setCollapsed(node.id, !isCollapsed)
                },
                onKeydown: (event: KeyboardEvent) => event.stopPropagation(),
              },
              { default: () => (isCollapsed ? '›' : '⌄') },
            )
          : h('span', {
              class: 'builder-layers__leaf-space',
              'aria-hidden': 'true',
            }),
        h(
          'span',
          { class: 'builder-layers__label', title: node.componentType },
          label,
        ),
        h(
          NDropdown,
          {
            trigger: 'manual',
            show: activeMenuNodeId.value === node.id,
            options: menuOptions,
            onClickoutside: () => {
              activeMenuNodeId.value = null
            },
            onUpdateShow: (show: boolean) => {
              if (!show) activeMenuNodeId.value = null
            },
            onSelect: (key: string) => {
              activeMenuNodeId.value = null
              emit('action', node.id, key)
            },
          },
          {
            default: () =>
              h(
                NButton,
                {
                  quaternary: true,
                  size: 'tiny',
                  tabindex: -1,
                  'aria-label': `打开 ${label} 操作菜单`,
                  'aria-haspopup': 'menu',
                  onClick: (event: MouseEvent) => {
                    event.stopPropagation()
                    activeMenuNodeId.value =
                      activeMenuNodeId.value === node.id ? null : node.id
                  },
                  onKeydown: (event: KeyboardEvent) => event.stopPropagation(),
                },
                { default: () => '•••' },
              ),
          },
        ),
      ]),
      children.length > 0 && !isCollapsed
        ? h(
            'ul',
            { class: 'builder-layers__group', role: 'group' },
            children.map(renderNode),
          )
        : null,
    ],
  )
}
</script>

<template>
  <nav class="builder-layers" aria-label="页面图层">
    <p class="builder-layers__title">图层</p>
    <ul
      ref="treeRoot"
      class="builder-layers__tree"
      role="tree"
      aria-label="页面节点"
    >
      <component :is="renderNode(page.root)" />
    </ul>
  </nav>
</template>

<style scoped>
.builder-layers {
  min-width: 0;
  color: var(--builder-panel-text, #29313d);
}

.builder-layers__title {
  margin: 0 0 0.5rem;
  font-weight: 650;
}

.builder-layers__tree,
.builder-layers__group {
  margin: 0;
  padding: 0;
  list-style: none;
}

.builder-layers__group {
  padding-left: 1rem;
}

.builder-layers__item {
  border-radius: 0.375rem;
  outline: none;
}

.builder-layers__item:focus-visible {
  box-shadow: 0 0 0 2px var(--builder-focus, #246bfd);
}

.builder-layers__item[aria-selected='true'] > .builder-layers__row {
  background: var(--builder-selection-surface, #e8efff);
}

.builder-layers__row {
  display: grid;
  grid-template-columns: 1.75rem minmax(0, 1fr) 2rem;
  align-items: center;
  min-height: 2rem;
  padding: 0.125rem 0.25rem;
  border-radius: 0.375rem;
}

.builder-layers__leaf-space {
  display: block;
  width: 1.75rem;
  height: 1.75rem;
}

.builder-layers__label {
  overflow: hidden;
  font-size: 0.8125rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
