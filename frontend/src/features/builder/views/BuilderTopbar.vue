<script setup lang="ts">
import { computed } from 'vue'
import { NButton, NButtonGroup, NInputNumber, NSelect } from 'naive-ui'

import { i18n } from '../../../i18n'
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
const breakpointOptions = [
  { label: '手机', value: 'mobile' },
  { label: '平板', value: 'tablet' },
  { label: '桌面', value: 'desktop' },
]

function updateZoom(value: number | null): void {
  if (value === null) return
  emit('update:zoom', Math.min(150, Math.max(50, value)))
}
</script>

<template>
  <header class="builder-topbar" aria-label="搭建器工具栏">
    <NButton secondary aria-label="返回模板库" @click="emit('back')">返回模板</NButton>
    <strong class="builder-topbar__title" :title="pageTitle">{{ pageTitle }}</strong>
    <span class="builder-topbar__status" role="status" aria-live="polite" :data-save-status="saveStatus">
      {{ statusLabels[saveStatus] }}
    </span>
    <template v-if="!compact && !previewing">
    <NButtonGroup>
      <NButton :disabled="readOnly || !canUndo" aria-label="撤销" @click="emit('undo')">撤销</NButton>
      <NButton :disabled="readOnly || !canRedo" aria-label="重做" @click="emit('redo')">重做</NButton>
    </NButtonGroup>
    </template>
    <template v-if="!compact || previewing">
    <NSelect
      class="builder-topbar__breakpoint"
      :value="breakpoint"
      :options="breakpointOptions"
      filterable
      :input-props="{ id: 'builder-preview-breakpoint', 'aria-label': '预览断点' }"
      @update:value="emit('update:breakpoint', $event as BreakpointId)"
    />
    <NInputNumber
      class="builder-topbar__zoom"
      :value="zoom"
      :min="50"
      :max="150"
      :step="10"
      :input-props="{ id: 'builder-canvas-zoom', 'aria-label': '画布缩放百分比' }"
      @update:value="updateZoom"
    />
    <NButton :type="previewing ? 'primary' : 'default'" :aria-pressed="previewing" @click="emit('update:previewing', !previewing)">
      {{ previewing ? '退出预览' : '预览' }}
    </NButton>
    </template>
    <template v-if="!compact && !previewing">
    <NButton @click="emit('version', $event.currentTarget as HTMLElement)">版本</NButton>
    <NButton :disabled="readOnly" @click="emit('template', $event.currentTarget as HTMLElement)">保存为模板</NButton>
    <span id="builder-generation-help" class="builder-visually-hidden">生成功能尚未接入当前编辑器。</span>
    <NButton disabled title="暂不可用" aria-describedby="builder-generation-help">生成 暂不可用</NButton>
    <NButton
      v-if="saveStatus === 'error'"
      type="warning"
      :disabled="readOnly"
      @click="emit('retry')"
    >
      重试
    </NButton>
    <NButton v-else type="primary" :loading="saveStatus === 'saving' || saveStatus === 'retrying'" :disabled="readOnly" @click="emit('save')">
      保存
    </NButton>
    </template>
    <NButton v-if="saveStatus === 'error' || saveStatus === 'conflict'" @click="emit('recovery', $event.currentTarget as HTMLElement)">恢复副本</NButton>
  </header>
</template>
