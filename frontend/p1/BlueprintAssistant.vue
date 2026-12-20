<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { NAlert, NButton, NCheckbox, NInput } from 'naive-ui'
import { IconCheck } from '@arco-design/web-vue/es/icon'
import { blueprintLimits, blueprintRequest, blueprintSchema, draftBlueprint, readBlueprint, type Blueprint } from './blueprintProposal'
import { blueprintChoices, blueprintLabels, mergeBlueprint, type BlueprintChoice } from './blueprintChoices'
import CreationSource from './designer/CreationSource.vue'

const props = defineProps<{ plan: Blueprint }>()
const emit = defineEmits<{ adopt: [Blueprint]; close: [] }>()
const instruction = ref(props.plan.goal)
const pending = ref(false)
const error = ref('')
const choices = shallowRef<BlueprintChoice[]>()
const selected = ref(new Set<number>())
const request = computed(() => {
  if (!instruction.value.trim()) return { prompt: '' }
  try {
    return { prompt: blueprintRequest(instruction.value) }
  } catch (e) {
    return { prompt: '', reason: e instanceof Error ? e.message : '请检查需求描述' }
  }
})
const draft = computed(() => {
  const items = choices.value?.filter((_, i) => selected.value.has(i))
  return items?.length ? mergeBlueprint(props.plan, items) : null
})
const limit = computed(() => {
  if (!draft.value) return ''
  for (const field of ['pages', 'roles', 'data'] as const) {
    if (draft.value[field].length > Math.max(props.plan[field].length, blueprintLimits[field]))
      return blueprintLabels[field] + '合并后超过 ' + blueprintLimits[field] + ' 项，请减少所选项。'
  }
  return ''
})
function reset() {
  error.value = ''
  choices.value = undefined
  selected.value.clear()
}
function review(raw: string) {
  reset()
  try {
    choices.value = blueprintChoices(props.plan, readBlueprint(raw))
    choices.value.forEach((choice, i) => {
      if (!choice.previous) selected.value.add(i)
    })
  } catch (e) {
    error.value = e instanceof Error ? e.message : '无法读取蓝图提案'
  }
}
</script>
<template>
  <div class="blueprint-assist">
    <label class="field">需求描述
      <NInput v-model:value="instruction" type="textarea" :disabled="pending" :maxlength="600" show-count
        :input-props="{ 'aria-label': '需求描述' }" :autosize="{ minRows: 3, maxRows: 7 }"
        placeholder="例如：顾客在线选择到店时间，店员确认预约，取消后释放名额。" />
    </label>
    <NAlert v-if="request.reason" role="alert" type="warning" :show-icon="false">{{ request.reason }}</NAlert>
    <CreationSource task-type="blueprint" :request="request.prompt" :ready="!!request.prompt" :constraint="blueprintSchema"
      :offline="() => draftBlueprint(instruction.trim())" :offline-disabled="!request.prompt"
      @busy="pending = $event" @reset="reset" @result="review" />
    <NAlert v-if="error || limit" type="warning" role="alert" :show-icon="false">{{ error || limit }}</NAlert>
    <section v-if="choices?.length" class="blueprint-review-list" aria-label="蓝图建议">
      <div class="blueprint-summary">
        <strong role="status">已选 {{ selected.size }} / {{ choices.length }} 项</strong>
        <span class="muted">仅修改草稿</span>
      </div>
      <template v-for="(choice, i) in choices" :key="i">
        <strong v-if="choice.field !== choices[i-1]?.field" class="blueprint-kind">{{ blueprintLabels[choice.field] }}</strong>
        <p v-if="choice.previous" class="blueprint-before">原文：{{ choice.previous }}</p>
        <NCheckbox class="blueprint-choice" :checked="selected.has(i)"
          @update:checked="$event ? selected.add(i) : selected.delete(i)">
          <span class="blueprint-value">{{ choice.previous ? '替换为：' : '新增：' }}{{ choice.value }}</span>
        </NCheckbox>
      </template>
    </section>
    <span v-else-if="choices" role="status" class="muted">当前蓝图已包含全部建议。</span>
    <div class="blueprint-footer">
      <NButton @click="emit('close')">取消</NButton>
      <NButton type="primary" :disabled="pending || !draft || !!limit" @click="draft && !limit && emit('adopt', draft)">
        <template #icon><IconCheck /></template>采用所选{{ selected.size ? ' · ' + selected.size : '' }}
      </NButton>
    </div>
  </div>
</template>
<style scoped>
.blueprint-assist,
.blueprint-review-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}
.blueprint-review-list {
  gap: 8px;
}
.blueprint-kind {
  border-top: 1px solid var(--line);
  margin-top: 6px;
  padding-top: 12px;
}
.blueprint-choice {
  min-width: 0;
  padding-block: 3px;
}
.blueprint-value,
.blueprint-before {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.blueprint-before {
  margin: 0;
  color: var(--muted);
  font-size: 13px;
}
.blueprint-summary,
.blueprint-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.blueprint-footer {
  padding-top: 16px;
  border-top: 1px solid var(--line);
  justify-content: end;
}
</style>
