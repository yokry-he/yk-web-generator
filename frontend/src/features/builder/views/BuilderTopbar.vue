<script setup lang="ts">
import { computed } from 'vue'
import { NButton, NButtonGroup, NInputNumber, NSelect } from 'naive-ui'

import { i18n } from '../../../i18n'
import { builderT } from '../builderI18n'
import type { BreakpointId } from '../core/types'
import type { SaveStatus } from '../session/types'

withDefaults(defineProps<{
  pageTitle: string
  saveStatus: SaveStatus
  canUndo: boolean
  canRedo: boolean
  breakpoint: BreakpointId
  zoom: number
  previewing: boolean
  readOnly?: boolean
  compact?: boolean
}>(), { readOnly: false, compact: false })

const emit = defineEmits<{
  back: []
  save: []
  retry: []
  undo: []
  redo: []
  'update:breakpoint': [value: BreakpointId]
  'update:zoom': [value: number]
  'update:previewing': [value: boolean]
  version: [trigger?: HTMLElement]
  template: [trigger?: HTMLElement]
  recovery: [trigger?: HTMLElement]
}>()

const statusLabels = computed<Record<SaveStatus, string>>(() => ({
  saved: i18n.global.t('builder.save.saved'),
  saving: i18n.global.t('builder.save.saving'),
  retrying: i18n.global.t('builder.save.retrying'),
  conflict: i18n.global.t('builder.save.conflict'),
  error: i18n.global.t('builder.save.error'),
}))
const breakpointOptions = computed(() => [
  { label: builderT('builder.breakpoint.mobile'), value: 'mobile' },
  { label: builderT('builder.breakpoint.tablet'), value: 'tablet' },
  { label: builderT('builder.breakpoint.desktop'), value: 'desktop' },
])

function updateZoom(value: number | null): void {
  if (value === null) return
  emit('update:zoom', Math.min(150, Math.max(50, value)))
}
</script>

<template>
  <header class="builder-topbar" :aria-label="builderT('builder.topbar.label')">
    <NButton secondary :aria-label="builderT('studio.returnProjects')" @click="emit('back')">{{ builderT('studio.returnProjects') }}</NButton>
    <strong class="builder-topbar__title" :title="pageTitle">{{ pageTitle }}</strong>
    <span class="builder-topbar__status" role="status" aria-live="polite" :data-save-status="saveStatus">
      {{ statusLabels[saveStatus] }}
    </span>
    <template v-if="!compact && !previewing">
    <NButtonGroup>
      <NButton :disabled="readOnly || !canUndo" :aria-label="builderT('builder.undo')" @click="emit('undo')">{{ builderT('builder.undo') }}</NButton>
      <NButton :disabled="readOnly || !canRedo" :aria-label="builderT('builder.redo')" @click="emit('redo')">{{ builderT('builder.redo') }}</NButton>
    </NButtonGroup>
    </template>
    <template v-if="!compact || previewing">
    <NSelect
      class="builder-topbar__breakpoint"
      :value="breakpoint"
      :options="breakpointOptions"
      filterable
      :input-props="{ id: 'builder-preview-breakpoint', 'aria-label': builderT('builder.preview.breakpoint') }"
      @update:value="emit('update:breakpoint', $event as BreakpointId)"
    />
    <NInputNumber
      class="builder-topbar__zoom"
      :value="zoom"
      :min="50"
      :max="150"
      :step="10"
      :input-props="{ id: 'builder-canvas-zoom', 'aria-label': builderT('builder.preview.zoom') }"
      @update:value="updateZoom"
    />
    </template>
    <NButton :type="previewing ? 'primary' : 'default'" :aria-pressed="previewing" @click="emit('update:previewing', !previewing)">
      {{ builderT(previewing ? 'builder.preview.exit' : 'builder.preview.enter') }}
    </NButton>
    <NButton v-if="!previewing" type="primary" data-open-versions @click="emit('version', $event.currentTarget as HTMLElement)">{{ builderT('studio.exportSite') }}</NButton>
    <template v-if="!compact && !previewing">
    <NButton :disabled="readOnly" @click="emit('template', $event.currentTarget as HTMLElement)">{{ builderT('builder.template.saveAs') }}</NButton>
    <NButton
      v-if="saveStatus === 'error'"
      type="warning"
      :disabled="readOnly"
      @click="emit('retry')"
    >
      {{ builderT('builder.retry') }}
    </NButton>
    <NButton v-else secondary :loading="saveStatus === 'saving' || saveStatus === 'retrying'" :disabled="readOnly" @click="emit('save')">
      {{ builderT('builder.save.action') }}
    </NButton>
    </template>
    <NButton v-if="saveStatus === 'error' || saveStatus === 'conflict'" @click="emit('recovery', $event.currentTarget as HTMLElement)">{{ builderT('builder.recovery.copy') }}</NButton>
  </header>
</template>
