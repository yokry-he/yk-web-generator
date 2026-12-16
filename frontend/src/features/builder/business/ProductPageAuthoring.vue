<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { NButton, NSelect } from 'naive-ui'
import type { BuilderDocument, BuilderPage } from '../core/types'
import type { PublicBuilderCommand } from '../core/commands'
import { PRODUCT_MANAGEMENT_KEY, PRODUCT_MANAGEMENT_ROUTE, isManagementComponent, isManagementPage } from '../core/managementPage'
import { createPaletteNode } from '../canvas/createComponentNode'
import type { TemplatePackage } from '../packages/types'
import { businessPreviewKey } from './previewContext'
import { subtree } from '../project/authoring'
import { createBusinessApi, type ProductAction } from './api'

const props = defineProps<{
  document: BuilderDocument
  page: BuilderPage
  selectedNodeId: string | null
  createPage: (sortOrder: number, mode: 'blank' | 'copy') => BuilderPage
  canCreate: boolean
  templatePackage: TemplatePackage
  actionRevision: number
}>()
const emit = defineEmits<{dispatch: [command: PublicBuilderCommand]; selectNode: [id: string]; selectPage: [id: string]}>()
const api = createBusinessApi()
const samples = inject(businessPreviewKey, null)?.actions
const reservedPage = computed(() => props.document.pages.find(p => p.routePath === PRODUCT_MANAGEMENT_ROUTE))
const managementPage = computed(() => {
  const page = reservedPage.value
  return page && isManagementPage(page) ? page : undefined
})
const onManagement = computed(() => props.page.routePath === PRODUCT_MANAGEMENT_ROUTE)
const nodes = computed(() => onManagement.value ? [...subtree(props.page.root)].filter(n => isManagementComponent(n.componentType)) : [])
const node = computed(() => nodes.value.find(n => n.id === props.selectedNodeId))
const nodeOptions = computed(() => {
  const counts = new Map<string, number>()
  return nodes.value.map(n => {
    const name = n.editor.label || (n.componentType === 'business.table' ? '商品表格' : '商品编辑表单')
    const count = (counts.get(name) ?? 0) + 1
    counts.set(name, count)
    return { value:n.id, label:count === 1 ? name : name + '（' + count + '）' }
  })
})
const actions = ref<ProductAction[]>([])
const state = ref<'loading'|'ready'|'error'>('loading')
const actionID = ref<string | null>(null)
const retries = ref(0)
const currentAction = computed(() => actions.value.find(a => a.id === actionID.value))
watch([onManagement, () => props.document.id, () => props.actionRevision, retries], async ([active], _, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  if (!active) return
  state.value = 'loading'
  try {
    const result = await api.actions(props.document.id)
    if (current) { actions.value = result.actions; state.value = 'ready' }
  } catch { if (current) state.value = 'error' }
}, {immediate:true})
watch([() => node.value?.id, () => node.value?.props.actionId], () => {
  actionID.value = typeof node.value?.props.actionId === 'string' && node.value.props.actionId || null
}, {immediate:true})
function create() {
  if (!props.canCreate || reservedPage.value) return
  const page = props.createPage(props.document.pages.length, 'blank')
  const container = [...subtree(page.root)].find(n => n.componentType === 'layout.container')
  const grid = props.templatePackage.editorComponents.get('layout.grid')
  if (!container || !grid) throw new Error('商品管理页缺少网格布局')
  container.children.default.push(createPaletteNode({...props.document, pages:[...props.document.pages, page]}, props.templatePackage, grid))
  emit('dispatch', {type:'AddPage',page:{...page, key:PRODUCT_MANAGEMENT_KEY, title:'商品管理',
    routePath:PRODUCT_MANAGEMENT_ROUTE, seo:{...page.seo,title:'商品管理'}}})
}
function bind(value: string) {
  if (node.value && !node.value.editor.locked) emit('dispatch',{type:'UpdateProps',nodeId:node.value.id,patch:{actionId:value}})
}
</script>

<template>
  <section class="business-panel" aria-label="商品管理页">
    <h3 class="business-title">商品管理页</h3>
    <NButton v-if="!reservedPage" data-manage-create-page :disabled="!canCreate" @click="create">创建商品管理页</NButton>
    <p v-else-if="!managementPage" class="business-note">已有页面使用 /manage/products。添加商品表格将把此页改为仅成员可访问的管理页。</p>
    <NButton v-if="reservedPage && !onManagement" @click="emit('selectPage', reservedPage.id)">编辑此页</NButton>
    <template v-if="onManagement">
      <p v-if="!nodes.length" class="business-note">从组件面板拖入商品表格或商品编辑表单。两者一起使用时，请绑定同一商品操作。</p>
      <label v-else class="business-field">管理组件
        <NSelect data-manage-node :options="nodeOptions" :value="node?.id ?? null" aria-label="管理组件"
          placeholder="选择组件" @update:value="emit('selectNode', $event)" />
      </label>
      <p v-if="state === 'error'" role="alert" class="business-note">商品操作目录读取失败。</p>
      <NButton v-if="state === 'error'" size="small" @click="retries++">重新读取商品操作</NButton>
      <template v-else-if="node">
        <label class="business-field">商品操作
          <NSelect data-manage-action :value="currentAction?.id ?? null" @update:value="actionID = $event" aria-label="商品操作" placeholder="选择已注册的商品操作"
            :options="actions.map(a => ({value:a.id,label:a.name}))" :loading="state === 'loading'" :disabled="node.editor.locked" />
        </label>
        <p v-if="state === 'ready' && node.props.actionId && !actions.some(a => a.id === node?.props.actionId)" role="status" class="business-note">已绑定的操作当前不可用，请检查写入连接或重新绑定。</p>
        <p v-else-if="state === 'ready' && !actions.length" class="business-note">请管理员先注册商品操作。</p>
        <NButton type="primary" data-manage-bind :disabled="state !== 'ready' || !currentAction || node.editor.locked" @click="bind(currentAction!.id)">绑定商品操作</NButton>
        <NButton v-if="samples && node.props.actionId" size="small" :disabled="samples.states.get(String(node.props.actionId))?.status === 'loading'"
          @click="samples.load(String(node.props.actionId), true)">刷新商品预览</NButton>
        <NButton v-if="node.props.actionId" size="small" :disabled="node.editor.locked" @click="bind('')">解除商品操作绑定</NButton>
      </template>
    </template>
    <a v-if="managementPage" data-manage-live :href="'/manage/' + encodeURIComponent(document.id) + '/products'" target="_blank" rel="noopener">打开已发布的商品管理页</a>
  </section>
</template>
