<script setup lang="ts">
import { computed, h, ref, useId, watch, type ObjectDirective } from 'vue'
import { NButton, NInput, NInputNumber, NModal, NSelect, NText, type SelectInst, type SelectProps } from 'naive-ui'
import { IconDelete, IconEdit, IconPalette, IconPlus, IconUndo } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import InspectorColor from './InspectorColor.vue'
import { nodeStyle } from './canvasStyle'
import { ranges, replaceField, shadowOptions } from './inspector'
import { variantFields, type DesignDoc, type DesignNode, type NodePatch } from './model'
import { reusableCatalog } from './reusableCatalog'
import {
  variantLabels,
  variantLimit,
  variantNameError,
  variantNameLimit,
  variantStyleError,
  type VariantStyle,
} from './variant'

const props = defineProps<{ node: DesignNode; doc: DesignDoc; locked: boolean }>()
const emit = defineEmits<{ patch: [patch: NodePatch] }>()
const id = useId()
const panel = ref<HTMLElement>()
const picker = ref<SelectInst>()
const instance = computed(() => props.node.kind === 'instance')
const catalog = computed(() => reusableCatalog(props.doc))
const source = computed(() => {
  if (instance.value) return catalog.value.sources.get(props.node.sourceId ?? '')?.node
  return props.node.reusable ? props.node : undefined
})
const readOnly = computed(() => props.locked || !!props.node.locked || !source.value)
const items = computed(() => source.value?.variants ?? [])
const full = computed(() => items.value.length >= variantLimit)
const options = computed(() => {
  const follow = '跟随源组件'
  const choices = items.value.map(({ id, name }) => ({
    value: id,
    label: instance.value && name === follow ? '变体：' + name : name,
  }))
  if (instance.value) choices.unshift({ value: '', label: follow })
  return choices
})

// 查看源的色样是面板状态；只有实例的选择写回文档。
const selectedId = ref('')
const selected = computed(() => {
  const key = instance.value ? props.node.variantId : selectedId.value
  return items.value.find((item) => item.id === key) ?? (instance.value ? undefined : items.value[0])
})
const missing = computed(() => instance.value && !!props.node.variantId && !selected.value)
const choice = computed(() => (missing.value ? null : (selected.value?.id ?? '')))
const pickerLabel = computed(() => (instance.value ? '选择实例变体' : '选择源组件变体'))
const pickerOpen = ref(false)
const shadowOpen = ref(false)
// NSelect 将 aria-label 透传到外层。和检查器滑块一样，按语义定位真正接收键盘事件的元素。
function labelSelect(root: HTMLElement, { value }: { value: boolean }) {
  const target = root.querySelector<HTMLElement>('[tabindex="0"]')
  if (!target) return
  target.setAttribute('role', 'button')
  target.setAttribute('aria-haspopup', 'listbox')
  target.setAttribute('aria-expanded', String(value))
  target.setAttribute('aria-label', root.getAttribute('aria-label') + '：' + target.textContent)
}
const vSelectLabel: ObjectDirective<HTMLElement, boolean> = { mounted: labelSelect, updated: labelSelect }
function renderName(option: { label: string }) {
  return h('span', { class: 'variant-option' }, option.label)
}
const optionProps: SelectProps['nodeProps'] = (option) => ({
  role: 'option',
  'aria-selected': choice.value === option.value,
  style: { height: 'auto', paddingBlock: '6px' },
})
const references = computed(() => {
  if (instance.value || !selected.value) return 0
  const linked = catalog.value.instances.get(props.node.id) ?? []
  return linked.filter(({ node }) => node.variantId === selected.value?.id).length
})
const blocked = computed(() => (references.value ? '已被 ' + references.value + ' 个实例引用，不能删除。' : ''))
function choose(value: string) {
  if (open.value || !options.value.some((item) => item.value === value)) return
  if (!instance.value) selectedId.value = value
  else if (!readOnly.value && value !== (props.node.variantId ?? '')) emit('patch', { variantId: value })
}

// 色样只展示源桌面外观和变体，避免源上的定位、布局、极大字号影响属性栏。
function sample(style: VariantStyle = {}, compact = false) {
  const root = source.value
  if (!root) return
  const merged = { ...root.style, ...style }
  const { color, backgroundColor, borderColor, borderWidth, borderStyle, borderRadius, boxShadow, opacity } =
    nodeStyle(root, merged)
  return {
    color,
    backgroundColor,
    borderColor,
    borderStyle,
    borderWidth: compact ? Math.min(merged.borderWidth ?? 0, 4) + 'px' : borderWidth,
    borderRadius,
    boxShadow,
    opacity,
    fontSize: Math.min(merged.fontSize ?? 16, compact ? 16 : 28) + 'px',
  }
}

const titles = { create: '新建变体', edit: '编辑变体', remove: '删除变体' }
const open = ref(false)
const action = ref<keyof typeof titles>('create')
const name = ref('')
const style = ref<VariantStyle>({})
const failure = ref('')
const nameError = computed(() =>
  variantNameError(name.value, items.value, action.value === 'edit' ? selected.value?.id : undefined),
)
const styleError = computed(() => variantStyleError(style.value))
const canConfirm = computed(() => {
  if (!open.value || instance.value || readOnly.value) return false
  const current = selected.value
  if (action.value === 'remove') return !!current && !references.value
  if (nameError.value || styleError.value) return false
  if (action.value === 'create') return !full.value
  if (!current) return false
  return (
    current.name !== name.value.trim() ||
    variantFields.some((field) => current.style[field] !== style.value[field])
  )
})

watch(
  () => props.node.id,
  () => (selectedId.value = ''),
)
// 切换选区、锁定或撤销替换变体列表后，旧草稿不能再作用于当前节点。
watch([() => props.node.id, instance, readOnly, () => props.node.variants], () => (open.value = false))

function begin(mode: keyof typeof titles) {
  if (instance.value || readOnly.value || open.value) return
  if (mode === 'create' ? full.value : !selected.value) return
  if (mode === 'remove' && references.value) return
  action.value = mode
  const current = mode === 'create' ? undefined : selected.value
  name.value = current?.name ?? ''
  style.value = { ...current?.style }
  failure.value = ''
  open.value = true
}

function submitName(event: KeyboardEvent) {
  if (event.isComposing) return
  // 弹窗关闭时焦点会回到入口，不能让同一次 Enter 再触发按钮点击。
  event.preventDefault()
  if (!event.repeat) confirm()
}

function confirm() {
  if (!canConfirm.value) return
  const next = items.value.slice()
  const current = selected.value
  if (action.value === 'create') {
    let key: string
    try {
      key = crypto.randomUUID()
    } catch {
      failure.value = '无法生成变体标识，请在安全连接中重试。'
      return
    }
    selectedId.value = key
    next.push({ id: key, name: name.value.trim(), style: { ...style.value } })
  } else {
    if (!current) return
    const index = next.indexOf(current)
    if (action.value === 'remove') next.splice(index, 1)
    else next[index] = { id: current.id, name: name.value.trim(), style: { ...style.value } }
  }
  open.value = false
  emit('patch', { variants: next })
}

function resetField(field: (typeof variantFields)[number]) {
  document.getElementById(id + '-row-' + field)?.focus()
  delete style.value[field]
}
function restoreFocus() {
  // 删除最后一项或新增至上限后，原来的操作按钮不再接收焦点。
  if (document.activeElement !== document.body || readOnly.value || instance.value) return
  if (picker.value) picker.value.focus()
  else panel.value?.querySelector<HTMLElement>('.variant-create')?.focus()
}
</script>

<template>
  <section v-if="instance || source" ref="panel" class="variant-panel" aria-label="外观变体">
    <div class="variant-heading">
      <h3 class="variant-title"><IconPalette class="variant-icon" aria-hidden="true" />外观变体</h3>
      <template v-if="!instance">
        <span class="variant-count">{{ items.length }} / {{ variantLimit }}</span>
        <NButton
          class="variant-create"
          size="small"
          secondary
          type="primary"
          aria-label="新建变体"
          aria-haspopup="dialog"
          :disabled="readOnly || full"
          @click="begin('create')"
        >
          <template #icon><IconPlus aria-hidden="true" /></template>新建
        </NButton>
      </template>
    </div>
    <span v-if="!source" class="variant-note" role="status">未找到源组件</span>
    <div v-else-if="items.length || instance" class="variant-picker">
      <div class="variant-chip" aria-hidden="true">
        <span class="variant-sample" :style="sample(selected?.style, true)">A</span>
      </div>
      <NSelect
        ref="picker"
        :key="node.id"
        v-select-label="pickerOpen"
        class="variant-select"
        size="small"
        :aria-label="pickerLabel"
        :value="choice"
        :options="options"
        :consistent-menu-width="false"
        :menu-props="{
          class: 'variant-menu',
          role: 'listbox',
          'aria-label': pickerLabel,
          style: { maxWidth: 'min(360px, 92vw)' },
        }"
        :render-label="renderName"
        :node-props="optionProps"
        :disabled="instance && (readOnly || (!items.length && !missing))"
        placeholder="变体已失效"
        @update:show="pickerOpen = $event"
        @update:value="choose"
      />
      <div v-if="!instance" class="variant-tools">
        <Tool label="编辑变体" aria-haspopup="dialog" :disabled="readOnly" @click="begin('edit')">
          <IconEdit aria-hidden="true" />
        </Tool>
        <Tool
          label="删除变体"
          aria-haspopup="dialog"
          :aria-describedby="blocked ? id + '-blocked' : undefined"
          :disabled="readOnly || !!blocked"
          @click="begin('remove')"
        >
          <IconDelete aria-hidden="true" />
        </Tool>
      </div>
    </div>
    <span v-if="blocked" :id="id + '-blocked'" class="variant-note" role="status">{{ blocked }}</span>
    <span v-else-if="missing && source" class="variant-note" role="status">原变体已失效，请重新选择。</span>
    <span v-else-if="instance && source && !items.length" class="variant-note">源组件暂无变体</span>

    <NModal
      v-model:show="open"
      preset="card"
      class="variant-modal"
      style="width: min(420px, 94%)"
      size="small"
      :title="titles[action]"
      :aria-label="titles[action]"
      :closable="false"
      @after-leave="restoreFocus"
      @keydown.delete.stop
    >
      <div v-if="action === 'remove'" class="variant-warning" role="alert">
        {{ blocked || '确认删除变体「' + name + '」？' }}
      </div>
      <div v-else class="variant-editor">
        <div class="variant-heading">
          <label :for="id + '-name'">变体名称</label>
          <span :id="id + '-count'" class="variant-count">
            {{ [...name.trim()].length }} / {{ variantNameLimit }}
          </span>
        </div>
        <NInput
          v-model:value="name"
          placeholder="输入变体名称"
          :status="name && nameError ? 'error' : undefined"
          :input-props="{
            id: id + '-name',
            'aria-label': '变体名称',
            'aria-required': true,
            'aria-invalid': !!(name && nameError),
            'aria-describedby': name && nameError ? id + '-error' : id + '-count',
            autocomplete: 'off',
          }"
          @keydown.enter="submitName"
        />
        <NText v-if="name && nameError" :id="id + '-error'" type="error" role="alert">{{ nameError }}</NText>
        <div class="variant-preview" aria-label="变体色样" role="img">
          <span class="variant-sample" :style="sample(style)">示例 Aa</span>
        </div>
        <div
          v-for="field in variantFields"
          :id="id + '-row-' + field"
          :key="field"
          class="variant-row"
          tabindex="-1"
          role="group"
          :aria-label="variantLabels[field]"
        >
          <span class="variant-label" :class="{ 'variant-active': style[field] !== undefined }">
            {{ variantLabels[field] }}
          </span>
          <InspectorColor
            v-if="field === 'background' || field === 'color' || field === 'borderColor'"
            :label="'变体' + variantLabels[field]"
            :value="style[field]"
            placeholder="跟随源"
            @change="style[field] = $event"
          />
          <NSelect
            v-else-if="field === 'shadow'"
            v-select-label="shadowOpen"
            size="small"
            :aria-label="'变体' + variantLabels[field]"
            :options="shadowOptions"
            :menu-props="{ role: 'listbox', 'aria-label': '变体阴影' }"
            :node-props="(option) => ({ role: 'option', 'aria-selected': option.value === style.shadow })"
            :value="style.shadow ?? null"
            placeholder="跟随源"
            @update:show="shadowOpen = $event"
            @update:value="style.shadow = $event"
          />
          <NInputNumber
            v-else
            size="small"
            placeholder="跟随源"
            :input-props="{
              'aria-label': '变体' + variantLabels[field],
              inputmode: field === 'borderWidth' ? 'numeric' : 'decimal',
            }"
            :min="ranges[field].min"
            :max="ranges[field].max"
            :step="ranges[field].step"
            :show-button="false"
            :value="style[field] ?? null"
            @update:value="style = replaceField(style, field, $event ?? undefined)"
          >
            <template #suffix
              ><span class="variant-unit">{{ ranges[field].unit }}</span></template
            >
          </NInputNumber>
          <Tool
            :label="'重置变体' + variantLabels[field]"
            :disabled="style[field] === undefined"
            @click="resetField(field)"
          >
            <IconUndo aria-hidden="true" />
          </Tool>
        </div>
      </div>
      <template #footer>
        <div class="variant-actions">
          <NText v-if="failure" class="variant-feedback" type="error" role="alert">{{ failure }}</NText>
          <span v-else-if="action !== 'remove'" class="variant-feedback variant-note" role="status">
            {{ styleError || '已设置 ' + Object.keys(style).length + ' 项外观' }}
          </span>
          <NButton @click="open = false">取消</NButton>
          <NButton :type="action === 'remove' ? 'error' : 'primary'" :disabled="!canConfirm" @click="confirm">
            {{ action === 'remove' ? '确认删除' : '应用变体' }}
          </NButton>
        </div>
      </template>
    </NModal>
  </section>
</template>

<style scoped>
.variant-panel,
.variant-editor {
  container-type: inline-size;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  color: var(--body);
  font-size: 13px;
}
.variant-panel {
  padding: 12px 14px;
  border-bottom: 1px solid var(--line);
}
.variant-heading,
.variant-title,
.variant-picker,
.variant-tools,
.variant-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.variant-heading,
.variant-picker,
.variant-actions {
  flex-wrap: wrap;
}
.variant-title {
  font-size: 14px;
}
.variant-icon {
  width: 16px;
  height: 16px;
  flex: none;
  color: var(--accent);
}
.variant-count,
.variant-note,
.variant-unit {
  color: var(--muted);
}
.variant-count {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  margin-right: auto;
}
.variant-editor .variant-count {
  margin-inline: auto 0;
}
.variant-picker {
  gap: 6px;
}
.variant-select {
  flex: 1 1 118px;
  min-width: 0;
}
:global(.variant-menu .variant-option) {
  display: block;
  overflow-wrap: anywhere;
  white-space: normal;
}
.variant-tools {
  gap: 0;
  margin-left: auto;
}
.variant-actions {
  justify-content: flex-end;
}
.variant-feedback {
  flex: 1 1 6em;
  font-size: 12px;
}
.variant-editor {
  max-height: max(144px, calc(100dvh - 156px));
  overflow-y: auto;
  padding: 4px;
}
.variant-warning,
.variant-note {
  overflow-wrap: anywhere;
}
.variant-row {
  display: grid;
  grid-template-columns: 5em minmax(0, 1fr) 36px;
  align-items: center;
  gap: 8px;
}
.variant-active {
  color: var(--accent);
  font-weight: 600;
}
.variant-chip,
.variant-preview {
  display: grid;
  place-items: center;
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: 6px;
  overflow: hidden;
  background: var(--subtle);
}
.variant-chip {
  width: 44px;
  height: 36px;
  flex: none;
}
.variant-preview {
  height: 86px;
  margin-block: 4px;
}
.variant-sample {
  display: grid;
  place-items: center;
  line-height: 1.2;
  width: min(80%, 200px);
  height: 64px;
  border: 0 solid;
  overflow: hidden;
  white-space: nowrap;
}
.variant-chip .variant-sample {
  width: 36px;
  height: 28px;
}
@container (max-width: 252px) {
  .variant-row {
    grid-template-columns: minmax(0, 1fr) 36px;
    gap: 4px 8px;
  }
  .variant-label {
    grid-column: 1 / -1;
  }
}
</style>
