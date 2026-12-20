<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { NAlert, NButton, NInput, NTag } from 'naive-ui'
import { IconCheck } from '@arco-design/web-vue/es/icon'
import { saveError, saving, type Project } from './studio'
import type { DesignDoc } from './designer/model'
import { useAssets } from './designer/assets'
import { planSchema } from './designer/creationPlan'
import { blueprintPageRequest, buildBlueprintDesign, draftBlueprintPages } from './designer/blueprintPages'
import CreationSource from './designer/CreationSource.vue'
import PlanPreview from './designer/PlanPreview.vue'

const props = defineProps<{ plan: Project }>()
const emit = defineEmits<{ create: [DesignDoc]; close: [] }>()
const assets = useAssets()
const pending = ref(false)
const attempted = ref(false)
const instruction = ref('')
const error = ref('')
const doc = shallowRef<DesignDoc>()
const request = computed(() => {
  try {
    return { prompt: blueprintPageRequest(props.plan, instruction.value.trim()) }
  } catch (e) {
    return { prompt: '', reason: e instanceof Error ? e.message : '请核对蓝图和补充要求' }
  }
})
const count = computed(() => doc.value?.pages.reduce((sum, page) => sum + page.nodes.length, 0))
function reset() {
  error.value = ''
  doc.value = undefined
  attempted.value = false
}
function review(raw: string) {
  reset()
  if (!request.value.prompt) return
  try {
    doc.value = buildBlueprintDesign(props.plan, raw)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '页面提案格式有误'
  }
}
function create() {
  if (!doc.value || pending.value || saving.value) return
  attempted.value = true
  emit('create', doc.value)
}
</script>
<template>
  <div class="blueprint-site" :inert="saving">
    <div class="site-map">
      <strong>{{ plan.name }}</strong>
      <NTag v-for="name in plan.pages" :key="name" size="small" :bordered="false">{{ name }}</NTag>
    </div>
    <CreationSource task-type="blueprintPages" :request="request.prompt" :ready="!!request.prompt"
      :offline-disabled="!request.prompt" :constraint="planSchema"
      :offline="() => draftBlueprintPages(plan)" @busy="pending = $event" @reset="reset" @result="review">
      <template #prompt>
        <label class="field">补充要求
          <NInput v-model:value="instruction" type="textarea" :disabled="pending" :maxlength="600"
            :input-props="{ 'aria-label': '补充要求' }" :autosize="{ minRows: 2, maxRows: 5 }"
            placeholder="例如：首页突出春季新品，联系页增加留言表单。" />
        </label>
      </template>
    </CreationSource>
    <NAlert v-if="error || request.reason" type="warning" role="alert" :show-icon="false">{{ error || request.reason }}</NAlert>
    <template v-if="doc">
      <div class="site-summary" role="status">
        <strong>{{ doc.pages.length }} 个页面 · {{ count }} 个区块</strong>
        <span class="muted">示例内容，未创建项目</span>
      </div>
      <PlanPreview :pages="doc.pages" :doc="doc" :assets="assets" />
    </template>
    <NAlert v-if="attempted && saveError" role="alert" type="error" :show-icon="false">{{ $t(saveError) }}</NAlert>
    <div class="site-actions">
      <NButton @click="emit('close')">取消</NButton>
      <NButton type="primary" :loading="saving" :disabled="!doc || pending" @click="create">
        <template #icon><IconCheck /></template>采用并创建
      </NButton>
    </div>
  </div>
</template>
<style scoped>
.blueprint-site {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}
.site-map,
.site-summary,
.site-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}
.site-summary {
  justify-content: space-between;
  font-size: 13px;
}
.site-actions {
  border-top: 1px solid var(--line);
  padding-top: 14px;
  justify-content: end;
}
</style>
