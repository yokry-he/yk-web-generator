<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { NDrawer, NDrawerContent } from 'naive-ui'
import { IconClose, IconPushpin, IconRobot } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'

const props = defineProps<{
  dock?: HTMLElement | null
  canPin?: boolean
  title: string
  context?: string
  opened: boolean
}>()
const emit = defineEmits<{ pin: []; close: []; leave: [] }>()
const staging = ref<HTMLElement>()
const body = ref<HTMLElement>()
const footer = ref<HTMLElement>()
const heading = ref<HTMLElement>()
watch(() => props.dock, async (dock) => {
  if (!dock) return
  await nextTick()
  const options = dock.querySelector<HTMLElement>('[data-proposal-options]')
  ;(options ?? heading.value)?.focus({ preventScroll: true })
  options?.scrollIntoView?.({ block: 'start', behavior: 'instant' })
})
</script>

<template>
  <NDrawer v-if="!dock" :show="opened" placement="right" width="min(540px, 100vw)"
    @update:show="emit('close')" @after-leave="emit('leave')">
    <NDrawerContent closable>
      <template #header>
        <div class="assistant-title">
          {{ title }}
          <Tool v-if="canPin" label="固定到右侧" @click="emit('pin')"><IconPushpin /></Tool>
        </div>
      </template>
      <div ref="body" />
      <template v-if="$slots.footer" #footer><div ref="footer" class="assistant-controls" /></template>
    </NDrawerContent>
  </NDrawer>
  <!-- 固定时移动同一棵输入与预览树，保留尚未应用的勾选项和生成进度。 -->
  <!-- 从固定栏返回窄屏抽屉时，抽屉内容比旧挂载点晚一帧就绪。 -->
  <div ref="staging" hidden />
  <Teleport v-if="dock || body || (opened && staging)" :to="dock || body || staging!">
    <div :class="{ 'assistant-dock': dock }">
      <header v-if="dock" ref="heading" tabindex="-1" class="assistant-header">
        <div class="assistant-title">
          <IconRobot aria-hidden="true" />{{ title }}
          <div class="assistant-close">
            <Tool label="收起创作助手" @click="emit('close')"><IconClose /></Tool>
          </div>
        </div>
        <div class="assistant-context" :title="context">{{ context }}</div>
      </header>
      <div :class="{ 'assistant-scroll': dock }"><slot /></div>
      <Teleport v-if="$slots.footer" :disabled="!!dock || !footer" :to="footer || 'body'">
        <div :class="{ 'assistant-footer': dock }"><slot name="footer" /></div>
      </Teleport>
    </div>
  </Teleport>
</template>

<style scoped>
.assistant-dock {
  height: 100%;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  grid-template-columns: minmax(0, 1fr);
  color: var(--ink);
  background: var(--surface);
}
.assistant-header { padding: 8px 12px 10px; border-bottom: 1px solid var(--line); }
.assistant-title { display: flex; gap: 8px; align-items: center; font-weight: 600; }
.assistant-close { margin-inline-start: auto; }
.assistant-context {
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.assistant-scroll { overflow: auto; overscroll-behavior: contain; padding: 14px 12px; }
.assistant-controls { width: 100%; }
.assistant-footer { padding: 10px 12px; border-top: 1px solid var(--line); }
</style>
