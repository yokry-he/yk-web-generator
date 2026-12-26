<script setup lang="ts">
import { computed } from 'vue'
import { NButton } from 'naive-ui'
import { IconArrowDown, IconArrowUp, IconDelete } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { blockNames, type PageSpec } from './creationPlan'
import type { DesignPage } from './model'
import type { EntryMode } from './creationLayers'
import { siteJourney, siteOutline } from './sitePlanning'

const props = defineProps<{
  specs: PageSpec[]
  instruction: string
  pages?: DesignPage[]
  entry?: EntryMode
  current?: string
  disabled?: boolean
}>()
const emit = defineEmits<{ 'update:specs': [PageSpec[]]; cancel: [] }>()
const outline = computed(() => siteOutline(props.specs, props.instruction))
const journey = computed(() => siteJourney(props.pages ?? [], props.specs))
function change(index: number, offset?: number) {
  if (props.pages || props.disabled || props.specs.length <= 1) return
  const pages = [...props.specs]
  const [page] = pages.splice(index, 1)
  if (offset) pages.splice(index + offset, 0, page)
  emit('update:specs', pages)
}
</script>

<template>
  <section class="site-map" aria-label="站点地图">
    <div class="map-head">
      <strong>站点地图 · {{ specs.length }} 页</strong>
      <NButton v-if="!pages" size="tiny" text :disabled="disabled" @click="emit('cancel')">取消规划</NButton>
      <span v-else class="map-note">应用后可整组撤销</span>
    </div>
    <span v-if="!pages" class="map-note">本机规划 · 请求将包含以下页序、结构与业务需求</span>
    <span v-else class="map-entry">
      {{ entry === 'home' ? '站点首页：' + pages[0].name : entry === 'link' ?
        '新增入口：' + current + ' → ' + pages[0].name : '保留原首页 · 未添加旧页入口' }}
    </span>
    <ol class="map-list" aria-label="页面结构">
      <li v-for="(row, i) in outline.sitemap" :key="i" class="map-row">
        <div class="map-head">
          <strong>{{ i + 1 }} · {{ journey[i]?.name ?? row.name }}</strong>
          <div v-if="!pages && specs.length > 1" class="map-actions">
            <Tool :label="'上移 ' + row.name" :disabled="disabled || !i" @click="change(i, -1)"><IconArrowUp /></Tool>
            <Tool :label="'下移 ' + row.name" :disabled="disabled || i === specs.length - 1" @click="change(i, 1)"><IconArrowDown /></Tool>
            <Tool :label="'移出规划 ' + row.name" :disabled="disabled" @click="change(i)"><IconDelete /></Tool>
          </div>
        </div>
        <span>{{ row.task }}</span>
        <span class="map-note">{{ row.kinds.map(k => blockNames[k]).join(' → ') }}</span>
        <span v-if="journey[i] && specs.length > 1" class="map-target">
          {{ journey[i].navigation ? '全站导航' : '无导航' }}
          {{ journey[i].targets.length ? ' · 按钮 → ' + journey[i].targets.join('、') : '' }}
        </span>
      </li>
    </ol>
    <strong>业务需求 · 待确认</strong>
    <span v-for="item in outline.requirements" :key="item">{{ item }}</span>
  </section>
</template>

<style scoped>
.site-map, .map-list, .map-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}
.site-map {
  font-size: 13px;
  line-height: 1.55;
  color: var(--body);
  overflow-wrap: anywhere;
  border-block: 1px solid var(--line);
  padding-block: 10px;
}
.map-head, .map-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px;
}
.map-list {
  list-style: none;
  padding: 0;
  margin: 4px 0;
  gap: 10px;
}
.map-row {
  gap: 2px;
  border-inline-start: 2px solid var(--line);
  padding-inline-start: 10px;
}
.map-entry, .map-target { color: var(--accent); }
.map-note { color: var(--muted); font-size: 12px; }
</style>
