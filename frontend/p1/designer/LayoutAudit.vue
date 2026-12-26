<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { NAlert, NButton, NCheckbox, NDrawer, NDrawerContent, NEmpty, NInput, NPagination, NRadio, NRadioGroup, NSelect, type InputInst } from 'naive-ui'
import { IconClose, IconCopy, IconDown, IconEye, IconLeft, IconLocation, IconRefresh, IconRight, IconThunderbolt, IconUp } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import ProposalPreview from './ProposalPreview.vue'
import { mergeMedia } from './assets'
import { adviceTargets } from './auditAdvice'
import { indexLayers } from './layerMove'
import { auditLayout, issueTitles, type LayoutAuditInput, type LayoutIssue } from './layoutAudit'
import { linkOptions } from './layoutAuditLinks'
import { auditReferences, auditSummary, devices } from './layoutAuditSummary'
import { layoutActions, previewRepairs } from './layoutRepair'
import type { Command } from './model'

const props = withDefaults(defineProps<LayoutAuditInput & {
  assets?: Record<string, string>
  execute?: (command: Command) => boolean
  readOnly?: boolean
}>(), { readOnly: true })
const emit = defineEmits<{ locate: [id: string]; repair: [issue: LayoutIssue]; close: [] }>()
const show = ref(false)
const checking = ref(false)
const message = ref('')
const result = shallowRef<ReturnType<typeof auditLayout>>()
const review = shallowRef<ReturnType<typeof previewRepairs>>()
const reviewRows = shallowRef<NonNullable<typeof review.value>['rows']>([])
const included = computed(() => new Set(review.value?.rows.map(({ issue }) => issue)))
const hasFlows = computed(() => review.value?.rows.some(({ issue }) => 'step' in issue))
const globalChanges = computed(() => review.value?.rows.filter(({ issue }) =>
  'step' in issue || issue.kind === 'empty-link' || issue.kind === 'broken-link').length ?? 0)
const picked = shallowRef(new Set<LayoutIssue>())
const destinations = shallowRef(new Map<string, string>())
const options = computed(() => linkOptions(props.doc?.pages ?? [], props.page.id))
const previewAssets = computed(() => props.assets ?? mergeMedia({}, props.doc?.media))
const editable = computed(() => !props.readOnly && !!props.execute && props.doc?.pages.includes(props.page))
const layers = computed(() => indexLayers(props.page.nodes))
let snapshot = ''
let pending: LayoutIssue | undefined
const pageSize = 8
const current = ref(1)
const categories = {
  issues: '全部', layout: '布局', design: '设计审查', links: '链接', performance: '性能', flows: '业务流程',
  accessibility: '无障碍',
}
const category = ref<keyof typeof categories>('issues')
const filtered = computed(() => result.value?.[category.value] ?? [])
const references = computed(() => auditReferences(result.value?.issues ?? []))
const expanded = ref(false)
const AuditAdvisor = defineAsyncComponent(() => import('./AuditAdvisor.vue'))
const advising = ref(false)
watch([category, result, expanded], () => { advising.value = false })
function locateAdvice(key: string) {
  const target = targets.value.get(key)
  if (target && layers.value.has(target.id)) locate(target.id)
}
const summary = computed(() => result.value
  ? auditSummary(filtered.value, props.device, result.value.width, references.value) : '')
const summaryInput = ref<InputInst>()
const copyStatus = ref('')
const copying = ref(false)
watch([category, result, expanded], () => { copyStatus.value = '' })

async function copySummary() {
  const text = summary.value
  if (!text || copying.value) return
  copying.value = true
  copyStatus.value = ''
  try {
    await navigator.clipboard.writeText(text)
    if (summary.value === text) copyStatus.value = '已复制脱敏摘要'
  } catch {
    if (summary.value !== text) return
    copyStatus.value = '无法访问剪贴板，请手动复制摘要。'
    summaryInput.value?.focus()
    summaryInput.value?.select()
  } finally {
    copying.value = false
  }
}

watch(category, () => { current.value = 1 })
const list = ref<HTMLElement>()
const reviewPanel = ref<HTMLElement>()
const candidates = computed(() => filtered.value.map(issue => {
  const actions = editable.value ? layoutActions(layers.value, issue) : undefined
  const available = !!(actions?.change || actions?.removeStep || (actions?.link && destinations.value.has(issue.id)))
  return { issue, actions, available }
}))
const targets = computed(() => adviceTargets(filtered.value, references.value,
  new Set(candidates.value.filter(item => item.actions?.change).map(item => item.issue))))
const entries = computed(() => candidates.value.slice((current.value - 1) * pageSize, current.value * pageSize))
const repairable = computed(() => candidates.value.filter(item => item.available).map(item => item.issue))
const selectedHere = computed(() => repairable.value.filter((issue) => picked.value.has(issue)).length)
const batchBar = computed(() => editable.value && (repairable.value.length > 0 || picked.value.size > 0))
let frame: number

function repairLabel(issue: LayoutIssue) {
  return issue.label + '，' + issueTitles[issue.kind] + ('step' in issue ? '，第 ' + issue.step + ' 步' : '')
}

function pageSnapshot() {
  // 链接选择器展示页序与名称；仅追加页面目录，不序列化其他页的图层或媒体。
  return JSON.stringify([props.page, props.doc?.pages.map(({ id, name }) => [id, name])])
}

function choosePage(issue: LayoutIssue, id: string | null) {
  const next = new Map(destinations.value)
  if (id) next.set(issue.id, id)
  else next.delete(issue.id)
  destinations.value = next
  select([issue], !!id)
}

// 勾选绑定本次实测对象，翻页或切换类别仍保留；复检后不能按行号或图层 ID 猜测原意。
function select(issues: LayoutIssue[], checked: boolean) {
  const next = new Set(picked.value)
  for (const issue of issues) {
    if (checked) next.add(issue)
    else next.delete(issue)
  }
  picked.value = next
}

function check() {
  if (!show.value || checking.value) return
  checking.value = true
  expanded.value = false
  destinations.value = new Map()
  picked.value = new Set()
  review.value = undefined
  reviewRows.value = []
  result.value = null
  message.value = ''
  current.value = 1
  // 等画布提交本轮 DOM 后集中读取，复检期间合并重复点击。
  frame = requestAnimationFrame(() => {
    if (!show.value) return
    try {
      result.value = auditLayout(props)
      snapshot = editable.value ? pageSnapshot() : ''
      if (!result.value) message.value = '画布尚未就绪，请稍后复检。'
    } catch {
      message.value = '布局检查失败，请重新打开画布后复检。'
    } finally {
      checking.value = false
    }
  })
}

onMounted(() => {
  show.value = true
  check()
})
onBeforeUnmount(() => cancelAnimationFrame(frame))
function invalidate(reason = '画布已变化，请复检。') {
  pending = undefined
  destinations.value = new Map()
  reviewRows.value = []
  picked.value = new Set()
  review.value = undefined
  result.value = null
  message.value = reason
}

// 离场动画期间仍可能切页或失去编辑权，不能把旧目标交给下一个抽屉。
watch([
  () => props.doc, () => props.page, () => props.device, () => props.zoom, () => props.viewport,
  () => props.readOnly, () => props.execute,
], () => {
  if (!checking.value) invalidate()
})

function currentIssues(issues: LayoutIssue[]) {
  const saved = result.value
  if (!editable.value || !saved || !issues.length || snapshot !== pageSnapshot()) return false
  // 按整批读取一次画布，核对全部所选证据。任一项因尺寸、字体或底色改变而过期，整批停止。
  const fresh = auditLayout(props)
  if (!fresh || fresh.width !== saved.width) return false
  const remaining = new Set(issues)
  for (const [index, issue] of saved.issues.entries()) {
    if (!remaining.delete(issue)) continue
    if (props.device !== issue.device || JSON.stringify(fresh.issues[index]) !== JSON.stringify(issue)) return false
  }
  return !remaining.size
}

function preview(issues: LayoutIssue[]) {
  if (!show.value || !props.doc || reviewRows.value.length) return
  try {
    if (!currentIssues(issues)) return invalidate()
    review.value = previewRepairs(props.doc, props.page, issues, destinations.value)
    if (!review.value) return invalidate('修复项已冲突或不可编辑，请复检。')
    reviewRows.value = review.value.rows
    nextTick(() => reviewPanel.value?.focus())
  } catch {
    invalidate('无法预览修复，请复检。')
  }
}

// 预览内仅重算所选补丁，不反复测量画布。确认时仍按所选项重新核对实测证据。
function include(issue: LayoutIssue, checked: boolean) {
  if (!editable.value || !props.doc || !show.value || !reviewRows.value.length) return
  const selected = reviewRows.value.map((row) => row.issue)
    .filter((item) => item === issue ? checked : included.value.has(item))
  try {
    if (snapshot !== pageSnapshot()) return invalidate()
    review.value = selected.length ? previewRepairs(props.doc, props.page, selected, destinations.value) : undefined
    if (selected.length && !review.value) invalidate()
  } catch {
    invalidate('无法更新修复预览，请复检。')
  }
}

function confirm() {
  const proposal = review.value
  if (!show.value || !proposal) return
  try {
    if (proposal.doc !== props.doc || proposal.page !== props.page || !currentIssues(proposal.rows.map((row) => row.issue)))
      return invalidate()
    if (!props.execute?.(proposal.command)) return invalidate('修复未应用，请复检。')
    locate(proposal.ids[0])
  } catch {
    invalidate('修复未应用，请复检。')
  }
}

function adjust(issue: LayoutIssue) {
  if (!show.value || !editable.value) return
  try {
    if (!currentIssues([issue])) return invalidate()
  } catch {
    return invalidate('无法核对当前布局，请复检。')
  }
  pending = issue
  show.value = false
}

function closed() {
  const issue = pending
  pending = undefined
  emit('close')
  if (issue && editable.value && snapshot === pageSnapshot()) emit('repair', issue)
}

function cancelPreview() {
  reviewRows.value = []
  review.value = undefined
  turnPage(current.value)
}

async function turnPage(page: number) {
  current.value = page
  await nextTick()
  list.value?.focus({ preventScroll: true })
  list.value?.scrollIntoView({ block: 'start' })
}

function locate(id: string) {
  if (!show.value || !result.value) return
  show.value = false
  emit('locate', id)
}
</script>

<template>
  <NDrawer
    v-model:show="show"
    placement="right"
    width="min(400px, 96vw)"
    aria-label="布局检查"
    @after-leave="closed"
  >
    <NDrawerContent
      :header-style="{ padding: '12px 16px' }"
      :body-content-style="{ padding: '16px' }"
      :footer-style="{ flexDirection: 'column', gap: '8px', alignItems: 'center', padding: '10px 12px' }"
    >
      <template #header>
        <div class="audit-header">
          <span class="audit-title">布局检查</span>
          <NButton size="small" :loading="checking" @click="check">
            <template #icon><IconRefresh aria-hidden="true" /></template>
            复检
          </NButton>
          <Tool label="关闭布局检查" @click="show = false"><IconClose aria-hidden="true" /></Tool>
        </div>
      </template>
      <div class="audit-body">
        <div class="audit-status" role="status" aria-atomic="true">
          {{ devices[device] }}
          <template v-if="checking"> · 正在检查…</template>
          <template v-else-if="result">
            · {{ Math.round(result.width) }} px · 已检查 {{ result.checked }} 个图层 · {{ filtered.length }} 项提示
          </template>
        </div>
        <template v-if="result?.checked && !reviewRows.length">
          <NRadioGroup v-model:value="category" class="audit-filter" size="small" aria-label="检查类别">
            <NRadio v-for="(title, key) in categories" :key="key" class="audit-tab" :value="key">
              {{ title }}<template v-if="key !== 'issues' && key !== 'links'"> · {{ result[key].length }}</template>
            </NRadio>
          </NRadioGroup>
          <span v-if="category === 'design'" class="audit-detail">
            已核对 {{ result.contrastChecked }} 处文字对比度，复杂背景与局部格式需人工复核。
          </span>
          <span v-if="category === 'flows'" class="audit-detail">
            已检查 {{ result.flowsChecked }} 个按钮或表单流程，未执行动作。
          </span>
          <span v-if="category === 'performance'" class="audit-detail">
            按当前尺寸筛查模糊效果与已加载图片，未测量实际耗时。
          </span>
          <span v-if="category === 'accessibility'" class="audit-detail">
            检查文字可读性、截断和点击区域。字号与行高为阅读建议，不代表合规结论。
          </span>
        </template>
        <template v-if="result?.checked && filtered.length">
          <section v-show="!reviewRows.length" class="audit-summary" aria-label="AI 审阅摘要">
            <div class="audit-summary-bar">
              <NButton text type="primary" :aria-expanded="expanded" @click="expanded = !expanded">
                <template #icon><IconUp v-if="expanded" /><IconDown v-else /></template>
                AI 审阅摘要
              </NButton>
              <NButton v-if="expanded" size="small" :loading="copying" @click="copySummary">
                <template #icon><IconCopy /></template>复制摘要
              </NButton>
              <span v-else class="audit-detail">本地脱敏</span>
            </div>
            <template v-if="expanded">
              <NInput ref="summaryInput" type="textarea" readonly :rows="6" :value="summary"
                :input-props="{ 'aria-label': '脱敏问题摘要' }" />
              <span class="audit-detail" role="status">{{ copyStatus || '仅含当前分组的匿名编号与检查结果。' }}</span>
              <NButton size="small" secondary :aria-expanded="advising" @click="advising = !advising">
                <template #icon><IconThunderbolt /></template>{{ advising ? '关闭 AI 审阅' : '获取 AI 建议' }}
              </NButton>
              <AuditAdvisor v-if="advising" :key="summary" :summary="summary" :targets="targets" :picked="picked"
                @locate="locateAdvice" @select="select" />
            </template>
          </section>
        </template>
        <NAlert v-if="message" type="warning" :show-icon="false" role="alert">{{ message }}</NAlert>
        <section v-else-if="reviewRows.length" ref="reviewPanel" class="audit-review" aria-label="修复预览" tabindex="-1">
          <strong class="audit-kind" role="status">
            {{ devices[device] }} · {{ review?.rows.length ?? 0 }} 项修复 · {{ review?.ids.length ?? 0 }} 个图层
          </strong>
          <span v-if="globalChanges" class="audit-detail">
            链接与流程对所有设备生效。<template v-if="hasFlows">本地试演不提交表单或请求数据。</template>
          </span>
          <span v-if="review && review.rows.length > globalChanges" class="audit-detail">
            {{ device === 'desktop' ? '未单独设置此样式的平板端和移动端将同步继承。' : '样式只写入' + devices[device] + '，切换预览设备不会改变写入端。' }}
          </span>
          <ProposalPreview
            v-if="review"
            :original="review.doc" :draft="review.draft" :page-id="review.page.id"
            :ids="review.ids" :device="device" :assets="previewAssets" :mode="hasFlows ? 'flow' : 'redesign'"
          />
          <NEmpty v-else description="未选择修复项" />
          <ol class="audit-changes" aria-label="修复前后对比" :tabindex="reviewRows.length > 2 ? 0 : undefined">
            <li v-for="{ issue, summary } in reviewRows" :key="issue.id + ':' + issue.kind + ('step' in issue ? issue.step : '')" class="audit-change">
              <NCheckbox
                v-if="reviewRows.length > 1" class="audit-include"
                :aria-label="'应用修复：' + repairLabel(issue)"
                :checked="included.has(issue)" @update:checked="include(issue, $event)"
              />
              <strong class="audit-kind">{{ advising ? references.get(issue.id) + ' · ' : '' }}{{ issueTitles[issue.kind] }} · {{ issue.label }}</strong>
              <span class="audit-name">{{ summary }}</span>
            </li>
          </ol>
          <div class="audit-actions">
            <NButton size="small" @click="cancelPreview">取消</NButton>
            <NButton size="small" type="primary" :disabled="!editable || !review" @click="confirm">
              {{ review && review.rows.length > 1 ? '确认修复 · ' + review.rows.length : '确认修复' }}
            </NButton>
          </div>
        </section>
        <ul
          v-else-if="entries.length"
          ref="list"
          class="audit-list"
          tabindex="-1"
          :aria-label="(category === 'issues' ? '布局' : categories[category]) + '问题第 ' + current + ' 页'"
        >
          <li v-for="({ issue, actions, available }, index) in entries" :key="index" class="audit-entry">
            <NCheckbox
              v-if="available"
              class="audit-pick"
              :aria-label="'选择修复：' + repairLabel(issue)"
              :checked="picked.has(issue)"
              @update:checked="select([issue], $event)"
            />
            <NButton
              block
              text
              class="audit-locate"
              :aria-label="'定位图层：' + issue.label + '，' + issueTitles[issue.kind] + '，' + issue.detail + '。' + issue.suggestion"
              @click="locate(issue.id)"
            >
              <span class="audit-row">
                <span class="audit-kind">{{ issueTitles[issue.kind] }}</span>
                <span class="audit-name">{{ expanded ? references.get(issue.id) + ' · ' : '' }}{{ issue.label }}</span>
                <span class="audit-detail">{{ issue.detail }}</span>
                <span class="audit-advice">{{ issue.suggestion }}</span>
                <IconLocation class="audit-icon" aria-hidden="true" />
              </span>
            </NButton>
            <div v-if="actions && (!actions.link || options.length)" class="audit-actions">
              <NSelect
                v-if="actions.link" class="audit-destination" clearable size="small"
                :aria-label="'目标页面：' + issue.label" placeholder="选择目标页面（全端）"
                :value="destinations.get(issue.id) ?? null" :options="options"
                @update:value="choosePage(issue, $event)"
              />
              <NButton v-if="available" size="small" secondary type="primary" @click="preview([issue])">
                <template #icon><IconEye aria-hidden="true" /></template>
                预览修复
              </NButton>
              <NButton v-if="!actions.localOnly" size="small" @click="adjust(issue)">
                <template #icon><IconThunderbolt aria-hidden="true" /></template>
                AI 调整
              </NButton>
            </div>
          </li>
        </ul>
        <NEmpty
          v-else-if="result"
          class="audit-empty"
          :description="!result.checked ? '暂无可检查的图层' : category === 'design' ? '暂无设计建议' :
            '未发现' + (category === 'issues' ? '布局' : categories[category]) + '问题'"
        />
      </div>
      <template v-if="!reviewRows.length && (batchBar || filtered.length > pageSize)" #footer>
        <NPagination
          v-if="filtered.length > pageSize"
          :page="current"
          size="small"
          :item-count="filtered.length"
          :page-size="pageSize"
          :page-slot="5"
          :theme-overrides="{ itemPaddingSmall: '0', itemMarginSmall: '0 0 0 4px' }"
          @update:page="turnPage"
        >
          <template #prev>
            <NButton text :disabled="current === 1" aria-label="上一页">
              <template #icon><IconLeft aria-hidden="true" /></template>
            </NButton>
          </template>
          <template #label="{ node, type, active }">
            <NButton
              text
              size="small"
              :aria-current="active ? 'page' : undefined"
              :aria-label="
                type === 'page' ? '第 ' + node + ' 页' : type === 'fast-forward' ? '向后翻页' : '向前翻页'
              "
              >{{ type === 'page' ? node : '...' }}</NButton
            >
          </template>
          <template #next="{ pageCount }">
            <NButton text :disabled="current === pageCount" aria-label="下一页">
              <template #icon><IconRight aria-hidden="true" /></template>
            </NButton>
          </template>
        </NPagination>
        <div v-if="batchBar" class="audit-batch">
          <NCheckbox
            :checked="!!repairable.length && selectedHere === repairable.length"
            :indeterminate="selectedHere > 0 && selectedHere < repairable.length"
            :disabled="!repairable.length"
            @update:checked="select(repairable, $event)"
          >全选本组</NCheckbox>
          <Tool label="清空所选修复" :disabled="!picked.size" @click="picked = new Set()"><IconClose /></Tool>
          <NButton size="small" type="primary" :disabled="!picked.size" @click="preview([...picked])">
            <template #icon><IconEye aria-hidden="true" /></template>
            预览所选 · {{ picked.size }}
          </NButton>
        </div>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>

<style scoped>
.audit-header {
  display: flex;
  align-items: center;
  gap: 8px;
}
.audit-title {
  flex: 1;
  color: var(--ink);
}
.audit-body,
.audit-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}
.audit-body {
  gap: 12px;
}
.audit-body .audit-filter {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr);
  gap: 10px 12px;
  justify-items: start;
}
@media (max-width: 400px) {
  .audit-body .audit-filter { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.audit-filter .audit-tab {
  min-width: 0;
  white-space: normal;
}
.audit-summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  background: var(--wash);
  padding: 8px 10px;
  border-radius: 6px;
}
.audit-summary-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.audit-status,
.audit-detail {
  font-size: 13px;
  color: var(--muted);
}
.audit-list {
  list-style: none;
  padding: 0;
  margin: 0;
}
.audit-entry {
  border-top: 1px solid var(--line);
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
}
.audit-pick {
  align-self: start;
  padding: 13px 4px;
}
.audit-entry .audit-locate:first-child,
.audit-entry .audit-actions {
  grid-column: 1 / -1;
}
.audit-batch {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
}
.audit-changes {
  margin: 0;
  padding: 0;
  max-height: 24dvh;
  overflow: auto;
  list-style: none;
}
.audit-change {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
  padding-block: 6px;
  font-size: 13px;
  border-top: 1px solid var(--line);
}
.audit-change:has(.audit-include) {
  grid-template-columns: auto minmax(0, 1fr);
  column-gap: 8px;
}
.audit-include {
  grid-row: 1 / 3;
  align-self: start;
  padding: 3px;
}
.audit-destination {
  min-width: 0;
  flex: 1 1 160px;
}
.audit-review {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  overflow-wrap: anywhere;
}
.audit-advice {
  grid-column: 1;
  font-size: 13px;
  color: var(--body);
}
.audit-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  padding: 0 8px 12px;
}
.audit-locate.n-button {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  height: auto;
  padding: 12px 8px;
  border-radius: 6px;
}
.audit-locate:hover,
.audit-locate:focus-visible {
  background: var(--wash);
}
.audit-row {
  width: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 20px;
  gap: 2px 12px;
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: start;
  line-height: 1.5;
}
.audit-kind {
  color: var(--ink);
  font-weight: 600;
}
.audit-name {
  color: var(--body);
}
.audit-icon {
  grid-area: 1 / 2 / 4;
  align-self: center;
  width: 18px;
  height: 18px;
  color: var(--accent);
}
.audit-empty {
  margin-block: 48px;
}
</style>
