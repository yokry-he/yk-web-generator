<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { NAlert, NButton, NCheckbox, NInput, NRadioButton, NRadioGroup, NSelect, useMessage } from 'naive-ui'
import type { Project } from '../studio'
import type { Command, DesignDoc, DesignPage } from './model'
import {
  blockNames,
  planSchema,
  readPlan,
  draftPlan,
  planRequest,
  referenceData,
  type PageSpec,
  type Reference,
  type CreationMode,
} from './creationPlan'
import { buildCreation, type EntryMode } from './creationLayers'
import { displayValue } from './tokenThemes'
import { creationLooks, type CreationLook } from './creationLooks'
import PlanPreview from './PlanPreview.vue'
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
const request = computed(() => planRequest(props.mode, instruction.value, context.value))
function offline() {
  return draftPlan(props.mode, instruction.value, props.project.name)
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
    )
  } catch (e) {
    return { error: (e as Error).message }
  }
})
const pages = computed(() => draft.value?.pages ?? [])
const styles = computed(() => draft.value?.styles)
const count = computed(() => pages.value.reduce((n, p) => n + p.nodes.length, 0))
const samples = computed(() =>
  props.mode === 'pages'
    ? [
        ['品牌官网', '创建三个页面：首页、产品展示、联系表单，每页添加导航。'],
        ['运营看板', '设计运营看板，包含导航、趋势图表和明细表格。'],
        ['预约服务', '创建一个预约页面，包含首屏、预约和常见问题。'],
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
}
function review(response: string) {
  clear()
  try {
    plans.value = readPlan(response, props.mode)
    return {
      json: JSON.stringify({ pages: plans.value }),
      lines: plans.value.flatMap((page, i) => page.blocks.map((block, j) => ({
        key: i + ':' + j,
        label: page.name + ' · ' + blockNames[block.kind],
        after: [block.title, block.description, ...(block.items ?? []).map((item) => item.label + '：' + item.value)]
          .filter(Boolean).join('\n'),
      }))),
    }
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
    <NInput
      v-model:value="instruction"
      type="textarea"
      :maxlength="600"
      :autosize="{ minRows: 3, maxRows: 6 }"
      :disabled="pending"
      :input-props="{ 'aria-label': '创作要求', class: 'proposal-input' }"
      :placeholder="samples[0][1]"
      @update:value="clear"
    />
    <div class="plan-examples">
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
      :offline-disabled="!instruction.trim()"
      :constraint="planSchema"
      @reset="clear"
      :review="review"
      @busy="setBusy"
    />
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
      <section v-for="(plan, i) in plans" :key="i" class="plan-list">
        <strong v-if="mode === 'pages'" class="plan-name">{{ plan.name }}</strong>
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
