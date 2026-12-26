<script setup lang="ts">
import { computed, defineAsyncComponent, h, nextTick, ref, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { NButton, NEmpty, NTag, useMessage, useDialog } from 'naive-ui'
import { IconArrowLeft, IconDownload, IconEdit, IconHistory, IconLayout, IconLaunch, IconPalette, IconSave } from '@arco-design/web-vue/es/icon'
import { projects, templates, snapshot, persist, canEdit, saving, projectLink, type Project } from './studio'
import { syncPages } from './designer/pages'
import Cover from './Cover.vue'
import Mark from './Mark.vue'
import PlanFields from './PlanFields.vue'
import BlueprintReview from './BlueprintReview.vue'
import BlueprintActions from './BlueprintActions.vue'
import type { Blueprint } from './blueprintProposal'
const { t } = useI18n()
const message = useMessage()
const route = useRoute()
const router = useRouter()
const dialog = useDialog()
const project = computed(() => projects.value.find((p) => p.id === route.params.id))
const editable = computed(() => canEdit.value && !project.value?.archived)
const sourceTemplate = computed(() => templates.find((item) => item.cover === project.value?.cover))
const editing = ref<Project | null>(null)
const HistoryDrawer = defineAsyncComponent(() => import('./history/HistoryDrawer.vue'))
const BackupDrawer = defineAsyncComponent(() => import('./recovery/BackupDrawer.vue'))
const backupId = useId()
const backingUp = ref(false)
let backupButton: HTMLElement | null
function openBackup(event: MouseEvent) {
  backupButton = event.currentTarget as HTMLElement
  backingUp.value = true
}
function closeBackup(created?: string) {
  backingUp.value = false
  if (created) void router.push(projectLink(created))
  else nextTick(() => backupButton?.focus())
}
const reviewing = ref(false)
let historyButton: HTMLElement | null
function showHistory(event: MouseEvent) {
  historyButton = event.currentTarget as HTMLElement
  reviewing.value = true
}
function closeHistory() {
  reviewing.value = false
  nextTick(() => historyButton?.focus())
}
const DeliveryDrawer = defineAsyncComponent(() => import('./delivery/DeliveryDrawer.vue'))
const delivering = ref(false)
const fields = ['pages', 'roles', 'data'] as const
watch(
  project,
  (p, previous) => {
    editing.value = null
    backingUp.value = false
    if (p?.id !== previous?.id) reviewing.value = false
    delivering.value = false
    if (p && !p.archived) p.lastOpen = Date.now()
  },
  { immediate: true },
)
function adopt(next: Blueprint) {
  if (!project.value || !editable.value || saving.value) return
  editing.value = Object.assign(editing.value ?? snapshot(project.value), next)
  message.success('已填入蓝图草稿，请核对后保存')
}
function save() {
  if (!project.value || project.value.archived || !editing.value?.pages.length) return
  if (editing.value.pages.length > 40) return message.error('最多可创建 40 个页面')
  const next = snapshot(editing.value)
  let removed: string[] = []
  try {
    if (next.design) {
      removed = syncPages(next.design, next.pages).filter((p) => p.nodes.length).map((p) => p.name)
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : t('invalidProject')
    message.error(() => h('span', { role: 'alert' }, '蓝图未保存：' + reason))
    return
  }
  async function submit() {
    if (await persist({ ...next, updated: Date.now() })) message.success(t('edited'))
  }
  if (removed.length) {
    dialog.warning({
      title: '确认删除已设计的页面？',
      content: '以下页面的内容及相关跳转链接将被移除：' + removed.join('、'),
      negativeText: t('cancel'),
      positiveText: '删除并保存',
      onPositiveClick: submit,
    })
  } else void submit()
}
</script>
<template>
  <section v-if="project" class="project-overview">
    <RouterLink class="back-link" to="/"><IconArrowLeft />{{ $t('home') }}</RouterLink>
    <div class="project-heading">
      <Mark :cover="project.cover" />
      <div class="project-identity">
        <h1>{{ project.name }}</h1>
        <span class="muted"
          >{{ project.kind }} · {{ project.archived ? $t('archive') : project.version || $t('draft') }}</span
        >
      </div>
      <div v-if="!editing" class="project-open-actions">
        <NButton :disabled="saving || project.summaryOnly" aria-haspopup="dialog"
          :aria-expanded="backingUp" :aria-controls="backingUp ? backupId : undefined" @click="openBackup">
          <template #icon><IconSave /></template>项目备份
        </NButton>
        <BackupDrawer v-if="backingUp" :id="backupId" :project="project" @close="closeBackup" />
        <NButton :disabled="saving" @click="showHistory">
          <template #icon><IconHistory /></template>版本历史
        </NButton>
        <HistoryDrawer v-if="reviewing" :project="project" @close="closeHistory" />
        <NButton v-if="editable" :disabled="saving || project.summaryOnly"
          @click="router.push({ name: 'design', params: { id: project.id }, query: { panel: 'theme' } })">
          <template #icon><IconPalette /></template>项目主题
        </NButton>
        <NButton v-if="editable && project.design" @click="delivering = true">
          <template #icon><IconDownload /></template>交付工程
        </NButton>
        <DeliveryDrawer v-if="delivering" :project="project" @close="delivering = false" />
        <NButton
          v-if="editable && project.design"
          tag="a"
          :href="router.resolve({ name: 'preview', params: { id: project.id } }).href"
          target="_blank"
          rel="noopener"
          aria-label="独立预览"
        >
          <template #icon><IconLaunch /></template>{{ $t('preview') }}
        </NButton>
        <NButton v-if="editable" type="primary" @click="router.push({ name: 'design', params: { id: project.id } })">
          <template #icon><IconLayout /></template>{{ $t('enterDesign') }}
        </NButton>
      </div>
    </div>
    <div class="section-line plan-header">
      <h2>{{ $t('summary') }}</h2>
      <div v-if="editable" class="blueprint-actions">
        <BlueprintActions :plan="editing ?? project" @adopt="adopt" />
        <NButton v-if="!editing" @click="editing = snapshot(project)">
          <template #icon><IconEdit /></template>{{ $t('edit') }}
        </NButton>
      </div>
    </div>
    <div class="project-body" :class="{ 'with-cover': sourceTemplate }">
      <div v-if="editing" class="form-stack" :inert="saving" :class="{ 'blueprint-form': !sourceTemplate }">
        <PlanFields v-model="editing" />
        <BlueprintReview :before="project" :after="editing" @reset="editing = snapshot(project)" />
        <div class="actions">
          <NButton :disabled="saving" @click="editing = null">{{ $t('cancel') }}</NButton>
          <NButton type="primary" :loading="saving" :disabled="!editing.pages.length" @click="save">{{
            $t('save')
          }}</NButton>
        </div>
      </div>
      <dl v-else class="plan">
        <dt>{{ $t('goal') }}</dt>
        <dd class="detail">{{ project.goal || $t('emptyField') }}</dd>
        <template v-for="f in fields" :key="f">
          <dt>{{ $t(f) }}</dt>
          <dd class="detail">
            <NTag v-for="item in project[f]" :key="item" :bordered="false">{{ item }}</NTag>
            <span v-if="!project[f].length" class="muted">{{ $t('emptyField') }}</span>
          </dd>
        </template>
        <dt>{{ $t('rules') }}</dt>
        <dd class="detail">{{ project.rules || $t('emptyField') }}</dd>
      </dl>
      <figure v-if="sourceTemplate" class="project-cover">
        <Cover :cover="sourceTemplate.cover" :name="sourceTemplate.name" />
        <figcaption class="muted">{{ $t('templatePreview') }} · {{ sourceTemplate.name }}</figcaption>
      </figure>
    </div>
  </section>
  <NEmpty v-else class="empty" :description="$t('error')">
    <template #extra
      ><RouterLink class="back-link" to="/">{{ $t('backHome') }}</RouterLink></template
    >
  </NEmpty>
</template>
