<script setup lang="ts">
import { computed, defineAsyncComponent, inject, nextTick, onMounted, provide, ref, shallowRef, watch } from 'vue'
import { NAlert, NButton, NCheckbox, NInput, NSelect, useMessage } from 'naive-ui'
import { IconArrowLeft } from '@arco-design/web-vue/es/icon'
import { account, canEdit } from '../studio'
import { mergeMedia, useAssets } from './assets'
import ProposalThread from './ProposalThread.vue'
import { createJournal, journalKey, journalScopeKey } from './proposalJournal'
import { findNode } from './engine'
import type { Command, DesignDoc } from './model'
import { systemEditorKey } from './systemEditor'
import { themeInstructionError, themeMix, themePresets, themeSession, type ThemePreset } from './themeProposal'
import { themeGroups } from './themeProposalTargets'
import { fontFamilies } from './tokenThemes'

const ProposalPreview = defineAsyncComponent(() => import('./ProposalPreview.vue'))
const props = defineProps<{
  doc: DesignDoc
  execute: (command: Command) => boolean
  pageId?: string
  disabled?: boolean
}>()
const emit = defineEmits<{ close: []; busy: [value: boolean] }>()
const message = useMessage()
const editor = inject(systemEditorKey, null)
const builtin = useAssets()
const original = props.doc
const assets = computed(() => mergeMedia(builtin.value, original.media))
const bindingPage = computed(() => {
  const id = editor?.selected.value[0]?.id
  if (props.pageId) return props.doc.pages.find((p) => p.id === props.pageId)
  if (id) return props.doc.pages.find((p) => findNode(p.nodes, id))
  const populated = props.doc.pages.filter((p) => p.nodes.length)
  return populated.length === 1 ? populated[0] : undefined
})
const page = bindingPage.value
const session = themeSession(original, page?.id)
const owner = account.value?.user.id
const stale = ref(false)
const journal = inject(journalKey, createJournal, true)
provide(journalKey, journal)
// 两个入口使用同一组页面级候选，不跟随当前是否选中某一图层改变全站范围。
provide(journalScopeKey, journal.scope(original, ['theme', page?.id]))
const source = ref<InstanceType<typeof ProposalThread>>()
defineExpose({ cancel: () => source.value?.cancel() })
const title = ref<HTMLElement>()
const summary = ref<HTMLElement>()
const busy = ref(false)
const error = ref('')
const instruction = ref('')
const mix = ref(themeMix('spring'))
const presets = Object.keys(themePresets) as ThemePreset[]
const preset = computed(() => presets.find((key) => Object.values(mix.value).every((value) => value === key)))
const density = { spring: '标准', print: '舒展', cobalt: '紧凑' }
const shape = { spring: '柔和', print: '方正', cobalt: '轻圆' }
const groups = session.groups.map((group) => ({
  ...group,
  options: [
    ...presets.map((value) => {
      const item = themePresets[value]
      const family = fontFamilies.find((font) => font.value === item.fontFamily)?.label
      const labels = {
        color: item.label,
        type: family + ' · ' + item.fontSize,
        space: density[value] + ' · ' + item.gap,
        component: shape[value] + ' · ' + item.radius,
      }
      return { value, label: labels[group.key] }
    }),
    { value: 'project', label: '项目常用值', disabled: !group.sampled },
    { value: 'keep', label: '保留原样' },
  ],
}))
const mixName = computed(() => preset.value ? themePresets[preset.value].label : groups
  .filter(({ count, key }) => count && mix.value[key] !== 'keep')
  .map(({ key, label, options }) => label + ' ' + options.find((item) => item.value === mix.value[key])?.label).join(' / '))
const system = computed(() => session.compose(mix.value))
watch(mix, reset, { deep: true, flush: 'sync' })
const issue = computed(() => themeInstructionError(instruction.value))
const request = computed(() => system.value.request(instruction.value))
const review = shallowRef<ReturnType<typeof session.review>>()
const selected = ref<string[]>([])
const picked = ref<string>()
const keys = computed(() => review.value?.rows.map((row) => row.key) ?? [])
const sections = computed(() => themeGroups.flatMap(({ key, label }) => {
  const rows = review.value?.rows.filter((item) => item.group === key) ?? []
  const checked = rows.filter((row) => selected.value.includes(row.key)).length
  return rows.length ? [{ key, label, rows, checked }] : []
}))
const preview = computed(() => {
  if (!review.value || stale.value) return
  try {
    const draft = review.value.plan(props.doc, selected.value.length ? selected.value : keys.value)
    const options = original.pages.filter((item) => draft.pages.has(item.id))
      .map((item) => ({ label: item.name, value: item.id }))
    const id = [picked.value, page?.id].find((id) => id && draft.pages.has(id)) ?? options[0].value
    return { draft, options, id, ids: [...draft.pages.get(id)!] }
  } catch (e) {
    return { error: e instanceof Error ? e.message : '无法预览换肤提案' }
  }
})

function reset() {
  review.value = undefined
  selected.value = []
  error.value = ''
  picked.value = undefined
}
function setBusy(value: boolean) {
  busy.value = value
  emit('busy', value)
}
function close() {
  source.value?.cancel()
  emit('close')
}
function invalid() {
  return props.doc !== original || bindingPage.value !== page || props.disabled ||
    !canEdit.value || account.value?.user.id !== owner
}
watch(invalid, (value) => {
  if (!value) return
  stale.value = true
  source.value?.cancel()
  reset()
}, { immediate: true, flush: 'sync' })
onMounted(() => title.value?.focus())

function receive(raw: string) {
  reset()
  if (stale.value || invalid()) return
  try {
    review.value = system.value.review(raw)
    nextTick(() => summary.value?.focus())
    return {
      json: review.value.json,
      lines: review.value.rows.map(({ key, name, after }) => ({ key, label: name, after })),
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '无法读取主题提案'
  }
}
function toggle(rows: { key: string }[], checked: boolean) {
  const chosen = new Set(selected.value)
  for (const { key } of rows) {
    if (checked) chosen.add(key)
    else chosen.delete(key)
  }
  selected.value = [...chosen]
  error.value = ''
}
function apply() {
  if (busy.value || !review.value || !selected.value.length || stale.value || invalid()) return
  try {
    const { command } = review.value.plan(props.doc, selected.value)
    if (!props.execute(command)) {
      error.value = '换肤未应用，请检查当前页面和编辑权限。'
      return
    }
    reset()
    message.success('已应用所选主题变更，可一次撤销')
    close()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '无法应用主题变更'
  }
}
</script>

<template>
  <section class="theme-ai" aria-label="AI 全站换肤">
    <div class="theme-ai-line">
      <strong ref="title" class="theme-ai-title" tabindex="-1">AI 全站换肤</strong>
      <NButton size="small" quaternary @click="close">
        <template #icon><IconArrowLeft aria-hidden="true" /></template>返回
      </NButton>
    </div>
    <NAlert v-if="stale" type="warning" :show-icon="false" role="alert">
      设计或编辑权限已变化，请重新打开全站换肤。
    </NAlert>
    <template v-else>
      <div class="theme-ai-info">
        已有令牌在全站同步。<template v-if="page">新增令牌仅绑定「{{ page.name }}」的可用字段。</template>
        <template v-else-if="doc.pages.length > 1">新增绑定前，请先在目标页面选中一个图层。</template>
        <template v-if="session.skipped || session.protectedCount">
          已跳过 {{ session.skipped }} 个受保护图层、{{ session.protectedCount }} 个受限令牌。
        </template>
        <template v-if="!session.capacity">已达 64 个令牌上限。</template>
      </div>
      <template v-if="session.size">
        <section class="theme-ai-spec" aria-label="视觉设计系统">
          <strong>视觉设计系统</strong>
          <div class="theme-ai-options" role="group" aria-label="换肤预设">
            <NButton
              v-for="(item, key) in themePresets" :key="key" class="theme-ai-option" size="small"
              :aria-pressed="preset === key" :type="preset === key ? 'primary' : 'default'" secondary
              :disabled="busy" @click="mix = themeMix(key)"
            >
              <span class="theme-ai-sample">
                <span class="theme-ai-palette" aria-hidden="true">
                  <span v-for="color in [item.ink, item.paper, item.accent]" :key="color"
                    class="theme-ai-color" :style="{ backgroundColor: color }" />
                </span>
                {{ item.label }}
              </span>
            </NButton>
          </div>
          <div v-for="group in groups" :key="group.key" class="theme-ai-field">
            <div>
              <strong>{{ group.label }}</strong>
              <div class="theme-ai-info">{{ group.count ? group.count + ' 项 · 已绑定 ' + group.bound : '暂无可用项' }}</div>
            </div>
            <NSelect v-if="group.count" v-model:value="mix[group.key]" size="small"
              :aria-label="group.label + '规范'" :options="group.options" :disabled="busy" />
          </div>
          <details class="theme-ai-inventory">
            <summary class="theme-ai-caption">项目样式 · {{ session.size }} 项可用</summary>
            <div class="theme-ai-list" tabindex="0" role="region" aria-label="项目样式清单">
              <div v-for="item in session.inventory" :key="item.key" class="theme-ai-source">
                <strong>{{ item.bound ? '令牌' : '未绑定' }} · {{ item.name }}</strong>
                <div class="theme-ai-values">
                  <span v-for="color in item.colors" :key="color" class="theme-ai-color"
                    :style="{ backgroundColor: color }" aria-hidden="true" />
                  {{ item.values }}{{ item.total ? ' 等 ' + item.total + ' 种' : '' }} · {{ item.count }} 处
                </div>
              </div>
            </div>
          </details>
          <div v-if="Object.values(mix).includes('project')" class="theme-ai-info">
            项目常用值按同用途的桌面样式及令牌引用频次取样，无有效样本的字段保持原样。
          </div>
          <div v-if="!system.size" role="status" class="theme-ai-info">所有可用规范均已保留。</div>
        </section>
        <ProposalThread
          v-model:instruction="instruction" :reviewing="!!review" :review="receive" range="theme"
          :preset-name="mixName"
          ref="source" task-type="theme" :request="request" :ready="!!request" :constraint="system.constraint"
          :offline="system.draft" :offline-disabled="!system.size" @reset="reset" @busy="setBusy"
        >
          <template #prompt>
            <NInput
              v-model:value="instruction" type="textarea" :disabled="busy" :maxlength="600"
              :input-props="{ 'aria-label': '换肤要求', class: 'proposal-input' }" :autosize="{ minRows: 2, maxRows: 4 }"
              placeholder="例如：墨绿配米白，衬线字体，留白宽松"
            />
            <NAlert v-if="issue" type="warning" :show-icon="false" role="alert">{{ issue }}</NAlert>
          </template>
        </ProposalThread>
        <NAlert v-if="error || preview?.error" type="warning" :show-icon="false" role="alert">
          {{ error || preview?.error }}
        </NAlert>
        <template v-if="review">
          <div class="theme-ai-line">
            <strong ref="summary" tabindex="-1" role="status">已选 {{ selected.length }} / {{ keys.length }} 项</strong>
            <NButton size="small" text type="primary" @click="selected = selected.length ? [] : keys.slice(); error = ''">
              {{ selected.length ? '全不选' : '全选' }}
            </NButton>
          </div>
          <div class="theme-ai-checks" role="group" aria-label="按规范选择">
            <NCheckbox v-for="section in sections" :key="section.key"
              :checked="section.checked === section.rows.length"
              :indeterminate="section.checked > 0 && section.checked < section.rows.length"
              @update:checked="toggle(section.rows, $event)">
              {{ section.label }} {{ section.checked }}/{{ section.rows.length }}
            </NCheckbox>
          </div>
          <template v-if="preview?.draft">
            <div class="theme-ai-info">
              {{ selected.length ? '所选预览' : '全部预览，尚未勾选' }} · {{ preview.options.length }} 页 ·
              {{ preview.draft.count }} 处绑定 · 新增 {{ preview.draft.added }} 个令牌
            </div>
            <NSelect v-if="preview.options.length > 1" size="small" aria-label="换肤预览页面"
              :options="preview.options" :value="preview.id" @update:value="picked = $event" />
            <ProposalPreview
              :original="original" :draft="preview.draft.draft" :ids="preview.ids" :page-id="preview.id"
              device="desktop" :assets="assets" mode="redesign"
            />
          </template>
          <div class="theme-ai-info">新增项会同时绑定图层。断点覆盖优先，已存主题不变。请核对配色对比度。</div>
          <div class="theme-ai-rows">
            <div v-for="row in review.rows" :key="row.key" class="theme-ai-row">
              <NCheckbox :checked="selected.includes(row.key)" @update:checked="toggle([row], $event)">
                <span class="theme-ai-name">{{ row.added ? '新增并绑定' : '同步' }} · {{ row.name }}</span>
              </NCheckbox>
              <div class="theme-ai-diff">
                <span v-if="row.color && row.before.startsWith('#')" class="theme-ai-color"
                  :style="{ backgroundColor: row.before }" aria-hidden="true" />
                <span>{{ row.before }} →</span>
                <span v-if="row.color" class="theme-ai-color" :style="{ backgroundColor: row.color }" aria-hidden="true" />
                <strong>{{ row.after }}</strong>
                <span>{{ row.pageCount }} 页 · {{ row.count }} 处{{ row.mixed ? ' · 混合用途' : '' }}</span>
              </div>
            </div>
          </div>
          <div class="theme-ai-line">
            <NButton size="small" @click="reset">放弃提案</NButton>
            <NButton type="primary" size="small" :disabled="!selected.length || !preview?.draft || busy" @click="apply">
              应用所选 · {{ selected.length }}
            </NButton>
          </div>
        </template>
      </template>
      <NAlert v-else type="info" :show-icon="false" role="status">暂无可换肤的图层或令牌引用。</NAlert>
    </template>
  </section>
</template>

<style scoped>
.theme-ai,
.theme-ai-rows,
.theme-ai-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  min-width: 0;
  color: var(--body);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.theme-ai-title {
  font-size: 15px;
}
.theme-ai-spec,
.theme-ai-checks,
.theme-ai-field {
  display: grid;
  gap: 8px;
  align-items: center;
  grid-template-columns: minmax(0, 1fr);
}
.theme-ai-field {
  grid-template-columns: minmax(78px, 1fr) minmax(0, 1.45fr);
}
.theme-ai-checks {
  grid-template-columns: repeat(auto-fit, minmax(94px, 1fr));
}
.theme-ai-inventory {
  color: var(--muted);
  font-size: 12px;
}
.theme-ai-caption {
  cursor: pointer;
  padding-block: 4px;
}
.theme-ai-list {
  max-height: min(32dvh, 260px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.theme-ai-source {
  padding-block: 6px;
  border-bottom: 1px solid var(--line);
}
.theme-ai-values {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.theme-ai-caption:focus-visible,
.theme-ai-list:focus-visible,
.theme-ai-option:focus-visible,
.theme-ai-title:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.theme-ai-line,
.theme-ai-diff {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
}
.theme-ai-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.theme-ai-option.n-button {
  height: 58px;
  padding-inline: 2px;
}
.theme-ai-sample {
  display: grid;
  justify-items: center;
  gap: 6px;
}
.theme-ai-palette {
  display: flex;
  border-radius: 4px;
  overflow: hidden;
  outline: 1px solid var(--line);
}
.theme-ai-color {
  width: 16px;
  height: 14px;
  flex: none;
}
.theme-ai-info,
.theme-ai-diff {
  color: var(--muted);
  line-height: 1.55;
  font-size: 12px;
}
.theme-ai-row {
  border-top: 1px solid var(--line);
  padding-top: 10px;
  gap: 4px;
}
.theme-ai-name {
  white-space: normal;
}
.theme-ai-diff {
  justify-content: flex-start;
  padding-inline-start: 24px;
}
.theme-ai-values .theme-ai-color,
.theme-ai-diff .theme-ai-color {
  border-radius: 3px;
  outline: 1px solid var(--line);
}
</style>
