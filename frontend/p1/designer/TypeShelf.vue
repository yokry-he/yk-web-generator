<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NCheckbox, NCheckboxGroup, NDrawer, NDrawerContent, NInput, NInputNumber, NSelect, useMessage } from 'naive-ui'
import { IconDelete, IconPlus, IconUndo } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { accountMode } from '../repository'
import { account, session } from '../studio'
import { ranges, weights } from './inspector'
import { appearanceNumbers, appearanceChoices } from './appearance'
import { fonts } from './richText'
import type { DesignNode, NodeStyle } from './model'
import { captureType, readShelf, type TypeSample } from './typeShelf'
import { changeType, typeFields, typeLabels, updateSamples, type TypeField } from './typeManagement'
import TypeFontPicker from './TypeFontPicker.vue'

const props = defineProps<{ current: NodeStyle; local?: NodeStyle; node: DesignNode }>()
const emit = defineEmits<{ apply: [next: NodeStyle]; close: [] }>()
const message = useMessage()
const name = ref('')
const samples = ref<TypeSample[]>([])
const owner = () => accountMode ? account.value?.user.id : session.value.space
const user = owner()
const key = 'yk-type-v1:' + (accountMode ? 'account:' : 'demo:') + user
const initial = props.node
const open = ref(true)
const draft = ref(captureType(props.current))
const fields = ref<TypeField[]>([...typeFields])
const checked = ref<string[]>([])
const undo = ref<TypeSample[][]>([])
const spacing = ['letterSpacing', 'wordSpacing'] as const
const choices = ['fontStyle', 'textDecoration', 'textTransform'] as const
const bound = (field: TypeField) => props.node.tokenRefs?.some(ref => ref.field === field)
const source = (field: TypeField) => bound(field) ? '令牌' : props.local?.[field] != null ? '本端' : '继承'
const presets = [
  { name: '展示标题', style: captureType({ fontFamily: 'serif', fontSize: 40, weight: 700, lineHeight: 1.25 }) },
  { name: '章节标题', style: captureType({ fontSize: 24, weight: 600, lineHeight: 1.4 }) },
  { name: '阅读正文', style: captureType({ fontSize: 16, lineHeight: 1.8 }) },
  { name: '数据标注', style: captureType({ fontFamily: 'mono', fontSize: 14, weight: 500 }) },
]
const writable = ref(user != null)
let stored: string | null = null
try {
  if (writable.value) {
    stored = localStorage.getItem(key)
    samples.value = readShelf(stored ?? '[]')
  }
} catch {
  writable.value = false
  message.warning('无法读取本机样式，仍可使用预设')
}
function save(list: TypeSample[], rewind = false) {
  if (!writable.value || user !== owner()) return
  try {
    if (localStorage.getItem(key) !== stored) {
      writable.value = false
      message.warning('本机样式已在其他窗口更改，请重新打开样式库')
      return
    }
    const raw = JSON.stringify(list)
    if (raw === JSON.stringify(samples.value)) return message.info('样式没有变化')
    localStorage.setItem(key, raw)
    stored = raw
    if (rewind) undo.value.pop()
    else undo.value = [...undo.value.slice(-19), samples.value]
    samples.value = list
    checked.value = []
    name.value = ''
  } catch { message.error('无法保存，请检查浏览器存储空间') }
}
function plan(reset: boolean) {
  if (initial !== props.node || user !== owner() || props.node.locked) return
  return changeType(props.current, props.local, props.node.tokenRefs, fields.value, reset ? null : draft.value)
}
const next = computed(() => plan(false))
const reset = computed(() => plan(true))
const preview = computed(() => captureType({ ...props.current, ...next.value }))
function apply(style?: NodeStyle) {
  if (!style) return
  emit('apply', style)
  open.value = false
}
const taken = computed(() => [...presets, ...samples.value].some(s => s.name === name.value.trim()))
</script>
<template>
  <NDrawer v-model:show="open" width="min(420px, 100vw)" @after-leave="emit('close')">
    <NDrawerContent title="文字样式库" closable>
      <div class="type-shelf">
        <div class="type-sample" aria-label="本端应用预览" :style="{ ...preview, fontFamily: fonts[preview.fontFamily], fontSize: preview.fontSize + 'px',
          letterSpacing: preview.letterSpacing + 'px', wordSpacing: preview.wordSpacing + 'px', fontWeight: preview.weight }">
          {{ node.text.slice(0, 140) || '设计样张 Aa 123' }}
        </div>
        <div class="type-row">
          <strong>应用属性 · {{ fields.length }}</strong>
          <NCheckbox :checked="fields.length === typeFields.length" :indeterminate="!!fields.length && fields.length < typeFields.length"
            @update:checked="v => fields = v ? [...typeFields] : []">全部属性</NCheckbox>
        </div>
        <NCheckboxGroup v-model:value="fields" class="type-fields">
          <NCheckbox v-for="field in typeFields" :key="field" :value="field">
            {{ typeLabels[field] }} <small class="type-origin">{{ source(field) }}</small>
          </NCheckbox>
        </NCheckboxGroup>
        <div class="type-settings">
          <div>字体<TypeFontPicker :value="draft.fontFamily" label="样张字体" @change="v => { if (v) draft.fontFamily = v }" /></div>
          <label>字重<NSelect v-model:value="draft.weight" size="small" :options="weights" aria-label="样张字重" /></label>
          <label>字号 (px)<NInputNumber :value="draft.fontSize" :min="ranges.fontSize.min" :max="ranges.fontSize.max"
            :input-props="{ 'aria-label': '样张字号' }" @update:value="v => draft.fontSize = v ?? 16" /></label>
          <label>行高 (倍) · {{ +(draft.fontSize * draft.lineHeight).toFixed(2) }}px<NInputNumber :value="draft.lineHeight" :min="ranges.lineHeight.min" :max="ranges.lineHeight.max"
            :step="0.05" :input-props="{ 'aria-label': '样张行高' }" @update:value="v => draft.lineHeight = v ?? 1.5" /></label>
          <label v-for="field in spacing" :key="field">{{ typeLabels[field] }} (px)
            <NInputNumber :value="draft[field]" :min="appearanceNumbers[field].min" :max="appearanceNumbers[field].max"
              :step="appearanceNumbers[field].step" :input-props="{ 'aria-label': '样张' + typeLabels[field] }"
              @update:value="v => draft[field] = v ?? 0" />
          </label>
          <label v-for="field in choices" :key="field">{{ typeLabels[field] }}
            <NSelect :value="draft[field]" size="small" :options="appearanceChoices[field].options"
              :aria-label="'样张' + typeLabels[field]" @update:value="v => Object.assign(draft, { [field]: v })" />
          </label>
        </div>
        <div class="type-row">
          <strong>样式 · 本机 {{ samples.length }}/24</strong>
          <Tool label="撤销本机样式变更" :disabled="!writable || !undo.length" @click="save(undo[undo.length - 1], true)"><IconUndo /></Tool>
        </div>
        <div v-if="samples.length" class="type-row">
          <NCheckbox :checked="checked.length === samples.length" :indeterminate="!!checked.length && checked.length < samples.length"
            @update:checked="v => checked = v ? samples.map(s => s.name) : []">全选本机</NCheckbox>
          <NButton size="small" :disabled="!writable || !checked.length || !fields.length"
            @click="save(updateSamples(samples, checked, fields, draft))">同步所选属性 · {{ checked.length }}</NButton>
          <Tool label="批量删除本机样式" :disabled="!writable || !checked.length"
            @click="save(samples.filter(s => !checked.includes(s.name)))"><IconDelete /></Tool>
        </div>
        <div class="type-list">
          <div v-for="(sample,i) in [...presets, ...samples]" :key="sample.name" class="type-row">
            <NCheckbox v-if="i >= presets.length" :aria-label="'选择本机样式：' + sample.name" :checked="checked.includes(sample.name)"
              @update:checked="v => checked = v ? [...checked, sample.name] : checked.filter(n => n !== sample.name)" />
            <NButton text class="type-pick" :aria-label="'预览文字样式：' + sample.name" @click="draft = { ...sample.style }">
              <span class="type-name" :style="{ fontFamily: fonts[sample.style.fontFamily], fontWeight: sample.style.weight }">{{ sample.name }}</span>
            </NButton>
            <span>{{ sample.style.fontSize }}px / {{ sample.style.lineHeight }}</span>
            <Tool v-if="i >= presets.length" :disabled="!writable" :label="'删除本机样式：' + sample.name"
              @click="save(samples.filter(s => s.name !== sample.name))"><IconDelete /></Tool>
          </div>
        </div>
        <div class="type-save">
          <NInput v-model:value="name" :maxlength="32" placeholder="本机样式名称" :input-props="{ 'aria-label': '本机样式名称' }"/>
          <NButton :disabled="!writable || !name.trim() || taken || samples.length >= 24"
            @click="save([...samples, { name: name.trim(), style: { ...draft } }])">
            <template #icon><IconPlus /></template>存为样式
          </NButton>
        </div>
        <span v-if="taken" role="alert">名称已存在</span>
        <span v-else-if="samples.length >= 24">本机样式已达 24 个</span>
        <span v-if="node.tokenRefs?.length || node.textRuns?.length">保留令牌绑定和局部文字格式</span>
      </div>
      <template #footer>
        <div class="type-row">
          <NButton size="small" :disabled="!reset" @click="apply(reset)">恢复所选继承</NButton>
          <NButton size="small" type="primary" :disabled="!next" @click="apply(next)">应用文字样式</NButton>
        </div>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>
<style scoped>
.type-shelf, .type-list { display:grid; grid-template-columns:minmax(0,1fr); gap:12px; color:var(--muted); }
.type-sample { background:var(--subtle); color:var(--ink); padding:16px; overflow:auto; max-height:min(180px,24dvh); overflow-wrap:anywhere; white-space:pre-wrap; }
.type-settings { display:grid; gap:10px; grid-template-columns: repeat(auto-fit,minmax(min(100%,130px),1fr)); font-size:12px; line-height:2; }
.type-row { display:flex; align-items:center; flex-wrap:wrap; min-height:30px; gap:8px; font-size:12px; }
.type-fields { display:grid; grid-template-columns:repeat(auto-fit,minmax(102px,1fr)); gap:6px; }
.type-origin { color:var(--muted); font-size:11px; }
.type-save { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px; }
.type-pick { flex:1; min-width:0; justify-content:start; }
.type-name { white-space:normal; overflow-wrap:anywhere; text-align:left; }
</style>
