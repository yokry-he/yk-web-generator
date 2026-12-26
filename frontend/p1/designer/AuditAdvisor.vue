<script setup lang="ts">
import { computed, ref } from 'vue'
import { NAlert, NButton } from 'naive-ui'
import { IconLocation } from '@arco-design/web-vue/es/icon'
import CreationSource from './CreationSource.vue'
import { adviceRequest, readAdvice, type Advice } from './auditAdvice'

const props = defineProps<{ summary: string }>()
const emit = defineEmits<{ locate: [key: string] }>()
const request = computed(() => adviceRequest(props.summary))
const rows = ref<Advice[]>([])
const error = ref('')
function reset() {
  rows.value = []
  error.value = ''
}
function accept(raw: string) {
  reset()
  try {
    rows.value = readAdvice(raw, request.value.keys)
  } catch (e) {
    error.value = (e as Error).message
  }
}
</script>

<template>
  <CreationSource task-type="audit" :request="request.prompt" :constraint="request.constraint"
    :ready="!!request.keys.length" @reset="reset" @result="accept" />
  <NAlert v-if="error" role="alert" type="warning" :show-icon="false">{{ error }}</NAlert>
  <section v-if="rows.length" class="advisor" aria-label="审阅建议">
    <strong role="status">审阅建议 · {{ rows.length }} 项，未改动画布</strong>
    <div v-for="row in rows" :key="row.key" class="advisor-item">
      <NButton text type="primary" :aria-label="'定位建议 ' + row.key" @click="emit('locate', row.key)">
        <template #icon><IconLocation /></template>{{ row.key }}
      </NButton>
      <span>{{ row.advice }}</span>
    </div>
  </section>
</template>

<style scoped>
.advisor { display: grid; gap: 10px; font-size: 13px; color: var(--body); }
.advisor-item { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 8px; overflow-wrap: anywhere; }
</style>
