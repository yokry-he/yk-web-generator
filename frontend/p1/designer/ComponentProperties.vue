<script setup lang="ts">
import { computed, inject, nextTick, ref, watch } from 'vue'
import { NButton, NCheckbox, NInput, NPopconfirm, NSelect, NSwitch, type InputInst } from 'naive-ui'
import { IconDelete, IconEdit, IconLocation, IconPlus, IconPushpin, IconUndo } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import ComponentPropertyBatch from './ComponentPropertyBatch.vue'
import ComponentExposure from './ComponentExposure.vue'
import ComponentSlotBatch from './ComponentSlotBatch.vue'
import type { ComponentProp, DesignNode, NodePatch, PropValue } from './model'
import { canOverrideText } from './instances'
import { pinnableValue, slotValue } from './instanceSlots'
import { componentTitle } from './reusableCatalog'
import { systemEditorKey } from './systemEditor'

const props = defineProps<{
  source: DesignNode
  node: DesignNode
  instances: { node: DesignNode }[]
  locked: boolean
  owner?: string
  stage?: (patch: NodePatch) => void
}>()
const emit = defineEmits<{ locate: [id: string] }>()
const editor = inject(systemEditorKey, null)
const readOnly = computed(() => props.locked || !!props.node.locked || !!editor?.locked.value)
const instance = computed(() => props.node.kind === 'instance')
const fields = computed(() => props.source.componentProps ?? [])
const targets = computed(() => {
  const layers = new Map<string, DesignNode>()
  function visit(node: DesignNode) {
    if (canOverrideText(node) || (node.kind === 'section' && node !== props.source)) layers.set(node.id, node)
    node.children.forEach(visit)
  }
  visit(props.source)
  return layers
})
const available = computed(() => {
  const used = new Set(fields.value.map((prop) => prop.targetId))
  return Array.from(targets.value.values()).filter((node) => !used.has(node.id))
})
const options = computed(() => available.value.map((node, i) => ({
  value: node.id,
  label: (i + 1) + ' · ' + (node.kind === 'section' ? '显隐' : '文本') + ' · ' + componentTitle(node),
})))
const batch = ref(false)
const draft = ref<{ id?: string; targetId: string; name: string }>()
const remaining = computed(() => 16 - fields.value.length)
const cannotAdd = computed(() => readOnly.value || !!draft.value || !available.value.length || remaining.value <= 0)
const legacyCounts = computed(() => {
  const counts = new Map<string, number>()
  function add(id: string) {
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  for (const { node } of props.instances) {
    if (node.customText) add(props.source.id)
    node.textOverrides?.forEach((item) => add(item.id))
  }
  return counts
})
const usage = computed(() => {
  const counts = new Map<string, number>()
  for (const { node } of props.instances) {
    for (const { id } of node.propValues ?? []) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
})
const rows = computed(() => fields.value.map((field) => {
  const target = targets.value.get(field.targetId)
  // 新增命名属性不改变原有实例；第一次修改时才把该图层的旧覆盖迁到属性值。
  return {
    field, target, pin: instance.value ? pinnableValue(field, target) : undefined,
    uses: instance.value ? 0 : usage.value.get(field.id) ?? 0,
    oldUses: instance.value ? 0 : legacyCounts.value.get(field.targetId) ?? 0,
    ...slotValue(props.source, props.node, field),
  }
}))
const changedOnly = ref(false)
const editing = ref('')
const changed = computed(() => rows.value.filter((row) => row.value !== undefined))
// 清空再输入时仍保留当前编辑行，避免焦点随筛选结果一起消失。
const displayed = computed(() => changedOnly.value
  ? rows.value.filter((row) => row.value !== undefined || row.field.id === editing.value)
  : rows.value)
watch(() => changed.value.length, (size) => { if (!size) changedOnly.value = false })
const input = ref<InputInst>()
const count = (text: string) => Array.from(text).length
const error = computed(() => {
  const text = draft.value?.name.trim()
  if (!text || count(text) > 32) return '属性名需为 1 至 32 个字符'
  if (fields.value.some((p) => p.id !== draft.value?.id && p.name.trim() === text)) return '属性名已存在'
  return ''
})
watch(() => props.source.componentProps, () => { draft.value = undefined })
function edit(field?: ComponentProp) {
  draft.value = field ? { ...field } : { targetId: options.value[0]?.value, name: '' }
  nextTick(() => input.value?.focus())
}
function patch(changes: NodePatch, key?: string) {
  if (!editor || readOnly.value) return false
  if (props.stage) {
    props.stage(changes)
    return true
  }
  return editor.execute({ type: 'patch', id: props.node.id, patch: changes }, key)
}
function addFields(items: ComponentProp[]) {
  if (instance.value || cannotAdd.value || !items.length || items.length > remaining.value) return false
  return patch({ componentProps: [...fields.value, ...items] })
}
function exposeFields(componentProps: ComponentProp[]) {
  if (instance.value || draft.value || readOnly.value || batch.value) return false
  return patch({ componentProps })
}
function save() {
  if (!draft.value || instance.value || error.value) return
  const { id, targetId, name } = draft.value
  const target = targets.value.get(targetId)
  if (!target) return
  const field: ComponentProp = {
    id: id ?? crypto.randomUUID(),
    name: name.trim(),
    kind: target.kind === 'section' ? 'visible' : 'text',
    targetId,
  }
  const componentProps = id
    ? fields.value.map((item) => item.id === id ? field : item)
    : [...fields.value, field]
  if (patch({ componentProps })) draft.value = undefined
}
function update(field: ComponentProp, value?: PropValue['value'], typing = false) {
  if (!instance.value || readOnly.value || props.node.sourceId !== props.source.id || !fields.value.includes(field)) return
  const propValues = props.node.propValues?.slice() ?? []
  const index = propValues.findIndex((item) => item.id === field.id)
  if (typeof value === 'boolean' || value?.trim()) {
    propValues[index === -1 ? propValues.length : index] = { id: field.id, value }
  } else if (index !== -1) propValues.splice(index, 1)
  const changes: NodePatch = { propValues }
  if (field.targetId === props.source.id && props.node.customText) changes.customText = ''
  if (props.node.textOverrides?.some((item) => item.id === field.targetId))
    changes.textOverrides = props.node.textOverrides.filter((item) => item.id !== field.targetId)
  patch(changes, typing ? props.node.id + ':prop:' + field.id : undefined)
}
async function pinValue(field: ComponentProp, event: MouseEvent) {
  const row = rows.value.find(item => item.field.id === field.id)
  if (row?.pin === undefined || row.value !== undefined || readOnly.value) return
  const group = (event.currentTarget as HTMLElement).closest('.prop-fields')
  update(field, row.pin)
  await nextTick()
  group?.querySelector<HTMLElement>('.prop-reset')?.focus()
}
</script>

<template>
  <section v-if="editor && (fields.length || (!instance && targets.size))" class="prop-list" aria-label="组件属性">
    <div class="prop-row">
      <strong class="prop-name">组件属性</strong>
      <template v-if="!instance">
        <small>{{ fields.length }} / 16</small>
        <NButton text type="primary" size="small" aria-haspopup="dialog" :disabled="cannotAdd" @click="batch = true">
          批量添加
        </NButton>
        <Tool label="添加组件属性" :disabled="cannotAdd" @click="edit()">
          <IconPlus />
        </Tool>
      </template>
    </div>
    <ComponentExposure v-if="!instance && !stage" :source="source" :locked="readOnly || !!draft || batch"
      :apply="exposeFields" />
    <ComponentPropertyBatch
      v-if="batch && !instance" :source="source" :layers="available" :remaining="remaining"
      :legacy-counts="legacyCounts" :locked="readOnly" :apply="addFields" @close="batch = false"
    />
    <NCheckbox v-if="instance && fields.length > 1" v-model:checked="changedOnly" size="small" :disabled="!changed.length">
      仅看已覆盖属性（{{ changed.length }}）
    </NCheckbox>
    <ComponentSlotBatch v-if="stage && instance" :source="source" :instance="node" :locked="readOnly"
      :values="node.propValues ?? []" @change="patch($event)" />
    <div v-if="draft" class="prop-fields" @keydown.esc.stop="draft = undefined">
      <NSelect
        v-if="!draft.id"
        v-model:value="draft.targetId"
        aria-label="属性目标"
        :input-props="{ 'aria-label': '搜索属性目标' }"
        :options="options"
        size="small"
        filterable
      />
      <NInput
        ref="input" v-model:value="draft.name" size="small" placeholder="属性名"
        :input-props="{ 'aria-label': '组件属性名' }" :maxlength="32" :count-graphemes="count"
        @keydown.enter="!$event.isComposing && save()"
      />
      <small v-if="error" role="status">{{ error }}</small>
      <div class="prop-row">
        <NButton size="small" @click="draft = undefined">取消</NButton>
        <NButton size="small" type="primary" :disabled="readOnly || !!error" @click="save">应用属性</NButton>
      </div>
    </div>
    <div v-for="{ field, target, uses, oldUses, value, legacy, pin } in displayed" :key="field.id" class="prop-fields">
      <div class="prop-row">
        <span class="prop-name">{{ field.name }}</span>
        <template v-if="instance">
          <small class="prop-state">{{ legacy ? '旧文案' : value === undefined ? '跟随源' : value === pin ? '已固定' : '已覆盖' }}</small>
          <NSwitch
            v-if="field.kind === 'visible'"
            :aria-label="'显示：' + field.name"
            :value="typeof value === 'boolean' ? value : !target?.hidden"
            :disabled="readOnly"
            @update:value="update(field, $event)"
          />
          <NPopconfirm v-if="owner" :disabled="readOnly || value === undefined" positive-text="确认重置" negative-text="取消"
            @positive-click="update(field)">
            <template #trigger>
              <span class="prop-trigger">
                <Tool class="prop-reset" :label="'重置属性：' + field.name" :disabled="readOnly || value === undefined"><IconUndo /></Tool>
              </span>
            </template>
            {{ owner }}。重置「{{ field.name }}」？
          </NPopconfirm>
          <Tool v-else class="prop-reset" :label="'重置属性：' + field.name" :disabled="readOnly || value === undefined" @click="update(field)">
            <IconUndo />
          </Tool>
        </template>
        <template v-else>
          <Tool :label="'重命名属性：' + field.name" :disabled="readOnly || !!draft" @click="edit(field)">
            <IconEdit />
          </Tool>
          <NPopconfirm
            :disabled="readOnly || !!draft || !!uses"
            positive-text="删除" negative-text="取消"
            @positive-click="patch({ componentProps: fields.filter((item) => item.id !== field.id) })"
          >
            <template #trigger>
              <span class="prop-trigger">
                <Tool :label="'删除属性：' + field.name" :disabled="readOnly || !!draft || !!uses"><IconDelete /></Tool>
              </span>
            </template>
            删除该组件属性？
          </NPopconfirm>
        </template>
      </div>
      <div v-if="target" class="prop-row">
        <small v-if="!instance" class="prop-description">
          {{ field.kind === 'text' ? '文本' : '显隐' }} · {{ componentTitle(target) }} · {{ uses + oldUses }} 个实例覆盖
          <template v-if="oldUses">（含 {{ oldUses }} 个旧文案）</template>
        </small>
        <small v-else class="prop-description">
          源值：{{ field.kind === 'visible' ? (target.hidden ? '隐藏' : '显示') : target.text || '空文案' }}
        </small>
        <Tool v-if="pin !== undefined && value === undefined" :label="'固定当前源值：' + field.name"
          :disabled="readOnly" native-focus-behavior @click="pinValue(field, $event)"><IconPushpin /></Tool>
        <Tool v-if="!stage && target.id !== node.id" :label="'定位属性目标：' + field.name"
          @click="emit('locate', target.id)"><IconLocation /></Tool>
      </div>
      <NInput
        v-if="instance && field.kind === 'text'"
        type="textarea" size="small" :autosize="{ minRows: 1, maxRows: 4 }"
        :input-props="{ 'aria-label': '属性：' + field.name }"
        :value="typeof value === 'string' ? value : ''" :placeholder="target?.text || '跟随源组件'"
        :maxlength="500" :count-graphemes="count" :disabled="readOnly"
        @focus="editing = field.id" @blur="editing = ''"
        @update:value="update(field, $event, true)"
      />
    </div>
  </section>
</template>

<style scoped>
.prop-list,
.prop-fields {
  display: grid;
  gap: 6px;
  grid-template-columns: minmax(0, 1fr);
}
.prop-list {
  padding-top: 8px;
  border-top: 1px solid var(--line);
}
.prop-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.prop-name {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.prop-state {
  flex: none;
  color: var(--muted);
}
.prop-trigger {
  display: inline-flex;
  flex: none;
}
.prop-description {
  flex: 1;
  min-width: 0;
  color: var(--muted);
  overflow-wrap: anywhere;
}
</style>
