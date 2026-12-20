<script setup lang="ts">
import { NButton } from 'naive-ui'
import { IconFullscreenExit, IconLeft } from '@arco-design/web-vue/es/icon'

defineProps<{ name: string; previous?: string; outside: number; disabled: boolean }>()
defineEmits<{ back: []; exit: []; locate: [] }>()
</script>

<template>
  <div class="layer-isolation" role="group" aria-label="图层隔离">
    <NButton v-if="previous" quaternary size="small" class="isolation-action" :disabled="disabled"
      :aria-label="'返回隔离分支：' + previous" :title="'返回：' + previous" @click="$emit('back')">
      <template #icon><IconLeft aria-hidden="true" /></template>
    </NButton>
    <span class="isolation-label">隔离</span>
    <NButton text class="isolation-name" :title="'定位：' + name" :aria-label="'定位隔离容器：' + name"
      :disabled="disabled" @click="$emit('locate')">
      <span class="isolation-caption">{{ name }}</span>
    </NButton>
    <NButton quaternary size="small" class="isolation-action" aria-label="退出隔离" title="退出隔离"
      :disabled="disabled" @click="$emit('exit')">
      <template #icon><IconFullscreenExit aria-hidden="true" /></template>
    </NButton>
    <span v-if="outside" class="isolation-outside" role="status">分支外已选 {{ outside }} 层</span>
  </div>
</template>

<style scoped>
.layer-isolation {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 3px 4px;
  border-radius: 6px;
  background: var(--wash);
  color: var(--accent);
}
.isolation-action {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--accent);
}
.isolation-label {
  flex: none;
  padding-left: 4px;
  font-size: 12px;
}
.isolation-name {
  flex: 1;
  min-width: 0;
  justify-content: flex-start;
  font-size: 13px;
  color: var(--ink);
}
.isolation-caption {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.isolation-outside {
  flex: 0 0 100%;
  padding: 0 4px 3px;
  color: var(--body);
  font-size: 12px;
}
.isolation-name:focus-visible,
.isolation-action:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
</style>
