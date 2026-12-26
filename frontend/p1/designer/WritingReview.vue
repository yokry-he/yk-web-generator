<script setup lang="ts">
import { computed, defineAsyncComponent, inject, onMounted, provide, ref, shallowRef, watchEffect } from 'vue'
import {
  NAlert,
  NButton,
  NCheckbox,
  NEmpty,
  NInput,
  NRadioButton,
  NRadioGroup,
  useMessage,
} from 'naive-ui'
import type { Project } from '../studio'
import type { Command, DesignPage, DesignDoc, Device } from './model'
import { labels } from './canvasStyle'
import { findNode } from './engine'
import { copyTargets, writingRequest, readSuggestions, reviewCommand, type Suggestion } from './writingReview'
import CreationShell from './CreationShell.vue'
import CreationReview from './CreationReview.vue'
import type { CreationTask, Reference } from './creationPlan'
import ProposalThread from './ProposalThread.vue'
import { createJournal, journalKey, journalScopeKey, resumeKey, threadScope, type ProposalVersion } from './proposalJournal'
import { IconHistory } from '@arco-design/web-vue/es/icon'
import type { LayoutIssue } from './layoutAudit'
import { sameSelection, selectionLabel, type QuickSelection } from './selectionQuickAi'

const SelectionReview = defineAsyncComponent(() => import('./SelectionReview.vue'))
const ReferenceDesign = defineAsyncComponent(() => import('./ReferenceDesign.vue'))
const ThemeAssistant = defineAsyncComponent(() => import('./ThemeAssistant.vue'))
const tasks = [
  ['pages', '新建页面', '页面'],
  ['blocks', '追加区块', '区块'],
  ['writing', '改写文案', '文案'],
  ['redesign', '局部重设计', '改版'],
  ['flow', '交互编排', '交互'],
  ['theme', '全站换肤', '换肤'],
  ['reference', '参考图', '参考'],
] as const

const props = defineProps<{
  page: DesignPage
  project: Project
  doc: DesignDoc
  assets: Record<string, string>
  initial: CreationTask | 'theme' | 'reference'
  dock?: HTMLElement | null
  canPin?: boolean
  context?: string
  quick?: QuickSelection
  repair?: LayoutIssue['kind']
  readOnly?: boolean
  device: Device
  selection: string[]
  execute: (command: Command) => boolean
}>()
const emit = defineEmits<{ close: []; pin: []; mode: [typeof props.initial] }>()
const message = useMessage()
const pageId = props.page.id
const mode = ref(props.initial)
const reference = ref<InstanceType<typeof ReferenceDesign>>()
const theme = ref<{ cancel: () => void }>()
const title = props.quick ? 'AI 修改 · ' + tasks.find(([key]) => key === props.initial)?.[1] : 'AI 创作'
const plan = ref<{ count: number; cancel: () => void; apply: () => void }>()
const scope = ref<Reference>(props.quick || props.selection.length ? 'selection' : 'page')
const initialDoc = props.doc
const initialDevice = props.device
const initialPage = props.page
const initialSelection = props.quick?.selection ?? [...props.selection]
const journal = inject(journalKey, createJournal, true)
provide(journalKey, journal)
const snapshot = journal.scope(initialDoc, [props.project.id, pageId, props.device, initialSelection])
provide(journalScopeKey, snapshot)
const resume = shallowRef<ProposalVersion>()
provide(resumeKey, resume)
const session = ref(0)
const historyOpen = ref(false)
const deviceName = { desktop: '桌面', tablet: '平板', mobile: '手机' }[initialDevice]
// 仅用于抽屉本地显示，不拼入任何来源的请求；固定栏由设计器提供同一现场。
const scene = computed(() => {
  const parts = [props.project.name, initialPage.name, deviceName]
  if (!initialSelection.length) parts.push(initialDoc.pages.length + ' 页')
  else if (!props.quick) {
    const first = findNode(initialPage.nodes, initialSelection[0])
    if (first) parts.push(selectionLabel([first]))
    if (initialSelection.length > 1) parts.push('共 ' + initialSelection.length + ' 层')
  }
  return parts.join(' · ')
})
const ranges = { selection: '选区', page: '页面', project: '项目' }
// 只枚举当前画布可直接恢复的范围。面板内另选的图层和断点仍在各自的方案记录中。
const recent = computed(() => {
  const rows: { task: typeof props.initial; range?: Reference; label: string; version: ProposalVersion }[] = []
  for (const [task, label] of tasks) {
    if (task === 'reference' || (props.quick && task !== props.initial)) continue
    if (task === 'redesign' || task === 'flow' || task === 'theme') {
      const key = task === 'theme' ? task : JSON.stringify([initialDevice, initialSelection])
      for (const version of journal.list(threadScope(snapshot, task, key))) rows.push({ task, label, version })
    } else {
      for (const range of Object.keys(ranges) as Reference[]) {
        if (range === 'selection' ? !initialSelection.length : props.quick) continue
        for (const version of journal.list(threadScope(snapshot, task, range)))
          rows.push({ task, range, label: label + ' · ' + ranges[range], version })
      }
    }
  }
  return rows.sort((a, b) => b.version.id - a.version.id)
})
function continueSession(row: typeof recent.value[number]) {
  if (pending.value || unavailable.value || !recent.value.includes(row)) return
  historyOpen.value = false
  reset()
  instruction.value = ''
  if (row.range) scope.value = row.range
  mode.value = row.task
  emit('mode', row.task)
  resume.value = row.version
  session.value++
}
const targets = computed(() => {
  // copyTargets 的空数组表示整页，快捷改写即使丢失选区也不得降级为整页。
  if (scope.value === 'selection' && !initialSelection.length) return []
  return copyTargets(initialPage, scope.value === 'selection' ? initialSelection : [])
})
const opened = ref(false)
const instruction = ref('')
const pending = ref(false)
const error = ref('')
const source = ref<InstanceType<typeof ProposalThread>>()
const suggestions = shallowRef<Suggestion[]>([])
const accepted = ref<string[]>([])
const unavailable = ref('')
watchEffect(() => {
  if (!opened.value || unavailable.value) return
  if (props.readOnly) unavailable.value = '当前为只读状态，无法修改设计。'
  else if (props.quick && !sameSelection(props.quick, props))
    unavailable.value = '设计、断点或选区已更改，请重新打开选区任务。'
  else if (props.doc !== initialDoc || props.page !== initialPage || props.device !== initialDevice ||
    props.selection.length !== initialSelection.length || initialSelection.some((id, i) => props.selection[i] !== id))
    unavailable.value = '设计、断点或选区已更改，请重新打开创作面板。'
  if (unavailable.value) {
    reference.value?.cancel()
    theme.value?.cancel()
    plan.value?.cancel()
    source.value?.cancel()
    reset()
  }
})
const proposed = computed(() => new Map(suggestions.value.map((row) => [row.key, row.text])))
const chosen = computed(() => suggestions.value.filter((row) => accepted.value.includes(row.key)))
const count = computed(() => (mode.value === 'writing' ? chosen.value.length : (plan.value?.count ?? 0)))
const request = computed(
  () =>
    writingRequest(targets.value, instruction.value) +
    (scope.value === 'project'
      ? '\n参考项目（只读）：' +
        JSON.stringify({
          name: props.project.name,
          goal: props.project.goal.slice(0, 400),
          pages: props.doc.pages.map((p) => p.name.slice(0, 40)),
        })
      : ''),
)
onMounted(() => {
  opened.value = true
})
// 已固定时，成功应用将由新的文档快照刷新面板，不要同时关闭助手。
let applied = false
function commit(command: Command) {
  if (!opened.value || props.readOnly || unavailable.value || props.doc !== initialDoc ||
      props.page !== initialPage || props.device !== initialDevice ||
      props.selection.length !== initialSelection.length || initialSelection.some((id, i) => props.selection[i] !== id))
    return false
  applied = props.execute(command)
  return applied
}
function close() {
  if (props.dock) {
    if (applied) return
    emit('close')
    return
  }
  reference.value?.cancel()
  theme.value?.cancel()
  plan.value?.cancel()
  source.value?.cancel()
  opened.value = false
}
function reset() {
  error.value = ''
  accepted.value = []
  suggestions.value = []
}
function review(response: string) {
  reset()
  try {
    suggestions.value = readSuggestions(response, targets.value)
    if (!suggestions.value.length) {
      message.info('提案未改变原文')
      return
    }
    return {
      json: JSON.stringify({ changes: suggestions.value }),
      lines: suggestions.value.map(({ key, text }) => ({ key, label: key, after: text })),
    }
  } catch (e) {
    error.value = (e as Error).message
  }
}
function apply() {
  if (!count.value || pending.value || !opened.value || unavailable.value || props.readOnly) return
  if (mode.value !== 'writing') return plan.value?.apply()
  try {
    if (pageId !== props.page.id || initialDoc !== props.doc) throw Error('设计已变化，请重新打开')
    if (scope.value === 'selection' && !props.selection.length) throw Error('选区已清空，请重新选择图层')
    const ids = scope.value === 'selection' ? props.selection : []
    const command = reviewCommand(props.page, ids, targets.value, chosen.value)
    if (commit(command)) {
      message.success('已更新 ' + chosen.value.length + ' 处文案')
      close()
    }
  } catch (e) {
    error.value = (e as Error).message
  }
}
</script>
<template>
  <CreationShell :opened="opened" :title="title" :dock="dock" :can-pin="canPin && !quick"
    :context="context" @pin="emit('pin')" @close="close" @leave="emit('close')">
      <NAlert v-if="unavailable" role="alert" type="warning" :show-icon="false">{{ unavailable }}</NAlert>
      <div v-else :key="session" class="writing-body">
        <div v-if="!dock || recent.length" class="writing-range writing-scene">
          <span v-if="!dock" class="writing-scene-label" :title="scene">{{ scene }}</span>
          <NButton v-if="recent.length" text type="primary" size="small" :aria-expanded="historyOpen"
            :disabled="pending" @click="historyOpen = !historyOpen">
            <template #icon><IconHistory /></template>会话历史 · {{ recent.length }}
          </NButton>
        </div>
        <section v-if="historyOpen && recent.length" class="writing-history" aria-label="当前现场的会话历史">
          <div v-for="row in recent" :key="row.version.id" class="writing-session">
            <span><strong>{{ row.label }} · 方案 {{ row.version.id }}</strong><br>{{ row.version.title }}</span>
            <NButton size="small" secondary type="primary" :disabled="pending"
              :aria-label="'继续会话 ' + row.version.id" @click="continueSession(row)">继续</NButton>
          </div>
        </section>
        <div v-if="quick" class="writing-selection">
          <strong>仅当前选区</strong>
          <span>{{ quick.label }}</span>
        </div>
        <NRadioGroup
          v-else
          class="writing-tasks"
          v-model:value="mode"
          size="small"
          aria-label="创作任务"
          :disabled="pending"
          @update:value="reset(); emit('mode', mode)"
        >
          <NRadioButton
            v-for="[value, label, short] in tasks"
            :key="value"
            class="writing-task"
            :value="value"
            :aria-label="label"
          >
            <span class="writing-task-long">{{ label }}</span>
            <span class="writing-task-short">{{ short }}</span>
          </NRadioButton>
        </NRadioGroup>
        <div v-if="!quick && mode !== 'redesign' && mode !== 'flow' && mode !== 'theme' && mode !== 'reference'" class="writing-range">
          <strong>参考范围</strong>
          <NRadioGroup
            v-model:value="scope"
            size="small"
            aria-label="参考范围"
            :disabled="pending"
            @update:value="reset"
          >
            <NRadioButton value="selection" :disabled="!selection.length">选区</NRadioButton>
            <NRadioButton value="page">页面</NRadioButton>
            <NRadioButton value="project">项目</NRadioButton>
          </NRadioGroup>
        </div>
        <ReferenceDesign
          v-if="mode === 'reference'"
          ref="reference"
          :doc="doc" :page="page" :project="project" :assets="assets" :selection="selection"
          :execute="commit" :disabled="readOnly || !!unavailable"
          @busy="pending = $event" @close="close"
        />
        <ThemeAssistant
          v-else-if="mode === 'theme'"
          ref="theme"
          :doc="doc"
          :page-id="page.id"
          :execute="commit"
          :disabled="readOnly"
          @busy="pending = $event"
          @close="close"
        />
        <SelectionReview
          v-else-if="mode === 'redesign' || mode === 'flow'"
          ref="plan"
          :key="mode"
          :mode="mode"
          :fixed-selection="!!quick"
          :repair="repair"
          :page="page"
          :doc="doc"
          :assets="assets"
          :device="device"
          :selection="selection"
          :execute="commit"
          @busy="pending = $event"
          @close="close"
        />
        <CreationReview
          v-else-if="mode !== 'writing'"
          ref="plan"
          :key="mode"
          :mode="mode"
          :scope="scope"
          :page="page"
          :project="project"
          :doc="doc"
          :assets="assets"
          :selection="selection"
          :execute="commit"
          @busy="pending = $event"
          @close="close"
        />
        <template v-else>
          <div class="writing-range">
            <strong>{{ scope === 'selection' ? '当前选区' : '当前页面' }} · {{ targets.length }} 处</strong
            ><span>最多 12 处</span>
          </div>
          <NEmpty
            v-if="!targets.length"
            :description="quick ? '选区内没有可改写的文案，请选择未设置局部格式的标题、正文或按钮' : '当前范围没有可单独编辑的标题、正文或按钮'"
          />
          <template v-else>
            <NInput
              v-model:value="instruction"
              :disabled="pending"
              type="textarea"
              placeholder="例如：保留原意，让标题更简洁，按钮更明确"
              :maxlength="300"
              :autosize="{ minRows: 2, maxRows: 5 }"
              :input-props="{ 'aria-label': '改写要求', class: 'proposal-input' }"
              @update:value="reset"
            />
            <ProposalThread
              :key="scope"
              :range="scope"
              v-model:instruction="instruction"
              ref="source"
              task-type="writing"
              :reviewing="!!suggestions.length"
              :request="request"
              :ready="!!instruction.trim()"
              @reset="reset"
              @busy="pending = $event"
              :review="review"
            />
          </template>
          <NAlert v-if="error" role="alert" type="warning" :show-icon="false">{{ error }}</NAlert>
          <div v-if="targets.length" class="writing-range" role="status">
            <strong>{{ suggestions.length ? '改动对照' : '原文' }}</strong
            ><span v-if="suggestions.length">已选 {{ chosen.length }} / {{ suggestions.length }}</span>
          </div>
          <template v-for="row in targets" :key="row.key">
            <div v-if="!suggestions.length || proposed.has(row.key)" class="writing-row">
              <NCheckbox
                v-if="proposed.has(row.key)"
                :checked="accepted.includes(row.key)"
                @update:checked="
                  accepted = $event ? [...accepted, row.key] : accepted.filter((k) => k !== row.key)
                "
                >{{ row.key }} · {{ labels[row.kind] }}</NCheckbox
              >
              <strong v-else>{{ row.key }} · {{ labels[row.kind] }}</strong>
              <p class="writing-previous">{{ row.text }}</p>
              <p v-if="proposed.has(row.key)" class="writing-next">{{ proposed.get(row.key) }}</p>
            </div>
          </template>
        </template>
      </div>
      <template v-if="mode !== 'theme' && mode !== 'reference'" #footer>
        <div class="writing-line">
          <NButton @click="close">取消</NButton>
          <NButton type="primary" :disabled="!!unavailable || !count || pending" @click="apply"
            >应用所选{{ count ? ' · ' + count : '' }}</NButton
          >
        </div>
      </template>
  </CreationShell>
</template>
<style scoped>
.writing-body { container-type: inline-size; }
.writing-scene, .writing-history { overflow-wrap: anywhere; }
.writing-scene-label { flex: 1 1 160px; min-width: 0; line-height: 1.5; }
.writing-history {
  display: grid;
  gap: 10px;
  max-height: min(34dvh, 300px);
  overflow: auto;
  font-size: 13px;
  padding: 4px;
}
.writing-session {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
}
.writing-body .writing-tasks {
  display: flex;
}
.writing-selection {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 10px;
  font-size: 13px;
  overflow-wrap: anywhere;
  color: var(--body);
  border-bottom: 1px solid var(--line);
  padding-bottom: 12px;
}
.writing-tasks .writing-task {
  flex: 1 0 auto;
  padding-inline: 4px;
  text-align: center;
}
.writing-task-short {
  display: none;
}
@container (max-width: 485px) {
  .writing-task-long {
    display: none;
  }
  .writing-task-short {
    display: inline;
  }
  .writing-tasks .writing-task {
    padding-inline: 3px;
  }
}
.writing-body,
.writing-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  color: var(--body);
}
.writing-range,
.writing-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  color: var(--muted);
  font-size: 13px;
}
.writing-row {
  border-top: 1px solid var(--line);
  padding-top: 12px;
  gap: 6px;
}
.writing-previous,
.writing-next {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 0;
  line-height: 1.6;
}
.writing-previous {
  color: var(--muted);
}
.writing-next {
  padding: 8px 12px;
  color: var(--body);
  border-inline-start: 2px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 6%, transparent);
}
</style>
