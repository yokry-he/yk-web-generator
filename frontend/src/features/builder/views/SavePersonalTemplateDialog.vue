<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { NButton, NCard, NForm, NFormItem, NInput, NModal, NSpace } from 'naive-ui'

import type {
  CreateVersionPayload,
  PageQuery,
  SavePersonalTemplatePayload,
  StoredTemplateVersion,
  StoredVersion,
  VersionPage,
  VersionSummary,
} from '../api/types'
import type { BuilderVersionSnapshot } from './BuilderVersionDrawer.vue'

const props = defineProps<{
  show: boolean
  documentId: string
  actorId: string
  templatePackageId?: string
  identity: number | string
  readOnly?: boolean
  returnFocus?: HTMLElement
  flush: () => Promise<void>
  snapshot: () => BuilderVersionSnapshot
  listVersions: (documentId: string, page?: PageQuery) => Promise<VersionPage>
  createVersion: (documentId: string, payload: CreateVersionPayload, etag: string) => Promise<StoredVersion>
  savePersonalTemplate: (documentId: string, payload: SavePersonalTemplatePayload, etag: string) => Promise<StoredTemplateVersion>
  navigate: () => void | Promise<void>
}>()

const emit = defineEmits<{
  'update:show': [show: boolean]
  'authorization-error': [error: unknown]
}>()

const name = ref('')
const slug = ref('')
const description = ref('')
const pending = ref(false)
const errorMessage = ref('')
const successMessage = ref('')
const saved = ref(false)
const navigationFailed = ref(false)
let generation = 0
const MAX_PAGES = 20
const MAX_ITEMS = 400

function current(operationGeneration: number): boolean {
  return props.show && operationGeneration === generation
}

function validate(): boolean {
  if (name.value.trim() === '' || Array.from(name.value).length > 190) {
    errorMessage.value = '模板名称必填，且不能超过 190 个字符。'
    return false
  }
  if (slug.value.length > 80 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.value)) {
    errorMessage.value = 'slug 最多 80 个字符，且只能包含小写字母、数字和单个连字符。'
    return false
  }
  if (new TextEncoder().encode(description.value).byteLength > 65_535) {
    errorMessage.value = '模板说明不能超过 65535 字节。'
    return false
  }
  return true
}

function validVersion(value: VersionSummary): boolean {
  return value.documentId === props.documentId && Number.isSafeInteger(value.sourceRevision)
    && value.sourceRevision >= 0 && Number.isSafeInteger(value.versionNumber) && value.versionNumber > 0
}

async function matchingVersion(operationGeneration: number, revision: number): Promise<VersionSummary | undefined> {
  const seenCursors = new Set<string>()
  const seenIds = new Set<string>()
  let cursor: string | undefined
  let itemCount = 0
  for (let pageCount = 0; pageCount < MAX_PAGES; pageCount += 1) {
    const page = await props.listVersions(props.documentId, cursor === undefined ? undefined : { cursor })
    if (!current(operationGeneration)) return undefined
    if (!page.versions.every(validVersion)) throw new Error('invalid_version_page')
    for (const item of page.versions) {
      if (seenIds.has(item.id)) continue
      seenIds.add(item.id)
      itemCount += 1
      if (itemCount > MAX_ITEMS) throw new Error('version_page_limit')
      if (item.sourceRevision === revision) return item
    }
    const next = page.nextCursor === '' ? undefined : page.nextCursor
    if (next === undefined) return undefined
    if (seenCursors.has(next)) throw new Error('version_cursor_cycle')
    seenCursors.add(next)
    cursor = next
  }
  throw new Error('version_page_limit')
}

function validSavedTemplate(saved: StoredTemplateVersion, revision: number): boolean {
  return saved.template.kind === 'personal'
    && saved.template.ownerId === props.actorId
    && saved.template.id === saved.templateId
    && saved.template.currentVersionNumber === saved.versionNumber
    && saved.createdBy === props.actorId
    && saved.document.id === props.documentId
    && saved.document.revision === revision
    && (props.templatePackageId === undefined
      || saved.document.templatePackageId === props.templatePackageId
        && saved.template.templatePackageId === props.templatePackageId)
}

async function submit(): Promise<void> {
  if (pending.value || saved.value || props.readOnly || !validate()) return
  const operationGeneration = generation
  pending.value = true
  errorMessage.value = ''
  successMessage.value = ''
  try {
    await props.flush()
    if (!current(operationGeneration)) return
    let fresh = props.snapshot()
    if (fresh.status !== 'saved') throw new Error('builder_session_not_saved')
    let checkpoint = await matchingVersion(operationGeneration, fresh.revision)
    if (!current(operationGeneration)) return
    const afterList = props.snapshot()
    if (afterList.status !== 'saved') throw new Error('builder_session_not_saved')
    if (afterList.revision !== fresh.revision || afterList.etag !== fresh.etag) {
      fresh = afterList
      checkpoint = undefined
    }
    if (checkpoint === undefined) {
      const created = await props.createVersion(
        props.documentId, { baseRevision: fresh.revision }, fresh.etag,
      )
      if (!current(operationGeneration)) return
      if (!validVersion(created) || created.sourceRevision !== fresh.revision
        || created.document.id !== props.documentId || created.document.revision !== fresh.revision) {
        throw new Error('invalid_created_version')
      }
      checkpoint = created
    }
    const beforeSave = props.snapshot()
    if (beforeSave.status !== 'saved' || beforeSave.revision !== checkpoint.sourceRevision) {
      throw new Error('builder_session_changed')
    }
    const payload: SavePersonalTemplatePayload = {
      name: name.value,
      slug: slug.value,
      ...(description.value === '' ? {} : { description: description.value }),
      baseRevision: beforeSave.revision,
    }
    const savedTemplate = await props.savePersonalTemplate(props.documentId, payload, beforeSave.etag)
    if (!current(operationGeneration)) return
    if (!validSavedTemplate(savedTemplate, beforeSave.revision)) throw new Error('invalid_saved_template')
    saved.value = true
    successMessage.value = '已保存到我的模板。'
    await nextTick()
    if (!current(operationGeneration)) return
    await navigateAfterSave(operationGeneration)
  } catch (error) {
    if (!current(operationGeneration)) return
    successMessage.value = ''
    errorMessage.value = '保存个人模板失败，请检查内容后重试。'
    emit('authorization-error', error)
  } finally {
    if (current(operationGeneration)) pending.value = false
  }
}

async function navigateAfterSave(operationGeneration = generation): Promise<void> {
  if (!saved.value || !current(operationGeneration)) return
  pending.value = true
  navigationFailed.value = false
  errorMessage.value = ''
  try {
    await props.navigate()
    if (!current(operationGeneration)) return
    emit('update:show', false)
  } catch {
    if (!current(operationGeneration)) return
    navigationFailed.value = true
    errorMessage.value = '模板已保存，但跳转到我的模板失败。'
  } finally {
    if (current(operationGeneration)) pending.value = false
  }
}

function close(): void {
  if (!pending.value) emit('update:show', false)
}
function restoreFocus(): void { void nextTick(() => props.returnFocus?.focus()) }

watch(() => [props.show, props.documentId, props.actorId, props.identity] as const, () => {
  generation += 1
  pending.value = false
  errorMessage.value = ''
  successMessage.value = ''
  saved.value = false
  navigationFailed.value = false
  if (props.show) {
    name.value = ''
    slug.value = ''
    description.value = ''
  }
}, { immediate: true })
</script>

<template>
  <NModal :show="show" :mask-closable="!pending" :close-on-esc="!pending" @update:show="!$event && close()" @after-leave="restoreFocus">
    <NCard class="builder-save-template-dialog" title="保存为个人模板" closable @close="close">
      <NForm @submit.prevent="submit">
        <NFormItem label="模板名称" required><NInput v-model:value="name" :disabled="pending || saved" maxlength="190" /></NFormItem>
        <NFormItem label="slug" required><NInput v-model:value="slug" :disabled="pending || saved" /></NFormItem>
        <NFormItem label="模板说明"><NInput v-model:value="description" type="textarea" :disabled="pending || saved" /></NFormItem>
        <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
        <p v-if="successMessage" role="status">{{ successMessage }}</p>
        <NSpace justify="end">
          <NButton :disabled="pending" @click="close">取消</NButton>
          <NButton v-if="!saved" attr-type="submit" type="primary" :loading="pending" :disabled="readOnly || pending">保存为模板</NButton>
          <NButton v-else-if="navigationFailed" type="primary" :loading="pending" :disabled="pending" @click="navigateAfterSave()">重试跳转</NButton>
        </NSpace>
      </NForm>
    </NCard>
  </NModal>
</template>
