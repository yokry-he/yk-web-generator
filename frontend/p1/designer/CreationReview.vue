<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { NAlert, NButton, NCheckbox, NInput, NRadioButton, NRadioGroup, NSelect, useMessage } from 'naive-ui'
import type { Project } from '../studio'
import type { Command, DesignDoc, DesignPage } from './model'
import {
  blockNames,
  planSchema,
  readPlan,
  draftPlan,
  refinePlan,
  planRequest,
  referenceData,
  type PageSpec,
  type Reference,
  type CreationMode,
} from './creationPlan'
import { buildCreation, type EntryMode } from './creationLayers'
import { displayValue } from './tokenThemes'
import { creationLooks, type CreationLook } from './creationLooks'
import { describePlan, siteAlternatives, siteContext, siteGoals, sitePaths, type SiteGoal, type SitePath } from './creationSite'
import PlanPreview from './PlanPreview.vue'
import SitePlanningReview from './SitePlanningReview.vue'
import { checkSiteOutline, siteOutline } from './sitePlanning'
import ProposalThread from './ProposalThread.vue'

const props = defineProps<{
  mode: CreationMode
  scope: Reference
  project: Project
  doc: DesignDoc
  page: DesignPage
  selection: string[]
  assets: Record<string, string>
  execute: (command: Command) => boolean
}>()
const emit = defineEmits<{ close: []; busy: [boolean] }>()
const original = { doc: props.doc, page: props.page, selection: [...props.selection] }
const message = useMessage()
const instruction = ref('')
const error = ref('')
const pending = ref(false)
function setBusy(active: boolean) {
  pending.value = active
  emit('busy', active)
}
const source = ref<InstanceType<typeof ProposalThread>>()
const plans = shallowRef<PageSpec[]>([])
const excluded = ref(new Set<string>())
const defaultEntry: EntryMode = original.doc.pages.length === 1 && !original.page.nodes.length ? 'home' : 'none'
const entry = ref<EntryMode>(defaultEntry)
const look = ref<CreationLook>('original')
const linkStyles = ref(false)
const context = computed(() =>
  referenceData(props.scope, props.project, original.doc.pages, original.page, original.selection),
)
const goal = ref<SiteGoal>('auto')
const planning = shallowRef<PageSpec[]>([])
const planningError = ref('')
const outline = computed(() => planning.value.length ? siteOutline(planning.value, instruction.value) : undefined)
function discardPlanning() {
  planning.value = []
  planningError.value = ''
}
watch(instruction, discardPlanning, { flush: 'sync' })
function planSite() {
  reset()
  discardPlanning()
  try {
    planning.value = readPlan(draftPlan('pages', instruction.value, props.project.name,
      props.scope === 'project' ? props.project.goal : '', true), 'pages')
  } catch (e) {
    planningError.value = (e as Error).message
  }
}
const includeCopy = ref(false)
const path = ref<SitePath | 'default'>('default')
const routes = shallowRef<ReturnType<typeof siteAlternatives>>([])
const currentRoute = computed(() => {
  const json = JSON.stringify({ pages: plans.value })
  return routes.value.find((route) => route.json === json)
})
const pathOptions = [{ value: 'default', label: '标准导航' },
  ...Object.entries(sitePaths).map(([value, label]) => ({ value, label }))]
const goalOptions = Object.entries(siteGoals).map(([value, label]) => ({ value, label }))
const structure = computed(() => siteContext(props.scope, original.doc.pages, original.page, original.selection))
const summary = computed(() => {
  const { 布局, ...counts } = structure.value
  return Object.entries({ ...布局, ...counts }).filter(([, count]) => count)
    .map(([label, count]) => label + ' ' + count).join(' · ') || '暂无可参考结构'
})
const request = computed(() => planRequest(props.mode, instruction.value,
  props.mode === 'pages' && !includeCopy.value ? { copy: [] } : context.value,
  props.mode === 'pages' ? { goal: siteGoals[goal.value], structure: structure.value, outline: outline.value } : undefined))
function baseDraft() {
  if (planning.value.length) return JSON.stringify({ pages: planning.value })
  return draftPlan(props.mode, instruction.value, props.project.name,
    props.scope === 'project' ? props.project.goal : '')
}
function alternatives(seed?: string) {
  routes.value = siteAlternatives(seed ?? baseDraft(), instruction.value, goal.value, structure.value, !!seed || !!outline.value)
  return routes.value
}
function offline() {
  if (props.mode !== 'pages' || goal.value === 'auto' || outline.value) return baseDraft()
  const [recommended] = alternatives()
  routes.value = [recommended]
  return recommended.json
}
// 范围切换会重建对话，不能保留上一范围已批准的命令或包含蓝图页名的输入。
watch(() => props.scope, () => {
  reset()
  discardPlanning()
  instruction.value = ''
  goal.value = 'auto'
  includeCopy.value = false
})
const continuing = computed(() => !!source.value?.continuing)
const blueprint = computed(() => props.project.pages.slice(0, 5))
const referenceSummary = computed(() => {
  const copy = context.value.copy
  return copy ? '可参考文案 ' + copy.length + ' 处' : '项目目标 · ' + original.doc.pages.length + ' 个现有页'
})
function togglePage(index: number, include: boolean) {
  plans.value[index].blocks.forEach((_, j) => {
    const key = index + ':' + j
    if (include) excluded.value.delete(key)
    else excluded.value.add(key)
  })
}
const selected = computed(() =>
  plans.value
    .map((p, i) => ({ ...p, blocks: p.blocks.filter((_, j) => !excluded.value.has(i + ':' + j)) }))
    .filter((p) => p.blocks.length),
)
const draft = computed<(Partial<ReturnType<typeof buildCreation>> & { error?: string }) | undefined>(() => {
  if (!selected.value.length) return
  try {
    return buildCreation(
      selected.value,
      props.mode,
      original.doc,
      original.page,
      props.project.name,
      original.selection,
      entry.value,
      look.value,
      linkStyles.value,
      path.value === 'default' ? undefined : path.value,
    )
  } catch (e) {
    return { error: (e as Error).message }
  }
})
const pages = computed(() => draft.value?.pages ?? [])
const styles = computed(() => draft.value?.styles)
const count = computed(() => pages.value.reduce((n, p) => n + p.nodes.length, 0))
const samples = computed(() =>
  continuing.value
    ? props.mode === 'pages'
      ? [['新增预约页', '新增预约页'], ['首页加问答', '首页添加常见问题'], ['新增案例页', '新增案例页']]
      : [['追加问答', '追加常见问题'], ['追加预约', '追加预约']]
    : props.mode === 'pages'
    ? [
        ['作品集整站', '为寻找合作方的客户创建四页整站：首页、精选作品、关于我们、联系咨询。先看案例，再了解团队。'],
        ['服务整站', '为首次到店的顾客创建五页整站：首页、服务价格、在线预约、常见问题、联系表单。'],
        ['品牌官网', '为挑选产品的访客创建三个页面：首页、产品展示、联系表单，每页添加导航。'],
        ['运营看板', '为运营团队创建三页整站：数据概览、访问趋势、渠道明细。按月核对访问量。'],
        ['预约服务', '为准备到店的顾客创建一个预约页面，包含首屏、预约和常见问题。'],
      ]
    : [
        ['价格方案', '添加价格方案，对比个人、专业、团队收费。'],
        ['图表与明细', '添加营收趋势图表和渠道明细表格。'],
        ['咨询表单', '新增联系表单和常见问题。'],
      ],
)
function clear() {
  plans.value = []
  error.value = ''
  excluded.value.clear()
  entry.value = defaultEntry
  look.value = 'original'
  linkStyles.value = false
  path.value = 'default'
}
function reset() {
  routes.value = []
  clear()
}
function review(response: string) {
  clear()
  try {
    const parsed = readPlan(response, props.mode)
    const json = JSON.stringify({ pages: parsed })
    const variant = routes.value.find((route) => route.json === json)
    if (outline.value && !variant) checkSiteOutline(planning.value, parsed)
    plans.value = parsed
    if (variant) path.value = variant.path
    else if (goal.value !== 'auto') path.value = goal.value
    else if (outline.value) {
      const hasAction = parsed.some((p) => p.blocks.some((b) => b.kind === 'booking' || b.kind === 'contact'))
      path.value = hasAction ? 'act' : 'story'
    }
    return describePlan(plans.value)
  } catch (e) {
    error.value = (e as Error).message
  }
}
function apply() {
  if (!draft.value?.command || pending.value) return
  if (
    props.doc !== original.doc ||
    props.page.id !== original.page.id ||
    props.selection.length !== original.selection.length ||
    props.selection.some((id, i) => original.selection[i] !== id)
  ) {
    error.value = '设计或选区已变化，请重新打开创作面板'
    return
  }
  const total = count.value
  if (props.execute(draft.value.command)) {
    message.success('已添加 ' + total + ' 个可编辑区块')
    emit('close')
  }
}
defineExpose({ apply, count, cancel: () => source.value?.cancel() })
</script>
<template>
  <div class="plan-body">
    <div class="plan-heading">
      <strong>{{ mode === 'pages' ? '多页整站 · 最多 5 页' : '追加区块 · 最多 8 个' }}</strong>
      <details v-if="context.copy?.length || context.pages" class="plan-reference">
        <summary class="plan-token-summary">{{ referenceSummary }}</summary>
        <div class="plan-reference-list" tabindex="0" role="region" aria-label="本次参考内容">
          <template v-if="context.copy">
            <span v-for="(row, i) in context.copy" :key="i">{{ row.text }}</span>
          </template>
          <template v-else>
            <span>{{ context.goal }}</span>
            <span>{{ context.pages?.join('、') }}</span>
          </template>
        </div>
      </details>
      <span v-else>{{ referenceSummary }}</span>
    </div>
    <section v-if="mode === 'pages'" class="site-context" aria-label="设计上下文">
      <div class="site-goal">
        <strong>访客目标</strong>
        <NSelect v-model:value="goal" size="small" aria-label="访客目标" :options="goalOptions"
          :disabled="pending" />
      </div>
      <span class="site-summary">匿名结构 · {{ summary }}</span>
      <span v-if="continuing" class="site-summary">续改请求包含上一版提案原文</span>
      <NCheckbox v-if="context.copy?.length || context.pages" v-model:checked="includeCopy" :disabled="pending">
        {{ scope === 'project' ? '请求附带项目名、目标与页名' : '请求附带参考文案' + (scope === 'page' ? '与页名' : '') }}
      </NCheckbox>
    </section>
    <NInput
      v-model:value="instruction"
      type="textarea"
      :maxlength="600"
      :autosize="{ minRows: 3, maxRows: 6 }"
      :disabled="pending"
      :input-props="{ 'aria-label': '创作要求', class: 'proposal-input' }"
      :placeholder="continuing ? '本轮修改，例如：' + samples[0][1] : samples[0][1]"
      @update:value="reset"
    />
    <div class="plan-examples">
      <NButton v-if="mode === 'pages' && !continuing" size="small" secondary type="primary"
        :disabled="pending || !instruction.trim()" @click="planSite">规划整站</NButton>
      <NButton v-if="!continuing && mode === 'pages' && scope === 'project' && blueprint.length > 1"
        size="tiny" secondary type="primary" :disabled="pending"
        @click="instruction = '按蓝图创建' + blueprint.length + '页整站：' + blueprint.join('、') + '。'">
        蓝图{{ project.pages.length > 5 ? '前' : '' }} {{ blueprint.length }} 页
      </NButton>
      <NButton
        v-for="[name, sample] in samples"
        :key="name"
        size="tiny"
        secondary
        :disabled="pending"
        @click="instruction = sample"
        >{{ name }}</NButton
      >
    </div>
    <NAlert v-if="planningError" role="alert" type="warning" :show-icon="false">{{ planningError }}</NAlert>
    <SitePlanningReview v-if="planning.length && !plans.length" v-model:specs="planning" :disabled="pending"
      :instruction="instruction" @cancel="discardPlanning" />
    <ProposalThread
      :key="scope"
      :reviewing="!!plans.length"
      :range="scope"
      v-model:instruction="instruction"
      ref="source"
      :task-type="mode"
      :request="request"
      :ready="!!instruction.trim()"
      :offline="offline"
      :alternatives="mode === 'pages' ? alternatives : undefined"
      :refine="(json, text) => refinePlan(mode, json, text, project.name)"
      :offline-disabled="!instruction.trim()"
      :constraint="planSchema"
      @reset="reset"
      :review="review"
      @busy="setBusy"
    >
      <template v-if="mode === 'pages'" #rules>
        <span class="site-summary">整站三版 · 保留页名，比较首屏、内容顺序与行动入口</span>
      </template>
    </ProposalThread>
    <NAlert v-if="error || draft?.error" role="alert" type="warning" :show-icon="false">{{
      error || draft?.error
    }}</NAlert>
    <template v-if="plans.length">
      <div class="plan-heading">
        <strong role="status"
          >{{ mode === 'pages' ? '新建 ' + pages.length + ' 页' : '追加到当前页' }} · {{ count }} 个区块</strong
        >
        <span v-if="mode === 'blocks'">{{
          original.selection.length === 1 ? '选区所在顶层之后' : '页面末尾'
        }}</span>
      </div>
      <div v-if="currentRoute" class="site-route" role="group" aria-label="首页结构对比">
        <span v-if="excluded.size" class="site-summary">原方案首页 · 未计入排除项</span>
        <div v-for="route in routes" :key="route.path" class="site-row"
          :class="{ 'site-picked': route === currentRoute }">
          <strong>{{ route.title }}</strong>
          <span>{{ route.first }}</span>
        </div>
      </div>
      <div v-if="mode === 'pages' && selected.length > 1" class="site-goal">
        <strong>访问路径</strong>
        <NSelect v-model:value="path" size="small" aria-label="访问路径" :options="pathOptions" :disabled="pending" />
      </div>
      <SitePlanningReview v-if="mode === 'pages' && pages.length" :specs="selected" :pages="pages"
        :entry="entry" :current="original.page.name" :instruction="instruction" />
      <section v-for="(plan, i) in plans" :key="i" class="plan-list">
        <div v-if="mode === 'pages'" class="plan-heading plan-name">
          <strong>{{ i + 1 }} · {{ plan.name }}</strong>
          <NButton v-if="plan.blocks.every((_, j) => excluded.has(i + ':' + j))" size="tiny" text
            type="primary" :aria-label="'选入整页 ' + plan.name" @click="togglePage(i, true)">选入整页</NButton>
          <NButton v-else size="tiny" text :aria-label="'排除整页 ' + plan.name"
            @click="togglePage(i, false)">排除整页</NButton>
        </div>
        <NCheckbox
          v-for="(block, j) in plan.blocks"
          :key="j"
          :checked="!excluded.has(i + ':' + j)"
          @update:checked="$event ? excluded.delete(i + ':' + j) : excluded.add(i + ':' + j)"
        >
          {{ blockNames[block.kind] }}{{ block.title === blockNames[block.kind] ? '' : ' · ' + block.title }}
        </NCheckbox>
      </section>
      <template v-if="pages.length">
        <NSelect
          v-if="mode === 'pages'"
          v-model:value="entry"
          size="small"
          aria-label="站点入口"
          :options="[
            { label: '保留原首页，不加链接', value: 'none' },
            { label: '设为首页：' + pages[0].name, value: 'home' },
            { label: '在当前页末尾添加入口：' + pages[0].name, value: 'link' },
          ]"
        />
        <div class="plan-heading">
          <strong>视觉方向</strong>
          <span>{{ creationLooks[look].detail }}</span>
        </div>
        <NRadioGroup
          v-model:value="look"
          name="creation-look"
          role="radiogroup"
          aria-label="视觉方向"
          class="plan-looks"
          :disabled="pending"
        >
          <NRadioButton v-for="(item, key) in creationLooks" :key="key" :value="key" class="plan-look">
            <span
              class="plan-swatch"
              aria-hidden="true"
              :style="{ backgroundColor: item.paper, borderInlineStartColor: item.ink }"
            />{{ item.label }}
          </NRadioButton>
        </NRadioGroup>
        <section v-if="mode === 'pages' && selected.length > 1" class="plan-tokens" aria-label="公用样式令牌">
          <NCheckbox v-model:checked="linkStyles" :disabled="pending">关联全站样式</NCheckbox>
          <template v-if="styles">
            <details v-if="styles.tokens.length">
              <summary class="plan-token-summary">
                新增 {{ styles.tokens.length }} 个令牌 · 绑定 {{ styles.bindings }} 处
              </summary>
              <div class="plan-token-list">
                <div v-for="{ token, pages: coverage, uses } in styles.tokens" :key="token.id" class="plan-token">
                  <span class="plan-token-name">
                    <i v-if="token.kind === 'color'" class="plan-token-color" aria-hidden="true"
                      :style="{ backgroundColor: token.value }" />
                    {{ token.name }} · {{ displayValue(token) }}
                  </span>
                  <span>{{ coverage }} 页 · {{ uses }} 处</span>
                </div>
              </div>
            </details>
            <NAlert v-if="styles.skipped" type="warning" role="status" :show-icon="false">
              项目上限为 {{ styles.limit }} 个令牌，{{ styles.skipped }} 个重复样式保留原值，未绑定。
            </NAlert>
            <span v-else-if="!styles.tokens.length" role="status">所选新页没有跨页重复样式。</span>
          </template>
          <span class="plan-token-note">仅关联新页间的重复样式，保留原值，不修改已有令牌。</span>
        </section>
        <PlanPreview :pages="pages" :assets="assets" :doc="doc" />
      </template>
    </template>
  </div>
</template>
<style scoped>
.plan-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
.plan-examples,
.plan-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  color: var(--body);
  font-size: 13px;
}
.plan-heading {
  justify-content: space-between;
}
.site-context, .site-route {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  font-size: 13px;
  color: var(--body);
  overflow-wrap: anywhere;
}
.site-goal {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 12px;
}
.site-summary { font-size: 12px; color: var(--muted); }
.site-route {
  background: var(--subtle);
  padding: 8px 12px;
}
.site-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 10px;
  font-size: 12px;
}
.site-picked { color: var(--accent); }
.plan-reference { min-width: 0; overflow-wrap: anywhere; }
.plan-reference[open] { width: 100%; }
.plan-reference-list {
  display: grid;
  gap: 6px;
  max-height: 140px;
  overflow: auto;
  margin-top: 6px;
  padding: 8px;
  background: var(--subtle);
}
.plan-reference-list:focus-visible { outline: 2px solid var(--accent); }
.plan-tokens, .plan-token-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  font-size: 13px;
}
.plan-token-summary { cursor: pointer; color: var(--accent); }
.plan-token-summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.plan-token-list { padding-block-start: 8px; }
.plan-token, .plan-token-name {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  overflow-wrap: anywhere;
}
.plan-token { justify-content: space-between; }
.plan-token-color {
  width: 14px;
  height: 14px;
  flex: none;
  border-radius: 3px;
  border: 1px solid var(--line);
}
.plan-token-note { color: var(--muted); }
.plan-body .plan-looks {
  display: flex;
  min-width: 0;
}
.plan-looks .plan-look {
  flex: 1 1 0;
  padding-inline: 4px;
  text-align: center;
}
.plan-swatch {
  display: inline-block;
  width: 18px;
  height: 12px;
  box-sizing: border-box;
  border-inline-start: 7px solid;
  border-radius: 2px;
  outline: 1px solid var(--line);
  vertical-align: -1px;
  margin-inline-end: 6px;
}
.plan-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  border-top: 1px solid var(--line);
  padding-top: 10px;
  overflow-wrap: anywhere;
}
.plan-name {
  width: 100%;
  font-size: 13px;
}
</style>
