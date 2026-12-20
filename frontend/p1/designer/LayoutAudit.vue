<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { NAlert, NButton, NCheckbox, NDrawer, NDrawerContent, NEmpty, NPagination, NRadioButton, NRadioGroup } from 'naive-ui'
import { IconClose, IconEye, IconLeft, IconLocation, IconRefresh, IconRight, IconThunderbolt } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import ProposalPreview from './ProposalPreview.vue'
import { mergeMedia } from './assets'
import { indexLayers } from './layerMove'
import { auditLayout, issueTitles, type LayoutAuditInput, type LayoutIssue } from './layoutAudit'
import { layoutActions, previewRepairs } from './layoutRepair'
import type { Command, DesignDoc } from './model'

const props = withDefaults(defineProps<LayoutAuditInput & {
  doc?: DesignDoc
  assets?: Record<string, string>
  execute?: (command: Command) => boolean
  readOnly?: boolean
}>(), { readOnly: true })
const emit = defineEmits<{ locate: [id: string]; repair: [issue: LayoutIssue]; close: [] }>()
const devices = { desktop: '桌面端', tablet: '平板端', mobile: '移动端' }
const show = ref(false)
const checking = ref(false)
const message = ref('')
const result = shallowRef<ReturnType<typeof auditLayout>>()
const review = shallowRef<ReturnType<typeof previewRepairs>>()
const picked = shallowRef(new Set<LayoutIssue>())
const previewAssets = computed(() => props.assets ?? mergeMedia({}, props.doc?.media))
const editable = computed(() => !props.readOnly && !!props.execute && props.doc?.pages.includes(props.page))
const layers = computed(() => indexLayers(props.page.nodes))
let snapshot = ''
let pending: LayoutIssue | undefined
const pageSize = 8
const current = ref(1)
const category = ref<'issues' | 'layout' | 'design'>('issues')
const filtered = computed(() => result.value?.[category.value] ?? [])
watch(category, () => { current.value = 1 })
const list = ref<HTMLElement>()
const reviewPanel = ref<HTMLElement>()
const candidates = computed(() =>
  filtered.value.map((issue) => ({
    issue, actions: editable.value ? layoutActions(layers.value, issue) : undefined,
  })),
)
const entries = computed(() => candidates.value.slice((current.value - 1) * pageSize, current.value * pageSize))
const repairable = computed(() => candidates.value.filter((item) => item.actions?.change).map((item) => item.issue))
const selectedHere = computed(() => repairable.value.filter((issue) => picked.value.has(issue)).length)
const batchBar = computed(() => editable.value && (repairable.value.length > 0 || picked.value.size > 0))
let frame: number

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
  picked.value = new Set()
  review.value = undefined
  result.value = null
  message.value = ''
  current.value = 1
  // 等画布提交本轮 DOM 后集中读取，复检期间合并重复点击。
  frame = requestAnimationFrame(() => {
    if (!show.value) return
    try {
      result.value = auditLayout(props)
      snapshot = editable.value ? JSON.stringify(props.page) : ''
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
  if (!editable.value || !saved || !issues.length || snapshot !== JSON.stringify(props.page)) return false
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
  if (!show.value || !props.doc || review.value) return
  try {
    if (!currentIssues(issues)) return invalidate()
    review.value = previewRepairs(props.doc, props.page, issues)
    if (!review.value) return invalidate('修复项已冲突或不可编辑，请复检。')
    nextTick(() => reviewPanel.value?.focus())
  } catch {
    invalidate('无法预览修复，请复检。')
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
  if (issue && editable.value && snapshot === JSON.stringify(props.page)) emit('repair', issue)
}

function cancelPreview() {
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
        <template v-if="result?.checked && !review">
          <NRadioGroup v-model:value="category" class="audit-filter" size="small" aria-label="检查类别">
            <NRadioButton value="issues">全部</NRadioButton>
            <NRadioButton value="layout">布局</NRadioButton>
            <NRadioButton value="design">设计审查 · {{ result.design.length }}</NRadioButton>
          </NRadioGroup>
          <span v-if="category === 'design'" class="audit-detail">
            已核对 {{ result.contrastChecked }} 处文字对比度，复杂背景与局部格式需人工复核。
          </span>
        </template>
        <NAlert v-if="message" type="warning" :show-icon="false" role="alert">{{ message }}</NAlert>
        <section v-else-if="review" ref="reviewPanel" class="audit-review" aria-label="修复预览" tabindex="-1">
          <strong class="audit-kind">
            {{ devices[device] }} · {{ review.rows.length }} 项修复 · {{ review.ids.length }} 个图层
          </strong>
          <span v-if="device === 'desktop'" class="audit-detail">未单独设置此项的平板端和移动端将同步继承。</span>
          <span v-else class="audit-detail">只写入{{ devices[device] }}，切换预览设备不会改变写入端。</span>
          <ProposalPreview
            :original="review.doc" :draft="review.draft" :page-id="review.page.id"
            :ids="review.ids" :device="device" :assets="previewAssets" mode="redesign"
          />
          <ol class="audit-changes" aria-label="修复前后对比" :tabindex="review.rows.length > 2 ? 0 : undefined">
            <li v-for="{ issue, summary } in review.rows" :key="issue.id + ':' + issue.kind" class="audit-change">
              <strong class="audit-kind">{{ issueTitles[issue.kind] }} · {{ issue.label }}</strong>
              <span class="audit-name">{{ summary }}</span>
            </li>
          </ol>
          <div class="audit-actions">
            <NButton size="small" @click="cancelPreview">取消</NButton>
            <NButton size="small" type="primary" :disabled="!editable" @click="confirm">
              {{ review.rows.length > 1 ? '确认修复 · ' + review.rows.length : '确认修复' }}
            </NButton>
          </div>
        </section>
        <ul
          v-else-if="entries.length"
          ref="list"
          class="audit-list"
          tabindex="-1"
          :aria-label="(category === 'design' ? '设计审查第 ' : '布局问题第 ') + current + ' 页'"
        >
          <li v-for="({ issue, actions }, index) in entries" :key="index" class="audit-entry">
            <NCheckbox
              v-if="actions?.change"
              class="audit-pick"
              :aria-label="'选择修复：' + issue.label + '，' + issueTitles[issue.kind]"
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
                <span class="audit-name">{{ issue.label }}</span>
                <span class="audit-detail">{{ issue.detail }}</span>
                <span class="audit-advice">{{ issue.suggestion }}</span>
                <IconLocation class="audit-icon" aria-hidden="true" />
              </span>
            </NButton>
            <div v-if="actions" class="audit-actions">
              <NButton v-if="actions.change" size="small" secondary type="primary" @click="preview([issue])">
                <template #icon><IconEye aria-hidden="true" /></template>
                预览修复
              </NButton>
              <NButton size="small" @click="adjust(issue)">
                <template #icon><IconThunderbolt aria-hidden="true" /></template>
                AI 调整
              </NButton>
            </div>
          </li>
        </ul>
        <NEmpty
          v-else-if="result"
          class="audit-empty"
          :description="!result.checked ? '暂无可检查的图层' : category === 'design' ? '暂无设计建议' : '未发现布局问题'"
        />
      </div>
      <template v-if="!review && (batchBar || filtered.length > pageSize)" #footer>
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
.audit-filter {
  justify-self: start;
  max-width: 100%;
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
  gap: 2px;
  padding-block: 6px;
  font-size: 13px;
  border-top: 1px solid var(--line);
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
