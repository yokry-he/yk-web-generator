<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { filterProjects } from '../../../components/ProjectSearchInput.vue'
import ProjectLibrary from '../../../components/ProjectLibrary.vue'
import ProjectLibraryRow from '../../../components/ProjectLibraryRow.vue'
import { createBuilderApiClient } from '../api/client'
import { BuilderApiError, type SiteProject } from '../api/types'
import { useWorkspaceContext } from '../../workspace/workspaceContext'

const { platformSession, router, t, formatRecordDate } = useWorkspaceContext()
const api = createBuilderApiClient()
const projects = ref<SiteProject[]>([])
const query = ref('')
const visibleSites = computed(() => filterProjects(projects.value, query.value, site => [site.name, site.templateName]))
const cursor = ref('')
const pending = ref(false)
const error = ref('')
const requestId = ref('')
const failedPageWasMore = ref(false)
const session = computed(() => platformSession.value)
const canRead = computed(() => import.meta.env.VITE_BUILDER_EDITOR_ENABLED !== 'false'
  && session.value?.permissions.some(permission => permission.code === 'builder.read'))
let generation = 0

async function load(more = false) {
  if (!canRead.value || (more && (!cursor.value || pending.value))) return
  const current = ++generation
  pending.value = true
  error.value = ''
  requestId.value = ''
  try {
    const page = await api.listSiteProjects({ limit: 24, cursor: more ? cursor.value : undefined })
    if (current !== generation) return
    const previous = more ? projects.value : []
    const seen = new Set(previous.map(item => item.documentId))
    projects.value = [...previous, ...page.projects.filter(item => !seen.has(item.documentId))]
    cursor.value = page.nextCursor ?? ''
  } catch (cause) {
    if (current !== generation) return
    failedPageWasMore.value = more
    error.value = t('studio.projectsError')
    if (cause instanceof BuilderApiError) requestId.value = cause.requestId
  } finally {
    if (current === generation) pending.value = false
  }
}

watch([() => session.value?.user.id, canRead], () => {
  generation++
  query.value = ''
  projects.value = []
  cursor.value = ''
  error.value = ''
  pending.value = false
  void load()
}, { immediate: true })
onScopeDispose(() => { generation++ })
</script>

<template>
  <ProjectLibrary v-model="query" :title="t('studio.recentSites')" :search-label="t('studio.projectSearch.sites')"
    :hint="cursor ? t('studio.projectSearch.loadedSites') : undefined" :count="visibleSites.length"
    :show-count="!!canRead && !pending && !error" :pending="pending" :unavailable="!canRead" @refresh="load()">
    <p v-if="!canRead" role="status">{{ t('studio.noBuilder') }}</p>
    <p v-else-if="pending && !projects.length" role="status">{{ t('studio.loading') }}</p>
    <div v-if="error && canRead" role="alert" class="studio-feedback">
      {{ error }} <small v-if="requestId">{{ requestId }}</small>
      <button type="button" class="secondary-action" @click="load(failedPageWasMore)">{{ t('builder.retry') }}</button>
    </div>
    <div v-if="canRead && visibleSites.length" class="studio-project-list">
      <ProjectLibraryRow v-for="site in visibleSites" :key="site.documentId" :name="site.name"
        :subtitle="[site.templateName || t('studio.visual'), t('studio.pagesCount', { count: String(site.pageCount) })].join(' · ')"
        :field="site.latestVersion ? 'v' + site.latestVersion : t('studio.draft')" :draft="!site.latestVersion"
        :date="site.updatedAt" :date-label="formatRecordDate(site.updatedAt)" :action="t('studio.resume')"
        :href="router.resolve({name:'builder-editor',params:{documentId:site.documentId}}).href"
        @open="router.push({name:'builder-editor',params:{documentId:site.documentId}})" />
    </div>
    <div v-else-if="canRead && !pending && !error && !projects.length && !cursor" class="studio-empty">
      <h3>{{ t('studio.noSites') }}</h3><p>{{ t('studio.noSitesHint') }}</p>
      <button type="button" class="primary-action" @click="router.push('/templates')">{{ t('studio.pickTemplate') }}</button>
    </div>
    <p v-else-if="canRead && !pending && !error && query.trim()" role="status" class="studio-empty">
      {{ t('studio.projectSearch.noMatches') }}
    </p>
    <button v-if="cursor && !error" type="button" class="secondary-action" :disabled="pending" @click="load(true)">{{ t('studio.more') }}</button>
  </ProjectLibrary>
</template>
