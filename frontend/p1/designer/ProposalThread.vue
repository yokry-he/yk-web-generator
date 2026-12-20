<script setup lang="ts">
import { computed, inject, nextTick, ref, shallowRef } from 'vue'
import { NAlert, NButton, NSelect } from 'naive-ui'
import { IconHistory, IconSwap, IconSend, IconUndo } from '@arco-design/web-vue/es/icon'
import type { CreationTask } from './creationPlan'
import CreationSource from './CreationSource.vue'
import {
  compareVersions, conversation, createJournal, journalKey, journalScopeKey, revisionRequest,
  type ProposalVersion, type ReviewedProposal,
} from './proposalJournal'

const props = defineProps<{
  taskType: CreationTask | 'theme'
  presetName?: string
  range: string
  request: string
  ready: boolean
  reviewing: boolean
  constraint?: object
  offline?: () => string
  offlineDisabled?: boolean
  refine?: (json: string, instruction: string) => string
  review: (value: string, keepChoices?: boolean) => ReviewedProposal | undefined
  initialMode?: string
  alternatives?: (reviewed?: string) => (ReviewedProposal & { title: string })[]
}>()
const instruction = defineModel<string>('instruction', { required: true })
const emit = defineEmits<{ reset: []; busy: [boolean] }>()
const journal = inject(journalKey, createJournal, true)
// 范围改变时由父组件的 key 重建整个输入区，取消原请求和旧交接编号。
const scope = JSON.stringify([inject(journalScopeKey, ''), props.taskType, props.range])
const versions = computed(() => journal.list(scope))
const reviewed = shallowRef<ProposalVersion>()
// 预设和交互目标在父组件内变化时也会撤销预览，不能再对已撤销的结果续改。
const active = computed(() => props.reviewing ? reviewed.value : undefined)
const base = shallowRef<ProposalVersion>()
const source = ref<InstanceType<typeof CreationSource>>()
const container = ref<HTMLElement>()
const busy = ref(false)
const expanded = ref(false)
const candidates = shallowRef<{ title: string; version: ProposalVersion }[]>([])
const variantError = ref('')
const optionsBar = ref<HTMLElement>()
function pickCandidate(version: ProposalVersion) {
  if (busy.value || !versions.value.includes(version)) return
  if (props.review(version.json, true)) reviewed.value = version
}
function explore(seed?: ProposalVersion) {
  if (!props.alternatives || busy.value) return
  variantError.value = ''
  try {
    const options = props.alternatives(seed?.json)
    if (!options.length) throw Error('当前范围没有适用的排版改动')
    candidates.value = options.map(({ title, json, lines }) => ({
      title, version: journal.add(scope, { json, lines }, title + ' · 智能排版', seed?.id),
    }))
    expanded.value = false
    pickCandidate(candidates.value[0].version)
    if (options.length < 3) variantError.value = '已合并没有差异的排版方案。'
    void nextTick(() => {
      optionsBar.value?.focus({ preventScroll: true })
      optionsBar.value?.scrollIntoView?.({ block: 'start', behavior: 'instant' })
    })
  } catch (e) {
    variantError.value = (e as Error).message
  }
}
const timeline = ref(false)
const turns = computed(() => conversation(versions.value, active.value ?? base.value ?? versions.value[0]))
const left = ref(0)
const right = ref(0)
const mount = ref(0)
const initialMode = ref(props.initialMode)
const options = computed(() => versions.value.map(({ id, title }) => ({ label: '方案 ' + id + ' · ' + title, value: id })))
const pair = computed(() => {
  if (!expanded.value) return
  const a = versions.value.find((v) => v.id === left.value)
  const b = versions.value.find((v) => v.id === right.value)
  if (a && b && a !== b) return compareVersions(a, b)
})
const context = computed(() => {
  if (!base.value || !props.ready) return { text: props.request }
  try {
    return { text: revisionRequest(props.request, base.value) }
  } catch (e) {
    return { text: '', reason: (e as Error).message }
  }
})
function reset() {
  candidates.value = []
  variantError.value = ''
  reviewed.value = undefined
  emit('reset')
}
function onResult(raw: string) {
  if (context.value.reason) return
  const result = props.review(raw)
  if (!result) return
  const label = source.value?.mode === 'rules' && !base.value && props.taskType !== 'pages' && props.taskType !== 'blocks'
    ? props.presetName || '快速草拟' : instruction.value.trim().slice(0, 60) || '导入提案'
  reviewed.value = journal.add(scope, result, label, base.value?.id)
  expanded.value = false
}
function toggle() {
  timeline.value = false
  if (!expanded.value) {
    right.value = active.value?.id ?? versions.value[0].id
    left.value = versions.value.find((v) => v.id !== right.value)?.id ?? 0
  }
  expanded.value = !expanded.value
}
async function restart(parent?: ProposalVersion) {
  if (busy.value || (parent && !versions.value.includes(parent))) return
  const previous = source.value?.mode
  initialMode.value = parent ? (previous === 'rules' && !props.refine ? 'manual' : previous) : props.initialMode
  reset()
  base.value = parent
  timeline.value = false
  expanded.value = false
  instruction.value = ''
  mount.value++
  await nextTick()
  const input = container.value?.parentElement?.querySelector<HTMLTextAreaElement>('.proposal-input')
  input?.focus()
}
async function restore(version: ProposalVersion) {
  if (busy.value || !versions.value.includes(version)) return
  await restart()
  // 历史只存数据，不存已批准的命令；重新解析以恢复本次选区的校验和默认勾选规则。
  if (source.value && props.review(version.json)) reviewed.value = version
}
function forget() {
  journal.clear(scope)
  void restart()
}
function refine() {
  if (!base.value || !props.refine || !props.ready) throw Error('请填写本轮修改要求')
  return props.refine(base.value.json, instruction.value)
}
defineExpose({ cancel: () => source.value?.cancel() })
</script>

<template>
  <div ref="container" class="proposal-thread">
    <div v-if="base" class="thread-context">
      <span class="thread-title">
        <strong>基于方案 {{ base.id }} 继续修改</strong>
        <span>{{ base.title }} · {{ base.lines.length }} 项改动</span>
      </span>
      <NButton text type="primary" size="small" :disabled="busy" @click="restart()">独立创作</NButton>
    </div>
    <div v-if="base && !active && refine && source?.mode === 'rules'" class="thread-actions">
      <NButton v-for="text in ['标题居中', '标题加粗', '正文左对齐']" :key="text" size="tiny"
        :disabled="busy || !!instruction.trim()" @click="instruction = text">{{ text }}</NButton>
    </div>
    <CreationSource
      :key="mount"
      ref="source"
      :task-type="taskType"
      :initial-mode="initialMode"
      :request="context.text"
      :ready="ready && !context.reason"
      :constraint="constraint"
      :offline="base ? (props.refine ? refine : undefined) : offline"
      :offline-disabled="base ? !ready || !!context.reason : offlineDisabled"
      @reset="reset"
      @busy="busy = $event; emit('busy', $event)"
      @result="onResult"
    >
      <template #rules>
        <slot v-if="base && props.refine" name="prompt" />
        <template v-else>
          <slot name="rules" />
          <NButton v-if="alternatives" size="small" block secondary type="primary" class="thread-generate"
            :disabled="busy || offlineDisabled" @click="explore()">智能排版 · 生成三版</NButton>
        </template>
      </template>
      <template #prompt><slot name="prompt" /></template>
    </CreationSource>
    <div v-if="alternatives && active && !candidates.length" class="thread-controls">
      <NButton text type="primary" size="small" :disabled="busy" @click="explore(active)">基于提案衍生三版</NButton>
      <span class="thread-note">本地排版</span>
    </div>
    <div v-if="candidates.length && active" ref="optionsBar"
      class="thread-options" data-proposal-options tabindex="-1" role="group" aria-label="排版方案">
      <NButton v-for="{ title, version } in candidates" :key="version.id"
        :aria-pressed="active === version" :disabled="busy || !versions.includes(version)"
        :type="active === version ? 'primary' : 'default'" size="small" @click="pickCandidate(version)">
        {{ title }}
      </NButton>
    </div>
    <NAlert v-if="variantError" role="status" :show-icon="false">{{ variantError }}</NAlert>
    <NAlert v-if="context.reason" type="warning" role="alert" :show-icon="false">{{ context.reason }}</NAlert>
    <section v-if="versions.length" class="thread-journal" aria-label="本次设计的方案记录">
      <div class="thread-controls">
        <NButton size="small" text :aria-expanded="expanded" @click="toggle">
          <template #icon><IconHistory /></template>方案记录 · {{ versions.length }}
        </NButton>
        <NButton size="small" text :aria-expanded="timeline" @click="timeline = !timeline; expanded = false">
          修改脉络
        </NButton>
        <NButton v-if="versions.length > 1 && !expanded" size="small" text type="primary" @click="toggle">
          <template #icon><IconSwap /></template>对比方案
        </NButton>
        <NButton v-if="active" size="small" type="primary" secondary :disabled="busy" @click="restart(active)">
          <template #icon><IconSend /></template>继续修改
        </NButton>
      </div>
      <div v-if="active" class="thread-reply" role="status">
        <span v-if="active.parent">方案 {{ active.parent }} → </span>方案 {{ active.id }} · {{ active.title }} · {{ active.lines.length }} 项改动
      </div>
      <div v-if="timeline" class="thread-diffs thread-history" role="region" aria-label="当前方案的修改脉络" tabindex="0">
        <span v-if="turns[0]?.parent" class="thread-note">更早的方案已移出记录</span>
        <div v-for="turn in turns" :key="turn.id" class="thread-turn">
          <strong>{{ turn.title }}</strong>
          <div class="thread-controls">
            <span>方案 {{ turn.id }} · {{ turn.lines.length }} 项改动</span>
            <NButton text type="primary" size="small" :disabled="busy" :aria-label="'从方案 ' + turn.id + ' 续改'"
              @click="restart(turn)">从此续改</NButton>
          </div>
          <span v-for="line in turn.lines.slice(0,2)" :key="line.key" class="thread-note">
            {{ line.label.slice(0,40) }} · {{ line.after.slice(0,80) }}{{ line.after.length > 80 ? '…' : '' }}
          </span>
        </div>
      </div>
      <div v-if="expanded" class="thread-log">
        <div v-if="versions.length > 1" class="thread-pair">
          <NSelect v-model:value="left" aria-label="对比左侧方案" size="small" :options="options" />
          <NSelect v-model:value="right" aria-label="对比右侧方案" size="small" :options="options" />
        </div>
        <div v-if="pair?.length" class="thread-diffs" tabindex="0" role="region" aria-label="方案差异">
          <div v-for="row in pair" :key="row.key" class="thread-pair">
            <div v-for="(item, i) in [row.first, row.second]" :key="i" class="thread-value">
              <strong v-if="item">{{ item.label }}</strong>
              <span>{{ item?.after ?? '无改动' }}</span>
            </div>
          </div>
        </div>
        <span v-else-if="versions.length > 1" role="status">{{ pair ? '两版内容一致' : '请选择两个不同的方案' }}</span>
        <div v-for="entry in versions" :key="entry.id" class="thread-entry">
          <span class="thread-title">
            <strong>方案 {{ entry.id }}<template v-if="entry.parent"> · 基于方案 {{ entry.parent }}</template></strong>
            <span>{{ entry.title }}</span>
          </span>
          <NButton text size="small" :aria-label="'基于方案 ' + entry.id + ' 新建分支'" :disabled="busy"
            @click="restart(entry)">分支续改</NButton>
          <NButton size="small" :aria-label="'审阅方案 ' + entry.id" :disabled="busy" @click="restore(entry)">
            <template #icon><IconUndo /></template>重新审阅
          </NButton>
        </div>
        <div class="thread-controls">
          <span>本次编辑 · 最近 8 个方案</span>
          <NButton size="small" text :disabled="busy" @click="forget">清空当前记录</NButton>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.proposal-thread, .thread-journal, .thread-log, .thread-value, .thread-title {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.proposal-thread { container-type: inline-size; }
.thread-generate { margin-block: 10px; }
.thread-actions { display:flex; flex-wrap:wrap; gap:6px; }
.thread-history { padding: 2px 6px; }
.thread-turn {
  display:grid; gap:5px; padding:8px 12px; color:var(--body);
  border-inline-start:2px solid var(--line);
}
.thread-turn:last-child { border-color:var(--accent); background:var(--subtle); }
.thread-note { font-size: 12px; color: var(--muted); }
.thread-options { scroll-margin-top: 12px; display: grid; grid-auto-columns: minmax(0, 1fr); grid-auto-flow: column; gap: 6px; }
.thread-journal, .thread-context {
  font-size: 13px;
  color: var(--muted);
  padding-block: 10px;
  border-block: 1px solid var(--line);
}
.thread-controls, .thread-context, .thread-entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.thread-title { gap: 2px; flex: 1 1 120px; }
.thread-reply, .thread-value { color: var(--body); white-space: pre-wrap; }
.thread-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.thread-diffs {
  max-height: min(34dvh, 300px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.thread-value {
  white-space: pre-wrap;
  background: var(--subtle);
  padding: 8px;
  margin-bottom: 6px;
  align-content: start;
  gap: 4px;
}
.thread-value + .thread-value { background: color-mix(in srgb, var(--accent) 7%, var(--surface)); }
@container (max-width: 365px) {
  .thread-controls { justify-content: flex-start; }
  .thread-value { padding: 6px; font-size: 12px; }
}
</style>
