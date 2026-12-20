<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NEmpty, NInput, NModal } from 'naive-ui'
import { IconLocation, IconSearch } from '@arco-design/web-vue/es/icon'
import type { MediaUsage } from './media'
import Tool from '../Tool.vue'

const props = defineProps<{ name: string; uses: MediaUsage[]; canLocate: boolean }>()
const emit = defineEmits<{ close: []; locate: [pageId: string, nodeId: string] }>()
const query = ref('')
const limit = ref(20)
watch(query, () => (limit.value = 20))
const matches = computed(() => {
  const term = query.value.trim().toLowerCase()
  return props.uses.filter((use) => (use.path + ' ' + use.label).toLowerCase().includes(term))
})
</script>

<template>
  <NModal
    show preset="card" title="素材引用" aria-label="素材引用"
    style="width: min(480px, calc(100vw - 24px))" @update:show="emit('close')"
  >
    <div class="usage-content">
      <strong class="usage-name" role="status">{{ name }} · {{ matches.length }} / {{ uses.length }} 处引用</strong>
      <NInput
        v-model:value="query" clearable placeholder="页面、图层或用途"
        :input-props="{ 'aria-label': '筛选引用位置' }"
      >
        <template #prefix><IconSearch aria-hidden="true" /></template>
      </NInput>
      <NEmpty v-if="!matches.length" description="没有匹配的引用" />
      <div v-else class="usage-list" tabindex="0" role="list" aria-label="引用位置">
        <div
          v-for="(use, index) in matches.slice(0, limit)" :key="index"
          class="usage-row" role="listitem"
        >
          <div class="usage-description">
            <strong>{{ use.label }}{{ use.component ? ' · 组件引用' : '' }}</strong>
            <div class="usage-path">{{ use.path }}</div>
          </div>
          <Tool
            v-if="canLocate" :label="'定位引用 ' + (index + 1) + '：' + use.label"
            @click="emit('locate', use.pageId, use.nodeId)"
          ><IconLocation /></Tool>
        </div>
        <NButton v-if="limit < matches.length" block secondary @click="limit += 20">查看更多引用</NButton>
      </div>
    </div>
  </NModal>
</template>

<style scoped>
.usage-content {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
.usage-list {
  max-height: 50vh;
  overflow: auto;
}
.usage-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-block: 10px;
  border-top: 1px solid var(--line);
}
.usage-name, .usage-description {
  overflow-wrap: anywhere;
}
.usage-description {
  flex: 1;
  min-width: 0;
}
.usage-path {
  color: var(--muted);
  font-size: 13px;
}
</style>
