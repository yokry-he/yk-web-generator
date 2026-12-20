<script setup lang="ts">
import { computed, defineAsyncComponent, inject, onMounted, ref, watch } from 'vue'
import { NAlert, NDrawer, NDrawerContent, NButton, NCheckbox, NEmpty, NRadioButton, NRadioGroup, NSelect } from 'naive-ui'
import { IconBookmark, IconDownload, IconLink, IconLocation, IconPlus } from '@arco-design/web-vue/es/icon'
import type { Command, DesignDoc, DesignNode, DesignPage, PropValue } from './model'
import type { Project } from '../studio'
import { labels } from './canvasStyle'
import { componentTitle, reusableCatalog } from './reusableCatalog'
import { makeInstance, resolveInstance } from './instances'
import { blockCategories, blockOptions, makeBlock } from './presets'
import { exportComponent } from './componentFile'
import { applyCommand, locate } from './engine'
import { nestingSlots } from './componentImpact'
import ComponentImport from './ComponentImport.vue'
import LibraryPreview from './LibraryPreview.vue'
import { systemEditorKey } from './systemEditor'

const props = defineProps<{
  doc: DesignDoc
  assets: Record<string, string>
  node?: DesignNode
  locked: boolean
  page?: DesignPage
  project?: Project
  onLocate?: (pageId: string, nodeId: string) => void
}>()
const emit = defineEmits<{
  close: []
  mark: [value: boolean]
  apply: [source: DesignNode]
  link: [source: DesignNode]
  locate: [pageId: string, nodeId: string]
}>()
const show = ref(false)
const editor = inject(systemEditorKey, null)
const ProjectComponentBrowser = defineAsyncComponent(() => import('./ProjectComponentBrowser.vue'))
const ComponentImpact = defineAsyncComponent(() => import('./ComponentImpact.vue'))
const ComponentSlots = defineAsyncComponent(() => import('./ComponentSlots.vue'))
const slotId = ref('')
const values = ref<PropValue[]>([])
const view = ref<'project' | 'blocks' | 'import' | 'other'>('project')
const filter = ref('all')
const variant = ref('')
const error = ref('')
onMounted(() => (show.value = true))
const chosen = ref(props.node?.kind === 'instance' ? props.node.sourceId : props.node?.id)
const catalog = computed(() => reusableCatalog(props.doc))
const collection = computed(() =>
  Array.from(catalog.value.sources.values(), ({ node, page }) => ({
    label: componentTitle(node) + ' · ' + page.name,
    value: node.id,
    source: node,
    page: page.name,
    pageId: page.id,
    count: catalog.value.instances.get(node.id)?.length ?? 0,
  })),
)
const filtered = computed(() => collection.value.filter((entry) => {
  if (filter.value === 'variants') return !!entry.source.variants?.length
  if (filter.value === 'props') return !!entry.source.componentProps?.length
  if (filter.value === 'used') return entry.count > 0
  return true
}))
const current = computed(() => filtered.value.find((it) => it.value === chosen.value) ?? filtered.value[0])
const variants = computed(() => [
  { label: '源外观', value: '' },
  ...(current.value?.source.variants ?? []).map(({ id, name }) => ({ label: name, value: id })),
])
watch([view, () => current.value?.source], () => {
  values.value = []
  variant.value = ''
  error.value = ''
})
function configured(source: DesignNode) {
  const item = makeInstance(source)
  if (variant.value) item.variantId = variant.value
  if (values.value.length) item.propValues = values.value.map((value) => ({ ...value }))
  return item
}
const preview = computed(() => {
  const source = current.value?.source
  if (source && (variant.value || values.value.length)) return resolveInstance(configured(source), source)
  return source
})
const category = ref(blockCategories[0])
const choices = computed(() => blockOptions.filter((entry) => entry.category === category.value))
const choice = ref(0)
const block = computed(() => {
  if (view.value === 'blocks' && props.project && props.page)
    return makeBlock(choices.value[choice.value].kind, props.project, props.doc, props.page)
})

function execute(command: Command) {
  if (show.value && !props.locked && editor?.execute(command)) show.value = false
}
function revealSource() {
  if (!current.value || !props.onLocate) return
  show.value = false
  emit('locate', current.value.pageId, current.value.value)
}
function insertBlock() {
  if (!block.value || !props.page) return
  let position = props.node && locate(props.page.nodes, props.node.id)
  while (position?.parent) position = position.parent
  const index = position ? position.index + 1 : props.page.nodes.length
  execute({ type: 'insert', node: block.value, to: { parentId: null, index } })
}
function link() {
  const source = current.value?.source
  if (!source || props.locked) return
  if ((!variant.value && !values.value.length) || !props.page) return emit('link', source)
  // 保留原来的关联插入位置：在源内操作时跳到最外层源之后。
  const selected = props.node && locate(props.page.nodes, props.node.id)
  let to = selected?.node.kind === 'section'
    ? { parentId: selected.node.id, index: selected.node.children.length }
    : { parentId: selected?.parent?.node.id ?? null, index: selected ? selected.index + 1 : props.page.nodes.length }
  for (let cursor = selected; cursor; cursor = cursor.parent)
    if (cursor.node.reusable) to = { parentId: cursor.parent?.node.id ?? null, index: cursor.index + 1 }
  execute({ type: 'insert', node: configured(source), to })
}
function download() {
  const item = current.value
  if (!item) return
  error.value = ''
  try {
    const text = exportComponent(props.doc, item.value)
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    const anchor = document.createElement('a')
    anchor.href = url
    const name = componentTitle(item.source).replace(/[^\p{L}\p{N}_-]/gu, '_')
    anchor.download = ([...name].slice(0, 40).join('') || '组件') + '.yk-component.json'
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    anchor.click()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '无法创建组件文件'
  }
}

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
const slots = computed(() => props.node && canNest.value ? nestingSlots(props.node) : [])
const slot = computed(() => slots.value.find((entry) => entry.value === slotId.value) ?? slots.value[0])
const nesting = computed(() => {
  const target = props.node
  const source = current.value?.source
  const parent = slot.value?.node
  const page = props.page ?? (target && catalog.value.sources.get(target.id)?.page)
  if (!target || !source || props.locked || !parent || !page || target.id === source.id) return
  // 从组件库显式嵌入，保留原有“插入关联实例”作为同级操作。失败不留下半开启的源。
  const command: Command = {
    type: 'batch',
    commands: [
      { type: 'patch', id: target.id, patch: { allowNested: true } },
      {
        type: 'insert',
        node: configured(source),
        to: { parentId: parent.id, index: parent.children.length },
      },
    ],
  }
  try {
    applyCommand(props.doc, page.id, command)
    return { command }
  } catch (e) {
    return { error: e instanceof Error ? e.message : '无法嵌入该组件' }
  }
})
function toggle() {
  if (props.node && !markReason.value) {
    filter.value = 'all'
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
        <NRadioGroup v-if="page && project && editor" v-model:value="view" size="small" aria-label="组件库视图">
          <NRadioButton class="reuse-tab" value="project">项目组件</NRadioButton>
          <NRadioButton class="reuse-tab" value="other">其他项目</NRadioButton>
          <NRadioButton class="reuse-tab" value="blocks">预设区块</NRadioButton>
          <NRadioButton class="reuse-tab" value="import">导入组件</NRadioButton>
        </NRadioGroup>
        <template v-if="view === 'other'">
          <ProjectComponentBrowser
            v-if="show && page && project"
            :key="project.id"
            :doc="doc"
            :page="page"
            :project="project"
            :assets="assets"
            :locked="locked"
            @apply="execute"
          />
        </template>
        <ComponentImport
          v-else-if="view === 'import' && page && project"
          :doc="doc"
          :page="page"
          :project="project"
          :assets="assets"
          :locked="locked"
          @apply="execute"
        />
        <template v-else-if="view === 'blocks' && block">
          <NRadioGroup v-model:value="category" size="small" aria-label="区块场景" @update:value="choice = 0">
            <NRadioButton v-for="item in blockCategories" :key="item" :value="item">{{ item }}</NRadioButton>
          </NRadioGroup>
          <div class="reuse-blocks">
            <NButton
              v-for="(item, index) in choices"
              :key="item.kind"
              size="small"
              :type="index === choice ? 'primary' : 'default'"
              :aria-pressed="index === choice"
              @click="choice = index"
            >{{ item.title }}</NButton>
          </div>
          <LibraryPreview :doc="doc" :node="block" :assets="assets" />
        </template>
        <template v-else>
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
          <NRadioGroup v-if="collection.length" v-model:value="filter" size="small" aria-label="筛选组件">
            <NRadioButton value="all">全部</NRadioButton>
            <NRadioButton value="variants">有变体</NRadioButton>
            <NRadioButton value="props">有属性</NRadioButton>
            <NRadioButton value="used">已关联</NRadioButton>
          </NRadioGroup>
          <template v-if="current && preview">
            <NSelect
              aria-label="搜索项目组件"
              :input-props="{ 'aria-label': '搜索项目组件' }"
              filterable
              :value="current.value"
              :options="filtered"
              @update:value="chosen = $event"
              placeholder="按名称或页面搜索"
            />
            <div class="reuse-summary" role="status">
              <span class="reuse-origin">来源：{{ current.page }} · {{ labels[current.source.kind] }}</span>
              <span>{{ current.count }} 个关联实例</span>
              <span v-if="current.source.componentProps?.length">{{ current.source.componentProps.length }} 个组件属性</span>
              <NButton v-if="onLocate" text type="primary" size="small" @click="revealSource">
                <template #icon><IconLocation aria-hidden="true" /></template>定位源图层
              </NButton>
            </div>
            <NSelect
              v-if="variants.length > 1"
              v-model:value="variant"
              aria-label="预览外观变体"
              :options="variants"
              :menu-props="{ role: 'listbox', 'aria-label': '可选外观' }"
              :node-props="option => ({ role: 'option', 'aria-selected': variant === option.value })"
            />
            <ComponentSlots v-if="current.source.componentProps?.length && page && editor"
              :source="current.source" :values="values" @change="values = $event" />
            <LibraryPreview :doc="doc" :node="preview" :assets="assets" />
            <ComponentImpact :doc="doc" :id="current.value" :can-locate="!!onLocate"
              @locate="(pageId, id) => { show = false; emit('locate', pageId, id) }" />
            <template v-if="canNest && current.value !== node?.id">
              <NSelect v-if="slots.length > 1" aria-label="嵌入目标插槽" :options="slots"
                :value="slot?.value" @update:value="slotId = $event" />
              <NAlert v-if="nesting?.error" type="warning" role="alert">{{ nesting.error }}</NAlert>
            </template>
            <div class="reuse-export">
              <NButton size="small" @click="download">
                <template #icon><IconDownload aria-hidden="true" /></template>导出组件
              </NButton>
              <span class="reuse-reason">文件含所引用的变量值、上传图片和嵌套源。</span>
            </div>
            <NAlert v-if="error" role="alert" type="warning">{{ error }}</NAlert>
          </template>
          <NEmpty v-else class="reuse-empty" :description="collection.length ? '没有匹配的组件' : '项目暂无可复用组件'" />
        </template>
        <span v-if="locked" class="reuse-reason">请先解锁选区或取消多选后再插入。</span>
      </div>
      <template #footer v-if="view === 'blocks' || (view === 'project' && current)">
        <NButton v-if="view === 'blocks'" type="primary" block :disabled="locked" @click="insertBlock">
          <template #icon><IconPlus aria-hidden="true" /></template>插入{{ block?.text }}
        </NButton>
        <div v-else-if="current && preview" class="reuse-actions">
          <NButton
            v-if="canNest && node"
            class="reuse-nest"
            :disabled="locked || !nesting?.command"
            @click="nesting?.command && execute(nesting.command)"
          >
            <template #icon><IconLink aria-hidden="true" /></template>嵌入选中源容器
          </NButton>
          <NButton block :disabled="locked" @click="emit('apply', preview)">
            <template #icon><IconPlus aria-hidden="true" /></template>插入独立副本
          </NButton>
          <NButton type="primary" block :disabled="locked" @click="link">
            <template #icon><IconLink aria-hidden="true" /></template>插入关联实例
          </NButton>
        </div>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>
<style scoped>
.reuse-content {
  container-type: inline-size;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
}
/* 四个等长入口均分可用宽度，给每项的边框和分隔线留出空间。 */
.reuse-content .reuse-tab {
  padding-inline: clamp(2px, 12.5cqi - 2em - 1px, 14px);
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
.reuse-blocks, .reuse-export {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.reuse-export {
  justify-content: space-between;
}
.reuse-empty {
  margin-top: 60px;
}
</style>
