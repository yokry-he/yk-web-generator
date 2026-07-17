<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NButton, NCard, NModal, NSpace } from 'naive-ui'

import { i18n } from '../../../i18n'
import { builderT } from '../builderI18n'
import type { BuilderConflict } from '../session/types'

const props = withDefaults(defineProps<{
  show: boolean
  conflict: BuilderConflict | null
  pending?: boolean
  readOnly?: boolean
  returnFocus?: HTMLElement
}>(), { pending: false, readOnly: false })

const emit = defineEmits<{
  'update:show': [show: boolean]
  reload: []
  'export-recovery': []
  'version-server': []
}>()

const safeRequestId = computed(() => {
  const value = props.conflict?.requestId ?? ''
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value) ? value : ''
})
const actionLocked = ref(false)
const disabled = computed(() => props.pending || actionLocked.value)
let lockGeneration = 0
let pendingObserved = false

watch(() => [props.show, props.conflict] as const, () => {
  lockGeneration += 1
  pendingObserved = false
  actionLocked.value = false
})
watch(() => props.pending, (pending) => {
  if (pending) {
    pendingObserved = true
    return
  }
  pendingObserved = false
  actionLocked.value = false
})

function action(name: 'reload' | 'export-recovery' | 'version-server'): void {
  if (disabled.value || name === 'version-server' && props.readOnly) return
  actionLocked.value = true
  pendingObserved = false
  const operationGeneration = ++lockGeneration
  if (name === 'reload') emit('reload')
  else if (name === 'export-recovery') emit('export-recovery')
  else emit('version-server')
  void nextTick(() => {
    if (operationGeneration === lockGeneration && !props.pending && !pendingObserved) {
      actionLocked.value = false
    }
  })
}

function close(): void {
  if (!props.pending) emit('update:show', false)
}

function restoreFocus(): void {
  void nextTick(() => props.returnFocus?.focus())
}
</script>

<template>
  <NModal
    :show="show"
    :mask-closable="false"
    :close-on-esc="false"
    role="dialog"
    aria-modal="true"
    @after-leave="restoreFocus"
  >
    <NCard class="builder-conflict-dialog" :title="i18n.global.t('builder.conflict.title')" closable @close="close">
      <p>{{ builderT('builder.conflict.description', { revision: conflict?.serverRevision ?? builderT('builder.unknown') }) }}</p>
      <p v-if="safeRequestId">{{ builderT('builder.requestId', { id: safeRequestId }) }}</p>
      <NSpace vertical>
        <NButton block :disabled="disabled" @click="action('reload')">{{ builderT('builder.conflict.reload') }}</NButton>
        <NButton block :disabled="disabled" @click="action('export-recovery')">{{ builderT('builder.conflict.export') }}</NButton>
        <NButton block :disabled="disabled || readOnly" @click="action('version-server')">{{ builderT('builder.conflict.versionServer') }}</NButton>
      </NSpace>
    </NCard>
  </NModal>
</template>
