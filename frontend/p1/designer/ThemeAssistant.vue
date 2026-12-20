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
import { themeInstructionError, themePresets, themeSession, type ThemePreset } from './themeProposal'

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
const preset = ref<ThemePreset>('spring')
const issue = computed(() => themeInstructionError(instruction.value))
const request = computed(() => session.request(instruction.value))
const review = shallowRef<ReturnType<typeof session.review>>()
const selected = ref<string[]>([])
const picked = ref<string>()
const keys = computed(() => review.value?.rows.map((row) => row.key) ?? [])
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
    review.value = session.review(raw)
    nextTick(() => summary.value?.focus())
    return {
      json: review.value.json,
      lines: review.value.rows.map(({ key, name, after }) => ({ key, label: name, after })),
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '无法读取主题提案'
  }
}
function toggle(key: string, checked: boolean) {
  selected.value = checked ? [...selected.value, key] : selected.value.filter((k) => k !== key)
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
        <ProposalThread
          v-model:instruction="instruction" :reviewing="!!review" :review="receive" range="theme"
          :preset-name="themePresets[preset].label"
          ref="source" task-type="theme" :request="request" :ready="!!request" :constraint="session.constraint"
          :offline="() => session.preset(preset)" @reset="reset" @busy="setBusy"
        >
          <template #rules>
            <div class="theme-ai-options" role="group" aria-label="换肤预设">
              <NButton
                v-for="(item, key) in themePresets" :key="key" class="theme-ai-option" size="small"
                :aria-pressed="preset === key" :type="preset === key ? 'primary' : 'default'" secondary
                @click="preset = key; reset()"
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
          </template>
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
              <NCheckbox :checked="selected.includes(row.key)" @update:checked="toggle(row.key, $event)">
                <span class="theme-ai-name">{{ row.added ? '新增并绑定' : '同步' }} · {{ row.name }}</span>
              </NCheckbox>
              <div class="theme-ai-diff">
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
</style>
