<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  NButton,
  NCard,
  NForm,
  NFormItem,
  NInput,
  NModal,
  NSpace,
  type InputInst,
} from 'naive-ui'

import {
  BuilderApiError,
  type CloneTemplatePayload,
  type CloneTemplateResult,
  type TemplateSummary,
} from '../api/types'

export type StartTemplateDestination = 'edit' | 'projects'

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
    errorMessage.value = '项目创建失败，请稍后重试。'
    return
  }
  if (error.status === 401 || error.code === 'unauthorized' || error.code === 'token_expired') {
    errorMessage.value = '登录已失效，请重新登录后再创建项目。'
  } else if (error.status === 403 || error.code === 'permission_denied' || error.code === 'forbidden') {
    errorMessage.value = '当前账号没有创建 Builder 项目的权限。'
  } else if (error.status === 0 || error.code === 'network_error') {
    errorMessage.value = '网络连接失败，请检查网络后重试。'
  } else if (error.status >= 500) {
    errorMessage.value = 'Builder 服务暂时不可用，请稍后重试。'
  } else if (error.code === 'validation_failed' || error.code === 'invalid_request') {
    errorMessage.value = '项目名称或模板版本无效，请修改后重新开始。'
  } else {
    errorMessage.value = '项目创建失败，请重试或修改后重新开始。'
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
    errorMessage.value = '项目已创建，但返回的编辑文档地址无效。'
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
    errorMessage.value = '项目已创建，跳转失败，请重试跳转。'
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
      ? '此模板暂时没有可用版本。'
      : '请输入项目名称。'
    return
  }
  let idempotencyKey: string
  try {
    const createKey = props.createOperationKey ?? secureIdempotencyKey
    idempotencyKey = createKey()
  } catch {
    errorMessage.value = '无法安全地创建项目，请刷新页面后重试。'
    return
  }
  const payload = Object.freeze<CloneTemplatePayload>({
    versionNumber: selected.currentVersionNumber!,
    projectName: name,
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
        <span id="start-template-dialog-title">从模板开始</span>
      </template>

      <p class="start-template-dialog__summary">
        {{ template?.name ?? '未选择模板' }}
      </p>
      <NForm class="start-template-dialog__form" @submit.prevent="start('edit')">
        <NFormItem
          label="项目名称"
          :label-props="{ for: 'start-template-project-name' }"
          :show-feedback="false"
        >
          <NInput
            ref="projectNameInput"
            v-model:value="projectName"
            placeholder="例如：我的个人站点"
            :disabled="fieldsLocked"
            :maxlength="190"
            :input-props="{
              id: 'start-template-project-name',
              'aria-describedby': projectNameDescription,
            }"
            clearable
          />
        </NFormItem>

        <p id="start-template-project-name-help" class="start-template-dialog__help">
          创建后可进入编辑器继续搭建，也可返回项目中心稍后处理。
        </p>

        <div
          v-if="errorMessage"
          id="start-template-project-name-error"
          class="start-template-dialog__error"
          role="alert"
          aria-live="assertive"
        >
          <span>{{ errorMessage }}</span>
          <small v-if="requestId">请求编号：{{ requestId }}</small>
        </div>

        <p v-if="navigationCompleted" class="start-template-dialog__status" role="status">
          项目已创建并已完成跳转。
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
              {{ navigationFailed ? '重试跳转' : '继续跳转' }}
            </NButton>
          </template>
          <template v-else-if="operation && errorMessage && !createdClone">
            <NButton
              key="restart-clone"
              attr-type="button"
              :disabled="pending"
              @click.stop.prevent="restart"
            >
              修改后重新开始
            </NButton>
            <NButton
              key="retry-clone"
              attr-type="button"
              :loading="pending"
              :disabled="pending"
              @click.stop.prevent="runOperation(operation)"
            >
              重试
            </NButton>
          </template>
          <template v-else>
            <NButton
              key="direct-use"
              attr-type="button"
              :disabled="pending || !hasCurrentVersion"
              @click.stop.prevent="start('projects')"
            >
              直接使用
            </NButton>
            <NButton
              key="create-and-edit"
              attr-type="submit"
              type="primary"
              :loading="pending"
              :disabled="pending || !hasCurrentVersion"
            >
              创建并编辑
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
