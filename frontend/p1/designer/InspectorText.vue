<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { NInput, NSelect, type InputInst } from 'naive-ui'
import { IconCode } from '@arco-design/web-vue/es/icon'
import type { Variable } from './model'

const props = defineProps<{
  label: string
  value: string
  multiline: boolean
  variables?: Variable[]
}>()
const emit = defineEmits<{ change: [value: string] }>()
const editor = ref<InputInst | null>(null)
const options = computed(() => props.variables?.map(({ key }) => ({ value: key, label: key })))
let selection: { text: string; start: number; end: number } | undefined

function textControl() {
  return editor.value?.textareaElRef ?? editor.value?.inputElRef
}
function rememberSelection() {
  const el = textControl()
  if (!el || el.selectionStart === null || el.selectionEnd === null) return
  selection = { text: el.value, start: el.selectionStart, end: el.selectionEnd }
}
async function insert(key: string) {
  if (!props.variables?.some((item) => item.key === key)) return
  const text = props.value
  // 选择器会带走焦点。仅对原文使用旧选区，撤销或外部编辑后默认追加。
  const { start, end } = selection?.text === text ? selection : { start: text.length, end: text.length }
  const token = '{{' + key + '}}'
  emit('change', text.slice(0, start) + token + text.slice(end))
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
    :input-props="{ 'aria-label': label }"
    :placeholder="label"
    :value="value"
    @blur="rememberSelection"
    @update:value="emit('change', $event)"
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
</template>

<style scoped>
.inspector-variable-icon {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--muted);
}
</style>
