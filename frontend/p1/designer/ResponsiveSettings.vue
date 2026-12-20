<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NInputNumber, NModal, NSwitch } from 'naive-ui'
import { IconClose, IconRefresh } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import type { Breakpoints, DesignNode, Device } from './model'
import { breakpointError, defaultBreakpoints, sameBreakpoints } from './responsive'
import { inheritance } from './responsiveInheritance'
import { styleFieldName } from './instanceOverrides'

const props = defineProps<{ limits?: Breakpoints; node?: DesignNode; source?: DesignNode; device: Device }>()
const emit = defineEmits<{ apply: [value: Breakpoints]; close: [] }>()
const shown = ref(true)
const initial = props.limits ?? defaultBreakpoints
const mobile = ref<number | null>(initial.mobile)
const tablet = ref<number | null>(initial.tablet)
const enabled = ref(initial.stackAt !== undefined)
const stack = ref<number | null>(initial.stackAt ?? 480)
const draft = computed<Breakpoints>(() => ({
  mobile: mobile.value ?? 0, tablet: tablet.value ?? 0,
  ...(enabled.value ? { stackAt: stack.value ?? 0 } : {}),
}))
const error = computed(() => breakpointError(draft.value))
const tree = computed(() => inheritance(props.node, props.source))
const names = { tablet: '平板端', mobile: '移动端' }
function reset() {
  mobile.value = defaultBreakpoints.mobile
  tablet.value = defaultBreakpoints.tablet
  enabled.value = false
  stack.value = 480
}
function apply() {
  if (error.value) return
  emit('apply', draft.value)
  shown.value = false
}
</script>

<template>
  <NModal v-model:show="shown" transform-origin="center" @after-leave="emit('close')">
    <div class="responsive-settings" role="dialog" aria-label="响应式断点" aria-modal="true" data-canvas-key-scope>
      <header class="responsive-line">
        <strong class="responsive-title">响应式断点</strong>
        <Tool label="关闭响应式断点" @click="shown = false"><IconClose /></Tool>
      </header>
      <div class="responsive-content">
        <strong>全站宽度范围 · px</strong>
        <label class="responsive-line">
          移动端上限
          <NInputNumber v-model:value="mobile" class="responsive-number" :input-props="{ 'aria-label': '移动端上限' }" />
        </label>
        <label class="responsive-line">
          平板端上限
          <NInputNumber v-model:value="tablet" class="responsive-number" :input-props="{ 'aria-label': '平板端上限' }" />
        </label>
        <div v-if="!error" class="responsive-ranges" aria-live="polite">
          <span class="responsive-range">移动端<br>≤ {{ draft.mobile }}</span>
          <span class="responsive-range">平板端<br>{{ draft.mobile + 1 }}–{{ draft.tablet }}</span>
          <span class="responsive-range">桌面端<br>≥ {{ draft.tablet + 1 }}</span>
        </div>
        <div v-else role="alert" class="responsive-error">{{ error }}</div>
        <div class="responsive-line responsive-divider">
          <strong>窄容器自动单列</strong>
          <NSwitch v-model:value="enabled" aria-label="窄容器自动单列" />
        </div>
        <label v-if="enabled" class="responsive-line">
          内容宽度上限
          <NInputNumber v-model:value="stack" class="responsive-number" :input-props="{ 'aria-label': '容器单列阈值' }" />
        </label>
        <strong class="responsive-divider">样式继承{{ source ? ' · 实例合并后' : node ? ' · 当前图层' : '' }}</strong>
        <div class="responsive-base" :class="{ current: device === 'desktop' }">
          桌面端 · 基础样式<span v-if="tree"> {{ tree.desktop.length }} 项</span>
        </div>
        <div class="responsive-branches">
          <div v-for="(name, key) in names" :key="key" class="responsive-child" :class="{ current: device === key }">
            <strong>{{ name }}</strong>
            <template v-if="tree">
              <details v-for="branch in tree.branches.filter(item => item.device === key)" :key="branch.device">
                <summary class="responsive-summary">继承 {{ branch.inherited.length }} · 覆盖 {{ branch.overrides.length }}</summary>
                <p class="responsive-fields">继承：{{ branch.inherited.map(styleFieldName).join('、') || '无' }}</p>
                <p class="responsive-fields">覆盖：{{ branch.overrides.map(styleFieldName).join('、') || '无' }}</p>
              </details>
            </template>
            <div v-else>继承桌面端</div>
          </div>
        </div>
      </div>
      <footer class="responsive-line">
        <NButton size="small" @click="reset"><template #icon><IconRefresh /></template>恢复默认断点</NButton>
        <NButton type="primary" :disabled="!!error || sameBreakpoints(initial, draft)" @click="apply">应用</NButton>
      </footer>
    </div>
  </NModal>
</template>

<style scoped>
.responsive-settings {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  width: min(420px, calc(100vw - 24px));
  max-height: calc(100dvh - 32px);
  box-sizing: border-box;
  gap: 16px;
  padding: 16px;
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font-size: 13px;
}
.responsive-title { font-size: 16px; }
.responsive-content { display: grid; gap: 12px; overflow: auto; overscroll-behavior: contain; }
.responsive-line { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
.responsive-number { width: 144px; }
.responsive-ranges, .responsive-branches {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  text-align: center;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.responsive-range { background: var(--wash); padding: 6px 0; overflow-wrap: anywhere; }
.responsive-divider { border-top: 1px solid var(--line); padding-top: 12px; }
.responsive-base, .responsive-child { text-align: center; border: 1px solid var(--line); border-radius: 5px; padding: 6px; }
.responsive-base { justify-self: center; }
.responsive-branches { grid-template-columns: repeat(2, minmax(0, 1fr)); position: relative; gap: 8px; padding-top: 10px; }
.responsive-branches::before, .responsive-branches::after { position: absolute; content: ''; bottom: 100%; left: 50%; height: 12px; border-left: 1px solid var(--muted); }
.responsive-branches::after { bottom: auto; top: 0; left: 25%; width: 50%; height: 9px; border: 1px solid var(--muted); border-bottom: none; }
.responsive-base.current, .responsive-child.current { border-color: var(--accent); background: var(--wash); }
.responsive-summary { cursor: pointer; padding-block: 4px; }
.responsive-fields { text-align: left; margin: 4px; overflow-wrap: anywhere; }
.responsive-error { color: var(--danger, #be3542); }
</style>
