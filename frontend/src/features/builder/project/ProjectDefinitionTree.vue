<script setup lang="ts">
import { computed, ref, toRaw, watch } from 'vue'
import { NButton, NSelect } from 'naive-ui'
import { isManagementComponent } from '../core/managementPage'
import { cloneBuilderValue } from '../core/commands'
import type { BuilderNode, ProjectComponentField } from '../core/types'
import { createComponentNode } from '../canvas/createComponentNode'
import type { TemplatePackage } from '../packages/types'
import { nodeTitle, projectT, structureEntries, subtree, typeTitle, type StructureEntry } from './authoring'

const props = defineProps<{
  root: BuilderNode
  selectedId: string
  templatePackage: TemplatePackage
  usedFields: ProjectComponentField[]
  prepareChange: () => boolean
}>()
const emit = defineEmits<{ select: [id: string]; change: [root: BuilderNode, selectedId: string] }>()
const entries = computed(() => [...structureEntries(props.root)])
const selected = computed(() => entries.value.find(entry => entry.node.id === props.selectedId) ?? entries.value[0]!)
const registry = computed(() => toRaw(props.templatePackage.components))
const selectedSlots = computed(() => {
  const node = selected.value.node
  if (node.editor.locked || entries.value.length >= 128) return []
  return Object.entries(registry.value.get(node.componentType, node.componentVersion)?.slots ?? {})
    .filter(([slot, rule]) => node.children[slot] && (rule.max === undefined || node.children[slot]!.length < rule.max))
    .map(([slot, rule]) => ({ slot, types: rule.accepts.filter(type =>
      type !== 'project.instance' && !isManagementComponent(type) && props.templatePackage.editorComponents.has(type) && registry.value.canPlace(type, node.componentType, slot)) }))
    .filter(item => item.types.length)
})
const slotName = ref('')
const childType = ref('')
const activeSlot = computed(() => selectedSlots.value.find(item => item.slot === slotName.value) ?? selectedSlots.value[0])
const childOptions = computed(() => (activeSlot.value?.types ?? []).map(type => ({ value: type, label: typeTitle(type, props.templatePackage) })))
watch(childOptions, options => {
  if (!options.some(option => option.value === childType.value)) childType.value = options[0]?.value ?? ''
}, { immediate: true })

function siblings(entry: StructureEntry) { return entry.parent?.children[entry.slot] ?? [] }
function movable(entry: StructureEntry) {
  return !!entry.parent && !entry.parent.editor.locked && !entry.node.editor.locked && siblings(entry).length > 1
}
function clonedEntry(id: string) {
  const root = cloneBuilderValue(props.root)
  return { root, entry: [...structureEntries(root)].find(item => item.node.id === id)! }
}
function add() {
  const slot = activeSlot.value
  const descriptor = props.templatePackage.editorComponents.get(childType.value)
  if (!descriptor || !slot?.types.includes(descriptor.type) || !props.prepareChange()) return
  const { root, entry } = clonedEntry(selected.value.node.id)
  const node = createComponentNode(descriptor, 'bnode_' + crypto.randomUUID())
  entry.node.children[slot.slot]!.push(node)
  emit('change', root, node.id)
}
function move(entry: StructureEntry, targetIndex: number) {
  if (!movable(entry) || targetIndex < 0 || targetIndex >= siblings(entry).length || targetIndex === entry.index || !props.prepareChange()) return
  const copy = clonedEntry(entry.node.id)
  const target = siblings(copy.entry)
  target.splice(targetIndex, 0, target.splice(entry.index, 1)[0]!)
  emit('change', copy.root, entry.node.id)
}
const removeReason = computed(() => {
  const { parent, node, slot } = selected.value
  if (!parent) return projectT('keepRoot')
  const descendants = [...subtree(node)]
  if (parent.editor.locked || descendants.some(item => item.editor.locked)) return projectT('locked')
  const rule = registry.value.get(parent.componentType, parent.componentVersion)?.slots[slot]
  if (!rule || siblings(selected.value).length <= rule.min) return projectT('minimum', { count: rule?.min ?? 1 })
  const ids = new Set(descendants.map(item => item.id))
  const protectedFields = props.usedFields.filter(field => ids.has(field.nodeId)).map(field => field.label)
  return protectedFields.length ? projectT('restoreFirst', { fields: protectedFields.join(' · ') }) : ''
})
function remove() {
  if (removeReason.value || !props.prepareChange()) return
  const copy = clonedEntry(selected.value.node.id)
  siblings(copy.entry).splice(copy.entry.index, 1)
  emit('change', copy.root, copy.entry.parent!.id)
}

const dragging = ref('')
const hover = ref<{ id: string; after: boolean }>()
function dragStart(event: DragEvent, entry: StructureEntry) {
  if (!movable(entry)) return
  dragging.value = entry.node.id
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', entry.node.id)
  }
}
function dragEnd() { dragging.value = ''; hover.value = undefined }
function dropPosition(event: DragEvent, target: StructureEntry) {
  const source = entries.value.find(item => item.node.id === dragging.value)
  if (!source || !movable(source) || source.node.id === target.node.id || source.parent?.id !== target.parent?.id || source.slot !== target.slot) return
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const after = event.clientY >= rect.top + rect.height / 2
  return { source, after, index: target.index + Number(after) - Number(source.index < target.index) }
}
function over(event: DragEvent, target: StructureEntry) {
  const position = dropPosition(event, target)
  if (!position) { hover.value = undefined; return }
  event.preventDefault()
  hover.value = { id: target.node.id, after: position.after }
}
function drop(event: DragEvent, target: StructureEntry) {
  const position = dropPosition(event, target)
  dragEnd()
  if (!position) return
  event.preventDefault()
  move(position.source, position.index)
}
</script>

<template>
  <fieldset data-project-structure class="project-tree">
    <legend class="project-form__legend">{{ projectT('structure') }}</legend>
    <ul class="project-tree__list" :aria-label="projectT('structure')">
      <li v-for="entry in entries" :key="entry.node.id" class="project-tree__row" :data-project-drop="entry.node.id"
        :data-edge="hover?.id === entry.node.id ? (hover.after ? 'after' : 'before') : undefined"
        :style="{ '--tree-indent': Math.min(entry.depth, 7) }" @dragover.stop="over($event, entry)" @drop.stop="drop($event, entry)">
        <span v-if="movable(entry)" class="project-tree__grip" draggable="true" aria-hidden="true"
          :title="projectT('drag')" :data-project-drag="entry.node.id" @dragstart.stop="dragStart($event, entry)" @dragend.stop="dragEnd">⠿</span>
        <NButton class="project-tree__node" :data-project-structure-node="entry.node.id" text size="small" :aria-pressed="selectedId === entry.node.id"
          @click="emit('select', entry.node.id)">{{ nodeTitle(entry.node, templatePackage) }}</NButton>
      </li>
    </ul>
    <div v-if="activeSlot" class="project-tree__insert">
      <NSelect v-if="selectedSlots.length > 1" size="small" :value="activeSlot.slot" :aria-label="projectT('slot')"
        :options="selectedSlots.map(({slot}) => ({ label: slot, value: slot }))" @update:value="slotName = $event" />
      <NSelect v-model:value="childType" data-project-add-type size="small" :aria-label="projectT('childType')" :options="childOptions" />
      <NButton data-project-add size="small" secondary @click="add">{{ projectT('addChild') }}</NButton>
    </div>
    <div v-if="selected.parent" class="project-form__actions">
      <NButton data-project-move-up size="tiny" :disabled="!movable(selected) || selected.index === 0" @click="move(selected, selected.index - 1)">{{ projectT('up') }}</NButton>
      <NButton data-project-move-down size="tiny" :disabled="!movable(selected) || selected.index === siblings(selected).length - 1" @click="move(selected, selected.index + 1)">{{ projectT('down') }}</NButton>
      <NButton data-project-remove size="tiny" :disabled="!!removeReason" @click="remove">{{ projectT('remove') }}</NButton>
    </div>
    <p v-if="selected.parent && removeReason" class="project-form__help">{{ removeReason }}</p>
  </fieldset>
</template>

<style scoped src="./projectForm.css"></style>
<style scoped>
.project-tree { display: grid; gap: .5rem; min-width: 0; margin: 0; padding: .5rem; border: 1px solid var(--builder-muted-border, #c6ccd5); border-radius: .4rem; }
.project-tree__list { overflow: auto; max-height: 14rem; padding: 0; margin: 0; list-style: none; }
.project-tree__row { display: flex; align-items: center; gap: .25rem; min-height: 1.8rem; padding-inline-start: calc(.45rem * var(--tree-indent)); border-block: 2px solid transparent; }
.project-tree__row[data-edge='before'] { border-top-color: var(--builder-selection, #215f49); }
.project-tree__row[data-edge='after'] { border-bottom-color: var(--builder-selection, #215f49); }
.project-tree__grip { display: grid; place-items: center; flex: 0 0 1.35rem; height: 1.6rem; color: var(--builder-muted-text); cursor: grab; user-select: none; }
.project-tree__node { min-width: 0; padding: .18rem .3rem; border-radius: .2rem; text-align: start; white-space: normal; }
.project-tree__node[aria-pressed='true'] { background: var(--builder-selection, #215f49); color: #fff; }
.project-tree__insert { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem; }
</style>
