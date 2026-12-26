<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { NButton, NCheckbox, NCheckboxGroup, NSelect, NText } from 'naive-ui'
import { componentSync } from './componentSync'
import type { DesignNode, DesignPage } from './model'
import { componentTitle } from './reusableCatalog'
import { systemEditorKey } from './systemEditor'

const props = defineProps<{
  source: DesignNode
  node: DesignNode
  instances: { node: DesignNode; page: DesignPage }[]
  locked: boolean
}>()
const editor = inject(systemEditorKey, null)
const donor = ref<string | null>(null)
const selected = ref<string[]>([])
const failure = ref('')
const choices = computed(() => {
  const page = props.instances.find(item => item.node.id === props.node.id)?.page
  return props.instances.filter(item => item.page === page && item.node.id !== props.node.id)
    .map(({ node }, index) => ({ node, value: node.id, label: (index + 1) + ' · ' + componentTitle(node) }))
})
const plan = computed(() => {
  const origin = choices.value.find(item => item.value === donor.value)
  return origin && componentSync(props.source, origin.node, props.node)
})
watch([() => props.instances, () => props.locked, () => props.node, () => props.source], () => {
  donor.value = null
})
watch(donor, () => { selected.value = []; failure.value = '' })

function sync() {
  const patch = plan.value?.patch(selected.value)
  if (!patch || !editor || editor.locked.value || props.locked) return
  if (editor.execute({ type: 'patch', id: props.node.id, patch })) donor.value = null
  else failure.value = '同步失败，请检查实例和所在区块的锁定状态。'
}
</script>

<template>
  <details v-if="editor && choices.length" class="sync">
    <summary class="sync-title">从同页实例同步属性</summary>
    <div class="sync-body">
      <NSelect v-model:value="donor" size="small" filterable clearable :options="choices"
        placeholder="选择同源实例" :input-props="{ 'aria-label': '搜索同步来源实例' }" />
      <template v-if="plan">
        <small v-if="!plan.rows.length" role="status">属性一致</small>
        <NCheckboxGroup v-else v-model:value="selected" class="sync-body" :disabled="locked">
          <NCheckbox v-for="row in plan.rows" :key="row.field.id" :value="row.field.id">
            <strong>{{ row.field.name }}</strong>
            <span class="sync-diff">{{ row.before }} → {{ row.after }}</span>
          </NCheckbox>
        </NCheckboxGroup>
        <NText v-if="failure" type="error" role="alert">{{ failure }}</NText>
        <NButton v-if="plan.rows.length" size="small" type="primary" secondary :disabled="locked || !selected.length"
          @click="sync">同步至当前实例（{{ selected.length }}）</NButton>
      </template>
    </div>
  </details>
</template>

<style scoped>
.sync-title { color: var(--accent); cursor: pointer; }
.sync-title:focus-visible { outline: 2px solid var(--accent); }
.sync-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  padding-block: 4px;
  overflow-wrap: anywhere;
}
.sync-diff {
  display: block;
  white-space: pre-wrap;
  color: var(--muted);
}
</style>
