<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import {
  NAlert,
  NButton,
  NCheckbox,
  NDrawer,
  NDrawerContent,
  NDropdown,
  NEmpty,
  NInput,
  NSelect,
  type InputInst,
  type SelectInst,
} from 'naive-ui'
import {
  IconArrowDown,
  IconArrowUp,
  IconBranch,
  IconClose,
  IconCopy,
  IconDelete,
  IconPlus,
  IconSort,
  IconThunderbolt,
} from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { locate } from './engine'
import FlowDiagnostics from './FlowDiagnostics.vue'
import FlowGraph from './FlowGraph.vue'
import { diagnoseFlow, flowSections } from './flowDiagnostics'
import { containerOptions } from './inspector'
import type { DesignNode, DesignPage, FlowStep, NodePatch, Variable } from './model'

const props = defineProps<{ node: DesignNode; page: DesignPage; pages: DesignPage[]; variables?: Variable[] }>()
const emit = defineEmits<{ patch: [patch: NodePatch] }>()
type Action = FlowStep['action']
type Row = FlowStep & { key: number }
const actions: Record<Action, string> = {
  show: '显示容器',
  hide: '隐藏容器',
  toggle: '切换显隐',
  scroll: '滚动到容器',
  refresh: '刷新容器数据',
  navigate: '跳转页面',
  notice: '显示提示',
}
const states = [
  { label: '可见时', value: 'visible' },
  { label: '隐藏时', value: 'hidden' },
]
const limit = 8
const id = useId()
const supported = computed(() => props.node.kind === 'button' || props.node.kind === 'form')
const savedCount = computed(() => props.node.steps?.length ?? 0)
const show = ref(false)
const rows = ref<Row[]>([])
const removing = ref<number>()
const replaceLink = ref(false)
const actionFields = new Map<number, SelectInst>()
const conditionFields = new Map<number, SelectInst>()
const noticeFields = new Map<number, InputInst>()
const variableOptions = computed(() => props.variables?.map(({ key }) => ({ label: key, value: key })))
const graph = ref<InstanceType<typeof FlowGraph>>()
const selected = ref<number>()
let sequence = 0
let presetPair: [number, number] | undefined

// 嵌套源取最近的已引用源。该源本身也是合法目标，但不能引用外层容器。
const source = computed(() => {
  const used = new Set<string>()
  function visit(nodes: DesignNode[]) {
    for (const node of nodes) {
      if (node.kind === 'instance' && node.sourceId) used.add(node.sourceId)
      if (node.children.length) visit(node.children)
    }
  }
  for (const page of props.pages) visit(page.nodes)
  for (let pos = locate(props.page.nodes, props.node.id); pos; pos = pos.parent) {
    if (pos.node.reusable && used.has(pos.node.id)) return pos.node
  }
})
const sections = computed(() => {
  const options = containerOptions(props.page)
  if (!source.value) return options
  const local = containerOptions({ ...props.page, nodes: [source.value] })
  const allowed = new Set(local.map(({ value }) => value))
  return options.filter(({ value }) => allowed.has(value))
})
const destinations = computed(() => props.pages.map(({ id: value, name: label }) => ({ value, label })))
const usesSection = (action: string) => action !== 'navigate' && action !== 'notice'
const actionOptions = computed(() =>
  Object.entries(actions).map(([value, label]) => ({
    value,
    label,
    disabled: usesSection(value) && !sections.value.length,
  })),
)
const originalHref = computed(() =>
  props.node.kind === 'button' && props.node.href !== '#' ? props.node.href || '' : '',
)
const imported = computed<FlowStep | undefined>(() => {
  if (props.node.kind !== 'button' || savedCount.value) return
  if (props.node.toggleTarget) return { action: 'toggle', target: props.node.toggleTarget }
  const page = props.pages.find(({ id }) => '#' + id === originalHref.value)
  if (page) return { action: 'navigate', target: page.id }
})
// 跳页会终止流程；复制、调序后，排在其他无条件跳转之后的原链接已经不可达。
const needsConsent = computed(() => {
  if (!originalHref.value) return false
  const jump = rows.value.find(row => row.action === 'navigate' && !row.condition)
  return !jump || '#' + jump.target !== originalHref.value
})

function copyStep({ action, target, condition }: FlowStep): FlowStep {
  return condition ? { action, target, condition: { ...condition } } : { action, target }
}

function open() {
  presetPair = undefined
  const initial = imported.value ? [imported.value] : (props.node.steps ?? [])
  rows.value = initial.map((step) => ({ ...copyStep(step), key: ++sequence }))
  selected.value = rows.value[0]?.key
  removing.value = undefined
  replaceLink.value = false
  show.value = true
}

// 切换选区或撤销了原交互时，旧草稿不能写到新节点上。
watch(
  [
    () => props.node.id,
    () => props.node.kind,
    () => props.page.id,
    () => props.node.steps,
    () => props.node.href,
    () => props.node.toggleTarget,
  ],
  () => {
    show.value = false
  },
)

function noticeSize(text: string) {
  return Array.from(text).length
}
async function insertVariable(row: Row, key: string) {
  if (!props.variables?.some(item => item.key === key)) return
  const input = noticeFields.get(row.key)?.textareaElRef
  const start = input?.selectionStart ?? row.target.length
  const end = input?.selectionEnd ?? start
  const token = '{{' + key + '}}'
  row.target = row.target.slice(0, start) + token + row.target.slice(end)
  await nextTick()
  input?.focus()
  input?.setSelectionRange(start + token.length, start + token.length)
}
function targetOptions(action: Action) {
  return action === 'navigate' ? destinations.value : sections.value
}
function targetError({ action, target }: FlowStep) {
  if (!target) return
  if (action === 'notice') {
    if (!target.trim()) return '提示内容不能为空'
    if (noticeSize(target) > 120) return '提示内容不能超过 120 个字符'
  } else if (!targetOptions(action).some((item) => item.value === target)) {
    return action === 'navigate' ? '目标页面已不可用' : '目标容器已不可用'
  }
}
const errors = computed(() =>
  rows.value.map((row) => ({
    target: targetError(row),
    condition:
      row.condition?.sectionId && !sections.value.some((item) => item.value === row.condition?.sectionId)
        ? '条件容器已不可用'
        : undefined,
  })),
)
const incomplete = computed(() =>
  rows.value.findIndex(
    (row, i) =>
      !row.target ||
      (row.condition && !row.condition.sectionId) ||
      errors.value[i].target ||
      errors.value[i].condition,
  ),
)
// 仅检查已填完的连续步骤，未定的写入或跳转不能作为后续推断的依据。
const sectionIndex = computed(() => flowSections(props.page.nodes))
const issues = computed(() => {
  if (!show.value || !rows.value.length || incomplete.value === 0) return []
  if (rows.value.length === 1 && !rows.value[0].condition && !['scroll', 'refresh'].includes(rows.value[0].action)) return []
  const count = incomplete.value < 0 ? rows.value.length : incomplete.value
  const needsSections = rows.value.some((row, i) => i < count && (row.condition || usesSection(row.action)))
  return diagnoseFlow(rows.value, needsSections ? sectionIndex.value : new Map(), count)
})
const canApply = computed(
  () =>
    show.value &&
    supported.value &&
    removing.value === undefined &&
    rows.value.length <= limit &&
    (!!rows.value.length || !!savedCount.value) &&
    (!needsConsent.value || replaceLink.value) &&
    incomplete.value < 0,
)
function apply() {
  if (!canApply.value) return
  const steps = rows.value.map(copyStep)
  show.value = false
  emit('patch', props.node.kind === 'button' ? { steps, href: '', toggleTarget: '' } : { steps })
}

function capture<T>(fields: Map<number, T>, key: number, field: unknown) {
  if (field) fields.set(key, field as T)
  else fields.delete(key)
}
async function focusRow(index: number, reveal = false, condition = false) {
  await nextTick()
  if (!show.value) return
  const row = rows.value[index]
  if (!row) return document.getElementById(id + '-add')?.focus()
  selected.value = row.key
  const fields = condition ? conditionFields : actionFields
  fields.get(row.key)?.focus()
  if (reveal) document.getElementById(id + '-step-' + row.key)?.scrollIntoView({ block: 'center' })
}
function add(...actions: Action[]) {
  const index = rows.value.length
  if (index + actions.length > limit) return
  for (const action of actions) rows.value.push({ key: ++sequence, action, target: '' })
  if (actions[0] === 'show' && actions[1] === 'scroll') {
    presetPair = [rows.value[index].key, rows.value[index + 1].key]
  }
  void focusRow(index)
}
function chooseTarget(row: Row, value: string) {
  row.target = value
  // 仅新建组合首次选取时补齐另一个空目标；已保存、已拆开或已改过的动作互不联动。
  if (!presetPair?.includes(row.key)) return
  const [first, second] = presetPair
  presetPair = undefined
  const index = rows.value.findIndex(item => item.key === first)
  if (index < 0 || rows.value[index + 1]?.key !== second) return
  const other = rows.value[row.key === first ? index + 1 : index]
  if (!other.target) other.target = value
}
function changeAction(row: Row, action: Action) {
  if (action === row.action) return
  if (presetPair?.includes(row.key)) presetPair = undefined
  if (!usesSection(action) || !usesSection(row.action)) row.target = ''
  row.action = action
}
function setCondition(row: Row, checked: boolean) {
  if (checked) row.condition = { sectionId: '', state: 'visible' }
  else delete row.condition
}
function duplicate(index: number) {
  const row = rows.value[index]
  if (!row || rows.value.length >= limit || removing.value !== undefined) return
  rows.value.splice(index + 1, 0, { ...copyStep(row), key: ++sequence })
  void focusRow(index + 1)
}
const positions = computed(() => rows.value.map(({ action }, key) => ({
  label: `第 ${key + 1} 步 · ${actions[action]}`, key,
})))
function move(index: number, to: number) {
  if (!rows.value[to] || to === index || removing.value !== undefined) return
  const [row] = rows.value.splice(index, 1)
  rows.value.splice(to, 0, row)
  void focusRow(to)
}
async function askRemove(key: number) {
  removing.value = key
  await nextTick()
  document.getElementById(id + '-keep')?.focus()
}
function finishRemove(confirm: boolean) {
  const index = rows.value.findIndex(({ key }) => key === removing.value)
  if (index < 0) return
  if (confirm) rows.value.splice(index, 1)
  removing.value = undefined
  void focusRow(Math.min(index, rows.value.length - 1))
}
</script>

<template>
  <template v-if="supported">
    <NButton
      :id="id + '-entry'"
      size="small"
      block
      secondary
      type="primary"
      native-focus-behavior
      aria-label="交互编排"
      aria-haspopup="dialog"
      :aria-controls="show ? id : undefined"
      :aria-expanded="show"
      @click="open"
    >
      <template #icon><IconBranch /></template>
      交互编排<template v-if="savedCount"> · {{ savedCount }} 步</template>
    </NButton>
    <NDrawer
      :id="id"
      v-model:show="show"
      aria-label="交互编排"
      width="min(850px, 100vw)"
      :close-on-esc="removing === undefined"
      @esc="finishRemove(false)"
    >
      <NDrawerContent
        :header-style="{ padding: '8px 12px 8px 16px' }"
        :body-content-style="{ padding: '16px' }"
        :footer-style="{ padding: '12px 16px max(12px, env(safe-area-inset-bottom))' }"
      >
        <template #header>
          <div class="flow-header">
            交互编排
            <Tool label="关闭交互编排" native-focus-behavior @click="show = false"><IconClose /></Tool>
          </div>
        </template>
        <div class="flow-body">
          <div class="flow-trigger">
            <IconThunderbolt class="flow-icon" aria-hidden="true" />
            {{ node.kind === 'button' ? '按钮点击' : '表单验证成功' }}
            <span class="flow-count" role="status">{{ rows.length }} / {{ limit }} 步</span>
          </div>
          <NAlert v-if="needsConsent" type="warning" :show-icon="false">
            <div class="flow-warning">应用编排将清除原链接：{{ originalHref }}</div>
            <NCheckbox v-model:checked="replaceLink" aria-label="确认替换原链接">确认替换原链接</NCheckbox>
          </NAlert>
          <div v-else-if="imported" class="flow-note">
            已带入原{{ imported.action === 'toggle' ? '切换动作' : '页面链接' }}，应用后改用编排。
          </div>
          <div v-if="!sections.length" class="flow-note">{{ source ? '当前组件' : '本页' }}暂无可用容器</div>
          <div v-else-if="source" class="flow-note">当前组件已关联实例，仅可选择组件内的容器。</div>
          <FlowDiagnostics
            v-if="issues.some(Boolean)"
            :issues="issues"
            :disabled="removing !== undefined"
            @locate="focusRow($event, true)"
          />
          <NEmpty
            v-if="!rows.length"
            class="flow-empty"
            :theme-overrides="{ textColor: 'var(--muted)' }"
            :description="savedCount ? '应用后恢复基本模式' : '暂无动作'"
          >
            <template #icon><IconBranch class="flow-empty-icon" aria-hidden="true" /></template>
            <template #extra>
              <div class="flow-presets">
                <NButton v-if="sections.length" size="small" secondary @click="add('show', 'scroll')">
                  显示并滚动
                </NButton>
                <NButton size="small" secondary @click="add('notice', 'navigate')">提示后跳转</NButton>
              </div>
            </template>
          </NEmpty>
          <div v-else class="flow-workspace">
            <FlowGraph
              ref="graph"
              class="flow-graph"
              :rows="rows"
              :selected="selected"
              :actions="actions"
              :sections="sectionIndex"
              :destinations="destinations"
              :variables="variables"
              :locked="removing !== undefined"
              :incomplete="incomplete"
              @edit="(i, condition) => focusRow(i, true, condition)"
            />
          <ol class="flow-list" aria-label="动作顺序">
            <li v-for="(row, i) in rows" :key="row.key" class="flow-item" @focusin="selected = row.key">
              <NButton class="flow-index" circle size="tiny" secondary
                :type="selected === row.key ? 'primary' : 'default'"
                :aria-label="'返回流程图第 ' + (i + 1) + ' 步'" title="返回流程图"
                :disabled="removing !== undefined" @click="graph?.focus(i)">{{ i + 1 }}</NButton>
              <div v-if="removing === row.key" class="flow-confirm" role="alert">
                删除第 {{ i + 1 }} 步？
                <NButton :id="id + '-keep'" size="small" @click="finishRemove(false)">保留</NButton>
                <NButton type="error" size="small" secondary @click="finishRemove(true)">确认删除</NButton>
              </div>
              <div
                v-else
                :id="id + '-step-' + row.key"
                class="flow-step"
                role="group"
                :aria-label="'第 ' + (i + 1) + ' 步'"
                :aria-describedby="issues[i] ? id + '-reason-' + row.key : undefined"
              >
                <div class="flow-toolbar">
                  <NSelect
                    :ref="(field) => capture(actionFields, row.key, field)"
                    role="group"
                    :aria-label="'动作类型 ' + (i + 1)"
                    :options="actionOptions"
                    :value="row.action"
                    @update:value="changeAction(row, $event)"
                  />
                  <div class="flow-tools">
                    <Tool
                      class="flow-tool"
                      :label="'上移动作 ' + (i + 1)"
                      :disabled="!i || removing !== undefined"
                      @click="move(i, i - 1)"
                    >
                      <IconArrowUp />
                    </Tool>
                    <Tool
                      class="flow-tool"
                      :label="'下移动作 ' + (i + 1)"
                      :disabled="i === rows.length - 1 || removing !== undefined"
                      @click="move(i, i + 1)"
                    >
                      <IconArrowDown />
                    </Tool>
                    <NDropdown
                      trigger="click"
                      placement="bottom-end"
                      :options="positions.map(item => ({ ...item, disabled: item.key === i }))"
                      @select="move(i, $event)"
                    >
                      <NButton
                        quaternary
                        native-focus-behavior
                        class="flow-tool"
                        :aria-label="'移动动作 ' + (i + 1) + ' 到指定位置'"
                        aria-haspopup="menu"
                        title="移到指定位置"
                        :disabled="rows.length < 2 || removing !== undefined"
                      >
                        <template #icon><IconSort /></template>
                      </NButton>
                    </NDropdown>
                    <Tool
                      class="flow-tool"
                      :label="'复制动作 ' + (i + 1)"
                      :disabled="rows.length >= limit || removing !== undefined"
                      @click="duplicate(i)"
                    >
                      <IconCopy />
                    </Tool>
                    <Tool class="flow-tool" :label="'删除动作 ' + (i + 1)" @click="askRemove(row.key)">
                      <IconDelete />
                    </Tool>
                  </div>
                </div>
                <NInput
                  v-if="row.action === 'notice'"
                  :ref="(field) => capture(noticeFields, row.key, field)"
                  v-model:value="row.target"
                  type="textarea"
                  placeholder="提示内容"
                  :autosize="{ minRows: 2, maxRows: 4 }"
                  :input-props="{
                    'aria-label': '提示内容 ' + (i + 1),
                    'aria-invalid': !!errors[i].target,
                    'aria-describedby': errors[i].target ? id + '-error-' + i : undefined,
                  }"
                  :status="errors[i].target ? 'error' : undefined"
                />
                <NSelect
                  v-else
                  role="group"
                  :aria-label="(row.action === 'navigate' ? '目标页面 ' : '目标容器 ') + (i + 1)"
                  :placeholder="row.action === 'navigate' ? '选择目标页面' : '选择目标容器'"
                  :options="targetOptions(row.action)"
                  :filterable="targetOptions(row.action).length > 8"
                  :input-props="{ 'aria-label': '搜索目标 ' + (i + 1) }"
                  :value="row.target || null"
                  :fallback-option="false"
                  :status="errors[i].target ? 'error' : undefined"
                  @update:value="chooseTarget(row, $event)"
                />
                <NSelect
                  v-if="row.action === 'notice' && variableOptions?.length"
                  size="small"
                  :aria-label="'插入提示变量 ' + (i + 1)"
                  placeholder="插入项目变量"
                  :value="null"
                  :options="variableOptions"
                  :filterable="variableOptions.length > 8"
                  :input-props="{ 'aria-label': '搜索提示变量 ' + (i + 1) }"
                  @update:value="insertVariable(row, $event)"
                />
                <span v-if="errors[i].target" :id="id + '-error-' + i" class="flow-error" role="alert">
                  {{ errors[i].target }}
                </span>
                <div class="flow-meta">
                  <NCheckbox
                    size="small"
                    :aria-label="'执行条件 ' + (i + 1)"
                    :checked="!!row.condition"
                    :disabled="!sections.length && !row.condition"
                    @update:checked="setCondition(row, $event)"
                  >
                    执行条件
                  </NCheckbox>
                  <span v-if="row.action === 'notice'" class="flow-note">{{ noticeSize(row.target) }} / 120</span>
                  <span v-if="row.action === 'navigate'" class="flow-note">
                    {{ !row.condition && i < rows.length - 1 ? '跳转后不再执行后续动作' : '跳转后结束编排' }}
                  </span>
                </div>
                <div v-if="row.condition" class="flow-condition">
                  <NSelect
                    :ref="(field) => capture(conditionFields, row.key, field)"
                    role="group"
                    :aria-label="'条件容器 ' + (i + 1)"
                    :input-props="{ 'aria-label': '搜索条件容器 ' + (i + 1) }"
                    :options="sections"
                    :filterable="sections.length > 8"
                    :value="row.condition.sectionId || null"
                    placeholder="选择条件容器"
                    :fallback-option="false"
                    :status="errors[i].condition ? 'error' : undefined"
                    @update:value="row.condition.sectionId = $event"
                  />
                  <NSelect
                    v-model:value="row.condition.state"
                    role="group"
                    :aria-label="'容器状态 ' + (i + 1)"
                    :options="states"
                  />
                </div>
                <span v-if="errors[i].condition" class="flow-error" role="alert">{{ errors[i].condition }}</span>
                <div v-if="issues[i]" :id="id + '-reason-' + row.key" class="flow-reason">
                  {{ issues[i]?.reason }}
                </div>
              </div>
            </li>
          </ol>
          </div>
          <NButton
            :id="id + '-add'"
            block
            dashed
            :disabled="rows.length >= limit || removing !== undefined"
            @click="add(sections.length ? 'show' : 'notice')"
          >
            <template #icon><IconPlus /></template>添加动作
          </NButton>
        </div>
        <template #footer>
          <div class="flow-footer">
            <span class="flow-note" role="status">
              <template v-if="incomplete >= 0">第 {{ incomplete + 1 }} 步未完成</template>
              <template v-else-if="needsConsent && !replaceLink">待确认替换</template>
            </span>
            <NButton @click="show = false">取消</NButton>
            <NButton type="primary" :disabled="!canApply" @click="apply">应用编排</NButton>
          </div>
        </template>
      </NDrawerContent>
    </NDrawer>
  </template>
</template>

<style scoped>
.flow-body,
.flow-list,
.flow-step {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}
.flow-body {
  --flow-caution: light-dark(#89500c, #ffca80);
  container-type: inline-size;
  color: var(--body);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.flow-header,
.flow-trigger,
.flow-meta,
.flow-tools,
.flow-confirm,
.flow-presets,
.flow-footer {
  display: flex;
  align-items: center;
}
.flow-trigger {
  gap: 8px;
  padding: 10px 12px;
  background: var(--wash);
  color: var(--ink);
  font-weight: 600;
  border-radius: 8px;
}
.flow-trigger .flow-icon {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--accent);
}
.flow-count {
  margin-left: auto;
  font-size: 12px;
  color: var(--accent);
}
.flow-empty {
  padding-block: 16px;
}
.flow-empty .flow-empty-icon {
  width: 32px;
  height: 32px;
  color: var(--muted);
}
.flow-note,
.flow-error {
  font-size: 12px;
  color: var(--muted);
}
.flow-error {
  color: light-dark(#b12b34, #ffa2a7);
}
.flow-reason {
  color: var(--flow-caution);
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  border-inline-start: 2px solid currentColor;
  padding-inline-start: 8px;
}
.flow-warning {
  overflow-wrap: anywhere;
  margin-bottom: 6px;
}
.flow-workspace {
  display: grid;
  gap: 18px;
  align-items: start;
  grid-template-columns: minmax(0, 1fr);
}
.flow-graph {
  max-height: max(320px, 62dvh);
}
@container (min-width: 705px) {
  .flow-workspace {
    grid-template-columns: minmax(275px, 2fr) minmax(396px, 3fr);
  }
  .flow-graph {
    position: sticky;
    top: 0;
    max-height: max(300px, calc(100dvh - 156px));
  }
}
.flow-list {
  list-style: none;
  padding: 0;
  margin: 0;
  gap: 0;
}
.flow-item {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr);
  gap: 12px;
  position: relative;
}
.flow-item:not(:last-child)::before {
  content: '';
  position: absolute;
  top: 29px;
  bottom: -5px;
  left: 11px;
  border-left: 2px solid var(--line);
}
.flow-item .flow-index {
  margin-top: 5px;
  width: 24px;
  height: 24px;
  font-weight: 600;
}
.flow-step {
  gap: 8px;
}
.flow-item:not(:last-child) {
  padding-bottom: 20px;
}
.flow-toolbar,
.flow-condition {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
}
.flow-condition {
  grid-template-columns: minmax(0, 1fr) 100px;
}
.flow-tools .flow-tool {
  flex: none;
  width: 34px;
  height: 34px;
  padding: 0;
}
.flow-meta,
.flow-confirm,
.flow-presets,
.flow-footer {
  gap: 8px;
  flex-wrap: wrap;
}
.flow-header,
.flow-meta {
  justify-content: space-between;
}
.flow-footer {
  width: 100%;
  justify-content: flex-end;
}
.flow-footer .flow-note {
  margin-right: auto;
}
@container (max-width: 300px) {
  .flow-item {
    gap: 8px;
  }
  .flow-toolbar,
  .flow-condition {
    gap: 4px;
  }
}
@container (max-width: 338px) {
  .flow-toolbar {
    grid-template-columns: minmax(0, 1fr);
  }
  .flow-tools {
    justify-content: flex-end;
    flex-wrap: wrap;
  }
}
@container (max-width: 268px) {
  .flow-condition {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
