<script setup lang="ts">
import { computed, inject, ref, shallowRef, useId } from 'vue'
import { NButton, NModal, NRadio, NRadioButton, NRadioGroup, NSelect } from 'naive-ui'
import { mergeMedia, useAssets } from './assets'
import { replaceField } from './inspector'
import { instanceOwner, stateChanges } from './instanceState'
import { resolveInstance } from './instances'
import { systemEditorKey } from './systemEditor'
import { variantMasks } from './variant'
import type { DesignDoc, DesignNode, NodePatch } from './model'
import type { ButtonMode } from './buttonStates'
import ComponentProperties from './ComponentProperties.vue'
import LibraryPreview from './LibraryPreview.vue'

const props = defineProps<{ doc: DesignDoc; source: DesignNode; node: DesignNode; locked: boolean }>()
const emit = defineEmits<{ close: [] }>()
const editor = inject(systemEditorKey, null)
const id = useId()
const open = ref(true)
const builtin = useAssets()
const assets = computed(() => mergeMedia(builtin.value, props.doc.media))
const owner = computed(() => instanceOwner(props.doc, props.node.id))
const draft = shallowRef(props.node)
const comparison = ref('draft')
const sample = computed(() => resolveInstance(comparison.value === 'draft' ? draft.value : props.node, props.source))
const patch = computed(() => stateChanges(props.node, draft.value))
const changed = computed(() => !!Object.keys(patch.value).length)
const readOnly = computed(() => !editor || editor.locked.value || props.locked || !!props.node.locked)
const masks = computed(() => {
  const item = props.source.variants?.find((v) => v.id === draft.value.variantId)
  return item ? variantMasks(draft.value, item.style) : []
})
const modes = [
  { value: '', label: '跟随源组件' },
  { value: 'normal', label: '普通' },
  { value: 'toggle', label: '点按切换' },
  { value: 'selected', label: '初始选中' },
  { value: 'disabled', label: '禁用' },
] satisfies { value: ButtonMode | ''; label: string }[]

function stage(changes: NodePatch) {
  if (readOnly.value) return
  draft.value = { ...draft.value, ...changes }
  comparison.value = 'draft'
}
function changeMode(mode: ButtonMode | '') {
  stage({ style: replaceField(draft.value.style, 'buttonMode', mode || undefined) })
}
function apply() {
  if (!editor || readOnly.value || !open.value || !changed.value) return
  if (editor.execute({ type: 'patch', id: props.node.id, patch: patch.value })) open.value = false
}
</script>

<template>
  <NModal
    v-model:show="open" preset="card" size="small" title="组合状态" aria-label="组合状态"
    class="state-dialog" style="width: min(780px, 94%)" :closable="false"
    @after-leave="emit('close')" @keydown.delete.stop
  >
    <div class="state-body">
      <div class="state-preview">
        <NRadioGroup v-model:value="comparison" size="small" aria-label="预览版本" :name="id + '-version'">
          <NRadioButton value="original">当前实例</NRadioButton>
          <NRadioButton value="draft">组合预览</NRadioButton>
        </NRadioGroup>
        <LibraryPreview :doc="doc" :node="sample" :assets="assets" />
        <span v-if="owner" class="state-note">{{ owner }}</span>
      </div>
      <div class="state-controls">
        <template v-if="source.variants?.length">
          <strong>外观变体</strong>
          <NRadioGroup
            class="state-options" role="radiogroup" aria-label="组合外观" :name="id + '-variant'"
            :disabled="readOnly" :value="draft.variantId ?? ''" @update:value="stage({ variantId: $event })"
          >
            <NRadio value="">跟随源组件</NRadio>
            <NRadio v-for="item in source.variants" :key="item.id" :value="item.id">
              <span v-if="item.style.background || item.style.color" class="state-color"
                :style="{ backgroundColor: item.style.background ?? item.style.color }" aria-hidden="true" />
              {{ item.name === '跟随源组件' ? '变体：' + item.name : item.name }}
            </NRadio>
          </NRadioGroup>
          <span v-if="masks.length" class="state-note" role="status">实例优先于变体：{{ masks.join('、') }}</span>
        </template>
        <template v-if="source.kind === 'button'">
          <strong>通用按钮模式</strong>
          <NSelect
            aria-label="组合按钮模式" :value="draft.style.buttonMode ?? ''" :options="modes"
            :menu-props="{ role: 'listbox', 'aria-label': '组合按钮模式' }"
            :node-props="option => ({ role: 'option', 'aria-selected': option.value === (draft.style.buttonMode ?? '') })"
            :disabled="readOnly" size="small" @update:value="changeMode"
          />
          <span v-if="draft.tablet?.buttonMode || draft.mobile?.buttonMode" class="state-note">
            {{ [draft.tablet?.buttonMode && '平板', draft.mobile?.buttonMode && '手机'].filter(Boolean).join('、') }}沿用本地模式
          </span>
        </template>
        <ComponentProperties :source="source" :node="draft" :instances="[]" :locked="readOnly" :stage="stage" />
      </div>
    </div>
    <template #footer>
      <div class="state-actions">
        <NButton @click="open = false">{{ readOnly ? '关闭' : '取消' }}</NButton>
        <NButton type="primary" :disabled="readOnly || !changed" @click="apply">应用组合</NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.state-body {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
  gap: 16px;
  max-height: max(150px, calc(100dvh - 168px));
  overflow: auto;
  padding: 4px;
  font-size: 13px;
  color: var(--body);
}
.state-preview,
.state-controls,
.state-options {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: 10px;
  overflow-wrap: anywhere;
}
.state-preview {
  align-self: start;
  position: sticky;
  top: 0;
}
.state-color {
  display: inline-block;
  vertical-align: middle;
  width: 14px;
  height: 14px;
  border: 1px solid var(--line);
  border-radius: 3px;
}
.state-note {
  color: var(--muted);
}
.state-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
@media (max-width: 680px) {
  .state-body {
    grid-template-columns: minmax(0, 1fr);
  }
  .state-preview {
    position: static;
  }
}
</style>
