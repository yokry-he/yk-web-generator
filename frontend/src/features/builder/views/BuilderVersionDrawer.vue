<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NButton, NDrawer, NDrawerContent, NEmpty, NSpace, NSpin } from 'naive-ui'

import type {
  BuilderDocumentEnvelope,
  CreateVersionPayload,
  PageQuery,
  RestoreVersionPayload,
  StoredVersion,
  VersionPage,
  VersionSummary,
} from '../api/types'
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
  readOnly?: boolean
  returnFocus?: HTMLElement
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
const pending = ref(false)
const errorMessage = ref('')
const confirmVersionId = ref<string>()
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
  generation += 1
  versions.value = []
  nextCursor.value = undefined
  loading.value = false
  pending.value = false
  errorMessage.value = ''
  confirmVersionId.value = undefined
  pageCount = 0
  seenCursors.clear()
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

async function create(): Promise<void> {
  if (pending.value || props.readOnly) return
  const operationGeneration = generation
  pending.value = true
  errorMessage.value = ''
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
  } catch (error) {
    if (!current(operationGeneration)) return
    errorMessage.value = builderT('builder.version.createError')
    emit('authorization-error', error)
  } finally {
    if (current(operationGeneration)) pending.value = false
  }
}

async function confirmRestore(): Promise<void> {
  const versionId = confirmVersionId.value
  if (versionId === undefined || pending.value || props.readOnly || !versions.value.some((entry) => entry.id === versionId)) return
  const operationGeneration = generation
  pending.value = true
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
    if (current(operationGeneration)) pending.value = false
  }
}

function restoreFocus(): void { void nextTick(() => props.returnFocus?.focus()) }

watch(
  () => [props.show, props.documentId, props.identity] as const,
  ([show]) => {
    reset()
    if (show) void requestPage()
  },
  { immediate: true },
)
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
        <NButton type="primary" :disabled="readOnly || pending" :loading="pending" @click="create">{{ builderT('builder.version.create') }}</NButton>
        <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
        <NSpin v-if="loading && versions.length === 0" :description="builderT('builder.version.loading')" />
        <NEmpty v-else-if="versions.length === 0" :description="builderT('builder.version.empty')" />
        <article v-for="item in versions" :key="item.id" class="builder-version-drawer__item" :data-version-id="item.id">
          <strong>{{ item.label || item.id }}</strong>
          <p>{{ builderT('builder.version.meta', { version: item.versionNumber, revision: item.sourceRevision }) }}</p>
          <NButton size="small" :disabled="readOnly || pending" @click="confirmVersionId = item.id">{{ builderT('builder.version.restore') }}</NButton>
        </article>
        <div v-if="confirmVersionId" class="builder-version-drawer__confirm" role="alertdialog" :aria-label="builderT('builder.version.confirmTitle')">
          <p>{{ builderT('builder.version.confirmDescription') }}</p>
          <NSpace>
            <NButton :disabled="pending" @click="confirmVersionId = undefined">{{ builderT('builder.cancel') }}</NButton>
            <NButton type="warning" :disabled="readOnly || pending" :loading="pending" @click="confirmRestore">{{ builderT('builder.version.confirmRestore') }}</NButton>
          </NSpace>
        </div>
        <NButton v-if="canLoadMore" :loading="loading" @click="requestPage(nextCursor)">{{ builderT('builder.loadMore') }}</NButton>
      </NSpace>
    </NDrawerContent>
  </NDrawer>
</template>
