<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { NButton, NCheckbox, NModal, NRadio, NRadioGroup } from 'naive-ui'
import InstanceOverridesPreview from './InstanceOverridesPreview.vue'
import { instanceOwner } from './instanceState'
import { planInstanceReset } from './instanceStateReset'
import type { DesignDoc, DesignNode, NodePatch } from './model'
import { variantInheritance } from './variant'

const props = defineProps<{ doc: DesignDoc; node: DesignNode; source: DesignNode; locked: boolean }>()
const emit = defineEmits<{ close: []; apply: [patch: NodePatch] }>()
const id = useId()
const open = ref(true)
const target = ref(props.node.variantId ?? '')
const checked = ref<string[]>([])
const owner = computed(() => instanceOwner(props.doc, props.node.id))
const selected = computed(() => props.source.variants?.find(item => item.id === target.value))
const inheritance = computed(() => variantInheritance(props.node, selected.value?.style))
const rows = computed(() => inheritance.value.rows)
const review = computed(() => {
  const { node, source } = props
  if (props.locked || node.locked || node.kind !== 'instance' || !source.reusable || node.sourceId !== source.id ||
      (target.value && !selected.value)) return
  const patch: NodePatch = {}
  if (target.value !== (node.variantId ?? '')) patch.variantId = target.value
  if (!checked.value.length) return { patch, restored: new Map<string, string>() }
  const allowed = new Set(rows.value.map(row => row.key))
  if (checked.value.some(key => !allowed.has(key))) return
  // 先切换再计算回退值，通用与断点一起还原时也以最终继承链为准。
  const reset = planInstanceReset(props.doc, source, { ...node, ...patch }, checked.value)
  if (!reset) return
  return {
    patch: { ...patch, ...reset.patch },
    restored: new Map(reset.rows.map(row => [row.key, row.restored])),
  }
})
const canApply = computed(() => !!review.value && !!Object.keys(review.value.patch).length)
watch(target, () => { checked.value = [] }, { flush: 'sync' })
watch([() => props.doc, () => props.node, () => props.source, () => props.locked], () => { open.value = false })
function toggle(key: string, enabled: boolean) {
  checked.value = enabled ? [...checked.value, key] : checked.value.filter(item => item !== key)
}
function apply() {
  if (!open.value || !canApply.value || !review.value) return
  open.value = false
  emit('apply', review.value.patch)
}
</script>

<template>
  <NModal v-model:show="open" preset="card" size="small" title="预览切换" aria-label="预览切换"
    style="width: min(560px, 94%)" :closable="false" @after-leave="emit('close')" @keydown.delete.stop>
    <div class="switch-content">
      <div v-if="owner" class="switch-owner">{{ owner }}</div>
      <NRadioGroup v-model:value="target" class="switch-options" :name="id" role="radiogroup"
        aria-label="目标变体" :disabled="locked">
        <NRadio value="">跟随源组件</NRadio>
        <NRadio v-for="item in source.variants" :key="item.id" :value="item.id">
          {{ item.name === '跟随源组件' ? '变体：' + item.name : item.name }}
        </NRadio>
      </NRadioGroup>
      <template v-if="review">
        <InstanceOverridesPreview :doc="doc" :node="node" :source="source" :patch="review.patch" switching />
        <strong role="status">{{ checked.length ? '还原 ' + checked.length + ' 项，其余覆盖保留' : '保留全部局部覆盖' }}</strong>
        <span v-if="inheritance.tokens.length" class="switch-note">保留令牌绑定：{{ inheritance.tokens.join('、') }}</span>
        <NCheckbox v-if="rows.length" :checked="checked.length === rows.length"
          :indeterminate="!!checked.length && checked.length < rows.length"
          @update:checked="checked = $event ? rows.map(row => row.key) : []">
          还原全部冲突外观（{{ rows.length }}）
        </NCheckbox>
        <div v-for="row in rows" :key="row.key" class="switch-row">
          <NCheckbox :checked="checked.includes(row.key)" @update:checked="toggle(row.key, $event)">
            还原{{ row.label }}
          </NCheckbox>
          <span class="switch-note">{{ row.value }}<template v-if="review.restored.has(row.key)">
            → {{ review.restored.get(row.key) }}
          </template></span>
        </div>
      </template>
      <span v-else role="status">当前选择不可用</span>
    </div>
    <template #footer>
      <div class="switch-actions">
        <NButton @click="open = false">取消</NButton>
        <NButton type="primary" :disabled="!canApply" @click="apply">应用切换</NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.switch-content {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  max-height: max(140px, calc(100dvh - 168px));
  overflow: auto;
  overflow-wrap: anywhere;
  font-size: 13px;
  padding: 4px;
}
.switch-options, .switch-actions, .switch-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.switch-actions {
  justify-content: flex-end;
}
.switch-row {
  border-top: 1px solid var(--line);
  padding-top: 8px;
  justify-content: space-between;
}
.switch-note {
  color: var(--muted);
}
.switch-owner {
  color: var(--accent);
}
</style>
