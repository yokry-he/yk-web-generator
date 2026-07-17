<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NButton, NDropdown, type DropdownOption } from 'naive-ui'

import { i18n } from '../../../i18n'
import type { BuilderNode, BuilderPage } from '../core/types'
import {
  BUILDER_LAYER_MAX_INDENT,
  BUILDER_LAYER_RENDER_LIMIT,
  buildVisibleLayerEntries,
  firstLayerChild,
  type VisibleLayerEntry,
} from './layerTree'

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
const moveAnnouncement = ref('')
const menuOptions = computed<DropdownOption[]>(() => [
  { label: i18n.global.t('builder.layers.menu.moveUp'), key: 'move-up' },
  { label: i18n.global.t('builder.layers.menu.moveDown'), key: 'move-down' },
  { label: i18n.global.t('builder.layers.menu.moveInside'), key: 'move-inside' },
  { label: i18n.global.t('builder.layers.menu.moveOutside'), key: 'move-outside' },
  { label: i18n.global.t('builder.layers.menu.duplicate'), key: 'duplicate' },
  { label: i18n.global.t('builder.layers.menu.remove'), key: 'remove' },
])

const visibleTree = computed(() =>
  buildVisibleLayerEntries(props.page.root, collapsed.value),
)
const visibleEntries = computed<VisibleLayerEntry[]>(
  () => visibleTree.value.entries,
)

const parentIds = computed(() => {
  const result = new Map<string, string>()
  for (const entry of visibleEntries.value) {
    if (entry.parentId !== undefined) result.set(entry.node.id, entry.parentId)
  }
  return result
})

watch(
  [visibleEntries, () => props.selectedNodeId, () => props.page.root.id],
  ([entries, selectedNodeId, rootId]) => {
    const visibleIds = new Set(entries.map((entry) => entry.node.id))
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
    !visibleEntries.value.some((entry) => entry.node.id === focusedNodeId.value)
  ) {
    focusedNodeId.value = nodeId
    void nextTick(() => focusNode(nodeId))
  }
}

function focusNode(nodeId: string): void {
  if (!visibleEntries.value.some((entry) => entry.node.id === nodeId)) return
  const target = [...(treeRoot.value?.querySelectorAll<HTMLElement>('[data-layer-node-id]') ?? [])].find(
    (element) => element.dataset.layerNodeId === nodeId,
  )
  if (target === undefined) return
  focusedNodeId.value = nodeId
  target.focus()
}

function handleKeydown(event: KeyboardEvent, entry: VisibleLayerEntry): void {
  const node = entry.node
  if (
    activeMenuNodeId.value === node.id &&
    ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape'].includes(
      event.key,
    )
  ) {
    // NDropdown owns these keys while its manual popup is open.
    return
  }
  const index = visibleEntries.value.findIndex(
    (candidate) => candidate.node.id === node.id,
  )
  const firstChild = firstLayerChild(node)
  const hasChildren = firstChild !== undefined
  let target: string | undefined
  switch (event.key) {
    case 'ArrowDown':
      target = visibleEntries.value[index + 1]?.node.id
      break
    case 'ArrowUp':
      target = visibleEntries.value[index - 1]?.node.id
      break
    case 'Home':
      target = visibleEntries.value[0]?.node.id
      break
    case 'End':
      target = visibleEntries.value.at(-1)?.node.id
      break
    case 'ArrowRight':
      if (hasChildren && collapsed.value.has(node.id)) {
        setCollapsed(node.id, false)
      } else {
        target = firstChild?.id
      }
      break
    case 'ArrowLeft':
      if (hasChildren && !collapsed.value.has(node.id)) {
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

function selectNode(nodeId: string): void {
  focusedNodeId.value = nodeId
  emit('select', nodeId)
}

function handleCollapseClick(event: MouseEvent, entry: VisibleLayerEntry): void {
  event.stopPropagation()
  setCollapsed(entry.node.id, entry.expanded)
}

function handleMenuClick(event: MouseEvent, nodeId: string): void {
  event.stopPropagation()
  activeMenuNodeId.value = activeMenuNodeId.value === nodeId ? null : nodeId
}

async function handleMenuSelect(nodeId: string, key: string | number): Promise<void> {
  const action = String(key)
  const before = visibleEntries.value.find((entry) => entry.node.id === nodeId)
  activeMenuNodeId.value = null
  emit('action', nodeId, action)
  await nextTick()
  const after = visibleEntries.value.find((entry) => entry.node.id === nodeId)
  if (
    action.startsWith('move-') &&
    before !== undefined &&
    after !== undefined &&
    (before.parentId !== after.parentId || before.positionInSet !== after.positionInSet)
  ) {
    const parent = after.parentId === undefined
      ? undefined
      : visibleEntries.value.find((entry) => entry.node.id === after.parentId)
    moveAnnouncement.value = i18n.global.t('builder.drag.moved', {
      label: labelOf(after.node),
      parent: parent === undefined ? props.page.title : labelOf(parent.node),
      position: after.positionInSet,
    })
  }
  focusNode(nodeId)
}

function closeMenu(): void {
  activeMenuNodeId.value = null
}

function handleMenuShow(show: boolean): void {
  if (!show) closeMenu()
}

function stopInternalKeydown(event: KeyboardEvent): void {
  event.stopPropagation()
}
</script>

<template>
  <nav class="builder-layers" :aria-label="i18n.global.t('builder.layers.title')">
    <p class="builder-layers__title">{{ i18n.global.t('builder.layers.title') }}</p>
    <ul
      ref="treeRoot"
      class="builder-layers__tree"
      role="tree"
      :aria-label="i18n.global.t('builder.layers.tree')"
    >
      <li
        v-for="entry in visibleEntries"
        :key="entry.node.id"
        class="builder-layers__item"
        role="treeitem"
        :tabindex="focusedNodeId === entry.node.id ? 0 : -1"
        :aria-level="entry.level"
        :aria-posinset="entry.positionInSet"
        :aria-setsize="entry.setSize"
        :aria-selected="selectedNodeId === entry.node.id ? 'true' : 'false'"
        :aria-expanded="entry.hasChildren ? entry.expanded : undefined"
        aria-keyshortcuts="Shift+F10"
        :data-layer-node-id="entry.node.id"
        @click="selectNode(entry.node.id)"
        @focus="focusedNodeId = entry.node.id"
        @keydown="handleKeydown($event, entry)"
      >
        <div
          class="builder-layers__row"
          :style="{
            '--builder-layer-indent': Math.min(
              entry.level - 1,
              BUILDER_LAYER_MAX_INDENT,
            ),
          }"
        >
          <NButton
            v-if="entry.hasChildren"
            quaternary
            size="tiny"
            :tabindex="-1"
            :aria-label="`${entry.expanded ? '折叠' : '展开'} ${labelOf(entry.node)}`"
            @click="handleCollapseClick($event, entry)"
            @keydown="stopInternalKeydown"
          >
            {{ entry.expanded ? '⌄' : '›' }}
          </NButton>
          <span v-else class="builder-layers__leaf-space" aria-hidden="true" />
          <span class="builder-layers__label" :title="entry.node.componentType">
            {{ labelOf(entry.node) }}
          </span>
          <NDropdown
            trigger="manual"
            :show="activeMenuNodeId === entry.node.id"
            :options="menuOptions"
            @clickoutside="closeMenu"
            @update:show="handleMenuShow"
            @select="handleMenuSelect(entry.node.id, $event)"
          >
            <NButton
              quaternary
              size="tiny"
              :tabindex="-1"
              :aria-label="i18n.global.t('builder.layers.menu.open', { label: labelOf(entry.node) })"
              aria-haspopup="menu"
              @click="handleMenuClick($event, entry.node.id)"
              @keydown="stopInternalKeydown"
            >
              •••
            </NButton>
          </NDropdown>
        </div>
      </li>
    </ul>
    <p
      class="builder-visually-hidden"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-builder-move-announcement
    >
      {{ moveAnnouncement }}
    </p>
    <p
      v-if="visibleTree.hasMore"
      class="builder-layers__truncated"
      data-layer-truncated
      role="status"
    >
      图层较多，仅显示前 {{ BUILDER_LAYER_RENDER_LIMIT }} 项。请折叠暂不需要的分支以缩小范围。
    </p>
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

.builder-layers__tree {
  margin: 0;
  padding: 0;
  list-style: none;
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
  padding: 0.125rem 0.25rem 0.125rem
    calc(var(--builder-layer-indent) * 1rem + 0.25rem);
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

.builder-layers__truncated {
  margin: 0.5rem 0 0;
  color: var(--builder-panel-muted, #596579);
  font-size: 0.75rem;
  line-height: 1.5;
}
</style>
