<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { NButton, NCheckbox } from 'naive-ui'
import { IconBranch, IconDown, IconPlayArrow, IconRefresh } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import type { flowSections } from './flowDiagnostics'
import { trialFlow } from './flowTrial'
import type { FlowStep, Variable } from './model'

const props = defineProps<{
  rows: (FlowStep & { key: number })[]
  selected?: number
  actions: Record<FlowStep['action'], string>
  sections: ReturnType<typeof flowSections>
  destinations: { value: string; label: string }[]
  variables?: Variable[]
  locked: boolean
  incomplete: number
}>()
defineEmits<{ edit: [index: number, condition: boolean] }>()
const id = useId()
const count = ref(0)
const initial = ref(new Map<string, boolean>())
const trial = computed(() => trialFlow(props.rows, props.sections, count.value, initial.value, props.variables))
const blocked = computed(() => props.locked || props.incomplete >= 0 || trial.value.done)
const statuses = {
  executed: '已执行', navigate: '已执行', unchanged: '已执行',
  invalid: '跳过', unmatched: '跳过', invisible: '跳过', unreachable: '未到达',
}
watch(() => props.rows, () => { count.value = 0 }, { deep: true })
function label(target: string) {
  return props.sections.get(target)?.label || '待选容器'
}
function target(step: FlowStep) {
  if (step.action === 'notice') return step.target || '待填提示'
  if (step.action === 'navigate') return props.destinations.find(item => item.value === step.target)?.label || '待选页面'
  return label(step.target)
}
async function play(all: boolean) {
  if (blocked.value) return
  count.value = all ? props.rows.length : count.value + 1
  await nextTick()
  document.getElementById(id + '-node-' + (trial.value.cursor - 1))?.scrollIntoView({ block: 'nearest' })
}
function focus(index: number) {
  document.getElementById(id + '-edit-' + index)?.focus()
}
defineExpose({ focus })
</script>

<template>
  <section class="graph" aria-label="交互流程图">
    <div class="graph-controls">
      <strong>流程图</strong>
      <NButton size="small" secondary type="primary" :disabled="blocked" @click="play(true)">
        <template #icon><IconPlayArrow /></template>全部试演
      </NButton>
      <NButton size="small" :disabled="blocked" @click="play(false)">单步</NButton>
      <Tool label="重置试演" :disabled="!count && !initial.size" @click="count = 0; initial.clear()">
        <IconRefresh />
      </Tool>
    </div>
    <div class="graph-state" role="status">
      <template v-if="trial.cursor">
        {{ trial.done ? '试演结束' : '试演中' }} · 第 {{ trial.cursor }} 步 ·
        {{ statuses[trial.frames[trial.cursor - 1].result] }}：{{ trial.frames[trial.cursor - 1].detail }}
      </template>
      <template v-else-if="incomplete >= 0">待补全第 {{ incomplete + 1 }} 步</template>
      <template v-else>就绪 · 本地模拟</template>
    </div>
    <div class="graph-scroll">
      <details v-if="trial.before.length" class="graph-vars" open>
        <summary class="graph-summary">容器开关 · 初始 → 当前</summary>
        <div v-for="(item, i) in trial.before" :key="item.id" class="graph-var">
          <NCheckbox
            size="small"
            :checked="item.expanded"
            :aria-label="'试演初始展开 ' + label(item.id)"
            :disabled="locked"
            @update:checked="initial.set(item.id, $event); count = 0"
          >{{ label(item.id) }}</NCheckbox>
          <span :class="{ 'graph-change': item.state !== trial.after[i].state }">
            {{ item.state }} → {{ trial.after[i].state }}
          </span>
        </div>
      </details>
      <ol class="graph-chain">
        <li v-for="(row, i) in rows" :id="id + '-node-' + i" :key="row.key" class="graph-step"
          :class="{ 'graph-current': trial.cursor === i + 1 }">
          <IconDown v-if="i" class="graph-arrow" aria-hidden="true" />
          <NButton v-if="row.condition" class="graph-guard" block secondary size="small"
            :aria-label="'编辑第 ' + (i + 1) + ' 步条件'" :disabled="locked"
            @click="$emit('edit', i, true)">
            <template #icon><IconBranch /></template>
            <span class="graph-label">
              若 {{ label(row.condition.sectionId) }} {{ row.condition.state === 'visible' ? '可见' : '隐藏' }}
              <template v-if="trial.frames[i]?.guard"> · 实际{{ trial.frames[i].guard }}</template>
            </span>
          </NButton>
          <div :class="{ 'graph-branch': row.condition }">
            <div class="graph-main">
              <span v-if="row.condition" class="graph-path">是 ↓</span>
              <NButton :id="id + '-edit-' + i" block class="graph-action" :disabled="locked"
                :type="selected === row.key ? 'primary' : 'default'" :ghost="selected === row.key"
                :aria-label="'编辑第 ' + (i + 1) + ' 步动作'" :aria-pressed="selected === row.key"
                @click="$emit('edit', i, false)">
                <span class="graph-caption">
                  <strong>{{ i + 1 }} · {{ actions[row.action] }}</strong>
                  <span class="graph-label">{{ target(row) }}</span>
                </span>
              </NButton>
            </div>
            <span v-if="row.condition" class="graph-bypass">否<br>跳过</span>
          </div>
          <div v-if="trial.frames[i]" class="graph-result" :class="{ 'graph-skip': statuses[trial.frames[i].result] !== '已执行' }">
            {{ statuses[trial.frames[i].result] }} · {{ trial.frames[i].detail }}
          </div>
        </li>
      </ol>
    </div>
  </section>
</template>

<style scoped>
.graph {
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: var(--wash);
  border-radius: 8px;
  padding: 10px;
  font-size: 12px;
  color: var(--ink);
  overflow-wrap: anywhere;
}
.graph-controls, .graph-var {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px;
}
.graph-state {
  padding: 6px 0;
  color: var(--muted);
  max-height: 72px;
  overflow: auto;
}
.graph-scroll {
  overflow: auto;
  padding: 3px;
}
.graph-summary { cursor: pointer; }
.graph-vars {
  border-block: 1px solid var(--line);
  padding: 6px 0;
  margin-bottom: 12px;
}
.graph-var { margin-top: 4px; }
.graph-change, .graph-result {
  color: var(--accent);
  font-weight: 600;
}
.graph-chain {
  margin: 0;
  padding: 0;
  list-style: none;
}
.graph-step, .graph-main {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  justify-items: center;
}
.graph-arrow { color: var(--muted); height: 22px; width: 16px; }
.graph-step .graph-action, .graph-step .graph-guard {
  height: auto;
  min-height: 34px;
  padding: 7px;
  white-space: normal;
  line-height: 1.5;
}
.graph-step .graph-action { background: var(--surface); }
.graph-label { overflow-wrap: anywhere; font-size: 12px; }
.graph-caption { display: grid; gap: 2px; }
.graph-main, .graph-branch { width: 100%; min-width: 0; }
.graph-step > .graph-main { width: calc(100% - 44px); }
.graph-branch {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 44px;
}
.graph-path, .graph-bypass { color: var(--muted); }
.graph-bypass {
  text-align: center;
  place-self: stretch;
  margin-right: 4px;
  padding-top: 10px;
  border-right: 1px dashed var(--muted);
  border-bottom: 1px dashed var(--muted);
  border-bottom-right-radius: 8px;
}
.graph-result { padding-top: 4px; }
.graph-current .graph-result { text-decoration: underline; text-underline-offset: 3px; }
.graph-skip { color: var(--flow-caution); }
</style>
