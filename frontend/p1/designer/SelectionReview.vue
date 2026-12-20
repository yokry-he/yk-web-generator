<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, shallowRef, watch } from 'vue'
import {
  NAlert,
  NButton,
  NCheckbox,
  NEmpty,
  NInput,
  NRadioButton,
  NRadioGroup,
  NSelect,
  type InputInst,
  useMessage,
} from 'naive-ui'
import type { Command, DesignDoc, DesignNode, DesignPage, Device, FlowStep } from './model'
import { labels } from './canvasStyle'
import ProposalThread from './ProposalThread.vue'
import { invalidSelectionRef } from './selectionQuickAi'
import { styleAlternatives } from './styleAlternatives'
import { repairInstruction, type LayoutIssue } from './layoutAudit'
import {
  stylePalettes,
  styleTargets,
  styleRequest,
  draftStyle,
  refineStyle,
  readStyle,
  prepareStyle,
  styleSchema,
  validStyleInstruction,
} from './redesign'
import {
  flowTargets,
  flowRequest,
  draftFlow,
  readFlow,
  prepareFlow,
  flowSchema,
  validFlowInstruction,
} from './flowProposal'

const ProposalPreview = defineAsyncComponent(() => import('./ProposalPreview.vue'))
const props = defineProps<{
  mode: 'flow' | 'redesign'
  page: DesignPage
  doc: DesignDoc
  assets: Record<string, string>
  selection: string[]
  fixedSelection?: boolean
  repair?: LayoutIssue['kind']
  device: Device
  execute: (command: Command) => boolean
}>()
const emit = defineEmits<{ close: []; busy: [boolean] }>()
const message = useMessage()
const source = ref<InstanceType<typeof ProposalThread>>()
const original = { doc: props.doc, page: props.page, selection: [...props.selection], device: props.device }
const design = props.mode === 'redesign'
const committed = ref(false)
const stale = computed(
  () =>
    !committed.value &&
    (props.doc !== original.doc ||
      props.page.id !== original.page.id ||
      props.device !== original.device ||
      props.selection.length !== original.selection.length ||
      props.selection.some((id, i) => original.selection[i] !== id)),
)
const device = ref<Device>(props.device)
const busy = ref(false)
const error = ref('')
function setBusy(value: boolean) {
  busy.value = value
  emit('busy', value)
}
const instruction = ref(props.repair
  ? repairInstruction(props.repair)
  : '')
// 整组排版不接受单层编号。切换来源保留各自草稿，避免精确指令污染预设，也不自动外发本地要求。
const layoutInstruction = ref('')
const palette = ref<Parameters<typeof draftStyle>[1]>('clean')
const action = ref<Parameters<typeof draftFlow>[1]>('notice')
const steps = [
  { label: '显示提示', value: 'notice' },
  { label: '显示并滚动', value: 'reveal' },
  { label: '切换显隐', value: 'toggle' },
  { label: '跳转页面', value: 'navigate' },
]
const notice = ref('操作成功')
const destination = ref<string | null>(null)
const layerOptions = computed(() => {
  const options: { value: string; label: string; disabled: boolean }[] = []
  function visit(nodes: DesignNode[], path: string) {
    for (const node of nodes) {
      if (!design && !['section', 'button', 'form'].includes(node.kind)) continue
      const title = (node.name || node.text || labels[node.kind]).slice(0, 36)
      const disabled = !!(node.locked || node.hidden || node.reusable || node.kind === 'instance')
      options.push({ value: node.id, label: path + title, disabled })
      if (!disabled && node.children.length) visit(node.children, title + ' / ')
    }
  }
  visit(original.page.nodes, '')
  return options
})
function initialIds() {
  // 快捷入口固定选区，由任务本身筛选有效目标，不必构建全页的候选图层列表。
  if (props.fixedSelection) return original.selection
  const available = new Set(layerOptions.value.filter((option) => !option.disabled).map((option) => option.value))
  return original.selection.filter((id) => available.has(id))
}
const ids = ref(initialIds())
const range = computed(() => JSON.stringify([device.value, ids.value]))
const styles = computed(() => styleTargets(original.page, ids.value, device.value, original.doc))
const flows = computed(() => flowTargets(original.doc, original.page, ids.value, device.value))
const contextRows = computed(() => design ? styles.value.layers : flows.value.triggers)
const eligible = computed(() => contextRows.value.length)
const referenceEntries = computed(() => design
  ? styles.value.layers
  : [...flows.value.triggers, ...flows.value.sections, ...flows.value.pages])
const invalidRef = computed(() => invalidSelectionRef(instruction.value, referenceEntries.value))
const invalidLayoutRef = computed(() => invalidSelectionRef(layoutInstruction.value, referenceEntries.value))
const rangeWarning = '编号不在本次范围内，请核对匿名结构或重新插入编号。'
const destinations = computed(() =>
  (action.value === 'navigate' ? flows.value.pages.filter((p) => !p.current) : flows.value.sections).map(
    ({ key, label }) => ({
      value: key,
      label,
    }),
  ),
)
const target = computed(() => {
  if (destination.value) return destination.value
  if (action.value === 'navigate') return destinations.value[0]?.value
  return flows.value.sections.find((s) => s.hidden)?.key ?? destinations.value[0]?.value
})
const offlineDisabled = computed(
  () => design ? invalidLayoutRef.value : action.value === 'notice' ? !notice.value.trim() : !target.value,
)
const request = computed(() =>
  design ? styleRequest(styles.value, instruction.value) : flowRequest(flows.value, instruction.value),
)
const canSend = computed(
  () =>
    !!instruction.value.trim() &&
    (design
      ? validStyleInstruction(styles.value, instruction.value)
      : validFlowInstruction(flows.value, instruction.value)),
)
const references = computed(() => referenceEntries.value.map(({ key, label }) => ({ value: key, label })))
const prompt = ref<InputInst | null>(null)
async function insertReference(key: string) {
  const input = prompt.value?.textareaElRef
  if (!input) return
  const start = input.selectionStart
  const updated = input.value.slice(0, start) + key + input.value.slice(input.selectionEnd)
  if (updated.length > 600) return message.warning('创作要求不能超过 600 字')
  instruction.value = updated
  await nextTick()
  input.focus()
  input.setSelectionRange(start + key.length, start + key.length)
}
function alternatives(reviewed?: string) {
  return styleAlternatives(styles.value, palette.value, layoutInstruction.value, reviewed)
}
function selectPage() {
  ids.value = original.page.nodes.filter((item) =>
    !item.hidden && !item.locked && !item.reusable && item.kind !== 'instance').map((item) => item.id)
}
function offline() {
  return design
    ? layoutInstruction.value.trim() ? alternatives()[0]?.json ?? '{"styles":[]}' : draftStyle(styles.value, palette.value)
    : draftFlow(flows.value, action.value, target.value ?? '', notice.value)
}

type Review =
  | { mode: 'redesign'; rows: ReturnType<typeof readStyle> }
  | { mode: 'flow'; rows: ReturnType<typeof readFlow> }
const result = shallowRef<Review>()
const accepted = ref<string[]>([])
function clear() {
  error.value = ''
  result.value = undefined
  accepted.value = []
}
watch(range, () => {
  // 改版范围内的编号会重新分配，沿用旧指令会让相同的 L1/T1 指向不同的对象。
  const staleDrafts = [instruction, layoutInstruction].filter((draft) => /[LTSPG]\d+/i.test(draft.value.normalize('NFKC')))
  for (const draft of staleDrafts) draft.value = ''
  if (staleDrafts.length) message.info('范围已更改，请重新指定指令中的对象编号')
})
watch([ids, device, action], () => {
  destination.value = null
  clear()
})
watch([palette, notice, destination, instruction, layoutInstruction], clear)
watch(stale, (expired) => {
  if (expired) {
    source.value?.cancel()
    clear()
  }
})
// 同一组候选的图层集合可能不同；来回切换时仍保留用户明确排除的项。
const skipped = new Set<string>()
function review(raw: string, keepChoices = false) {
  if (keepChoices && result.value?.mode === 'redesign') {
    for (const { key } of result.value.rows) {
      if (accepted.value.includes(key)) skipped.delete(key)
      else skipped.add(key)
    }
  } else skipped.clear()
  clear()
  try {
    const proposal: Review = design
      ? { mode: 'redesign', rows: readStyle(raw, styles.value) }
      : { mode: 'flow', rows: readFlow(raw, flows.value) }
    if (!proposal.rows.length) {
      message.info('提案与当前设计相同')
      return
    }
    result.value = proposal
    // 原链接和原步骤只能逐项确认替换，不能由“全选新增”隐式覆盖。
    accepted.value = defaults.value.filter((key) => !skipped.has(key))
    // 交互审阅行带有本机标签；续改只回传已校验的匿名步骤，绝不序列化原生命令。
    let json: string
    if (proposal.mode === 'redesign') {
      json = JSON.stringify({ styles: proposal.rows.map(({ key, style }) => ({ key, style })) })
    } else {
      const items: { key: string; steps: Pick<FlowStep, 'action' | 'target'>[] }[] = JSON.parse(raw).flows
      const changed = items.filter((item) => proposal.rows.some((row) => row.key === item.key))
      // 手动导入或离线提示可能包含本机原文。保留本次采纳能力，但不让它随上一版 JSON 进入下一轮。
      if (changed.some(({ steps }) => steps.some((step) =>
        step.action === 'notice' && !validFlowInstruction(flows.value, step.target)))) {
        message.info('提示内容仅限本机审阅，未加入续改记录')
        return
      }
      json = JSON.stringify({ flows: changed })
    }
    return { json, lines: proposal.rows.map(({ key, label, after }) => ({ key, label, after })) }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '提案格式不正确'
  }
}
const defaults = computed(
  () =>
    result.value?.rows
      .filter((row) => !('replaces' in row && (row.replaces || row.warnings.length)))
      .map((row) => row.key) ?? [],
)
const count = computed(() => (draft.value?.command && !stale.value ? accepted.value.length : 0))
const draft = computed(() => {
  const plan = result.value
  if (!plan || !accepted.value.length || stale.value) return
  const selected = new Set(accepted.value)
  try {
    const { doc, page } = original
    const { command, draft: snapshot } =
      plan.mode === 'flow'
        ? prepareFlow(
            doc,
            page,
            flows.value,
            plan.rows.filter((row) => selected.has(row.key)),
          )
        : prepareStyle(
            doc,
            page,
            styles.value,
            plan.rows.filter((row) => selected.has(row.key)),
          )
    const changed = command.commands.flatMap((c) => (c.type === 'patch' ? [c.id] : []))
    return { command, ids: changed, doc: snapshot }
  } catch (e) {
    return { error: e instanceof Error ? e.message : '无法预演这些更改' }
  }
})
function apply() {
  if (busy.value || stale.value || !draft.value?.command) return
  const total = count.value
  if (props.execute(draft.value.command)) {
    committed.value = true
    message.success(design ? '已更新 ' + total + ' 个图层' : '已更新 ' + total + ' 处交互')
    emit('close')
  }
}
defineExpose({ apply, count, cancel: () => source.value?.cancel() })
</script>
<template>
  <div class="selection-review">
    <NAlert v-if="stale" type="warning" role="alert" :show-icon="false"
      >设计或选区已更改，请重新打开创作面板。</NAlert
    >
    <template v-else>
      <div class="selection-scope">
        <div class="selection-line">
          <strong>{{ design ? '改版范围' : '触发图层' }}</strong>
          <NButton v-if="design && !fixedSelection" text size="small" type="primary" :disabled="busy"
            @click="selectPage">选择本页</NButton>
          <span>{{ eligible }} 个{{ design ? '可编辑图层' : '按钮或表单' }}</span>
        </div>
        <NSelect
          v-if="!fixedSelection"
          v-model:value="ids"
          multiple
          filterable
          clearable
          size="small"
          :max-tag-count="1"
          :disabled="busy"
          :options="layerOptions"
          aria-label="选择目标图层"
          :placeholder="design ? '选择要调整的图层或区块' : '选择按钮、表单或所在区块'"
        />
      </div>
      <NEmpty
        v-if="!eligible"
        :description="
          ids.length
            ? design
              ? '该范围没有可改版图层'
              : '该范围没有可编排的按钮或表单'
            : design
              ? '未选择改版范围'
              : '未选择触发图层'
        "
      />
      <template v-else>
        <div v-if="design" class="selection-line">
          <strong>样式断点</strong>
          <NRadioGroup size="small" v-model:value="device" aria-label="样式断点" :disabled="busy">
            <NRadioButton value="desktop">桌面</NRadioButton>
            <NRadioButton value="tablet">平板</NRadioButton>
            <NRadioButton value="mobile">手机</NRadioButton>
          </NRadioGroup>
        </div>
        <span v-if="design && styles.notice" class="selection-info">{{ styles.notice }}</span>
        <span v-if="!design && flows.truncated" class="selection-info"
          >已包含前 {{ eligible }} 个触发图层，其余请分批编排。</span
        >
        <details class="selection-context" :key="range">
          <summary class="selection-summary">
            匿名结构 · {{ contextRows[0].key }}{{ eligible > 1 ? ' 至 ' + contextRows[eligible - 1].key : '' }}
            · {{ design ? '当前断点' : '跨端交互' }}
          </summary>
          <div class="selection-structure">
            <span v-if="!design" class="selection-info">
              仅修改 T 编号。可引用 {{ flows.sections.length }} 个容器（S）和 {{ flows.pages.length }} 个页面（P）。
            </span>
            <span v-else-if="contextRows.some(row => row.structure.parent?.startsWith('G'))" class="selection-info">
              G 为范围外父级，只读。
            </span>
            <div v-for="row in contextRows" :key="row.key" class="selection-info">
              <strong>{{ row.key }} {{ labels[row.kind] }}</strong>
              · {{ row.structure.parent ?? '页根' }} {{ row.structure.parentLayout }}
              · 第 {{ row.structure.order }}/{{ row.structure.siblings }} 项
              <template v-if="row.structure.layout"> · {{ row.structure.layout }}，{{ row.structure.children }} 项</template>
              <template v-if="row.structure.constraints"> · {{ row.structure.constraints.join('、') }}</template>
              <template v-if="'replaces' in row && row.replaces"> · 已有交互</template>
            </div>
          </div>
        </details>
        <ProposalThread
          :key="range"
          :reviewing="!!result"
          :preset-name="design ? stylePalettes.find((item) => item.key === palette)?.label : steps.find((step) => step.value === action)?.label"
          :range="range"
          v-model:instruction="instruction"
          :initial-mode="repair ? 'manual' : undefined"
          :alternatives="design ? alternatives : undefined"
          :refine="design ? (json, text) => refineStyle(styles, json, text) : undefined"
          ref="source"
          :task-type="mode"
          :request="request"
          :ready="canSend"
          :offline="offline"
          :offline-disabled="offlineDisabled"
          :constraint="design ? styleSchema : flowSchema"
          :review="review"
          @reset="clear"
          @busy="setBusy"
        >
          <template #rules>
            <template v-if="design">
            <div class="selection-palettes" role="group" aria-label="预设风格">
              <NButton
                v-for="item in stylePalettes"
                :key="item.key"
                :aria-pressed="palette === item.key"
                :type="palette === item.key ? 'primary' : 'default'"
                :ghost="palette === item.key"
                class="selection-palette"
                @click="palette = item.key"
              >
                <span class="selection-style">
                  <span class="selection-colors" aria-hidden="true">
                    <span
                      v-for="(color, i) in item.colors"
                      :key="i"
                      :style="{ backgroundColor: color }"
                      class="selection-color"
                    />
                  </span>
                  {{ item.label }}
                </span>
              </NButton>
            </div>
            <NInput v-model:value="layoutInstruction" type="textarea" :maxlength="600" :disabled="busy"
              :autosize="{ minRows: 2, maxRows: 5 }" placeholder="例如：极简、标题居中、增加留白、单列"
              :input-props="{ 'aria-label': '智能排版要求', class: 'proposal-input' }" />
            <NAlert v-if="invalidLayoutRef" type="warning" :show-icon="false" role="alert">{{ rangeWarning }}</NAlert>
            </template>
            <div v-else class="selection-flow">
              <NSelect v-model:value="action" :options="steps" size="small" aria-label="交互预设" />
              <NInput
                v-if="action === 'notice'"
                size="small"
                v-model:value="notice"
                :maxlength="120"
                placeholder="输入提示内容"
                :input-props="{ 'aria-label': '提示内容' }"
              />
              <NSelect
                v-else
                size="small"
                filterable
                :value="target"
                :options="destinations"
                aria-label="动作目标"
                :disabled="!destinations.length"
                placeholder="当前页没有可用目标"
                @update:value="destination = $event"
              />
            </div>
          </template>
          <template #prompt>
            <NSelect
              size="small"
              filterable
              :value="null"
              :options="references"
              :disabled="busy"
              aria-label="插入对象编号"
              placeholder="插入对象编号"
              @update:value="insertReference"
            />
            <NInput
              ref="prompt"
              v-model:value="instruction"
              type="textarea"
              :maxlength="600"
              :disabled="busy"
              :autosize="{ minRows: 2, maxRows: 6 }"
              :input-props="{ 'aria-label': design ? '局部改版要求' : '交互要求', class: 'proposal-input' }"
              :placeholder="
                design
                  ? '例如：背景改成墨绿，增大标题，拉开内容间距'
                  : '例如：点击 T1 后显示 S2，滚动到该区并提示已展开'
              "
            />
            <NAlert v-if="instruction.trim() && !canSend" type="warning" :show-icon="false" role="alert">
              {{ invalidRef ? rangeWarning : '要求中可能包含链接、私有内容或不支持的字符，请改用对象编号。' }}
            </NAlert>
          </template>
        </ProposalThread>
        <NAlert v-if="error || draft?.error" type="warning" :show-icon="false" role="alert">{{
          error || draft?.error
        }}</NAlert>
        <template v-if="result">
          <div class="selection-line">
            <strong role="status">已选 {{ accepted.length }} / {{ result.rows.length }} 项改动</strong>
            <NButton v-if="accepted.length" text type="primary" size="small" @click="accepted = []"
              >全不选</NButton
            >
            <NButton v-else-if="defaults.length" text type="primary" size="small" @click="accepted = defaults">{{
              design ? '全选' : '选择无冲突项'
            }}</NButton>
          </div>
          <ProposalPreview
            v-if="draft?.doc"
            :original="original.doc"
            :draft="draft.doc"
            :ids="draft.ids"
            :page-id="original.page.id"
            :device="device"
            :assets="assets"
            :mode="mode"
          />
          <div v-for="row in result.rows" :key="row.key" class="selection-row">
            <div class="selection-line">
              <NCheckbox
                :checked="accepted.includes(row.key)"
                @update:checked="
                  accepted = $event ? [...accepted, row.key] : accepted.filter((k) => k !== row.key)
                "
              >
                <span class="selection-name">{{ row.label }}</span>
              </NCheckbox>
              <strong class="selection-replace" v-if="'replaces' in row && row.replaces">将替换原交互</strong>
            </div>
            <NAlert v-if="'warnings' in row && row.warnings.length" type="warning" :show-icon="false">
              <div v-for="warning in row.warnings" :key="warning" class="selection-info">{{ warning }}</div>
            </NAlert>
            <div class="selection-diff">
              <span>原稿</span><span>{{ row.before }}</span>
            </div>
            <div class="selection-diff selection-after">
              <span>提案</span><span>{{ row.after }}</span>
            </div>
          </div>
        </template>
      </template>
    </template>
  </div>
</template>
<style scoped>
.selection-review,
.selection-scope,
.selection-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  color: var(--body);
  font-size: 13px;
}
.selection-scope,
.selection-row {
  gap: 8px;
}
.selection-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
  color: var(--muted);
}
.selection-info {
  overflow-wrap: anywhere;
  color: var(--muted);
  line-height: 1.55;
}
.selection-summary {
  cursor: pointer;
  line-height: 1.7;
  color: var(--body);
}
.selection-structure {
  display: grid;
  gap: 6px;
  padding-top: 6px;
  font-size: 12px;
}
.selection-palettes,
.selection-flow {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 12px;
}
.selection-flow {
  grid-template-columns: minmax(132px, 1fr) minmax(0, 2fr);
}
.selection-palette.n-button {
  height: 60px;
  padding-inline: 4px;
  font-size: 13px;
}
.selection-style {
  display: grid;
  gap: 8px;
  justify-items: center;
}
.selection-colors {
  display: flex;
  border-radius: 4px;
  box-shadow: 0 0 0 1px var(--line);
  overflow: hidden;
}
.selection-color {
  width: 18px;
  height: 12px;
}
.selection-row {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.selection-name,
.selection-diff {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  line-height: 1.6;
}
.selection-diff {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr);
  gap: 6px;
  color: var(--muted);
  padding-inline: 10px;
}
.selection-after {
  background: color-mix(in srgb, var(--accent) 6%, transparent);
  color: var(--body);
  border-inline-start: 2px solid var(--accent);
  padding: 8px;
}
.selection-replace {
  color: var(--ink);
  font-size: 12px;
}
@media (max-width: 430px) {
  .selection-flow {
    grid-template-columns: minmax(0, 1fr);
  }
  .selection-palettes {
    gap: 5px;
  }
}
</style>
