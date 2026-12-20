<script setup lang="ts">
import { computed, defineAsyncComponent, h, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useMediaQuery } from '@vueuse/core'
import {
  NButton,
  NDataTable,
  NDropdown,
  NEmpty,
  NInput,
  NModal,
  useDialog,
  useMessage,
  type DataTableColumns,
} from 'naive-ui'
import {
  IconApps,
  IconDown,
  IconFilter,
  IconList,
  IconPlus,
  IconSort,
  IconArrowRight,
  IconFolder,
} from '@arco-design/web-vue/es/icon'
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
import Cover from './Cover.vue'
import Tool from './Tool.vue'
import Mark from './Mark.vue'
import ProjectActions from './ProjectActions.vue'

const { t } = useI18n()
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
  errorComponent: () => h('p', { role: 'alert' }, '案例暂时无法加载，请刷新后重试。'),
})
const view = ref<'grid' | 'list'>('list')
const kind = ref('')
const order = ref('updated')
const editing = ref<Project | null>(null)
const name = ref('')
const types = ['', ...kinds].map((key) => ({ label: key || t('typeAll'), key }))
const sortOptions = ['updated', 'newest', 'sortName'].map((key) => ({ label: t(key), key }))
watch([() => route.name, () => session.value.space], () => {
  kind.value = ''
  editing.value = null
})
const source = computed(() =>
  archive.value ? projects.value.filter((p) => p.archived) : route.name === 'saved' ? starred.value : active.value,
)
const filtered = computed(() =>
  source.value
    .filter((p) => !kind.value || p.kind === kind.value)
    .sort((a, b) =>
      order.value === 'sortName'
        ? a.name.localeCompare(b.name, 'zh-CN')
        : order.value === 'newest'
          ? b.lastOpen - a.lastOpen
          : b.updated - a.updated,
    ),
)
const emptyLabel = computed(() =>
  kind.value ? 'empty' : archive.value ? 'emptyArchive' : route.name === 'saved' ? 'emptyFavorite' : 'none',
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
          ...(narrow.value ? [h('div', { class: 'project-sub truncate' }, p.kind + ' · ' + ago(p.updated))] : []),
        ]),
      ]),
  },
  ...(!narrow.value ? [{ title: t('kind'), key: 'kind', width: '18%' }] : []),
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
    <div class="section-line page-heading">
      <h1>{{ $t(showRecent ? 'recent' : firstUse ? 'start' : String(route.name)) }}</h1>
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
      <h2 class="subheading">{{ $t('templates') }}</h2>
      <div class="card-grid">
        <RouterLink
          v-for="item in templates"
          :key="item.cover"
          class="project-card"
          :to="{ name: 'create', query: { template: item.cover } }"
        >
          <Cover :cover="item.cover" :name="item.name" />
          <div class="project-meta">
            <strong>{{ item.name }}</strong
            ><span class="muted">{{ kinds[item.index] }}</span>
          </div>
        </RouterLink>
      </div>
    </template>
    <template v-else>
      <div v-if="showRecent" class="card-grid recent">
        <article v-for="p in recent" :key="p.id" class="project-card">
          <RouterLink class="cover-link" :to="projectLink(p.id)" :aria-label="$t('open') + ' · ' + p.name">
            <Cover :name="p.name" :cover="p.cover" />
          </RouterLink>
          <div class="project-meta">
            <RouterLink class="meta-text truncate" :to="projectLink(p.id)" :title="p.name">
              <strong class="card-title truncate">{{ p.name }}</strong>
              <span class="project-sub">{{ p.kind }}　·　{{ ago(p.lastOpen) }}</span>
            </RouterLink>
            <ProjectActions :project="p" minimal @action="action" />
          </div>
        </article>
      </div>
      <div class="section-line library-controls">
        <div class="section-label">
          <h2 v-if="home">{{ $t('projects') }}</h2>
          <span v-if="home" class="count">{{ filtered.length }}</span>
          <span v-else class="muted">{{ $t('projectCount', { n: filtered.length }) }}</span>
        </div>
        <div class="filters">
          <NDropdown trigger="click" :options="types" :value="kind" @select="kind = $event">
            <NButton
              quaternary
              class="filter-trigger"
              :type="kind ? 'primary' : 'default'"
              :aria-label="$t('kind')"
              :title="kind || $t('typeAll')"
            >
              <template #icon><IconFilter /></template>
              <template v-if="!small">{{ kind || $t('typeAll') }} <IconDown class="tiny-icon" /></template>
            </NButton>
          </NDropdown>
          <NDropdown trigger="click" :options="sortOptions" :value="order" @select="order = $event">
            <NButton quaternary class="filter-trigger" :aria-label="$t('order')" :title="$t(order)">
              <template #icon><IconSort /></template>
              <template v-if="!small">{{ $t(order) }} <IconDown class="tiny-icon" /></template>
            </NButton>
          </NDropdown>
          <div class="segment">
            <Tool :label="$t('list')" :aria-pressed="view === 'list'" @click="view = 'list'"><IconList /></Tool>
            <Tool :label="$t('grid')" :aria-pressed="view === 'grid'" @click="view = 'grid'"><IconApps /></Tool>
          </div>
        </div>
      </div>
      <NEmpty v-if="!filtered.length" class="empty" :description="$t(emptyLabel)">
        <template #icon><IconFolder /></template>
        <template #extra>
          <NButton v-if="kind" @click="kind = ''">{{ $t('resetSearch') }}</NButton>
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
      <div v-else class="card-grid">
        <article v-for="p in filtered" :key="p.id" class="project-card">
          <RouterLink class="cover-link" :to="projectLink(p.id)" :aria-label="p.name">
            <Cover :name="p.name" :cover="p.cover" />
          </RouterLink>
          <div class="project-meta">
            <div class="meta-text truncate">
              <strong class="card-title truncate" :title="p.name">{{ p.name }}</strong>
              <span class="project-sub">{{ p.kind }} · {{ ago(p.updated) }}</span>
            </div>
            <ProjectActions :project="p" @action="action" />
          </div>
        </article>
      </div>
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
