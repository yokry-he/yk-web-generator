<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NDrawer, NDrawerContent, NInput, NInputNumber, NSelect, useMessage } from 'naive-ui'
import { IconDelete, IconPlus } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { accountMode } from '../repository'
import { account, session } from '../studio'
import { fontOptions, ranges, weights } from './inspector'
import { fonts } from './richText'
import type { DesignNode, NodeStyle } from './model'
import { applyType, captureType, readShelf, type TypeSample } from './typeShelf'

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
const presets = [
  { name: '展示标题', style: captureType({ fontFamily: 'serif', fontSize: 40, weight: 700, lineHeight: 1.25 }) },
  { name: '章节标题', style: captureType({ fontSize: 24, weight: 600, lineHeight: 1.4 }) },
  { name: '阅读正文', style: captureType({ fontSize: 16, lineHeight: 1.8 }) },
  { name: '数据标注', style: captureType({ fontFamily: 'mono', fontSize: 14, weight: 500 }) },
]
const writable = ref(user != null)
try {
  if (writable.value) samples.value = readShelf(localStorage.getItem(key) ?? '[]')
} catch {
  writable.value = false
  message.warning('无法读取本机样式，仍可使用预设')
}
function save(list: TypeSample[]) {
  if (!writable.value || user !== owner()) return
  try {
    localStorage.setItem(key, JSON.stringify(list))
    samples.value = list
    name.value = ''
  } catch { message.error('无法保存，请检查浏览器存储空间') }
}
const next = computed(() => initial === props.node && user === owner() &&
  applyType(props.current, props.local, draft.value, props.node.tokenRefs))
function apply() {
  if (!next.value) return
  emit('apply', next.value)
  open.value = false
}
const taken = computed(() => [...presets, ...samples.value].some(s => s.name === name.value.trim()))
</script>
<template>
  <NDrawer v-model:show="open" width="min(420px, 100vw)" @after-leave="emit('close')">
    <NDrawerContent title="文字样式库" closable>
      <div class="type-shelf">
        <div class="type-sample" :style="{ ...draft, fontFamily: fonts[draft.fontFamily], fontSize: draft.fontSize + 'px',
          letterSpacing: draft.letterSpacing + 'px', wordSpacing: draft.wordSpacing + 'px', fontWeight: draft.weight }">
          {{ node.text.slice(0, 140) || '设计样张 Aa 123' }}
        </div>
        <div class="type-settings">
          <label>字体<NSelect v-model:value="draft.fontFamily" :options="fontOptions" aria-label="样张字体" /></label>
          <label>字重<NSelect v-model:value="draft.weight" :options="weights" aria-label="样张字重" /></label>
          <label>字号 (px)<NInputNumber :value="draft.fontSize" :min="ranges.fontSize.min" :max="ranges.fontSize.max"
            :input-props="{ 'aria-label': '样张字号' }" @update:value="v => draft.fontSize = v ?? 16" /></label>
          <label>行高 (倍)<NInputNumber :value="draft.lineHeight" :min="ranges.lineHeight.min" :max="ranges.lineHeight.max"
            :step="0.05" :input-props="{ 'aria-label': '样张行高' }" @update:value="v => draft.lineHeight = v ?? 1.5" /></label>
        </div>
        <div class="type-list">
          <div v-for="(sample,i) in [...presets, ...samples]" :key="sample.name" class="type-row">
            <NButton text class="type-pick" :aria-label="'预览文字样式：' + sample.name" @click="draft = { ...sample.style }">
              <span class="type-name" :style="{ fontFamily: fonts[sample.style.fontFamily], fontWeight: sample.style.weight }">{{ sample.name }}</span>
            </NButton>
            <span>{{ sample.style.fontSize }}px / {{ sample.style.lineHeight }}</span>
            <Tool v-if="i >= presets.length" :label="'删除本机样式：' + sample.name"
              @click="save(samples.filter(s => s.name !== sample.name))"><IconDelete /></Tool>
          </div>
        </div>
        <div class="type-row">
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
      <template #footer><NButton type="primary" :disabled="!next" @click="apply">应用文字样式</NButton></template>
    </NDrawerContent>
  </NDrawer>
</template>
<style scoped>
.type-shelf, .type-list { display:grid; grid-template-columns:minmax(0,1fr); gap:12px; color:var(--muted); }
.type-sample { background:var(--subtle); color:var(--ink); padding:16px; overflow:auto; max-height:220px; overflow-wrap:anywhere; }
.type-settings { display:grid; gap:10px; grid-template-columns: repeat(auto-fit,minmax(min(100%,130px),1fr)); font-size:12px; line-height:2; }
.type-row { display:flex; align-items:center; min-height:34px; gap:8px; font-size:12px; }
.type-pick { flex:1; min-width:0; justify-content:start; }
.type-name { white-space:normal; overflow-wrap:anywhere; text-align:left; }
</style>
