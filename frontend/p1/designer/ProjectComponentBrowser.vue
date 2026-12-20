<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { NAlert, NButton, NEmpty, NSelect, NSpin } from 'naive-ui'
import { IconRefresh } from '@arco-design/web-vue/es/icon'
import { authSession } from '../../src/features/auth/session'
import { checkProject } from '../history/changes'
import { accountMode, fetchProject, fetchRevision, fetchRevisions, ProjectError, type Revision } from '../repository'
import { account, active, canEdit, localConflict, onFailure, ready, session, snapshot, type Project } from '../studio'
import Tool from '../Tool.vue'
import type { Command, DesignDoc, DesignPage } from './model'
import { componentTitle, reusableCatalog } from './reusableCatalog'
import SavedComponentReview from './SavedComponentReview.vue'

const props = defineProps<{
  doc: DesignDoc
  page: DesignPage
  project: Project
  assets: Record<string, string>
  locked: boolean
}>()
const emit = defineEmits<{ apply: [command: Command] }>()
const space = session.value.space
const owner = account.value?.user.id
const currentOwner = computed(() => authSession.state.value.session?.user.id)
const available = computed(() =>
  ready.value && session.value.space === space &&
  (!accountMode || (!!owner && owner === account.value?.user.id && owner === currentOwner.value)) &&
  active.value.some((p) => p.id === props.project.id),
)
const sources = computed(() => available.value ? active.value.filter((p) => p.id !== props.project.id) : [])
const options = computed(() => sources.value.map(({ id, name }) => ({ label: name, value: id })))
const sourceId = ref<string | null>(null)
const selected = computed(() => sources.value.find((p) => p.id === sourceId.value))
const refresh = ref(0)
const busy = ref(false)
const error = ref('')
const latest = shallowRef<Project>()
const saved = shallowRef<Project>()
const historyOpen = ref(false)
const versions = shallowRef<Revision[]>([])
const revision = ref(0)
const versionError = ref('')
const loadingVersion = ref(false)
const versionOptions = computed(() => [
  { label: '当前保存稿', value: 0 },
  ...versions.value.map((row) => ({
    label: '修订 ' + row.revision + ' · ' + new Date(row.updated).toLocaleString('zh-CN'),
    value: row.revision,
  })),
])
const componentId = ref<string | null>(null)
const components = computed(() => {
  if (!saved.value?.design) return []
  return Array.from(reusableCatalog(saved.value.design).sources.values(), ({ page, node }, i) => ({
    label: (i + 1) + ' · ' + componentTitle(node) + ' · ' + page.name,
    value: node.id,
  }))
})
const chosen = computed(() => components.value.find((item) => item.value === componentId.value))
const blocked = computed(() => props.locked || props.project.archived || !canEdit.value || localConflict.value)

// 不调用 openProject：只保留当前选择的只读快照，不替换项目摘要或更新最近访问。
// 切换来源、重试、退出视图和会话变化都会让上一份响应失效。
watch([selected, refresh], async ([source], _, invalidate) => {
  let stale = false
  invalidate(() => { stale = true })
  latest.value = undefined
  historyOpen.value = false
  versions.value = []
  revision.value = 0
  versionError.value = ''
  saved.value = undefined
  componentId.value = null
  error.value = ''
  busy.value = !!source
  if (!source) return
  try {
    const full = accountMode ? await fetchProject(source) : snapshot(source)
    if (stale || !available.value || selected.value !== source) return
    checkProject(full, source.id)
    if (full.archived) throw new ProjectError('unavailable')
    latest.value = full
    saved.value = full
    componentId.value = components.value[0]?.value ?? null
  } catch (e) {
    if (e instanceof ProjectError && e.message === 'expired') {
      if (owner && account.value?.user.id === owner && (!currentOwner.value || currentOwner.value === owner))
        onFailure(e)
      return
    }
    if (stale) return
    error.value = e instanceof ProjectError && e.message === 'invalidProject'
      ? '来源项目内容无效，无法读取组件。'
      : '无法读取来源项目，请检查访问权限或重新加载。'
  } finally {
    if (!stale) busy.value = false
  }
}, { flush: 'sync' })

// 只在显式展开后读取修订；切换时先撤下旧预览，失败也不能把旧稿当作所选版本提交。
watch([latest, historyOpen, revision], async ([head, open, number], _, invalidate) => {
  let stale = false
  invalidate(() => { stale = true })
  loadingVersion.value = false
  versionError.value = ''
  if (!head || !open) return
  loadingVersion.value = true
  saved.value = undefined
  try {
    if (!number && !versions.value.length) {
      const result = accountMode
        ? { revisions: await fetchRevisions(head.id), missed: false }
        : await (await import('../history/local')).localRevisions(space, head.id)
      if (stale) return
      versions.value = result.revisions.filter((row) => !accountMode || row.revision < head.revision!)
      if (result.missed) versionError.value = '部分本机版本未能缓存。'
    }
    const row = versions.value.find((entry) => entry.revision === number)
    if (number && !row) throw new ProjectError('invalidProject')
    const full = !row ? head : accountMode
      ? await fetchRevision(head.id, row.revision)
      : await (await import('../history/local')).localRevision(space, head.id, row)
    if (stale || !available.value || selected.value?.id !== head.id) return
    checkProject(full, head.id)
    if (full.archived) throw new ProjectError('unavailable')
    saved.value = full
    if (!chosen.value) componentId.value = components.value[0]?.value ?? null
  } catch (e) {
    if (stale) return
    if (e instanceof ProjectError && e.message === 'expired' && owner === currentOwner.value) return onFailure(e)
    versionError.value = '无法读取来源版本，请重新加载来源项目。'
    if (!number) saved.value = head
  } finally {
    if (!stale) loadingVersion.value = false
  }
}, { flush: 'sync' })

function copy(command: Command) {
  if (!blocked.value && !loadingVersion.value && chosen.value && selected.value && selected.value.id === saved.value?.id)
    emit('apply', command)
}
</script>

<template>
  <section class="other-projects" aria-label="其他项目的已保存组件">
    <NAlert v-if="!available" type="warning" role="alert">当前工作区或登录状态已变化，请重新打开项目。</NAlert>
    <NEmpty v-else-if="!options.length" description="暂无其他可用项目" />
    <template v-else>
      <div class="other-label">来源项目</div>
      <div class="other-picker">
        <NSelect
          v-model:value="sourceId" filterable clearable :options="options" placeholder="选择或搜索项目"
          aria-label="选择来源项目" :input-props="{ 'aria-label': '搜索来源项目' }"
        />
        <Tool label="重新加载来源项目" :disabled="!selected || busy" @click="refresh++"><IconRefresh /></Tool>
      </div>
      <div v-if="busy" class="other-loading" role="status"><NSpin size="small" />正在读取已保存的组件</div>
      <NAlert v-else-if="error" type="error" role="alert">{{ error }}</NAlert>
      <template v-else-if="latest">
        <NButton v-if="!historyOpen" size="small" @click="historyOpen = true">查看来源版本</NButton>
        <NSelect v-else-if="versions.length" v-model:value="revision" aria-label="选择来源版本" :options="versionOptions" />
        <span v-else-if="!loadingVersion && !versionError" class="other-label">仅有当前保存稿</span>
        <NAlert v-if="versionError" type="warning" role="alert">{{ versionError }}</NAlert>
        <span v-if="loadingVersion" role="status">正在读取来源版本</span>
      </template>
      <template v-if="saved">
        <NEmpty v-if="!components.length" description="此项目暂无已保存的源组件" />
        <template v-else-if="saved.design">
          <div class="other-label">
            已保存组件 · {{ components.length }} 个
            <span v-if="saved.revision"> · 修订 {{ saved.revision }}</span>
          </div>
          <NSelect
            v-model:value="componentId" filterable :options="components" placeholder="按名称或页面搜索"
            aria-label="选择已保存组件" :input-props="{ 'aria-label': '搜索已保存组件' }"
          />
          <NAlert v-if="localConflict" type="warning" role="alert">工作区已在其他标签中变化，请刷新后重试。</NAlert>
          <SavedComponentReview
            v-if="chosen" :key="revision + ':' + chosen.value" :source="saved.design" :id="chosen.value"
            :doc="doc" :page="page" :project="project" :assets="assets" :locked="blocked"
            @apply="copy"
          />
        </template>
      </template>
    </template>
  </section>
</template>

<style scoped>
.other-projects {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
.other-picker {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 6px;
  align-items: center;
}
.other-label, .other-loading {
  color: var(--muted);
  font-size: 13px;
}
.other-loading {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
