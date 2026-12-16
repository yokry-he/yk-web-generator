<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  NButton,
  NCard,
  NForm,
  NFormItem,
  NInput,
  NModal,
  NSelect,
  NSpace,
  type InputInst,
} from 'naive-ui'

import {
  BuilderApiError,
  type CloneTemplatePayload,
  type CloneTemplateResult,
  type TemplateSummary,
} from '../api/types'
import { builderT } from '../builderI18n'

export type StartTemplateDestination = 'edit' | 'projects'

export interface StartTemplateCustomization {
  presets: ReadonlyArray<{ id: string; name: string }>
  themes: ReadonlyArray<{ id: string; name: string }>
  defaultPresetId?: string
  defaultThemeId?: string
}

interface FrozenOperation {
  templateId: string
  payload: Readonly<CloneTemplatePayload>
  idempotencyKey: string
  destination: StartTemplateDestination
}

interface CreatedClone {
  documentId: string
  requestId: string
}

const props = defineProps<{
  show: boolean
  template: TemplateSummary | null
  customization?: StartTemplateCustomization
  cloneTemplate?: (
    templateId: string,
    payload: CloneTemplatePayload,
    idempotencyKey: string,
  ) => Promise<CloneTemplateResult>
  replaceRoute: (
    destination: StartTemplateDestination,
    documentId: string,
  ) => void | Promise<void>
  createOperationKey?: () => string
  returnFocus?: HTMLElement
  sessionIdentity: number
}>()

const emit = defineEmits<{
  'update:show': [show: boolean]
}>()

const projectName = ref('')
const presetId = ref('')
const themeId = ref('')
const pending = ref(false)
const operation = ref<FrozenOperation | null>(null)
const createdClone = ref<CreatedClone | null>(null)
const navigationFailed = ref(false)
const navigationCompleted = ref(false)
const dismissed = ref(false)
const errorMessage = ref('')
const requestId = ref('')
const projectNameInput = ref<InputInst | null>(null)
let generation = 0

const repositoryIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const safeRequestIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

const hasCurrentVersion = computed(() =>
  Number.isSafeInteger(props.template?.currentVersionNumber) &&
  (props.template?.currentVersionNumber ?? 0) > 0,
)
const fieldsLocked = computed(() => operation.value !== null)
const createdDocumentInvalid = computed(() =>
  createdClone.value !== null && !repositoryIdPattern.test(createdClone.value.documentId),
)
const projectNameDescription = computed(() => errorMessage.value
  ? 'start-template-project-name-help start-template-project-name-error'
  : 'start-template-project-name-help')
const presetOptions = computed(() => props.customization?.presets.map((entry) => ({ label: entry.name, value: entry.id })) ?? [])
const themeOptions = computed(() => props.customization?.themes.map((entry) => ({ label: entry.name, value: entry.id })) ?? [])

function secureIdempotencyKey(): string {
  if (
    typeof globalThis.crypto === 'undefined' ||
    typeof globalThis.crypto.getRandomValues !== 'function'
  ) {
    throw new Error('Secure randomness is unavailable.')
  }
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  const random = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `clone-${random}`
}

function safeRequestId(value: string): string {
  return safeRequestIdPattern.test(value) ? value : ''
}

function resetState(clearName: boolean): void {
  generation += 1
  pending.value = false
  operation.value = null
  createdClone.value = null
  navigationFailed.value = false
  navigationCompleted.value = false
  errorMessage.value = ''
  requestId.value = ''
  if (clearName) projectName.value = ''
	if (clearName) {
		presetId.value = props.customization?.defaultPresetId ?? ''
		themeId.value = props.customization?.defaultThemeId ?? ''
	}
}

function close(): void {
  if (!props.show || dismissed.value) return
  dismissed.value = true
  emit('update:show', false)
}

function restart(): void {
  resetState(false)
  void nextTick(() => projectNameInput.value?.focus())
}

function operationError(error: unknown): void {
  requestId.value = error instanceof BuilderApiError
    ? safeRequestId(error.requestId)
    : ''
  if (!(error instanceof BuilderApiError)) {
    errorMessage.value = builderT('builder.start.genericError')
    return
  }
  if (error.status === 401 || error.code === 'unauthorized' || error.code === 'token_expired') {
    errorMessage.value = builderT('builder.start.unauthorized')
  } else if (error.status === 403 || error.code === 'permission_denied' || error.code === 'forbidden') {
    errorMessage.value = builderT('builder.start.forbidden')
  } else if (error.status === 0 || error.code === 'network_error') {
    errorMessage.value = builderT('builder.start.networkError')
  } else if (error.status >= 500) {
    errorMessage.value = builderT('builder.start.serviceError')
  } else if (error.code === 'validation_failed') {
    errorMessage.value = builderT('builder.start.templateValidationError')
  } else if (error.code === 'invalid_request') {
    errorMessage.value = builderT('builder.start.validationError')
  } else {
    errorMessage.value = builderT('builder.start.retryError')
  }
}

async function runOperation(frozen: FrozenOperation): Promise<void> {
  if (pending.value) return
  const operationGeneration = generation
  pending.value = true
  errorMessage.value = ''
  requestId.value = ''
  navigationFailed.value = false
  let result: CloneTemplateResult
  try {
    if (props.cloneTemplate === undefined) {
      throw new BuilderApiError(
        403,
        'permission_denied',
        'Builder clone is unavailable.',
        '',
      )
    }
    result = await props.cloneTemplate(
      frozen.templateId,
      frozen.payload,
      frozen.idempotencyKey,
    )
  } catch (error) {
    if (operationGeneration !== generation || operation.value !== frozen) return
    operationError(error)
    pending.value = false
    return
  }
  if (operationGeneration !== generation || operation.value !== frozen) return
  const documentId = result.document.document.id
  createdClone.value = {
    documentId,
    requestId: safeRequestId(result.requestId),
  }
  if (!repositoryIdPattern.test(documentId)) {
    errorMessage.value = builderT('builder.start.invalidDocument')
    requestId.value = safeRequestId(result.requestId)
    pending.value = false
    return
  }
  pending.value = false
  if (props.show && !dismissed.value) await navigateCreated()
}

async function navigateCreated(): Promise<void> {
  const frozen = operation.value
  const created = createdClone.value
  if (frozen === null || created === null || pending.value || navigationCompleted.value) return
  const navigationGeneration = generation
  pending.value = true
  navigationFailed.value = false
  errorMessage.value = ''
  requestId.value = ''
  try {
    await props.replaceRoute(frozen.destination, created.documentId)
    if (
      navigationGeneration !== generation ||
      operation.value !== frozen ||
      createdClone.value !== created
    ) return
    navigationCompleted.value = true
    if (props.show && !dismissed.value) close()
  } catch {
    if (
      navigationGeneration !== generation ||
      operation.value !== frozen ||
      createdClone.value !== created
    ) return
    navigationFailed.value = true
    errorMessage.value = builderT('builder.start.navigationError')
    requestId.value = created.requestId
  } finally {
    if (
      navigationGeneration === generation &&
      operation.value === frozen &&
      createdClone.value === created
    ) {
      pending.value = false
    }
  }
}

function start(destination: StartTemplateDestination): void {
  if (pending.value) return
  if (operation.value !== null) {
    if (createdClone.value !== null) void navigateCreated()
    else void runOperation(operation.value)
    return
  }
  const selected = props.template
  const name = projectName.value.trim()
  if (selected === null || !hasCurrentVersion.value || name === '') {
    errorMessage.value = selected === null || !hasCurrentVersion.value
      ? builderT('builder.start.noVersion')
      : builderT('builder.start.nameRequired')
    return
  }
  let idempotencyKey: string
  try {
    const createKey = props.createOperationKey ?? secureIdempotencyKey
    idempotencyKey = createKey()
  } catch {
    errorMessage.value = builderT('builder.start.secureError')
    return
  }
  const payload = Object.freeze<CloneTemplatePayload>({
    versionNumber: selected.currentVersionNumber!,
    projectName: name,
    ...(presetId.value ? { presetId: presetId.value } : {}),
    ...(themeId.value ? { themeId: themeId.value } : {}),
  })
  const frozen = Object.freeze<FrozenOperation>({
    templateId: selected.id,
    payload,
    idempotencyKey,
    destination,
  })
  operation.value = frozen
  void runOperation(frozen)
}

watch(
  [() => props.template?.id, () => props.sessionIdentity],
  ([templateId, sessionIdentity], [previousTemplateId, previousSessionIdentity]) => {
    if (templateId !== previousTemplateId || sessionIdentity !== previousSessionIdentity) {
      resetState(true)
    }
  },
  { immediate: true },
)

watch(
  () => props.show,
  (show, previousShow) => {
    dismissed.value = !show
    if (previousShow && !show) {
      void nextTick(() => props.returnFocus?.focus())
    } else if (show && !previousShow) {
      void nextTick(() => projectNameInput.value?.focus())
    }
  },
  { immediate: true },
)
</script>

<template>
  <NModal
    :show="show"
    :auto-focus="true"
    :trap-focus="true"
    :mask-closable="true"
    :close-on-esc="true"
    @update:show="(value) => { if (!value) close() }"
  >
    <NCard
      class="start-template-dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="'start-template-dialog-title'"
      :closable="true"
      @close="close"
    >
      <template #header>
        <span id="start-template-dialog-title">{{ builderT('builder.start.title') }}</span>
      </template>

      <p class="start-template-dialog__summary">
        {{ template?.name ?? builderT('builder.start.noTemplate') }}
      </p>
      <NForm class="start-template-dialog__form" @submit.prevent="start('edit')">
        <NFormItem
          :label="builderT('builder.start.projectName')"
          :label-props="{ for: 'start-template-project-name' }"
          :show-feedback="false"
        >
          <NInput
            ref="projectNameInput"
            v-model:value="projectName"
            :placeholder="builderT('builder.start.projectPlaceholder')"
            :disabled="fieldsLocked"
            :maxlength="190"
            :input-props="{
              id: 'start-template-project-name',
              'aria-describedby': projectNameDescription,
            }"
            clearable
          />
        </NFormItem>

		<NFormItem v-if="presetOptions.length" :label="builderT('builder.start.preset')">
          <NSelect v-model:value="presetId" :options="presetOptions" :disabled="fieldsLocked" />
        </NFormItem>
		<NFormItem v-if="themeOptions.length" :label="builderT('builder.start.theme')">
          <NSelect v-model:value="themeId" :options="themeOptions" :disabled="fieldsLocked" />
        </NFormItem>

        <p id="start-template-project-name-help" class="start-template-dialog__help">
          {{ builderT('builder.start.help') }}
        </p>

        <div
          v-if="errorMessage"
          id="start-template-project-name-error"
          class="start-template-dialog__error"
          role="alert"
          aria-live="assertive"
        >
          <span>{{ errorMessage }}</span>
          <small v-if="requestId">{{ builderT('builder.requestId', { id: requestId }) }}</small>
        </div>

        <p v-if="navigationCompleted" class="start-template-dialog__status" role="status">
          {{ builderT('builder.start.completed') }}
        </p>

        <NSpace class="start-template-dialog__actions" justify="end" wrap>
          <template v-if="createdDocumentInvalid || navigationCompleted" />
          <template v-else-if="createdClone">
            <NButton
              key="retry-navigation"
              attr-type="button"
              :loading="pending"
              :disabled="pending"
              @click.stop.prevent="navigateCreated()"
            >
              {{ builderT(navigationFailed ? 'builder.navigation.retry' : 'builder.navigation.continue') }}
            </NButton>
          </template>
          <template v-else-if="operation && errorMessage && !createdClone">
            <NButton
              key="restart-clone"
              attr-type="button"
              :disabled="pending"
              @click.stop.prevent="restart"
            >
              {{ builderT('builder.start.restart') }}
            </NButton>
            <NButton
              key="retry-clone"
              attr-type="button"
              :loading="pending"
              :disabled="pending"
              @click.stop.prevent="runOperation(operation)"
            >
              {{ builderT('builder.retry') }}
            </NButton>
          </template>
          <template v-else>
            <NButton
              key="direct-use"
              attr-type="button"
              :disabled="pending || !hasCurrentVersion"
              @click.stop.prevent="start('projects')"
            >
              {{ builderT('builder.start.directUse') }}
            </NButton>
            <NButton
              key="create-and-edit"
              attr-type="submit"
              type="primary"
              :loading="pending"
              :disabled="pending || !hasCurrentVersion"
            >
              {{ builderT('builder.start.createEdit') }}
            </NButton>
          </template>
        </NSpace>
      </NForm>
    </NCard>
  </NModal>
</template>

<style scoped>
.start-template-dialog {
  width: min(520px, calc(100vw - 32px));
  max-width: 100%;
}

.start-template-dialog__summary {
  margin: 0 0 18px;
  color: var(--text-secondary, #667085);
  overflow-wrap: anywhere;
}

.start-template-dialog__form {
  min-width: 0;
}

.start-template-dialog__error {
  display: grid;
  gap: 4px;
  margin-bottom: 16px;
  color: var(--error-color, #d03050);
  overflow-wrap: anywhere;
}

.start-template-dialog__help {
  margin: -10px 0 16px;
  color: var(--text-secondary, #667085);
  overflow-wrap: anywhere;
}

.start-template-dialog__status {
  margin-bottom: 16px;
  color: var(--text-secondary, #667085);
}

.start-template-dialog__actions {
  min-width: 0;
}

@media (max-width: 480px) {
  .start-template-dialog__actions {
    justify-content: stretch !important;
  }
}
</style>
