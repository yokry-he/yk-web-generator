<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import { NAlert, NButton, NCheckbox, NInput, NSelect, useMessage } from 'naive-ui'
import { IconDesktop, IconMobile } from '@arco-design/web-vue/es/icon'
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
import { deviceWidth } from './responsive'
import CanvasSurface from './CanvasSurface.vue'
import CreationSource from './CreationSource.vue'
import Tool from '../Tool.vue'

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
const source = ref<InstanceType<typeof CreationSource>>()
const plans = shallowRef<PageSpec[]>([])
const excluded = ref(new Set<string>())
const defaultEntry: EntryMode = original.doc.pages.length === 1 && !original.page.nodes.length ? 'home' : 'none'
const entry = ref<EntryMode>(defaultEntry)
const device = ref<'desktop' | 'mobile'>('desktop')
const view = ref(0)
const preview = ref<HTMLElement>()
const { width } = useElementSize(preview)
const paper = computed(() =>
  deviceWidth(device.value, device.value === 'desktop' ? 1100 : 390, original.doc.breakpoints),
)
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
const draft = computed<{ pages?: DesignPage[]; command?: Command; error?: string } | undefined>(() => {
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
    )
  } catch (e) {
    return { error: (e as Error).message }
  }
})
const pages = computed(() => draft.value?.pages ?? [])
const current = computed(() => pages.value[view.value] ?? pages.value[0])
const count = computed(() => pages.value.reduce((n, p) => n + p.nodes.length, 0))
watch(current, () => preview.value?.scrollTo(0, 0))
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
  view.value = 0
  excluded.value.clear()
  entry.value = defaultEntry
}
function review(response: string) {
  clear()
  try {
    plans.value = readPlan(response, props.mode)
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
      :input-props="{ 'aria-label': '创作要求' }"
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
    <CreationSource
      ref="source"
      :task-type="mode"
      :request="request"
      :ready="!!instruction.trim()"
      :offline="offline"
      :offline-disabled="!instruction.trim()"
      :constraint="planSchema"
      @reset="clear"
      @result="review"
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
      <template v-if="current">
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
          <NSelect
            class="plan-select"
            size="small"
            :value="pages.indexOf(current)"
            :options="pages.map((p, i) => ({ label: p.name, value: i }))"
            aria-label="预览提案页面"
            @update:value="view = $event"
          />
          <Tool label="桌面提案" :aria-pressed="device === 'desktop'" @click="device = 'desktop'"
            ><IconDesktop
          /></Tool>
          <Tool label="手机提案" :aria-pressed="device === 'mobile'" @click="device = 'mobile'"
            ><IconMobile
          /></Tool>
        </div>
        <div ref="preview" class="plan-preview" role="region" aria-label="提案预览" tabindex="0">
          <div
            v-if="width"
            class="plan-paper"
            inert
            :style="{ width: paper + 'px', zoom: Math.min(1, width / paper) }"
          >
            <CanvasSurface
              :key="current.id"
              :page="current"
              :device="device"
              :assets="assets"
              :variables="doc.variables"
              :stack-at="doc.breakpoints?.stackAt"
              :selected-id="null"
              :preview="true"
            />
          </div>
        </div>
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
.plan-select {
  flex: 1;
  min-width: 0;
}
.plan-preview {
  height: clamp(220px, 38dvh, 420px);
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: color-mix(in srgb, var(--accent) 5%, var(--surface));
}
.plan-paper {
  margin-inline: auto;
  background: #fff;
  color: #172033;
}
</style>
