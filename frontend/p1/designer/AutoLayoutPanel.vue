<script setup lang="ts">
import { computed, ref, shallowRef, toRaw, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import { NAlert, NButton, NCheckbox, NDrawer, NDrawerContent, NRadioButton, NRadioGroup } from 'naive-ui'
import { IconArrowRight, IconCheck } from '@arco-design/web-vue/es/icon'
import { canEdit } from '../studio'
import { radioTheme } from './controls'
import { copyLayer, previewLayout } from './autoLayoutPreview'
import type { Density } from './autoLayout'
import type { LayoutWorkspace } from './layoutWorkspace'
import type { DesignNode, Device } from './model'

const props = defineProps<{
  workspace: LayoutWorkspace
  node: DesignNode
  device: Device
}>()
const emit = defineEmits<{ close: [] }>()
const open = ref(true)
const density = ref<Density>('regular')
const nested = ref(false)
const version = ref<'original' | 'draft'>('draft')
const frame = ref<HTMLElement>()
const paper = ref<HTMLElement>()
const { width } = useElementSize(frame)
const source = props.workspace.selected()
const original = props.node
const device = props.device
const stackAt = computed(() => typeof ResizeObserver === 'undefined' ? undefined : props.workspace.stackAt())
const canvasWidth = source ? Number.parseFloat(getComputedStyle(source).width) : 0
const canvasHeight = source?.offsetHeight ?? 0
const zoom = computed(() => width.value && canvasWidth ? Math.min(1, width.value / canvasWidth) : 1)
const devices = { desktop: '桌面端', tablet: '平板端', mobile: '移动端' }
const hasNested = original.children.some((child) => child.kind === 'section' && child.children.length)
const review = shallowRef<ReturnType<typeof previewLayout>>()
let originalCopy: HTMLElement | undefined
const commands = computed(() => review.value?.suggestions.flatMap((item) => item.command ? [item.command] : []) ?? [])
const error = ref('')

function current() {
  return canEdit.value && props.workspace.device.value === device
    && toRaw(props.workspace.section()) === toRaw(original)
    && source?.isConnected && source === props.workspace.selected() && source.dataset.nodeId === original.id
    && canvasWidth > 0 && Number.parseFloat(getComputedStyle(source).width) === canvasWidth
    && source.offsetHeight === canvasHeight
}

const expired = '选区或画布已变化，请关闭后重新预览。'
const settings = computed(() => ({ density: density.value, nested: nested.value, stackAt: stackAt.value }))
watch([paper, settings, version], ([target, options, mode], [, previous]) => {
  if (!target) return
  if (!source || !current()) {
    error.value = expired
    return
  }
  error.value = ''
  // 只在本次抽屉内保留原稿和最近一次推荐；对照切换不重新测量、排版或生成命令。
  if (options !== previous) review.value = undefined
  if (mode === 'original') {
    originalCopy ??= copyLayer(source)
    target.replaceChildren(originalCopy)
  } else if (review.value) {
    target.replaceChildren(review.value.copy)
  } else {
    review.value = previewLayout(target, source, original, device, options.density, options.nested, options.stackAt)
  }
}, { flush: 'post' })

function apply() {
  if (!open.value || version.value !== 'draft' || !commands.value.length || error.value) return
  if (!current()) {
    error.value = expired
    return
  }
  if (props.workspace.execute({ type: 'batch', commands: commands.value })) open.value = false
  else error.value = '未能应用布局，请检查图层状态后重试。'
}
</script>

<template>
  <NDrawer v-model:show="open" placement="right" width="min(540px, 100vw)" aria-label="智能布局"
    @after-leave="emit('close')">
    <NDrawerContent title="智能布局" closable :body-content-style="{ padding: '16px' }"
      :footer-style="{ gap: '8px', padding: '12px 16px' }">
      <div class="auto-layout">
        <div class="auto-line">
          <strong class="auto-name">{{ original.name || original.text || '容器' }}</strong>
          <span>{{ devices[device] }} · {{ Math.round(canvasWidth) }} px</span>
        </div>
        <div class="auto-line">
          <NRadioGroup v-model:value="density" size="small" aria-label="布局密度" :theme-overrides="radioTheme"
            @update:value="version = 'draft'">
            <NRadioButton value="compact">紧凑</NRadioButton>
            <NRadioButton value="regular">适中</NRadioButton>
            <NRadioButton value="loose">宽松</NRadioButton>
          </NRadioGroup>
          <NCheckbox v-if="hasNested" v-model:checked="nested" @update:checked="version = 'draft'">
            包含嵌套容器
          </NCheckbox>
        </div>
        <div class="auto-line">
          <NRadioGroup v-model:value="version" size="small" aria-label="布局对照" :theme-overrides="radioTheme">
            <NRadioButton value="original">原稿</NRadioButton>
            <NRadioButton value="draft">推荐布局</NRadioButton>
          </NRadioGroup>
          <span class="auto-caption" role="status">{{ commands.length }} 个容器待调整</span>
        </div>
        <div ref="frame" class="auto-frame" role="region" aria-label="布局预览" tabindex="0">
          <div ref="paper" class="yk-canvas-surface auto-paper" inert
            :style="{ width: canvasWidth + 'px', zoom }" />
        </div>
        <NAlert v-if="error" type="warning" :show-icon="false" role="alert">{{ error }}</NAlert>
        <template v-else-if="review">
          <p v-if="review.skipped" class="auto-caption">
            已跳过 {{ review.skipped }} 个受保护或由断点控制的容器。
          </p>
          <p v-if="!review.suggestions.length" class="auto-caption">当前范围内没有可调整的同级内容。</p>
          <div v-for="(item, index) in review.suggestions" :key="index" class="auto-change">
            <strong class="auto-name">{{ item.name }}</strong>
            <div class="auto-diff">
              <span v-if="item.command" class="auto-caption">{{ item.before }}</span>
              <IconArrowRight v-if="item.command" aria-hidden="true" />
              <span class="auto-result">{{ item.after }}</span>
            </div>
            <span class="auto-caption">{{ item.command ? item.reason : '已是推荐布局' }}</span>
          </div>
          <p v-if="device === 'desktop' && commands.length" class="auto-caption">
            平板端和移动端未单独设置的属性会继承桌面端。
          </p>
        </template>
      </div>
      <template #footer>
        <NButton native-focus-behavior @click="open = false">取消</NButton>
        <NButton type="primary" native-focus-behavior
          :disabled="!canEdit || !!error || !commands.length || version !== 'draft'" @click="apply">
          <template #icon><IconCheck /></template>
          应用布局
        </NButton>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>

<style scoped>
.auto-layout,
.auto-change {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  color: var(--body);
  font: 13px/1.5 var(--font);
  font-variant-numeric: tabular-nums;
}
.auto-line,
.auto-diff {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.auto-name {
  color: var(--ink);
  overflow-wrap: anywhere;
}
.auto-frame {
  max-height: min(42dvh, 380px);
  overflow: auto;
  background: var(--subtle);
  border: 1px solid var(--line);
  border-radius: 6px;
}
.auto-frame:focus-visible {
  outline: 2px solid var(--accent);
}
.auto-paper {
  margin-inline: auto;
  background: white;
}
.auto-caption {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}
.auto-change {
  gap: 4px;
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.auto-diff {
  justify-content: flex-start;
  gap: 4px 8px;
}
.auto-result {
  color: var(--accent);
  font-weight: 600;
}
</style>
