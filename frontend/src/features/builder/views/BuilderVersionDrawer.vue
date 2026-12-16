<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { NButton, NDrawer, NDrawerContent, NEmpty, NModal, NSpace, NSpin } from 'naive-ui'

import type {
  BuilderApiClient,
  BuilderDocumentEnvelope,
  CreateVersionPayload,
  PageQuery,
  RestoreVersionPayload,
  SitePublication,
  StoredVersion,
  VersionPage,
  VersionSummary,
} from '../api/types'
import { BuilderApiError } from '../api/types'
import { buildVisitorSite, downloadSite } from '../visitor/export'
import { builderT } from '../builderI18n'

export interface BuilderVersionSnapshot {
  revision: number
  etag: string
  status: 'saved' | 'saving' | 'retrying' | 'conflict' | 'error'
}

const props = withDefaults(defineProps<{
  show: boolean
  documentId: string
  identity: number | string
  hasBusinessLists?: boolean
  readOnly?: boolean
  returnFocus?: HTMLElement
  publicationClient?: Pick<BuilderApiClient, 'getPublication' | 'publishVersion'>
  getVersion?: (documentId: string, versionId: string) => Promise<StoredVersion>
  listVersions: (documentId: string, page?: PageQuery) => Promise<VersionPage>
  flush: () => Promise<void>
  snapshot: () => BuilderVersionSnapshot
  createVersion: (documentId: string, payload: CreateVersionPayload, etag: string) => Promise<StoredVersion>
  restoreVersion: (documentId: string, versionId: string, payload: RestoreVersionPayload, etag: string) => Promise<BuilderDocumentEnvelope>
  reload: () => void | Promise<void>
}>(), { readOnly: false })

const emit = defineEmits<{
  'update:show': [show: boolean]
  'authorization-error': [error: unknown]
}>()

const versions = ref<VersionSummary[]>([])
const nextCursor = ref<string>()
const loading = ref(false)
const pendingAction = ref<{ kind: 'publish' | 'create' | 'export' | 'restore' | 'preview' | 'download'; versionId?: string }>()
const pending = computed(() => pendingAction.value !== undefined)
const sitePreview = ref('')
const phonePreview = ref(false)
const errorMessage = ref('')
const successMessage = ref('')
const confirmVersionId = ref<string>()
const publication = ref<SitePublication | null>()
const publicationLoading = ref(false)
const publicationNotice = ref('')
const publishedPath = computed(() => `/s/${encodeURIComponent(props.documentId)}`)
const seenCursors = new Set<string>()
let generation = 0
let pageCount = 0
const MAX_PAGES = 20
const MAX_ITEMS = 400

const canLoadMore = computed(() => nextCursor.value !== undefined && !loading.value && pageCount < MAX_PAGES && versions.value.length < MAX_ITEMS)

function current(operationGeneration: number): boolean {
  return operationGeneration === generation && props.show
}

function reset(): void {
  successMessage.value = ''
  phonePreview.value = false
  sitePreview.value = ''
  generation += 1
  versions.value = []
  nextCursor.value = undefined
  loading.value = false
  pendingAction.value = undefined
  errorMessage.value = ''
  confirmVersionId.value = undefined
  publication.value = undefined
  publicationLoading.value = false
  publicationNotice.value = ''
  pageCount = 0
  seenCursors.clear()
}

async function readPublication(): Promise<void> {
  if (!props.show || !props.publicationClient || publicationLoading.value) return
  const operation = generation
  publicationLoading.value = true
  publication.value = undefined
  try {
    const live = await props.publicationClient.getPublication(props.documentId)
    if (current(operation)) publication.value = live
  } catch (error) {
    if (current(operation)) emit('authorization-error', error)
  } finally {
    if (current(operation)) publicationLoading.value = false
  }
}

async function publish(item: VersionSummary): Promise<void> {
  const client = props.publicationClient
  const live = publication.value
  if (!client || !props.show || props.readOnly || pending.value || live === undefined || live?.versionId === item.id) return
  const operation = generation
  pendingAction.value = { kind: 'publish', versionId: item.id }
  confirmVersionId.value = undefined
  publicationNotice.value = ''
  errorMessage.value = ''
  successMessage.value = ''
  try {
    const updated = await client.publishVersion(props.documentId, { versionId: item.id, expectedVersionId: live?.versionId ?? '' })
    if (current(operation)) publication.value = updated
  } catch (error) {
    if (!current(operation)) return
    if (error instanceof BuilderApiError && (error.status === 401 || error.status === 403)) {
      emit('authorization-error', error)
      return
    }
    publicationNotice.value = 'builder.version.publicationError'
    if (error instanceof BuilderApiError) {
      if (error.status === 409) publicationNotice.value = 'builder.version.publicationConflict'
      if (error.code === 'management_action_unavailable') publicationNotice.value = 'studio.managementPublicationError'
      if (error.code === 'business_query_unavailable') publicationNotice.value = 'studio.queryPublicationError'
    }
    await readPublication()
  } finally {
    if (current(operation)) pendingAction.value = undefined
  }
}

function validVersion(value: VersionSummary): boolean {
  return value.documentId === props.documentId && Number.isSafeInteger(value.versionNumber)
    && value.versionNumber > 0 && Number.isSafeInteger(value.sourceRevision) && value.sourceRevision >= 0
}

async function requestPage(cursor?: string): Promise<void> {
  if (loading.value || !props.show) return
  const operationGeneration = generation
  loading.value = true
  errorMessage.value = ''
  try {
    const page = await props.listVersions(props.documentId, cursor === undefined ? undefined : { cursor })
    if (!current(operationGeneration)) return
    const returnedCursor = page.nextCursor === '' ? undefined : page.nextCursor
    if (!page.versions.every(validVersion) || returnedCursor !== undefined && seenCursors.has(returnedCursor)) {
      errorMessage.value = returnedCursor !== undefined && seenCursors.has(returnedCursor)
        ? builderT('builder.version.cursorInvalid')
        : builderT('builder.version.dataInvalid')
      nextCursor.value = undefined
      return
    }
    const existing = new Set(versions.value.map((entry) => entry.id))
    const unique = page.versions.filter((entry) => !existing.has(entry.id) && existing.add(entry.id))
    versions.value = [...versions.value, ...unique].slice(0, MAX_ITEMS)
    pageCount += 1
    nextCursor.value = pageCount >= MAX_PAGES || versions.value.length >= MAX_ITEMS ? undefined : returnedCursor
    if (nextCursor.value !== undefined) seenCursors.add(nextCursor.value)
  } catch (error) {
    if (!current(operationGeneration)) return
    errorMessage.value = builderT('builder.version.loadError')
    emit('authorization-error', error)
  } finally {
    if (current(operationGeneration)) loading.value = false
  }
}

async function create(download = false): Promise<void> {
  if (pending.value || props.readOnly) return
  const operationGeneration = generation
  pendingAction.value = { kind: download ? 'export' : 'create' }
  errorMessage.value = ''
  successMessage.value = ''
  let versionSaved = false
  try {
    await props.flush()
    if (!current(operationGeneration)) return
    const fresh = props.snapshot()
    if (fresh.status !== 'saved') throw new Error('builder_session_not_saved')
    const created = await props.createVersion(
      props.documentId,
      { baseRevision: fresh.revision },
      fresh.etag,
    )
    if (!current(operationGeneration)) return
    if (!validVersion(created) || created.sourceRevision !== fresh.revision
      || created.document.id !== props.documentId || created.document.revision !== fresh.revision) {
      throw new Error('invalid_created_version')
    }
    versions.value = [created, ...versions.value.filter((entry) => entry.id !== created.id)]
    versionSaved = true
    successMessage.value = builderT('studio.versionSaved', {number: created.versionNumber})
    if (download) {
      const html = await buildVisitorSite(created.document)
      if (current(operationGeneration)) downloadSite(html, `${props.documentId}-v${created.versionNumber}.html`)
    }
  } catch (error) {
    if (!current(operationGeneration)) return
    errorMessage.value = builderT(versionSaved ? 'studio.exportFailed' : 'builder.version.createError')
    emit('authorization-error', error)
  } finally {
    if (current(operationGeneration)) pendingAction.value = undefined
  }
}

async function openSite(item: VersionSummary, download: boolean): Promise<void> {
  if (!props.getVersion || pending.value) return
  const operation = generation
  pendingAction.value = { kind: download ? 'download' : 'preview', versionId: item.id }
  errorMessage.value = ''
  try {
    const version = await props.getVersion(props.documentId, item.id)
    if (!current(operation)) return
    const html = await buildVisitorSite(version.document)
    if (!current(operation)) return
    if (download) downloadSite(html, `${props.documentId}-v${version.versionNumber}.html`)
    else sitePreview.value = html
  } catch (error) {
    if (!current(operation)) return
    errorMessage.value = builderT('builder.version.siteError')
    emit('authorization-error', error)
  } finally {
    if (current(operation)) pendingAction.value = undefined
  }
}

async function confirmRestore(): Promise<void> {
  const versionId = confirmVersionId.value
  if (versionId === undefined || pending.value || props.readOnly || !versions.value.some((entry) => entry.id === versionId)) return
  const operationGeneration = generation
  pendingAction.value = { kind: 'restore' }
  errorMessage.value = ''
  try {
    await props.flush()
    if (!current(operationGeneration)) return
    const fresh = props.snapshot()
    if (fresh.status !== 'saved') throw new Error('builder_session_not_saved')
    await props.restoreVersion(props.documentId, versionId, { baseRevision: fresh.revision }, fresh.etag)
    if (!current(operationGeneration)) return
    await props.reload()
    if (!current(operationGeneration)) return
    emit('update:show', false)
  } catch (error) {
    if (!current(operationGeneration)) return
    errorMessage.value = builderT('builder.version.restoreError')
    emit('authorization-error', error)
  } finally {
    if (current(operationGeneration)) pendingAction.value = undefined
  }
}

function restoreFocus(): void { void nextTick(() => props.returnFocus?.focus()) }

watch(
  () => [props.show, props.documentId, props.identity, props.publicationClient] as const,
  ([show]) => {
    reset()
    if (show) {
      void requestPage()
      void readPublication()
    }
  },
  { immediate: true },
)
onBeforeUnmount(() => { generation += 1 })
</script>

<template>
  <NDrawer
    :show="show"
    placement="right"
    width="min(92vw, 30rem)"
    :mask-closable="!pending"
    :close-on-esc="!pending"
    @update:show="!pending && emit('update:show', $event)"
    @after-leave="restoreFocus"
  >
    <NDrawerContent class="builder-version-drawer" :title="builderT('builder.version.title')" closable @close="!pending && emit('update:show', false)">
      <NSpace vertical>
        <section v-if="publicationClient" class="builder-version-drawer__publication" :aria-label="builderT('builder.version.publishedSite')">
          <h3 class="builder-version-drawer__heading">{{ builderT('builder.version.publishedSite') }}</h3>
          <p role="status" aria-live="polite">
            <template v-if="publicationLoading">{{ builderT('builder.version.publicationLoading') }}</template>
            <template v-else-if="publication">{{ builderT('builder.version.liveVersion', { number: publication.versionNumber }) }}</template>
            <template v-else-if="publication === null">{{ builderT('builder.version.unpublished') }}</template>
          </p>
          <a v-if="publication" class="builder-version-drawer__link" data-published-site :href="publishedPath" target="_blank" rel="noopener noreferrer" :aria-label="builderT('builder.version.openPublishedSite')">{{ publishedPath }}</a>
          <template v-if="publication === undefined && !publicationLoading">
            <p role="alert">{{ builderT('builder.version.publicationLoadError') }}</p>
            <NButton data-refresh-publication size="small" :disabled="pending" @click="readPublication">{{ builderT('builder.version.refreshPublication') }}</NButton>
          </template>
          <p v-if="publicationNotice" role="alert">{{ builderT(publicationNotice) }}</p>
        </section>
        <NSpace>
          <NButton data-create-version type="primary" :disabled="readOnly || pending" :loading="pendingAction?.kind === 'create'" @click="create()">{{ builderT('builder.version.create') }}</NButton>
          <NButton v-if="getVersion" data-export-version :disabled="readOnly || pending" :loading="pendingAction?.kind === 'export'" @click="create(true)">{{ builderT('studio.exportVersion') }}</NButton>
        </NSpace>
        <p v-if="hasBusinessLists" class="builder-version-drawer__hint">{{ builderT('studio.dynamicExportHint') }}</p>
        <p v-if="successMessage && !errorMessage" role="status">{{ successMessage }}</p>
        <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
        <NSpin v-if="loading && versions.length === 0" :description="builderT('builder.version.loading')" />
        <NEmpty v-else-if="versions.length === 0" :description="builderT('builder.version.empty')" />
        <article v-for="item in versions" :key="item.id" class="builder-version-drawer__item" :data-version-id="item.id">
          <strong v-if="item.label">{{ item.label }}</strong>
          <p>{{ builderT('builder.version.meta', { version: item.versionNumber, revision: item.sourceRevision }) }}</p>
          <NSpace>
            <NButton
              v-if="publicationClient"
              :data-publish-version="item.id"
              :loading="pendingAction?.kind === 'publish' && pendingAction.versionId === item.id"
              size="small"
              type="primary"
              :aria-label="builderT(publication?.versionId === item.id ? 'builder.version.liveVersion' : 'builder.version.publishVersionLabel', { number: item.versionNumber })"
              :disabled="readOnly || pending || publication === undefined || publication?.versionId === item.id"
              @click="publish(item)"
            >{{ builderT(publication?.versionId === item.id ? 'builder.version.live' : 'builder.version.publishVersion') }}</NButton>
            <NButton v-if="getVersion" size="small" :disabled="pending" :loading="pendingAction?.kind === 'preview' && pendingAction.versionId === item.id" @click="openSite(item, false)">{{ builderT('builder.version.previewSite') }}</NButton>
            <NButton v-if="getVersion" data-download-site size="small" :disabled="pending" :loading="pendingAction?.kind === 'download' && pendingAction.versionId === item.id" @click="openSite(item, true)">{{ builderT('builder.version.downloadSite') }}</NButton>
            <NButton size="small" :disabled="readOnly || pending" @click="confirmVersionId = item.id">{{ builderT('builder.version.restore') }}</NButton>
          </NSpace>
        </article>
        <div v-if="confirmVersionId" class="builder-version-drawer__confirm" role="alertdialog" :aria-label="builderT('builder.version.confirmTitle')">
          <p>{{ builderT('builder.version.confirmDescription') }}</p>
          <NSpace>
            <NButton :disabled="pending" @click="confirmVersionId = undefined">{{ builderT('builder.cancel') }}</NButton>
            <NButton type="warning" :disabled="readOnly || pending" :loading="pendingAction?.kind === 'restore'" @click="confirmRestore">{{ builderT('builder.version.confirmRestore') }}</NButton>
          </NSpace>
        </div>
        <NButton v-if="canLoadMore" :loading="loading" @click="requestPage(nextCursor)">{{ builderT('builder.loadMore') }}</NButton>
      </NSpace>
    </NDrawerContent>
  </NDrawer>
  <NModal :show="!!sitePreview" preset="card" style="width: min(96vw, 88rem)" :title="builderT('builder.version.previewSite')" @update:show="sitePreview = ''">
    <NButton size="small" :aria-pressed="phonePreview" @click="phonePreview = !phonePreview">{{ builderT('builder.preview.phone') }}</NButton>
    <iframe v-if="sitePreview" :style="{ maxWidth: phonePreview ? '390px' : '100%' }" sandbox="allow-scripts" :srcdoc="sitePreview" :title="builderT('builder.version.previewSite')" style="display: block; width: 100%; height: 75vh; margin: .75rem auto 0; border: 0" />
  </NModal>
</template>
