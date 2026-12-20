<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, useId, watch } from 'vue'
import { NButton, NDrawer, NDrawerContent, NSpin } from 'naive-ui'
import { IconLayout, IconRobot } from '@arco-design/web-vue/es/icon'
import { canEdit, localConflict, saving, type Project } from './studio'
import type { Blueprint } from './blueprintProposal'
import type { DesignDoc } from './designer/model'

const props = defineProps<{ plan: Project; creating?: boolean }>()
const emit = defineEmits<{ adopt: [Blueprint]; create: [DesignDoc] }>()
const BlueprintAssistant = defineAsyncComponent(() => import('./BlueprintAssistant.vue'))
const BlueprintSite = defineAsyncComponent(() => import('./BlueprintSite.vue'))
const drawerId = useId()
const mode = ref<'plan' | 'site'>()
const open = ref(false)
const enabled = computed(() =>
  canEdit.value && !localConflict.value && !props.plan.summaryOnly && !props.plan.archived,
)
const canCreate = computed(() => props.creating && !props.plan.design && props.plan.pages.length > 0 &&
  props.plan.pages.length <= 5)
let trigger: HTMLElement | null
function show(event: MouseEvent, task: 'plan' | 'site') {
  if (!enabled.value || saving.value || mode.value) return
  trigger = event.currentTarget as HTMLElement
  mode.value = task
  open.value = true
}
function close() {
  if (!saving.value) open.value = false
}
function afterClose() {
  mode.value = undefined
  nextTick(() => trigger?.isConnected && trigger.focus())
}
// 引用被替换、草稿被改写或编辑权收回时，旧面板不能再向新的项目提交。
watch(() => {
  if (!open.value) return
  const p = props.plan
  return [enabled.value, p, p.id, p.revision, p.design, p.name, p.kind, p.goal, p.rules, ...p.pages, ...p.roles, ...p.data]
}, (now, before) => {
  if (now && before) open.value = false
}, { flush: 'sync' })
function adopt(next: Blueprint) {
  if (!open.value || !enabled.value || saving.value) return
  close()
  emit('adopt', next)
}
function create(doc: DesignDoc) {
  if (open.value && enabled.value && canCreate.value && !saving.value) emit('create', doc)
}
</script>
<template>
  <NButton v-if="enabled" :disabled="saving" type="primary" secondary aria-haspopup="dialog"
    :aria-expanded="open && mode === 'plan'" :aria-controls="open && mode === 'plan' ? drawerId : undefined"
    @click="show($event, 'plan')">
    <template #icon><IconRobot /></template>AI 蓝图
  </NButton>
  <NButton v-if="enabled && creating && !plan.design" :disabled="!canCreate || saving" aria-haspopup="dialog"
    :aria-expanded="open && mode === 'site'" :aria-controls="open && mode === 'site' ? drawerId : undefined"
    @click="show($event, 'site')">
    <template #icon><IconLayout /></template>按蓝图生成页面
  </NButton>
  <span v-if="creating && plan.pages.length > 5" class="muted">自动生成一次支持 1 至 5 页，可直接创建项目。</span>
  <NDrawer :show="open" placement="right" :width="mode === 'site' ? 'min(760px, 100vw)' : 'min(560px, 100vw)'"
    :mask-closable="!saving" :close-on-esc="!saving" @update:show="close" @after-leave="afterClose">
    <NDrawerContent :id="drawerId" :title="mode === 'site' ? '按蓝图生成页面' : 'AI 蓝图'" :closable="!saving">
      <Suspense v-if="open">
        <BlueprintAssistant v-if="mode === 'plan'" :plan="plan" @adopt="adopt" @close="close" />
        <BlueprintSite v-else :plan="plan" @create="create" @close="close" />
        <template #fallback><NSpin aria-label="正在打开面板" /></template>
      </Suspense>
    </NDrawerContent>
  </NDrawer>
</template>
