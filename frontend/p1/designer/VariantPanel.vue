<script setup lang="ts">
import { computed, defineAsyncComponent, h, inject, nextTick, ref, useId, watch, type ObjectDirective } from 'vue'
import { NButton, NInput, NInputNumber, NModal, NRadio, NRadioGroup, NSelect, NText, type SelectInst, type SelectProps } from 'naive-ui'
import { IconArrowDown, IconArrowUp, IconCopy, IconDelete, IconEdit, IconLayers, IconPalette, IconPlus, IconUndo } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import ComponentSync from './ComponentSync.vue'
import InspectorColor from './InspectorColor.vue'
import { nodeStyle } from './canvasStyle'
import { DesignSources, projectStyles } from './designSystem'
import { ranges, replaceField, shadowOptions } from './inspector'
import { variantFields, type DesignDoc, type DesignNode, type NodePatch } from './model'
import { reusableCatalog } from './reusableCatalog'
import { componentImpact } from './componentImpact'
import { systemEditorKey } from './systemEditor'
import { composeAppearance } from './variantComposition'
import {
  variantLabels,
  variantLimit,
  variantMasks,
  variantNameError,
  variantNameLimit,
  variantStyleError,
  variantValue,
  type VariantField,
  type VariantStyle,
} from './variant'

const InstanceStateEditor = defineAsyncComponent(() => import('./InstanceStateEditor.vue'))
const VariantSwitch = defineAsyncComponent(() => import('./VariantSwitch.vue'))
const VariantMatrix = defineAsyncComponent(() => import('./VariantMatrix.vue'))
const editor = inject(systemEditorKey, null)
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
const readOnly = computed(() => props.locked || !!props.node.locked || !source.value || !!editor?.locked.value)
const stateOpen = ref(false)
const switchOpen = ref(false)
const matrixOpen = ref(false)
const items = computed(() => source.value?.variants ?? [])
const canCompose = computed(() => instance.value && editor && source.value && (
  items.value.length || source.value.componentProps?.length || source.value.kind === 'button'
))
watch([() => props.doc, () => props.node, readOnly], () => {
  stateOpen.value = false
  switchOpen.value = false
  matrixOpen.value = false
})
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
const position = computed(() => items.value.findIndex(item => item.id === selected.value?.id))
async function move(delta: -1 | 1) {
  const index = position.value
  const dest = index + delta
  if (readOnly.value || instance.value || open.value || index < 0 || !items.value[dest]) return
  const variants = items.value.slice()
  selectedId.value = variants[index].id
  variants.splice(dest, 0, ...variants.splice(index, 1))
  emit('patch', { variants })
  await nextTick()
  if (!items.value[dest + delta]) picker.value?.focus()
}
function applySwitch(patch: NodePatch) {
  if (!switchOpen.value || readOnly.value || !instance.value) return
  emit('patch', patch)
}
function addCombinations(additions: NonNullable<DesignNode['variants']>) {
  if (!matrixOpen.value || readOnly.value || instance.value || !additions.length ||
      items.value.length + additions.length > variantLimit) return
  matrixOpen.value = false
  selectedId.value = additions[0].id
  emit('patch', { variants: [...items.value, ...additions] })
}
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
const masked = computed(() => instance.value && selected.value ? variantMasks(props.node, selected.value.style) : [])
function choose(value: string) {
  if (open.value || stateOpen.value || switchOpen.value || !options.value.some((item) => item.value === value)) return
  if (!instance.value) selectedId.value = value
  else if (!readOnly.value && value !== (props.node.variantId ?? '')) emit('patch', { variantId: value })
}

// 先解析源令牌再叠加变体，色样与画布遵循同一覆盖顺序。
const baseStyle = computed(() => {
  const node = source.value
  if (!node?.tokenRefs?.length) return node?.style
  return projectStyles([node], new DesignSources(props.doc.styleTokens).tokens)[0].style
})
function sample(style: VariantStyle = {}, compact = false) {
  const root = source.value
  if (!root) return
  const merged = { ...baseStyle.value, ...style }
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

const titles = { create: '新建变体', copy: '复制变体', combine: '组合变体', edit: '编辑变体', remove: '删除变体' }
const open = ref(false)
const action = ref<keyof typeof titles>('create')
const name = ref('')
const style = ref<VariantStyle>({})
const overlayId = ref('')
const overlays = computed(() => options.value.filter((item) => item.value !== selected.value?.id))
const impact = computed(() => action.value === 'edit' && selected.value
  ? componentImpact(props.doc, props.node.id, selected.value.id) : undefined)
const overlay = computed(() => items.value.find((item) => item.id === overlayId.value))
const extraIds = ref<string[]>([])
const extras = computed(() => overlays.value.filter(item => item.value !== overlayId.value))
const picks = ref<Partial<Record<VariantField, string>>>({})
const composition = computed(() => {
  const layers = [selected.value, overlay.value, ...extraIds.value.map(id => items.value.find(item => item.id === id))]
  return composeAppearance(layers.filter(item => item !== undefined), picks.value)
})
const overlayWins = computed(() => composition.value.conflicts
  .filter(row => row.winner === overlay.value).map(row => variantLabels[row.field]))
function combine(id: string, additional: string[] = []) {
  if (!selected.value || !overlays.value.some((item) => item.value === id)) return
  overlayId.value = id
  extraIds.value = additional
  picks.value = {}
  style.value = composition.value.style
}
function resolveConflict(field: VariantField, value: string) {
  picks.value[field] = value === 'base' ? selected.value?.id : value.slice(6)
  style.value = composition.value.style
}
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
  if (action.value === 'combine') return !full.value && overlays.value.some((item) => item.value === overlayId.value)
  if (action.value === 'create' || action.value === 'copy') return !full.value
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
  if ((mode === 'copy' || mode === 'combine') && full.value) return
  if (mode === 'combine' && !overlays.value.length) return
  if (mode === 'remove' && references.value) return
  action.value = mode
  const current = mode === 'create' ? undefined : selected.value
  name.value = current?.name ?? ''
  if ((mode === 'copy' || mode === 'combine') && current) {
    for (let i = 1; i <= variantLimit; i++) {
      const suffix = (mode === 'combine' ? ' 组合' : ' 副本') + (i === 1 ? '' : ' ' + i)
      name.value = [...current.name.trim()].slice(0, variantNameLimit - suffix.length).join('') + suffix
      if (!nameError.value) break
    }
  }
  style.value = { ...current?.style }
  if (mode === 'combine') combine(overlays.value[0].value)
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
  if (action.value === 'create' || action.value === 'copy' || action.value === 'combine') {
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
      <NButton
        v-if="canCompose" class="variant-compose" size="small" secondary type="primary"
        aria-haspopup="dialog" @click="stateOpen = true"
      >
        <template #icon><IconLayers aria-hidden="true" /></template>组合状态
      </NButton>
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
      <NButton v-if="instance && items.length" size="small" secondary :disabled="readOnly"
        aria-haspopup="dialog" @click="switchOpen = true">预览切换</NButton>
      <div v-if="!instance" class="variant-tools">
        <Tool v-if="items.length > 1" label="组合变体" aria-haspopup="dialog"
          :disabled="readOnly || full" @click="begin('combine')"><IconLayers aria-hidden="true" /></Tool>
        <Tool label="复制变体" aria-haspopup="dialog" :disabled="readOnly || full" @click="begin('copy')">
          <IconCopy aria-hidden="true" />
        </Tool>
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
    <div v-if="!instance && items.length > 1" class="variant-heading">
      <span class="variant-count" role="status">顺序 {{ position + 1 }} / {{ items.length }} · {{ references }} 个直接引用</span>
      <NButton size="small" secondary type="primary" aria-haspopup="dialog" :disabled="readOnly || full"
        @click="matrixOpen = true">变体矩阵</NButton>
      <Tool label="上移变体" :disabled="readOnly || position <= 0" @click="move(-1)"><IconArrowUp /></Tool>
      <Tool label="下移变体" :disabled="readOnly || position >= items.length - 1" @click="move(1)"><IconArrowDown /></Tool>
    </div>
    <span v-if="blocked" :id="id + '-blocked'" class="variant-note" role="status">{{ blocked }}</span>
    <span v-else-if="missing && source" class="variant-note" role="status">原变体已失效，请重新选择。</span>
    <span v-else-if="instance && source && !items.length" class="variant-note">源组件暂无变体</span>
    <span v-if="masked.length" class="variant-note" role="status">
      实例优先于变体：{{ masked.join('、') }}
    </span>

    <ComponentSync v-if="instance && source?.componentProps?.length && !readOnly"
      :source="source" :node="node" :instances="catalog.instances.get(source.id) ?? []" :locked="readOnly" />
    <VariantMatrix v-if="matrixOpen && !instance" :items="items" :locked="readOnly"
      @apply="addCombinations" @close="matrixOpen = false">
      <template #default="{ style: combined }">
        <div class="variant-chip" aria-hidden="true">
          <span class="variant-sample" :style="sample(combined, true)">A</span>
        </div>
      </template>
    </VariantMatrix>
    <VariantSwitch v-if="switchOpen && instance && source" :node="node" :source="source" :doc="doc"
      :locked="readOnly" @apply="applySwitch" @close="switchOpen = false" />
    <InstanceStateEditor
      v-if="stateOpen && source && canCompose"
      :node="node" :source="source" :doc="doc" :locked="readOnly"
      @close="stateOpen = false"
    />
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
        <template v-if="action === 'combine' && selected && overlay">
          <span class="variant-note">基础：{{ selected?.name }} · 叠加外观</span>
          <NSelect aria-label="叠加变体" :options="overlays" :value="overlayId" @update:value="combine($event)" />
          <NSelect v-if="extras.length" aria-label="追加变体" multiple filterable
            :input-props="{ 'aria-label': '搜索追加变体' }" placeholder="继续叠加（可多选）"
            :value="extraIds" :options="extras" @update:value="combine(overlayId, $event)" />
          <span v-if="!composition.conflicts.length" class="variant-note">没有冲突的外观项</span>
          <span v-else-if="!extraIds.length" class="variant-note" role="status">
            {{ overlayWins.length ? '叠加值优先：' + overlayWins.join('、') : '冲突项均保留基础值' }}
          </span>
          <span v-else class="variant-note" role="status">
            已组合 {{ 2 + extraIds.length }} 个变体 · {{ composition.conflicts.length }} 项冲突
          </span>
          <div v-for="{ field, candidates, winner } in composition.conflicts" :key="field" class="variant-conflict">
            <strong>{{ variantLabels[field] }}</strong>
            <NRadioGroup
              :name="id + '-conflict-' + field" :aria-label="'组合' + variantLabels[field]" role="radiogroup"
              class="variant-values" :value="winner === selected ? 'base' : 'layer:' + winner.id"
              @update:value="resolveConflict(field, String($event))"
            >
              <NRadio v-for="item in candidates" :key="item.id" :value="item === selected ? 'base' : 'layer:' + item.id">
                {{ extraIds.length ? item.name : item === selected ? '基础' : '叠加' }} {{ variantValue(field, item.style) }}
              </NRadio>
            </NRadioGroup>
          </div>
        </template>
        <span v-if="impact" class="variant-note" role="status">
          引用范围：{{ impact.pages }} 页 · {{ impact.direct }} 个直接实例 · {{ impact.rows.length - impact.direct }} 个间接实例
        </span>
        <div class="variant-preview" aria-label="变体色样" role="img">
          <span class="variant-sample" :style="sample(style)">示例 Aa</span>
        </div>
        <div
          v-for="field in action === 'combine' ? [] : variantFields"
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
.variant-compose {
  margin-left: auto;
}
.variant-conflict,
.variant-values {
  min-width: 0;
  overflow-wrap: anywhere;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}
.variant-conflict {
  border-top: 1px solid var(--line);
  padding-top: 8px;
  justify-content: space-between;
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
