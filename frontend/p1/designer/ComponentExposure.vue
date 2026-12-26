<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NCheckbox, NCheckboxGroup, NSelect, NText } from 'naive-ui'
import type { ComponentProp, DesignNode } from './model'
import { exposurePlan, exposureSources } from './componentExposure'

const props = defineProps<{ source: DesignNode; locked: boolean; apply: (fields: ComponentProp[]) => boolean }>()
const sources = computed(() => exposureSources(props.source))
const chosen = ref('')
const active = computed(() => sources.value.find(item => item.value === chosen.value) ?? sources.value[0])
const selected = ref<string[]>([])
const failure = ref('')
const plan = computed(() => exposurePlan(props.source, active.value?.value, selected.value))
watch([() => props.source, chosen, () => props.locked], () => { selected.value = [] })
watch(selected, () => { failure.value = '' })

function apply() {
  if (props.locked) return
  let fields: ComponentProp[] | undefined
  try {
    fields = plan.value.build()
  } catch {
    failure.value = '无法生成属性标识，请在安全连接中重试。'
    return
  }
  if (fields && props.apply(fields)) selected.value = []
  else failure.value = '未能应用属性，请检查源组件状态。'
}
</script>

<template>
  <details v-if="active" class="exposure">
    <summary class="exposure-title">暴露与同步内层属性</summary>
    <div class="exposure-body">
      <NSelect v-if="sources.length > 1" size="small" filterable :options="sources" :value="active.value"
        :input-props="{ 'aria-label': '选择内层源' }" @update:value="chosen = $event" />
      <strong v-else>{{ active.label }}</strong>
      <NCheckboxGroup v-model:value="selected" class="exposure-body" :disabled="locked">
        <NCheckbox v-for="{ field, previous } in plan.rows" :key="field.id" :value="field.id"
          :disabled="locked || previous?.name === field.name">
          {{ field.kind === 'visible' ? '显隐' : '文本' }} ·
          {{ !previous ? '新增' : previous.name === field.name ? '已同步' : previous.name + ' →' }} {{ field.name }}
        </NCheckbox>
      </NCheckboxGroup>
      <NText v-if="plan.error || failure" role="alert" type="error">{{ plan.error || failure }}</NText>
      <NButton size="small" secondary type="primary" :disabled="locked || !!plan.error || !plan.changes.length"
        @click="apply">应用内层属性（{{ plan.changes.length }}）</NButton>
    </div>
  </details>
</template>

<style scoped>
.exposure { overflow-wrap: anywhere; }
.exposure-title { color: var(--accent); cursor: pointer; }
.exposure-title:focus-visible { outline: 2px solid var(--accent); }
.exposure-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  padding-block: 4px;
}
</style>
