<script setup lang="ts">
import { computed, inject, nextTick, ref } from 'vue'
import { NInput, NSelect, type InputInst } from 'naive-ui'
import { IconCode } from '@arco-design/web-vue/es/icon'
import type { DesignNode, NodePatch, Variable } from './model'
import { textSelectionKey, wholeRange, type TextRange, type TextSelection } from './richText'
import { editTextRuns } from './textEditing'
import TextRunControls from './TextRunControls.vue'

const props = defineProps<{
  label: string
  value: string
  multiline: boolean
  variables?: Variable[]
  rich?: DesignNode
}>()
const emit = defineEmits<{ change: [value: string]; format: [patch: NodePatch, key?: string] }>()
const editor = ref<InputInst | null>(null)
const formatting = ref<InstanceType<typeof TextRunControls>>()
const selected = inject(textSelectionKey, ref<TextSelection>())
const range = computed(() => {
  const current = selected.value
  if (!current || current.id !== props.rich?.id || current.text !== props.value || current.start >= current.end) return
  return wholeRange(props.value, current.start, current.end)
})
const options = computed(() => props.variables?.map(({ key }) => ({ value: key, label: key })))
let selection: { text: string; start: number; end: number } | undefined

function textControl() {
  return editor.value?.textareaElRef ?? editor.value?.inputElRef
}
function rememberSelection() {
  const el = textControl()
  if (!el || el.selectionStart === null || el.selectionEnd === null) return
  selection = { text: el.value, start: el.selectionStart, end: el.selectionEnd }
  if (props.rich) selected.value = { ...selection, id: props.rich.id }
}
function selectRange(target?: TextRange) {
  const el = textControl()
  el?.focus()
  if (target) el?.setSelectionRange(target.start, target.end)
  else el?.select()
  rememberSelection()
}
function change(text: string) {
  if (text === props.value || props.rich?.locked) return
  if (!props.rich?.textRuns?.length) return emit('change', text)
  const prior = selection?.text === props.value ? selection : undefined
  const textRuns = editTextRuns(props.value, text, props.rich.textRuns, prior, textControl()?.selectionStart ?? undefined)
  emit('format', { text, textRuns }, props.rich.id + ':text')
}
function shortcut(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey) {
    rememberSelection()
    formatting.value?.shortcut(event)
  }
}
async function insert(key: string) {
  if (!props.variables?.some((item) => item.key === key)) return
  const text = props.value
  // 选择器会带走焦点。仅对原文使用旧选区，撤销或外部编辑后默认追加。
  const { start, end } = selection?.text === text ? selection : { start: text.length, end: text.length }
  const token = '{{' + key + '}}'
  change(text.slice(0, start) + token + text.slice(end))
  await nextTick()
  const el = textControl()
  el?.focus()
  el?.setSelectionRange(start + token.length, start + token.length)
}
</script>

<template>
  <NInput
    ref="editor"
    size="small"
    :type="multiline ? 'textarea' : 'text'"
    :autosize="multiline ? { minRows: 2, maxRows: 6 } : false"
    :input-props="{ 'aria-label': label, onSelect: rememberSelection, onClick: rememberSelection,
      onBeforeinput: rememberSelection, onKeyup: rememberSelection, onKeydown: shortcut }"
    :placeholder="label"
    :value="value"
    @blur="rememberSelection"
    @update:value="change"
  />
  <NSelect
    v-if="options?.length"
    size="small"
    aria-label="插入变量"
    placeholder="插入变量"
    :filterable="options.length > 8"
    :input-props="{ 'aria-label': '搜索变量' }"
    :value="null"
    :options="options"
    @update:value="insert"
  >
    <template #arrow><IconCode aria-hidden="true" class="inspector-variable-icon" /></template>
  </NSelect>
  <TextRunControls
    v-if="rich"
    ref="formatting"
    :node="rich"
    :range="range"
    @select="selectRange"
    @format="(patch, key) => emit('format', patch, key)"
  />
</template>

<style scoped>
.inspector-variable-icon {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--muted);
}
</style>
