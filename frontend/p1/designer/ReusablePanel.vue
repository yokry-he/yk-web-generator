<script setup lang="ts">
import { computed, inject, onMounted, ref } from 'vue'
import { NDrawer, NDrawerContent, NButton, NCheckbox, NEmpty, NSelect } from 'naive-ui'
import { IconBookmark, IconLink, IconPlus } from '@arco-design/web-vue/es/icon'
import type { DesignDoc, DesignNode } from './model'
import { labels } from './canvasStyle'
import { componentTitle, reusableCatalog } from './reusableCatalog'
import CanvasSurface from './CanvasSurface.vue'
import { makeInstance, sourcesFor } from './instances'
import { systemEditorKey } from './systemEditor'

const props = defineProps<{ doc: DesignDoc; assets: Record<string, string>; node?: DesignNode; locked: boolean }>()
const emit = defineEmits<{
  close: []
  mark: [value: boolean]
  apply: [source: DesignNode]
  link: [source: DesignNode]
}>()
const show = ref(false)
const editor = inject(systemEditorKey, null)
const sources = computed(() => sourcesFor(props.doc))
onMounted(() => (show.value = true))
const chosen = ref(props.node?.kind === 'instance' ? props.node.sourceId : props.node?.id)
const catalog = computed(() => reusableCatalog(props.doc))
const collection = computed(() =>
  Array.from(catalog.value.sources.values(), ({ node, page }) => ({
    label: componentTitle(node) + ' · ' + page.name,
    value: node.id,
    source: node,
    page: page.name,
    count: catalog.value.instances.get(node.id)?.length ?? 0,
  })),
)
const current = computed(() => collection.value.find((it) => it.value === chosen.value) ?? collection.value[0])

function containsInstance(node: DesignNode): boolean {
  return node.kind === 'instance' || node.children.some(containsInstance)
}
// 标记操作针对画布选区，不能随抽屉中的预览项变化。
const markReason = computed(() => {
  const node = props.node
  if (!node) return ''
  if (props.locked) return '选区已锁定或包含多个图层，暂不可编辑'
  if (node.kind === 'instance') return '关联实例不能设为源组件'
  if (node.reusable) {
    const count = catalog.value.instances.get(node.id)?.length
    if (count) return '已有 ' + count + ' 个关联实例，解除全部关联后可取消复用'
    if (node.componentProps?.length || node.variants?.length) return '请先移除组件属性和外观变体'
    return ''
  }
  return !editor && containsInstance(node) ? '该容器需要启用嵌套复用' : ''
})
const canNest = computed(() => editor && props.node?.kind === 'section' && props.node.reusable)
const hasNested = computed(() => !!props.node && containsInstance(props.node))
function allowNesting(allowNested: boolean) {
  if (props.node && !props.locked && canNest.value && !hasNested.value)
    editor?.execute({ type: 'patch', id: props.node.id, patch: { allowNested } })
}
function nest() {
  const target = props.node
  const source = current.value?.source
  if (!target || !source || props.locked || !canNest.value || target.id === source.id) return
  // 从组件库显式嵌入，保留原有“插入关联实例”作为同级操作。失败不留下半开启的源。
  if (editor?.execute({
    type: 'batch',
    commands: [
      { type: 'patch', id: target.id, patch: { allowNested: true } },
      { type: 'insert', node: makeInstance(source), to: { parentId: target.id, index: target.children.length } },
    ],
  })) show.value = false
}
const previewPage = computed(() => {
  const item = current.value
  // 用容器内的普通布局预览定位组件，避免源页面坐标让它偏出抽屉。
  if (item)
    return {
      id: 'sample',
      name: item.page,
      nodes: [{ ...item.source, hidden: false, style: { ...item.source.style, position: 'flow' as const } }],
    }
})
function toggle() {
  if (props.node && !markReason.value) {
    if (!props.node.reusable) {
      if (containsInstance(props.node)) {
        if (editor?.execute({ type: 'patch', id: props.node.id, patch: { reusable: true, allowNested: true } }))
          chosen.value = props.node.id
        return
      }
      chosen.value = props.node.id
    }
    emit('mark', !props.node.reusable)
  }
}
</script>
<template>
  <NDrawer :show="show" width="min(460px, 100vw)" @update:show="show = $event" @after-leave="emit('close')">
    <NDrawerContent title="项目组件库" closable>
      <div class="reuse-content">
        <div v-if="node" class="reuse-selection">
          <div class="reuse-selected">
            <strong class="truncate" :title="componentTitle(node)">{{ componentTitle(node) }}</strong>
            <NButton v-if="node.kind !== 'instance'" size="small" :disabled="!!markReason" @click="toggle">
              <template #icon><IconBookmark aria-hidden="true" /></template>
              {{ node.reusable ? '取消复用' : '设为可复用组件' }}
            </NButton>
          </div>
          <span v-if="markReason" class="reuse-reason" role="status">{{ markReason }}</span>
          <NCheckbox
            v-if="canNest"
            :checked="!!node.allowNested"
            :disabled="locked || hasNested"
            @update:checked="allowNesting"
          >允许嵌套实例</NCheckbox>
        </div>
        <template v-if="current && previewPage">
          <NSelect
            aria-label="搜索项目组件"
            :input-props="{ 'aria-label': '搜索项目组件' }"
            filterable
            :value="current.value"
            :options="collection"
            @update:value="chosen = $event"
            placeholder="按名称或页面搜索"
          />
          <div class="reuse-summary" role="status">
            <span class="reuse-origin">来源：{{ current.page }} · {{ labels[current.source.kind] }}</span>
            <span>{{ current.count }} 个关联实例</span>
            <span v-if="current.source.componentProps?.length">{{ current.source.componentProps.length }} 个组件属性</span>
          </div>
          <div class="reuse-preview" inert>
            <CanvasSurface
              :key="current.value"
              :page="previewPage"
              :sources="sources"
              :variables="doc.variables"
              device="desktop"
              :assets="assets"
              :selected-id="null"
              preview
            />
          </div>
        </template>
        <NEmpty v-else class="reuse-empty" description="项目暂无可复用组件" />
      </div>
      <template #footer v-if="current">
        <div class="reuse-actions">
          <NButton
            v-if="canNest && node"
            class="reuse-nest"
            :disabled="locked || current.value === node.id"
            @click="nest"
          >
            <template #icon><IconLink aria-hidden="true" /></template>嵌入选中源容器
          </NButton>
          <NButton block :disabled="locked" @click="emit('apply', current.source)">
            <template #icon><IconPlus aria-hidden="true" /></template>插入独立副本
          </NButton>
          <NButton type="primary" block :disabled="locked" @click="emit('link', current.source)">
            <template #icon><IconLink aria-hidden="true" /></template>插入关联实例
          </NButton>
        </div>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>
<style scoped>
.reuse-content {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
}
.reuse-selection {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}
.reuse-summary,
.reuse-selected {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}
.reuse-summary,
.reuse-reason {
  font-size: 13px;
  color: var(--muted);
}
.reuse-summary {
  flex-wrap: wrap;
  row-gap: 4px;
}
.reuse-origin {
  overflow-wrap: anywhere;
}
.reuse-actions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 156px), 1fr));
  width: 100%;
  gap: 10px;
}
.reuse-nest {
  grid-column: 1 / -1;
}
.reuse-preview {
  border: 1px solid var(--line);
  padding: 12px;
  border-radius: 6px;
  background: #fff;
  overflow: clip;
  position: relative;
  min-height: 80px;
}
.reuse-empty {
  margin-top: 60px;
}
</style>
