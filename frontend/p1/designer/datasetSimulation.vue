<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NEmpty, NSpin } from 'naive-ui'
import SegmentedControl from '../ui/SegmentedControl.vue'
import WidgetBlock from './WidgetBlock.vue'
import type { WidgetConfig } from './model'

const props = defineProps<{ config: WidgetConfig; sample?: WidgetConfig['items'] }>()
const states = [
  { value: 'normal', label: '正常' },
  { value: 'loading', label: '加载' },
  { value: 'empty', label: '空态' },
  { value: 'failure', label: '失败' },
] as const
const state = ref<typeof states[number]['value']>('normal')
watch(() => props.sample, rows => {
  state.value = rows?.length === 0 ? 'empty' : 'normal'
}, { immediate: true })

// 无论外层提供何种访客上下文，模拟组件永远拿不到公开接口标识。
const simulated = computed<WidgetConfig>(() => {
  const { feed, ...fields } = props.config.dataset!
  return {
    kind: props.config.kind,
    items: state.value === 'normal' && props.sample?.length ? props.sample : props.config.items,
    dataset: fields,
  }
})
</script>

<template>
  <section class="dataset-simulation" aria-label="访客端模拟">
    <strong>访客端模拟 · {{ config.kind === 'chart' ? '条形图' : '表格' }}</strong>
    <SegmentedControl v-model="state" :options="states" label="模拟状态" />
    <small class="simulation-note">仅本地模拟，不请求接口。{{ config.dataset?.feed ? '实际响应以部署站点为准。' : '未绑定接口，交付后仅显示快照。' }}</small>
    <div class="simulation-status" role="status">
      <template v-if="state === 'loading'"><NSpin size="small" /> 正在加载公开数据…</template>
      <NEmpty v-else-if="state === 'empty'" description="暂无数据" />
      <span v-else-if="state === 'failure'">更新失败，显示发布快照 · {{ config.items.length }} 行</span>
      <span v-else>{{ sample?.length ? '响应样例' : '快照预览' }} · {{ simulated.items.length }} 行</span>
    </div>
    <div v-if="state === 'normal' || state === 'failure'" class="simulation-surface">
      <WidgetBlock :config="simulated" :assets="{}" preview />
    </div>
  </section>
</template>

<style scoped>
.dataset-simulation {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
.simulation-note {
  color: var(--muted);
}
/* 访客组件内置浅色控件，隔离工作台深色主题，避免透明按钮与底色同色。 */
.simulation-surface {
  color-scheme: light;
  background: #fff;
  color: #17191f;
  border-radius: 6px;
  padding: 10px;
}
.simulation-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 10px;
  background: color-mix(in srgb, var(--primary) 6%, transparent);
  border-radius: 6px;
  font-size: 13px;
}
</style>
