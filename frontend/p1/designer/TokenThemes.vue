<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { NButton, NInput, NRadio, NRadioGroup, NText, type InputInst } from 'naive-ui'
import { IconDelete, IconRefresh, IconSave, IconThunderbolt } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { themeLimit } from './designSystem'
import { captureTheme, displayValue, previewTheme, type tokenUsage } from './tokenThemes'
import type { Command, DesignDoc } from './model'

const props = defineProps<{
  doc: DesignDoc
  usage: ReturnType<typeof tokenUsage>
  execute: (command: Command) => boolean
}>()
const emit = defineEmits<{ assist: [] }>()
const group = useId()
const themes = computed(() => props.doc.styleThemes ?? [])
const tokens = computed(() => props.doc.styleTokens ?? [])
const selected = ref('light')
const saved = computed(() => themes.value.find((item) => 'saved:' + item.name === selected.value))
const plan = computed(() => previewTheme(tokens.value, saved.value ?? (selected.value === 'dark' ? 'dark' : 'light'), props.usage))
const swatches = computed(() => plan.value.next.filter((item) => item.kind === 'color').slice(0, 8))
const current = computed(() => themes.value.find((theme) =>
  theme.values.length === tokens.value.length &&
  theme.values.every(({ tokenId, value }) => tokens.value.some((t) => t.id === tokenId && t.value === value)),
))
const root = ref<HTMLElement>()
const input = ref<InputInst>()
const mode = ref<'save' | 'remove' | 'update'>()
const name = ref('')
const failure = ref('')
const error = computed(() => {
  if (!name.value.trim() || [...name.value.trim()].length > 32) return '主题名称需为 1–32 个字符'
  if (themes.value.some((item) => item.name.trim() === name.value.trim())) return '主题名称已存在'
  return ''
})

function edit(action: typeof mode.value) {
  mode.value = action
  name.value = ''
  failure.value = ''
  nextTick(() => {
    if (action === 'save') input.value?.focus()
    else root.value?.querySelector<HTMLElement>(action ? '.theme-cancel' : '.theme-save')?.focus()
  })
}

function commit() {
  if (!mode.value) return
  const list = themes.value.slice()
  let target = selected.value
  if (mode.value === 'save') {
    if (!tokens.value.length || error.value || list.length >= themeLimit) return
    const theme = captureTheme(name.value, tokens.value)
    list.push(theme)
    target = 'saved:' + theme.name
  } else {
    if (!saved.value) return
    const index = list.indexOf(saved.value)
    if (mode.value === 'remove') {
      list.splice(index, 1)
      target = 'light'
    } else list[index] = captureTheme(saved.value.name, tokens.value)
  }
  if (!props.execute({ type: 'styleThemes', styleThemes: list })) {
    failure.value = '主题未保存，请检查项目后重试。'
    return
  }
  selected.value = target
  edit(undefined)
}

function enter(event: KeyboardEvent) {
  if (event.isComposing) return
  // 保存后焦点会回到按钮，避免同一次回车再次激活它。
  event.preventDefault()
  if (!event.repeat) commit()
}

function apply() {
  if (mode.value || !plan.value.changes.length) return
  failure.value = props.execute({ type: 'styleTokens', styleTokens: plan.value.next }) ? '' : '主题未应用，请检查项目后重试。'
}

watch([themes, tokens], () => {
  // 外部撤销、重做或重载后，不允许旧确认框操作另一份快照。
  if (mode.value) edit(undefined)
  if (selected.value.startsWith('saved:') && !saved.value) selected.value = 'light'
  failure.value = ''
})
</script>

<template>
  <section ref="root" class="theme-section" aria-label="项目主题">
    <div class="theme-row">
      <strong>项目主题</strong>
      <span class="theme-note">{{ themes.length }} / {{ themeLimit }}</span>
      <NButton v-if="!mode" size="small" class="theme-save" :disabled="!tokens.length || themes.length >= themeLimit"
        @click="edit('save')">
        <template #icon><IconSave aria-hidden="true" /></template>另存当前
      </NButton>
    </div>
    <span v-if="current" class="theme-note">当前值与「{{ current.name }}」一致</span>
    <div v-if="mode" class="theme-form" @keydown.esc.stop="edit(undefined)">
      <template v-if="mode === 'save'">
        <NInput ref="input" v-model:value="name" size="small" placeholder="主题名称"
          :input-props="{ 'aria-label': '主题名称' }"
          @keydown.enter="enter" />
        <span class="theme-note" role="status">{{ error || '保存当前 ' + tokens.length + ' 个令牌值' }}</span>
      </template>
      <strong v-else role="alert">{{ mode === 'remove' ? '删除' : '用当前令牌覆盖' }}「{{ saved?.name }}」？</strong>
      <div class="theme-row">
        <NButton size="small" class="theme-cancel" @click="edit(undefined)">取消</NButton>
        <NButton size="small" :disabled="mode === 'save' && !!error" :type="mode === 'remove' ? 'error' : 'primary'" @click="commit">
          {{ mode === 'save' ? '保存主题' : mode === 'remove' ? '确认删除主题' : '确认覆盖主题' }}
        </NButton>
      </div>
    </div>
    <template v-else>
      <NButton class="theme-assist" type="primary" secondary block @click="emit('assist')">
        <template #icon><IconThunderbolt aria-hidden="true" /></template>AI 全站换肤
      </NButton>
      <NRadioGroup v-model:value="selected" :name="group" class="theme-options" aria-label="预览主题" @update:value="failure = ''">
        <NRadio value="light">浅色</NRadio>
        <NRadio value="dark">深色</NRadio>
        <NRadio v-for="item in themes" :key="item.name" :value="'saved:' + item.name" class="theme-choice">
          <span class="theme-label">{{ item.name }}</span>
        </NRadio>
      </NRadioGroup>
      <div v-if="swatches.length" class="theme-row" aria-hidden="true">
        <span v-for="token in swatches" :key="token.id" class="theme-color" :style="{ backgroundColor: String(token.value) }" />
      </div>
      <details v-if="plan.changes.length" class="theme-preview">
        <summary class="theme-summary">
          <span role="status">{{ tokens.length ? '变更' : '新增' }} {{ plan.changes.length }} 个令牌 · 影响 {{ plan.count }} 处绑定</span>
        </summary>
        <ol class="theme-values" tabindex="0" aria-label="主题变更明细">
          <li v-for="{ token, before } in plan.changes" :key="token.id" class="theme-entry">
            <span>{{ token.name }}</span>
            <span><template v-if="before">{{ displayValue(before) }} → </template>{{ displayValue(token) }}</span>
          </li>
        </ol>
      </details>
      <span v-else role="status" class="theme-note">{{ !saved && !swatches.length ? '暂无颜色令牌' : '与当前令牌值一致' }}</span>
      <div class="theme-row">
        <NButton type="primary" size="small" :disabled="!plan.changes.length" @click="apply">
          {{ tokens.length ? '应用主题' : '创建基础令牌' }}
        </NButton>
        <template v-if="saved">
          <Tool label="用当前令牌覆盖主题" :disabled="!plan.changes.length && saved.values.length === tokens.length"
            @click="edit('update')"><IconRefresh /></Tool>
          <Tool label="删除主题" @click="edit('remove')"><IconDelete /></Tool>
        </template>
      </div>
    </template>
    <NText v-if="failure" role="alert" type="error">{{ failure }}</NText>
  </section>
</template>

<style scoped>
.theme-section,
.theme-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
.theme-section {
  border-bottom: 1px solid var(--line);
  padding-bottom: 16px;
}
.theme-row,
.theme-options,
.theme-entry {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.theme-save {
  margin-left: auto;
}
.theme-note,
.theme-preview {
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}
.theme-choice {
  max-width: 100%;
  min-width: 0;
}
.theme-label {
  white-space: normal;
  overflow-wrap: anywhere;
}
.theme-color {
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: 5px;
  border: 1px solid var(--line);
}
.theme-summary {
  cursor: pointer;
  color: var(--body);
}
.theme-values {
  margin: 8px 0 0;
  max-height: 156px;
  padding: 8px;
  overflow-y: auto;
  background: var(--subtle);
}
.theme-entry {
  justify-content: space-between;
  padding-block: 3px;
}
</style>
