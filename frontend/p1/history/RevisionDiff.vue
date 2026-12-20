<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NEmpty } from 'naive-ui'
import { IconLeft, IconRight } from '@arco-design/web-vue/es/icon'
import type { compareProjects } from './compare'

const props = defineProps<{ comparison: ReturnType<typeof compareProjects>; revision: number }>()
const start = ref(0)
const size = 8
const changes = computed(() => props.comparison.changes.slice(start.value, start.value + size))
</script>

<template>
  <section class="revision-diff" aria-label="恢复差异">
    <h3 class="revision-heading">当前版本 → 修订 {{ revision }}</h3>
    <dl class="revision-stats">
      <template v-for="(name, key) of { pages: '页面', layers: '图层' }" :key="key">
        <dt class="revision-name">{{ name }}</dt>
        <dd class="revision-count">新增 {{ comparison[key].added }}</dd>
        <dd class="revision-count">移除 {{ comparison[key].removed }}</dd>
        <dd class="revision-count">修改 {{ comparison[key].changed }}</dd>
      </template>
    </dl>
    <NEmpty v-if="!changes.length" description="创作内容与当前版本一致" />
    <template v-else>
      <div class="revision-pager">
        <span role="status">{{ start + 1 }}–{{ start + changes.length }} / {{ comparison.changes.length }} 项变化</span>
        <template v-if="comparison.changes.length > size">
          <NButton circle size="small" :disabled="!start" aria-label="上一组变化" @click="start -= size">
            <template #icon><IconLeft /></template>
          </NButton>
          <NButton circle size="small" :disabled="start + size >= comparison.changes.length" aria-label="下一组变化"
            @click="start += size">
            <template #icon><IconRight /></template>
          </NButton>
        </template>
      </div>
      <ul class="revision-list">
        <li v-for="(item, i) in changes" :key="i" class="revision-item">
          <strong class="revision-name">{{ item.label }}</strong>
          <template v-if="item.before !== item.after">
            <div v-if="item.before" class="revision-line"><span>当前</span><span>{{ item.before }}</span></div>
            <div v-if="item.after" class="revision-line revision-new"><span>恢复后</span><span>{{ item.after }}</span></div>
          </template>
          <div v-else-if="item.after" class="revision-note">{{ item.after }}</div>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.revision-diff {
  line-height: 1.65;
  color: var(--muted);
}
.revision-heading,
.revision-name {
  font-weight: 600;
  color: var(--ink);
}
.revision-heading {
  font-size: 15px;
  margin: 0;
}
.revision-stats {
  display: grid;
  grid-template-columns: auto repeat(3, minmax(0, 1fr));
  gap: 8px;
  padding: 12px 0;
  margin: 0 0 16px;
  border-bottom: 1px solid var(--line);
  font-variant-numeric: tabular-nums;
  font-size: 13px;
}
.revision-count {
  text-align: right;
  margin: 0;
}
.revision-pager {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.revision-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.revision-item {
  padding: 12px 0;
  border-bottom: 1px solid var(--line);
}
.revision-line {
  display: grid;
  grid-template-columns: 3.5em minmax(0, 1fr);
}
.revision-line,
.revision-note {
  margin-top: 5px;
  white-space: pre-wrap;
  max-height: 12em;
  overflow: auto;
}
.revision-new {
  color: var(--accent);
}
</style>
