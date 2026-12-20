<script setup lang="ts">
import { computed } from 'vue'
import { NButton } from 'naive-ui'
import { IconExclamationCircle } from '@arco-design/web-vue/es/icon'
import type { FlowDiagnostic } from './flowDiagnostics'

const props = defineProps<{ issues: (FlowDiagnostic | undefined)[]; disabled: boolean }>()
defineEmits<{ locate: [index: number] }>()

const links = computed(() => props.issues.flatMap((issue, index) => issue ? [{ index, ...issue }] : []))
</script>

<template>
  <div class="flow-checks" role="group" aria-label="编排检查">
    <span class="flow-check-count" role="status">
      <IconExclamationCircle class="flow-check-icon" aria-hidden="true" />
      {{ links.length }} 处提醒
    </span>
    <NButton
      v-for="item in links"
      :key="item.index"
      text
      native-focus-behavior
      type="primary"
      class="flow-check-link"
      :disabled="disabled"
      :aria-label="'定位第 ' + (item.index + 1) + ' 步：' + item.title"
      :title="item.reason"
      @click="$emit('locate', item.index)"
    >
      第 {{ item.index + 1 }} 步 · {{ item.title }}
    </NButton>
  </div>
</template>

<style scoped>
.flow-checks {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 14px;
  font-size: 12px;
  margin-top: -6px;
}
.flow-check-count {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  color: var(--flow-caution);
}
.flow-check-icon {
  flex: none;
  width: 15px;
  height: 15px;
}
.flow-checks .flow-check-link {
  font-size: inherit;
  min-height: 28px;
}
</style>
