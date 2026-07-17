<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { NButton, NCard, NInput, NModal, NSpace } from 'naive-ui'

import {
  exportRecovery,
  importRecovery,
  type BuilderRecoveryPayload,
} from '../session/recovery'
import { builderT } from '../builderI18n'

const props = defineProps<{
  show: boolean
  actorId: string
  documentId: string
  now?: number
  recovery?: BuilderRecoveryPayload | null
  pending?: boolean
  returnFocus?: HTMLElement
  replay: (payload: BuilderRecoveryPayload) => void | Promise<void>
  discard: () => void | Promise<void>
  download: (serialized: string, filename: string) => void | Promise<void>
}>()

const emit = defineEmits<{ 'update:show': [show: boolean]; 'authorization-error': [error: unknown] }>()
const serializedImport = ref('')
const selected = ref<BuilderRecoveryPayload | null>(null)
const busy = ref(false)
const errorMessage = ref('')
const statusMessage = ref('')
const confirmingDiscard = ref(false)
let generation = 0

function current(value: number): boolean { return props.show && value === generation }

function parse(): void {
  errorMessage.value = ''
  statusMessage.value = ''
  try {
    selected.value = importRecovery(serializedImport.value, {
      actorId: props.actorId,
      documentId: props.documentId,
      ...(props.now === undefined ? {} : { now: props.now }),
    })
    statusMessage.value = builderT('builder.recovery.valid')
  } catch {
    errorMessage.value = builderT('builder.recovery.importInvalid')
  }
}

async function run(action: 'replay' | 'discard' | 'download'): Promise<void> {
  if (busy.value || props.pending) return
  if (action !== 'discard' && selected.value === null) return
  const operationGeneration = generation
  busy.value = true
  errorMessage.value = ''
  try {
    if (action === 'replay') await props.replay(selected.value!)
    else if (action === 'download') {
      await props.download(exportRecovery(selected.value!), `builder-recovery-${props.documentId}.json`)
    } else await props.discard()
    if (!current(operationGeneration)) return
    if (action === 'replay') statusMessage.value = builderT('builder.recovery.replayed')
    else if (action === 'discard') {
      selected.value = null
      confirmingDiscard.value = false
      statusMessage.value = builderT('builder.recovery.discarded')
    } else statusMessage.value = builderT('builder.recovery.downloadReady')
  } catch (error) {
    if (!current(operationGeneration)) return
    errorMessage.value = builderT('builder.recovery.actionError')
    emit('authorization-error', error)
  } finally {
    if (current(operationGeneration)) busy.value = false
  }
}

function close(): void {
  if (!busy.value && !props.pending) emit('update:show', false)
}
function restoreFocus(): void { void nextTick(() => props.returnFocus?.focus()) }

function recoveryFromProp(value: BuilderRecoveryPayload | null | undefined): BuilderRecoveryPayload | null {
  if (value === null || value === undefined) return null
  try {
    const serialized = exportRecovery(value)
    return importRecovery(serialized, {
      actorId: props.actorId,
      documentId: props.documentId,
      ...(props.now === undefined ? {} : { now: props.now }),
    })
  } catch {
    errorMessage.value = builderT('builder.recovery.invalidCurrent')
    return null
  }
}

watch(() => [props.show, props.actorId, props.documentId, props.recovery] as const, () => {
  generation += 1
  busy.value = false
  errorMessage.value = ''
  statusMessage.value = ''
  confirmingDiscard.value = false
  selected.value = recoveryFromProp(props.recovery)
  serializedImport.value = ''
}, { immediate: true })
</script>

<template>
  <NModal :show="show" :mask-closable="!busy && !pending" :close-on-esc="!busy && !pending" @update:show="!$event && close()" @after-leave="restoreFocus">
    <NCard class="builder-recovery-dialog" :title="builderT('builder.recovery.title')" closable @close="close">
      <label for="builder-recovery-import">{{ builderT('builder.recovery.paste') }}</label>
      <NInput id="builder-recovery-import" v-model:value="serializedImport" type="textarea" :disabled="busy || pending" />
      <NSpace vertical>
        <NButton :disabled="busy || pending || serializedImport === ''" @click="parse">{{ builderT('builder.recovery.import') }}</NButton>
        <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
        <p v-if="statusMessage" role="status">{{ statusMessage }}</p>
        <NButton type="primary" :disabled="busy || pending || selected === null" @click="run('replay')">{{ builderT('builder.recovery.replay') }}</NButton>
        <NButton :disabled="busy || pending || selected === null" @click="run('download')">{{ builderT('builder.recovery.download') }}</NButton>
        <NButton v-if="!confirmingDiscard" type="warning" :disabled="busy || pending || selected === null" @click="confirmingDiscard = true">{{ builderT('builder.recovery.discard') }}</NButton>
        <NSpace v-else>
          <NButton :disabled="busy || pending" @click="confirmingDiscard = false">{{ builderT('builder.cancel') }}</NButton>
          <NButton type="error" :disabled="busy || pending" @click="run('discard')">{{ builderT('builder.recovery.confirmDiscard') }}</NButton>
        </NSpace>
      </NSpace>
    </NCard>
  </NModal>
</template>
