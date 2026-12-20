<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NAlert, NButton, NCheckbox, NEmpty, NSelect } from 'naive-ui'
import { accountMode, uploadBudget } from '../repository'
import type { Project } from '../studio'
import type { ComponentFile } from './componentFile'
import { componentDifferences, planComponentUpdate } from './componentUpdate'
import { componentImpact } from './componentImpact'
import { reusableCatalog, componentTitle } from './reusableCatalog'
import type { Command, DesignDoc, DesignPage } from './model'
import LibraryPreview from './LibraryPreview.vue'

const props = defineProps<{
  file: ComponentFile
  doc: DesignDoc
  page: DesignPage
  project: Project
  assets: Record<string, string>
  locked: boolean
}>()
const emit = defineEmits<{ apply: [command: Command] }>()
const target = ref<string | null>(null)
const keys = ref<string[]>([])
const options = computed(() => Array.from(reusableCatalog(props.doc).sources.values())
  .filter(({ page, node }) => page.id === props.page.id && node.kind === props.file.root.kind)
  .map(({ node }, i) => ({ label: (i + 1) + ' · ' + componentTitle(node), value: node.id })))
const current = computed(() => options.value.find((entry) => entry.value === target.value)?.value)
const rows = computed(() => current.value ? componentDifferences(props.doc, props.page.id, current.value, props.file) : [])
const impact = computed(() => current.value && componentImpact(props.doc, current.value))
watch([current, () => props.doc, () => props.file, () => props.locked], () => { keys.value = [] }, { flush: 'sync' })
const review = computed(() => {
  if (!current.value || props.locked || !keys.value.length) return
  try {
    const plan = planComponentUpdate(props.doc, props.page.id, current.value, props.file, keys.value)
    if (accountMode && !uploadBudget({ ...props.project, design: plan.next, pages: plan.next.pages.map((p) => p.name) }))
      return { error: '更新后项目保存空间不足' }
    return { plan }
  } catch (e) {
    return { error: e instanceof Error ? e.message : '无法应用所选差异' }
  }
})
function toggle(key: string, checked: boolean) {
  keys.value = checked ? [...keys.value, key] : keys.value.filter((item) => item !== key)
}
</script>

<template>
  <section class="component-update" aria-label="选择性更新">
    <NEmpty v-if="!options.length" description="当前页暂无同类型源组件" />
    <template v-else>
      <NSelect v-model:value="target" filterable :options="options" placeholder="选择当前页源组件"
        aria-label="更新目标组件" :input-props="{ 'aria-label': '搜索更新目标' }" />
      <div class="update-caption">仅比较根文案、同名属性默认值和变体。未选项、实例覆盖和本地结构保持不变。</div>
      <div v-if="impact" role="status" class="update-caption">
        目标引用范围：{{ impact.pages }} 页 · {{ impact.direct }} 直接 / {{ impact.rows.length - impact.direct }} 间接
      </div>
      <NEmpty v-if="current && !rows.length" description="没有可匹配的差异" />
      <div v-for="row in rows" :key="row.key" class="update-difference">
        <NCheckbox :checked="keys.includes(row.key)" :disabled="locked || !!row.reason"
          @update:checked="toggle(row.key, $event)">{{ row.name }}</NCheckbox>
        <div class="update-caption">当前：{{ row.before || '空' }}</div>
        <div>来源：{{ row.after || '空' }}</div>
        <div v-if="row.reason" class="update-caption">{{ row.reason }}</div>
      </div>
      <NAlert v-if="review?.error" role="alert" type="warning">{{ review.error }}</NAlert>
      <template v-if="review?.plan">
        <strong>更新后 · {{ review.plan.updated.name || '源组件' }}</strong>
        <LibraryPreview :doc="review.plan.next" :node="review.plan.updated" :assets="assets" />
      </template>
      <NButton block type="primary" :disabled="locked || !review?.plan"
        @click="!locked && review?.plan && emit('apply', review.plan.command)">应用所选更新（{{ keys.length }}）</NButton>
    </template>
  </section>
</template>

<style scoped>
.component-update, .update-difference {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  overflow-wrap: anywhere;
  font-size: 13px;
}
.update-difference {
  border-top: 1px solid var(--line);
  padding-top: 10px;
  gap: 4px;
}
.update-caption {
  color: var(--muted);
}
</style>
