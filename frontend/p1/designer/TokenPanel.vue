<script setup lang="ts">
import { computed, defineAsyncComponent, h, nextTick, ref, useId, watch, type ObjectDirective } from 'vue'
import { NButton, NInput, NSelect, NText, type InputInst, type SelectInst, type SelectProps } from 'naive-ui'
import { IconPlus } from '@arco-design/web-vue/es/icon'
import { labels } from './canvasStyle'
import { tokenKinds, validToken } from './designSystem'
import { displayValue, fontFamilies, tokenUsage } from './tokenThemes'
import TokenThemes from './TokenThemes.vue'
import type { Command, DesignDoc, DesignNode, StyleToken, TokenField } from './model'

const ThemeAssistant = defineAsyncComponent(() => import('./ThemeAssistant.vue'))
const props = defineProps<{
  doc: DesignDoc
  node?: DesignNode
  locked: boolean
  execute: (command: Command) => boolean
}>()

type Kind = StyleToken['kind']
type Mode = 'create' | 'edit' | 'remove'
const kinds = {
  color: '颜色', spacing: '间距', margin: '外边距', radius: '圆角', fontSize: '字号',
  fontFamily: '字体', weight: '字重', lineHeight: '行高',
} satisfies Record<Kind, string>
const fields: Record<TokenField, string> = {
  color: '文字色', background: '背景色', borderColor: '边框色', fontSize: '字号',
  padding: '内边距', gap: '子项间距', radius: '圆角',
  marginTop: '上外距', marginRight: '右外距', marginBottom: '下外距', marginLeft: '左外距',
  radiusTopLeft: '左上圆角', radiusTopRight: '右上圆角', radiusBottomLeft: '左下圆角', radiusBottomRight: '右下圆角',
  fontFamily: '字体', weight: '字重', lineHeight: '行高',
}
const kindOptions = Object.entries(kinds).map(([value, label]) => ({ value, label }))
const limit = 64
const tokens = computed(() => props.doc.styleTokens ?? [])
const full = computed(() => tokens.value.length >= limit)
const selectedId = ref<string>()
const selected = computed(() => tokens.value.find((item) => item.id === selectedId.value) ?? tokens.value[0])
const usage = computed(() => tokenUsage(props.doc))
const uses = computed(() => usage.value.counts.get(selected.value?.id) ?? 0)
const themeUses = computed(() => props.doc.styleThemes?.filter((theme) =>
  theme.values.some(({ tokenId }) => tokenId === selected.value?.id)).length ?? 0)
const options = computed(() => tokens.value.map((item) => ({
  value: item.id, label: item.name, kind: item.kind,
})))

const panel = ref<HTMLElement>()
const assisting = ref(false)
function closeAssistant() {
  assisting.value = false
  nextTick(() => panel.value?.querySelector<HTMLElement>('.theme-assist')?.focus())
}
const picker = ref<SelectInst>()
const nameInput = ref<InputInst>()
const hintId = useId()
const mode = ref<Mode>()
const name = ref('')
const kind = ref<Kind>('color')
const raw = ref('')
const failure = ref('')
const hints: Record<Kind, string> = {
  color: '#RRGGBB', fontSize: '10–128', spacing: '0–200', radius: '0–200', margin: '0–320 整数',
  lineHeight: '1–3', weight: '400 / 500 / 600 / 700', fontFamily: fontFamilies.map((item) => item.label).join('、'),
}
const valueHint = computed(() => hints[kind.value])
const weightOptions = ['400', '500', '600', '700'].map((value) => ({ label: value, value }))
const numericValue = computed(() => /^(?:\d+\.?\d*|\.\d+)$/.test(raw.value.trim()) ? Number(raw.value) : NaN)
const value = computed(() => kind.value === 'color' || kind.value === 'fontFamily' ? raw.value.trim() : numericValue.value)
const error = computed(() => {
  const trimmed = name.value.trim()
  if (!trimmed || [...trimmed].length > 32) return '名称需为 1–32 个字符'
  const editingId = mode.value === 'edit' ? selected.value?.id : undefined
  if (tokens.value.some((item) => item.id !== editingId && item.name.trim() === trimmed)) return '令牌名称已存在'
  if (!validToken(kind.value, value.value)) return '请输入 ' + valueHint.value
  return ''
})
const canApply = computed(() => {
  if (mode.value === 'remove') return !!selected.value && !uses.value
  if (error.value) return false
  if (mode.value === 'create') return !full.value
  return mode.value === 'edit' && !!selected.value &&
    (name.value.trim() !== selected.value.name || value.value !== selected.value.value)
})

function begin(action: Mode) {
  const item = action === 'create' ? undefined : selected.value
  if (mode.value || (action === 'create' ? full.value : !item) || (action === 'remove' && uses.value)) return
  mode.value = action
  failure.value = ''
  name.value = item?.name ?? ''
  kind.value = item?.kind ?? 'color'
  raw.value = item ? String(item.value) : ''
  nextTick(() => {
    if (action === 'remove') panel.value?.querySelector<HTMLElement>('.token-cancel')?.focus()
    else nameInput.value?.focus()
  })
}
function close() {
  const create = mode.value === 'create'
  mode.value = undefined
  failure.value = ''
  nextTick(() => {
    if (picker.value && (!create || full.value)) picker.value.focus()
    else panel.value?.querySelector<HTMLElement>('.token-create')?.focus()
  })
}
// 撤销或外部更新切换了目标时，避免旧草稿误写另一枚令牌。
watch(
  [() => selected.value?.id, () => selected.value?.name, () => selected.value?.value, () => selected.value?.kind],
  () => {
    if (mode.value === 'edit' || mode.value === 'remove') close()
  },
)
function changeKind(next: Kind) {
  if (kind.value === next) return
  kind.value = next
  raw.value = ''
}
function apply() {
  if (!canApply.value) return
  const next = tokens.value.slice()
  const index = next.indexOf(selected.value)
  let id = selected.value?.id
  if (mode.value === 'remove') next.splice(index, 1)
  else {
    if (mode.value === 'create') {
      try {
        id = crypto.randomUUID()
      } catch {
        failure.value = '无法生成令牌标识，请在安全连接中重试。'
        return
      }
    }
    const common = { id, name: name.value.trim() }
    const token: StyleToken = kind.value === 'color' || kind.value === 'fontFamily'
      ? { ...common, kind: kind.value, value: raw.value.trim() }
      : { ...common, kind: kind.value, value: numericValue.value }
    if (mode.value === 'create') next.push(token)
    else next[index] = token
  }
  if (!props.execute({ type: 'styleTokens', styleTokens: next })) {
    failure.value = '令牌未更新，请检查项目后重试。'
    return
  }
  selectedId.value = mode.value === 'remove' ? next[Math.min(index, next.length - 1)]?.id : id
  close()
}
function enter(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  if (!event.repeat) apply()
}

const field = ref<TokenField>('color')
const lockedLayer = computed(() => !props.node || props.locked || !!props.node.locked)
const fieldOptions = computed(() => (Object.keys(fields) as TokenField[])
  .filter((key) => key !== 'gap' || ['section', 'form', 'instance'].includes(props.node?.kind ?? '') ||
    props.node?.tokenRefs?.some((item) => item.field === key))
  .map((key) => ({
    value: key, label: fields[key] + (props.node?.tokenRefs?.some((entry) => entry.field === key) ? ' · 已绑定' : ''),
  })))
const bound = computed(() => props.node?.tokenRefs?.find((item) => item.field === field.value)?.tokenId)
const choices = computed(() => options.value.filter((option) => option.kind === tokenKinds[field.value]))
const bindingError = ref('')
watch(() => props.node?.id, () => { field.value = 'color' })
watch([field, () => props.node, lockedLayer], () => { bindingError.value = '' })
function bind(tokenId: string | null) {
  const node = props.node
  if (!node || lockedLayer.value || !fieldOptions.value.some((option) => option.value === field.value)) return
  if (tokenId === (bound.value ?? null)) return
  if (tokenId !== null && !choices.value.some((item) => item.value === tokenId)) return
  const tokenRefs = (node.tokenRefs ?? []).filter((item) => item.field !== field.value)
  if (tokenId !== null) tokenRefs.push({ field: field.value, tokenId })
  bindingError.value = props.execute({ type: 'patch', id: node.id, patch: { tokenRefs } })
    ? '' : '绑定未更新，请检查图层后重试。'
}

// 和变体面板一样，将选择器名称及展开状态关联到真正接收键盘事件的控件。
const opened = ref('')
function labelPicker(root: HTMLElement, { value }: { value: boolean }) {
  const target = root.querySelector('[tabindex="0"]')
  if (!target) return
  target.setAttribute('role', 'button')
  target.setAttribute('aria-haspopup', 'listbox')
  target.setAttribute('aria-expanded', String(value))
  target.setAttribute('aria-label', root.getAttribute('aria-label') + '：' + target.textContent)
}
const vPicker: ObjectDirective<HTMLElement, boolean> = { mounted: labelPicker, updated: labelPicker }
function selectProps(label: string, current?: string): SelectProps {
  return {
    size: 'small',
    value: current ?? null,
    'onUpdate:show': (show) => { opened.value = show ? label : '' },
    menuProps: { class: 'token-menu', role: 'listbox', 'aria-label': label },
    nodeProps: (option) => ({
      role: 'option', 'aria-selected': current === option.value, style: { height: 'auto', paddingBlock: '6px' },
    }),
    renderLabel: (option: { label: string }) => h('span', { class: 'token-option' }, option.label),
    virtualScroll: false,
  }
}
</script>

<template>
  <div ref="panel" class="token-panel">
    <ThemeAssistant v-if="assisting" :doc="doc" :execute="execute" @close="closeAssistant" />
    <TokenThemes v-else-if="!mode" :doc="doc" :usage="usage" :execute="execute" @assist="assisting = true" />
    <section v-if="!assisting" class="token-section" aria-label="项目令牌">
      <div class="token-row">
        <strong>项目令牌</strong>
        <span class="token-note">{{ tokens.length }} / {{ limit }}</span>
        <NButton v-if="!mode" class="token-create" size="small" type="primary" secondary
          aria-label="新建令牌" :disabled="full" @click="begin('create')">
          <template #icon><IconPlus aria-hidden="true" /></template>新建
        </NButton>
      </div>

      <div v-if="mode" class="token-editor" @keydown.esc.stop="close">
        <template v-if="mode === 'remove'">
          <strong role="alert">确认删除令牌「{{ selected.name }}」？</strong>
          <span v-if="themeUses" class="token-note">同时从 {{ themeUses }} 套主题移除此值，空主题将删除。</span>
          <span v-if="uses" class="token-note" role="status">已有 {{ uses }} 处引用，请先解除绑定。</span>
        </template>
        <template v-else>
          <NInput ref="nameInput" v-model:value="name" size="small" placeholder="令牌名称（1–32 个字符）"
            :input-props="{ 'aria-label': '令牌名称', 'aria-describedby': hintId }" @keydown.enter="enter" />
          <div class="token-pair">
            <NSelect v-if="mode === 'create'" v-picker="opened === '令牌类型'" v-bind="selectProps('令牌类型', kind)"
              aria-label="令牌类型" :options="kindOptions" @update:value="changeKind" />
            <span v-else>{{ kinds[kind] }}</span>
            <NSelect v-if="kind === 'fontFamily' || kind === 'weight'" v-picker="opened === '令牌值'"
              v-bind="selectProps('令牌值', raw || undefined)" aria-label="令牌值" placeholder="选择值"
              :options="kind === 'fontFamily' ? fontFamilies : weightOptions" @update:value="raw = $event" />
            <NInput v-else v-model:value="raw" size="small" :placeholder="valueHint" @keydown.enter="enter"
              :input-props="{
                'aria-label': '令牌值',
                'aria-describedby': hintId,
                inputmode: kind === 'color' ? 'text' : 'decimal',
              }">
              <template v-if="kind === 'color' && validToken(kind, value)" #prefix>
                <span class="token-swatch" :style="{ backgroundColor: raw.trim() }" aria-hidden="true" />
              </template>
              <template v-if="kind !== 'color'" #suffix>{{ kind === 'lineHeight' ? '倍' : 'px' }}</template>
            </NInput>
          </div>
          <span :id="hintId" class="token-note" role="status">
            {{ error || (mode === 'edit' && uses ? '应用后将同步更新 ' + uses + ' 处引用。' : valueHint) }}
          </span>
        </template>
        <NText v-if="failure" type="error" role="alert">{{ failure }}</NText>
        <div class="token-row token-actions">
          <NButton class="token-cancel" size="small" @click="close">取消</NButton>
          <NButton size="small" :type="mode === 'remove' ? 'error' : 'primary'" :disabled="!canApply" @click="apply">
            {{ mode === 'remove' ? '确认删除' : '应用令牌' }}
          </NButton>
        </div>
      </div>
      <template v-else-if="selected">
        <NSelect ref="picker" v-picker="opened === '项目令牌'" aria-label="项目令牌"
          v-bind="selectProps('项目令牌', selected.id)" :options="options" @update:value="selectedId = $event" />
        <div class="token-row">
          <span v-if="selected.kind === 'color'" class="token-swatch" :style="{ backgroundColor: selected.value }" />
          <strong>{{ displayValue(selected) }}</strong>
          <span class="token-note">{{ kinds[selected.kind] }} · {{ uses }} 处引用</span>
        </div>
        <div class="token-row">
          <NButton size="small" @click="begin('edit')">编辑令牌</NButton>
          <NButton size="small" type="error" secondary :disabled="!!uses" @click="begin('remove')">删除令牌</NButton>
          <span v-if="uses" class="token-note">解绑后可删除</span>
        </div>
      </template>
      <span v-else class="token-note">暂无令牌</span>
    </section>

    <section v-if="!assisting" class="token-section token-layer" aria-label="图层绑定">
      <div class="token-row">
        <strong>图层绑定</strong>
        <span v-if="node" class="token-note">{{ node.name || labels[node.kind] }}</span>
      </div>
      <span v-if="lockedLayer" class="token-note" role="status">
        {{ node ? '图层已锁定，请先解锁。' : '请单选一个图层后绑定。' }}
      </span>
      <NSelect v-picker="opened === '样式字段'" aria-label="样式字段" v-bind="selectProps('样式字段', field)"
        :options="fieldOptions" :disabled="lockedLayer" @update:value="field = $event" />
      <div class="token-binding">
        <NSelect :key="node?.id + field" v-picker="opened === '绑定令牌'" aria-label="绑定令牌"
          v-bind="selectProps('绑定令牌', bound)" :options="choices" :disabled="lockedLayer || !choices.length"
          :placeholder="choices.length ? '选择令牌' : '暂无' + kinds[tokenKinds[field]] + '令牌'" @update:value="bind" />
        <NButton size="small" :disabled="lockedLayer || !bound" @click="bind(null)">解绑</NButton>
      </div>
      <NText v-if="bindingError" type="error" role="alert">{{ bindingError }}</NText>
      <span class="token-note">选择令牌即生效。平板和手机的断点覆盖值优先于令牌。</span>
    </section>
  </div>
</template>

<style scoped>
.token-panel,
.token-section,
.token-editor {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  color: var(--body);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.token-panel {
  container-type: inline-size;
  gap: 16px;
  padding-block: 4px;
}
.token-layer {
  border-top: 1px solid var(--line);
  padding-top: 16px;
}
.token-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.token-create {
  margin-left: auto;
}
.token-note {
  min-width: 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}
.token-editor {
  padding: 10px;
  border-radius: 8px;
  background: var(--subtle);
}
.token-pair,
.token-binding {
  display: grid;
  grid-template-columns: 84px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}
.token-binding {
  grid-template-columns: minmax(0, 1fr) auto;
}
.token-actions {
  justify-content: flex-end;
}
.token-swatch {
  display: inline-block;
  width: 18px;
  height: 18px;
  flex: none;
  border: 1px solid var(--line);
  border-radius: 5px;
}
:global(.token-menu .token-option) {
  white-space: normal;
  overflow-wrap: anywhere;
}
@container (max-width: 248px) {
  .token-pair,
  .token-binding {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
