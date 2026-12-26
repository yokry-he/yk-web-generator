<script setup lang="ts">
import { computed, defineAsyncComponent, ref, shallowRef, watch, nextTick } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useMediaQuery } from '@vueuse/core'
import { NButton, NInput, NRadioGroup, NRadioButton, NSelect, useDialog, useMessage } from 'naive-ui'
import { IconArrowLeft, IconCheck, IconArrowRight, IconPalette } from '@arco-design/web-vue/es/icon'
import {
  draft,
  canEdit,
  localConflict,
  kinds,
  makeProject,
  snapshot,
  patterns,
  projectLink,
  persist,
  saving,
  session,
  storageError,
  templates,
  type Draft,
} from './studio'
import { newDraft, goalLimit } from './creation/draft'
import Cover from './Cover.vue'
import PlanFields from './PlanFields.vue'
import BlueprintActions from './BlueprintActions.vue'
import { suggestKind } from './blueprintProposal'
import type { DesignDoc } from './designer/model'

const { t } = useI18n()
const router = useRouter()
const route = useRoute()
onBeforeRouteLeave(() => !saving.value)
onBeforeRouteUpdate(() => !saving.value)
const dialog = useDialog()
const message = useMessage()
const methods = ['describe', 'useTemplate', 'custom', 'blank'] as const
const narrow = useMediaQuery('(max-width: 385px)')
const methodOptions = computed(() => methods.map((value) => ({ label: t(value), value })))
const types = kinds.map((label, value) => ({ label, value }))
const heading = ref<HTMLElement>()
const error = ref('')
const template = computed(() => templates[draft.value?.template ?? 0])
function start(index = -1) {
  session.value.drafts[session.value.space] = index < 0 ? newDraft() : newDraft('useTemplate', templates[index].name, '', index)
}
watch(
  () => route.query.template,
  (key) => {
    const index = templates.findIndex((p) => p.cover === key)
    if (!draft.value) start(index)
    else if (index >= 0) {
      dialog.warning({
        title: t('newFrom'),
        content: t('replaceDraft'),
        positiveText: t('select'),
        negativeText: t('returnDraft'),
        onPositiveClick: () => start(index),
      })
    }
    if (key) router.replace('/create')
  },
  { immediate: true },
)
function changeStep(step: number) {
  if (draft.value) draft.value.step = step
  error.value = ''
  nextTick(() => heading.value?.focus())
}
function discard() {
  dialog.warning({
    title: t('discard'),
    content: t('removeDraft'),
    positiveText: t('discard'),
    negativeText: t('cancel'),
    onPositiveClick: () => {
      delete session.value.drafts[session.value.space]
      router.replace('/')
    },
  })
}
function choose(i: number) {
  const d = draft.value
  if (!d) return
  if (!d.title || d.title === template.value.name) d.title = templates[i].name
  d.template = i
}
function method(key: Draft['method']) {
  const d = draft.value
  if (!d) return
  d.method = key
  if (key === 'useTemplate') choose(d.template)
  error.value = ''
}
function confirmPlan() {
  const d = draft.value
  if (!d) return
  if (!d.title.trim()) {
    error.value = 'needName'
    return
  }
  if (d.method === 'describe' && !d.goal.trim()) {
    error.value = 'needGoal'
    return
  }
  const index =
    d.method === 'useTemplate' ? template.value.index : d.method === 'describe' ? suggestKind(d.goal) : d.kind
  const build = () => {
    const plan = makeProject(
      d.title.trim(),
      Math.max(0, index),
      d.method === 'useTemplate' ? template.value.cover : 'custom',
    )
    // 未命中本地规则时保留原始目标，不为无关行业强加预约流程。
    if (d.method === 'blank' || index < 0)
      Object.assign(plan, { pages: [t('newPage')], goal: '', roles: [], data: [], rules: '' })
    if (d.method === 'describe') plan.goal = d.goal.trim()
    d.plan = plan
    changeStep(2)
  }
  if (d.plan && d.baseline === signature(d)) {
    d.plan.name = d.title.trim()
    changeStep(2)
  } else if (d.plan) {
    dialog.warning({
      title: t('confirm'),
      content: t('replacePlan'),
      positiveText: t('resetPlan'),
      negativeText: t('cancel'),
      onPositiveClick: () => {
        d.baseline = signature(d)
        build()
      },
    })
  } else {
    d.baseline = signature(d)
    build()
  }
}
function signature(d: Draft) {
  return JSON.stringify([
    d.method,
    d.method === 'describe' ? d.goal : d.method === 'useTemplate' ? d.template : d.kind,
  ])
}
const ThemeWorkbench = defineAsyncComponent(() => import('./designer/ThemeWorkbench.vue'))
const themeDraft = shallowRef<DesignDoc>()
const preparing = ref(false)
// 异步加载或试色期间蓝图发生改变时，不能提交旧页面结构。
const blueprint = computed(() => (preparing.value || themeDraft.value) ? JSON.stringify(draft.value?.plan) : '')
watch(blueprint, () => { themeDraft.value = undefined }, { flush: 'sync' })
async function chooseTheme() {
  const plan = draft.value?.plan
  if (!plan?.pages.length || preparing.value || saving.value || !canEdit.value || localConflict.value) return
  preparing.value = true
  const version = blueprint.value
  try {
    const { startDesign } = await import('./designer/presets')
    if (version !== blueprint.value || draft.value?.step !== 2) return
    themeDraft.value = startDesign(snapshot(plan))
  } catch {
    message.error('无法加载主题预览，请稍后重试')
  } finally {
    preparing.value = false
  }
}
async function finish(design?: DesignDoc) {
  const original = draft.value?.plan
  if (saving.value || !original?.pages.length || !canEdit.value || localConflict.value) return false
  // 生成结果不进入自动保存的新建草稿；取消或保存失败后仍可按原蓝图创建。
  const plan = snapshot(original)
  if (design) plan.design = design
  plan.lastOpen = plan.updated = Date.now()
  if (!(await persist(plan))) return false
  delete session.value.drafts[session.value.space]
  router.replace(projectLink(plan.id))
  message.success(t('created'))
  return true
}
</script>

<template>
  <section v-if="draft" class="flow" :inert="saving">
    <div class="section-line">
      <RouterLink class="back-link" to="/"><IconArrowLeft />{{ $t('home') }}</RouterLink>
      <NButton quaternary size="small" @click="discard">{{ $t('discard') }}</NButton>
    </div>
    <h1 ref="heading" tabindex="-1" class="flow-title">{{ draft.step === 1 ? $t('create') : draft.title }}</h1>
    <div class="steps">
      <span
        v-for="(s, i) in ['intro', 'confirm']"
        :key="s"
        class="step"
        :class="{ current: draft.step === i + 1 }"
      >
        <span class="step-index">{{ i + 1 }}</span
        >{{ $t(s) }}
      </span>
    </div>
    <form v-if="draft.step === 1" class="form-stack create-form" @submit.prevent="confirmPlan">
      <div class="form-stack">
        <div class="field method-field">
          {{ $t('startMethod') }}
          <NSelect
            v-if="narrow"
            :value="draft.method"
            :options="methodOptions"
            :aria-label="$t('startMethod')"
            @update:value="method"
          />
          <NRadioGroup
            v-else
            :value="draft.method"
            :aria-label="$t('startMethod')"
            class="method-select"
            @update:value="method"
          >
            <NRadioButton v-for="m in methods" :key="m" :value="m">{{ $t(m) }}</NRadioButton>
          </NRadioGroup>
        </div>
        <label class="field name-field"
          >{{ $t('name') }}
          <NInput
            v-model:value="draft.title"
            :placeholder="$t('newName')"
            maxlength="48"
            size="large"
            :input-props="{ 'aria-label': $t('name') }"
            @input="error = ''"
          />
        </label>
      </div>
      <label v-if="draft.method === 'describe'" class="field"
        >{{ $t('goal') }}
        <NInput
          v-model:value="draft.goal"
          :placeholder="$t('exampleGoal')"
          type="textarea"
          :autosize="{ minRows: 5, maxRows: 9 }"
          :maxlength="goalLimit"
          show-count
          :input-props="{ 'aria-label': $t('goal') }"
          @input="error = ''"
        />
      </label>
      <div v-else-if="draft.method === 'useTemplate'" class="template-picker">
        <NButton
          v-for="(item, i) in templates"
          :key="item.cover"
          class="template-choice"
          :type="draft.template === i ? 'primary' : 'default'"
          :aria-pressed="draft.template === i"
          ghost
          @click="choose(i)"
        >
          <span class="template-info"><Cover :cover="item.cover" :name="item.name" />{{ item.name }}</span>
        </NButton>
      </div>
      <label v-else class="field"
        >{{ $t('kind') }}
        <NSelect v-model:value="draft.kind" :options="types" />
        <span v-if="draft.method === 'custom'" class="muted">{{ patterns[draft.kind].goal }}</span>
      </label>
      <span v-if="error" class="error" role="alert">{{ $t(error) }}</span>
      <div class="actions">
        <span class="muted" v-if="!storageError">{{ $t('localDraft') }}</span
        ><span class="spacer" />
        <NButton type="primary" attr-type="submit" size="large">{{ $t('next') }}　<IconArrowRight /></NButton>
      </div>
    </form>
    <div v-else-if="draft.plan" class="form-stack blueprint-form">
      <div class="blueprint-actions">
        <BlueprintActions :plan="draft.plan" creating @adopt="Object.assign(draft.plan, $event)" @create="finish" />
        <NButton v-if="draft.method !== 'blank' && (draft.plan.cover !== 'custom' || draft.plan.goal)"
          aria-haspopup="dialog" :aria-expanded="!!themeDraft" :loading="preparing"
          :disabled="!draft.plan.pages.length || !canEdit || localConflict || saving" @click="chooseTheme">
          <template #icon><IconPalette /></template>选择项目主题
        </NButton>
        <ThemeWorkbench v-if="themeDraft" creating :doc="themeDraft" :page-id="themeDraft.pages[0].id"
          :submit="({ draft: themed }) => finish(themed)" @close="themeDraft = undefined" />
      </div>
      <div class="field">
        {{ $t('kind') }}
        <NSelect v-model:value="draft.plan.kind" :options="kinds.map((value) => ({ label: value, value }))" />
        <span v-if="draft.method !== 'blank'" class="muted">{{ $t('planHint') }}</span>
      </div>
      <PlanFields v-model="draft.plan" />
      <div class="actions">
        <NButton @click="changeStep(1)">{{ $t('back') }}</NButton
        ><span class="spacer" />
        <NButton type="primary" :loading="saving" :disabled="!draft.plan.pages.length" @click="finish()">
          <template #icon><IconCheck /></template>{{ $t('create') }}
        </NButton>
      </div>
    </div>
  </section>
</template>
