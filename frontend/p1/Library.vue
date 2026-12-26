<script setup lang="ts">
import { computed, defineAsyncComponent, h, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useMediaQuery } from '@vueuse/core'
import {
  NButton,
  NDataTable,
  NEmpty,
  NInput,
  NModal,
  useDialog,
  useMessage,
  type DataTableColumns,
} from 'naive-ui'
import { IconPlus, IconArrowRight, IconFolder } from '@arco-design/web-vue/es/icon'
import {
  active,
  ago,
  draft,
  kinds,
  projects,
  persist,
  canEdit,
  saving,
  saveError,
  snapshot,
  openProject,
  projectLink,
  recent,
  session,
  starred,
  templates,
  type Project,
} from './studio'
import HomeComposer from './HomeComposer.vue'
import { useProjectKind } from './library/useProjectKind'
import ProjectCard from './library/ProjectCard.vue'
import ProjectGrid from './library/ProjectGrid.vue'
import ProjectToolbar from './library/ProjectToolbar.vue'
import { filterProjects, type ProjectFilter } from './library/filterProjects'
import Mark from './Mark.vue'
import ProjectActions from './ProjectActions.vue'

const { t, locale } = useI18n()
const router = useRouter()
const route = useRoute()
const dialog = useDialog()
const message = useMessage()
const narrow = useMediaQuery('(max-width: 760px)')
const small = useMediaQuery('(max-width: 560px)')
const home = computed(() => route.name === 'home')
const archive = computed(() => route.name === 'archive')
const resources = computed(() => route.name === 'resources')
const ShowcaseGallery = defineAsyncComponent({
  loader: () => import('./showcase/Gallery.vue'),
  errorComponent: () => h('p', { role: 'alert' }, t('galleryLoadFailed')),
})
const view = ref<'grid' | 'list'>(home.value ? 'grid' : 'list')
const query = ref('')
const kind = ref('')
const order = ref<ProjectFilter['order']>('updated')
const editing = ref<Project | null>(null)
const name = ref('')
const kindLabel = useProjectKind()
const types = computed(() => ['', ...kinds].map((key) => ({ label: key ? kindLabel(key) : t('typeAll'), key })))
function clearFilters() {
  kind.value = ''
  query.value = ''
}
watch([() => route.name, () => session.value.space], () => {
  clearFilters()
  view.value = home.value ? 'grid' : 'list'
  order.value = 'updated'
  editing.value = null
})
const source = computed(() => {
  if (archive.value) return projects.value.filter((p) => p.archived)
  if (route.name === 'saved') return starred.value
  if (!home.value) return active.value
  // 首页搜索只处理其他项目，保持上方最近打开与输入框的位置不变。
  const visible = new Set(recent.value.map((project) => project.id))
  return active.value.filter((project) => !visible.has(project.id))
})
const filtered = computed(() =>
  filterProjects(source.value, {
    query: query.value,
    kind: kind.value,
    order: order.value,
    locale: locale.value,
    kindLabel,
  }),
)
const hasFilter = computed(() => !!(kind.value || query.value.trim()))
const emptyLabel = computed(() =>
  hasFilter.value
    ? 'empty'
    : archive.value
      ? 'emptyArchive'
      : route.name === 'saved'
        ? 'emptyFavorite'
        : 'none',
)
const showRecent = computed(() => home.value && recent.value.length > 0)
const firstUse = computed(() => home.value && !active.value.length)

async function action(key: string, summary: Project) {
  if (!canEdit.value || saving.value) return
  const project = summary.summaryOnly ? await openProject(summary.id) : summary
  if (!project || project.archived !== summary.archived || saving.value) return
  if (key === 'rename') {
    editing.value = project
    name.value = project.name
  } else if (key === 'archiveAction') {
    dialog.warning({
      title: t(key),
      content: project.name + ' · ' + t('archiveConfirm'),
      positiveText: t(key),
      negativeText: t('cancel'),
      onPositiveClick: async () => {
        if (await persist({ ...project, archived: true })) message.success(t('archiveDone'))
      },
    })
  } else if (key === 'restore') {
    if (await persist({ ...project, archived: false })) message.success(t('restored'))
  } else if (key === 'copy') {
    const copy = snapshot(project)
    delete copy.revision
    Object.assign(copy, {
      name: project.name + ' · ' + t('duplicate'),
      id: crypto.randomUUID(),
      lastOpen: Date.now(),
      updated: Date.now(),
      favorite: false,
      version: '',
    })
    if (!(await persist(copy))) return
    message.success(t('created'))
    router.push(projectLink(copy.id))
  } else if (key === 'star' || key === 'unstar') await persist({ ...project, favorite: !project.favorite })
}
async function saveName() {
  if (!editing.value || !name.value.trim()) return
  if (!(await persist({ ...editing.value, name: name.value.trim(), updated: Date.now() }))) return
  editing.value = null
}
const columns = computed<DataTableColumns<Project>>(() => [
  {
    title: t('name'),
    key: 'name',
    render: (p) =>
      h(RouterLink, { to: projectLink(p.id), title: p.name, class: 'project-link' }, () => [
        h(Mark, { cover: p.cover }),
        h('div', { class: 'truncate' }, [
          h('div', { class: 'truncate' }, p.name),
          ...(narrow.value
            ? [h('div', { class: 'project-sub truncate' }, kindLabel(p.kind) + ' · ' + ago(p.updated))]
            : []),
        ]),
      ]),
  },
  ...(!narrow.value
    ? [{ title: t('kind'), key: 'kind', width: '18%', render: (p: Project) => kindLabel(p.kind) }]
    : []),
  ...(!small.value
    ? [
        {
          title: t('state'),
          key: 'state',
          width: narrow.value ? 98 : '18%',
          render: (p: Project) =>
            h('span', { class: ['state', p.version && 'published'] }, p.version ? t('published') : t('draft')),
        },
      ]
    : []),
  ...(!narrow.value
    ? [{ title: t('updated'), key: 'updated', width: '17%', render: (p: Project) => ago(p.updated) }]
    : []),
  {
    title: '',
    key: 'tools',
    width: archive.value ? 60 : small.value ? 88 : 112,
    render: (p) => h(ProjectActions, { project: p, onAction: action }),
  },
])
</script>

<template>
  <section class="library">
    <HomeComposer v-if="home && canEdit" :key="session.space" />
    <div v-else class="section-line page-heading">
      <h1>{{ $t(String(route.name)) }}</h1>
      <NButton
        v-if="!archive && canEdit"
        type="primary"
        size="large"
        class="create-button"
        @click="router.push('/create')"
      >
        <template #icon><IconArrowRight v-if="draft" /><IconPlus v-else /></template
        >{{ $t(draft ? 'continue' : 'create') }}
      </NButton>
    </div>
    <NEmpty v-if="!canEdit && (resources || firstUse)" :description="$t('denied')" />
    <template v-else-if="resources || firstUse">
      <ShowcaseGallery v-if="resources" />
      <h2 class="subheading">{{ $t(firstUse ? 'start' : 'templates') }}</h2>
      <div class="card-grid">
        <ProjectCard
          v-for="item in templates"
          :key="item.cover"
          :to="{ name: 'create', query: { template: item.cover } }"
          :cover="item.cover"
          :name="item.name"
          :subtitle="kindLabel(kinds[item.index])"
        />
      </div>
    </template>
    <template v-else>
      <section v-if="showRecent" class="recent-section">
        <div class="section-line recent-heading">
          <h2 class="recent-title">{{ $t('recent') }}</h2>
          <RouterLink class="all-projects" to="/projects">
            {{ $t('projects') }} <IconArrowRight aria-hidden="true" />
          </RouterLink>
        </div>
        <ProjectGrid :items="recent" recent @action="action" />
      </section>
      <template v-if="!home || source.length">
        <ProjectToolbar
          v-model:view="view"
          v-model:kind="kind"
          v-model:query="query"
          v-model:order="order"
          :types="types"
          :home="home"
          :count="filtered.length"
        />
        <NEmpty v-if="!filtered.length" class="empty" :description="$t(emptyLabel)">
          <template #icon><IconFolder /></template>
          <template #extra>
            <NButton v-if="hasFilter" @click="clearFilters">{{ $t('resetSearch') }}</NButton>
            <NButton v-else-if="route.name !== 'projects'" @click="router.push('/projects')">{{
              $t('projects')
            }}</NButton>
          </template>
        </NEmpty>
        <NDataTable
          v-else-if="view === 'list'"
          :bordered="false"
          :single-line="true"
          :columns="columns"
          :data="filtered"
          :row-key="(p) => p.id"
        />
        <ProjectGrid v-else :items="filtered" @action="action" />
      </template>
    </template>
    <NModal :show="!!editing" preset="card" :title="$t('rename')" class="dialog" @update:show="editing = null">
      <form class="form-stack" :inert="saving" @submit.prevent="saveName">
        <span v-if="saveError" class="error" role="alert">{{ $t(saveError) }}</span>
        <NInput v-model:value="name" maxlength="48" :input-props="{ 'aria-label': $t('name') }" />
        <NButton attr-type="submit" type="primary" :disabled="!name.trim()">{{ $t('save') }}</NButton>
      </form>
    </NModal>
  </section>
</template>

<style scoped>
.recent-heading {
  margin-bottom: calc(var(--gap) - 10px);
}
.recent-title {
  font-size: clamp(1.45rem, 2.36cqw, 2.35rem);
  font-weight: 700;
}
.all-projects {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  min-height: 2.7rem;
  font-size: clamp(1rem, 1.25cqw, 1.22rem);
  font-weight: 500;
  color: var(--body);
  transition: color 140ms;
}
.all-projects:hover {
  color: var(--accent);
}
.recent-section:not(:last-child) {
  padding-bottom: var(--gap);
  margin-bottom: var(--gap);
  border-bottom: 1px solid var(--line);
}
</style>
