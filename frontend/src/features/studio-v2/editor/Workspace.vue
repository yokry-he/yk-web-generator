<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter, onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { useEventListener, useMediaQuery, createReusableTemplate } from '@vueuse/core'
import { NButton, NDrawer, NDrawerContent, NPopconfirm, NSpin, useMessage } from 'naive-ui'
import IconUndo from '@arco-design/web-vue/es/icon/icon-undo'
import IconRedo from '@arco-design/web-vue/es/icon/icon-redo'
import IconEye from '@arco-design/web-vue/es/icon/icon-eye'
import IconClose from '@arco-design/web-vue/es/icon/icon-close'
import IconDesktop from '@arco-design/web-vue/es/icon/icon-desktop'
import IconMobile from '@arco-design/web-vue/es/icon/icon-mobile'
import IconDownload from '@arco-design/web-vue/es/icon/icon-download'
import IconDown from '@arco-design/web-vue/es/icon/icon-down'
import IconLayers from '@arco-design/web-vue/es/icon/icon-layers'
import IconEdit from '@arco-design/web-vue/es/icon/icon-edit'
import IconArrowUp from '@arco-design/web-vue/es/icon/icon-arrow-up'
import IconCheck from '@arco-design/web-vue/es/icon/icon-check-circle'
import { writeDraft } from '../drafts/storage'
import { createPortfolio, isPortfolio, type Block } from '../model'
import { checkSite, downloadPage, ExportImageError } from '../export'
import PortfolioSite from '../runtime/PortfolioSite.vue'
import Inspector from './Inspector.vue'
import Outline from './Outline.vue'
import Projects from './Projects.vue'
import ToolButton from './ToolButton.vue'
import { label } from './ui'
import { useDocument } from './useDocument'

const props = defineProps<{ owner: string; id: string }>()
const router = useRouter()
const message = useMessage()
const { doc, selected, block, index, state, flush, retry, reload, canUndo, canRedo,
  undo, redo, clear, add, patch, move, remove, rename, theme, invalidLinks, changeLink } = useDocument(props.owner, props.id)
const [DefineOutline, UseOutline] = createReusableTemplate()
const [DefineInspector, UseInspector] = createReusableTemplate()
const compact = useMediaQuery('(max-width: 999px)')
const small = useMediaQuery('(max-width: 599px)')
const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
const drawer = ref<'structure' | 'edit'>()
const preview = ref(false)
const phone = ref(false)
const projects = ref(false)
const downloading = ref(false)
const creating = ref(false)
const canvas = ref<HTMLElement>()
const showTop = ref(false)
const failed = computed(() => state.value === 'conflict' || state.value === 'error')
watch(compact, () => { drawer.value = undefined })
watch(small, () => { phone.value = false })

async function jump(id?: string, smooth = true) {
  await nextTick()
  const area = canvas.value
  if (!area) return
  const item = id ? document.getElementById(id) : null
  const top = item ? item.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop - (preview.value ? 0 : 16) : 0
  area.scrollTo({ top, behavior: smooth && !reduced.value ? 'smooth' : 'instant' })
}

function select(id: string, scroll = false) {
  selected.value = id
  if (compact.value) drawer.value = 'edit'
  if (scroll) void jump(id)
}
function insert(kind: Block['kind']) {
  add(kind)
  select(selected.value, true)
}
function reorder(by: number) {
  move(by)
  void jump(selected.value)
}
function hasInvalidLink() {
  const id = invalidLinks.keys().next().value
  if (!id) return false
  select(id, true)
  void nextTick(() => document.getElementById('block-link')?.focus())
  return true
}
function togglePreview() {
  if (!preview.value && hasInvalidLink()) return
  drawer.value = undefined
  preview.value = !preview.value
  void jump(preview.value ? undefined : selected.value, false)
}
function onScroll() {
  showTop.value = (canvas.value?.scrollTop || 0) > 450
}

async function download() {
  if (downloading.value || hasInvalidLink()) return
  const snapshot = doc.value
  const issue = checkSite(snapshot)
  if (issue) {
    preview.value = false
    if (issue.id) select(issue.id, true)
    else {
      if (compact.value) drawer.value = 'structure'
      await nextTick()
      document.getElementById('site-name')?.focus()
    }
    message.warning(label(issue.reason))
    return
  }
  downloading.value = true
  try {
    await downloadPage(snapshot)
    message.success(label('downloaded'))
  } catch (error) {
    if (error instanceof ExportImageError && doc.value.blocks.some(b => b.id === error.blockId)) {
      preview.value = false
      select(error.blockId, true)
    }
    message.error(label('failed'))
  } finally {
    downloading.value = false
  }
}

async function restore() {
  await reload()
  invalidLinks.clear()
  clear()
  void jump(undefined, false)
}

// 同一组件的参数切换也会卸载当前文档。另存完成后仅允许离开刚才的那份快照。
let copied: typeof doc.value | undefined
async function leave() {
  if (invalidLinks.size && !window.confirm(label('confirmLeave'))) return false
  return doc.value === copied || await flush() || window.confirm(label('offline') + ' ' + label('confirmLeave'))
}
onBeforeRouteUpdate(leave)
onBeforeRouteLeave(to => to.name === 'login' || leave())
async function openProjects() {
  if (hasInvalidLink()) return
  if (await flush()) projects.value = true
  else message.error(label('offline'))
}
async function openProject(id: string) {
  projects.value = false
  if (id !== props.id) await router.push({ name: 'studio-v2', params: { projectId: id } })
}
async function create(title?: string) {
  if (creating.value || hasInvalidLink()) return
  creating.value = true
  const source = doc.value
  const fresh = title ? { ...createPortfolio(), title } : { ...source, title: source.title.slice(0, 54) + ' (2)' }
  const id = crypto.getRandomValues(new Uint32Array(4)).join('-')
  try {
    if (!await writeDraft(props.owner, id, isPortfolio, 0, fresh)) throw new Error('本机项目编号已存在')
    if (!title) copied = source
    await openProject(id)
  } catch {
    message.error(label('error'))
  } finally {
    copied = undefined
    creating.value = false
  }
}

useEventListener(window, 'keydown', event => {
  if (event.isComposing || event.defaultPrevented || projects.value || state.value === 'loading') return
  if (event.key === 'Escape' && preview.value) togglePreview()
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return
  const key = event.key.toLowerCase()
  if (key === 's') {
    event.preventDefault()
    if (!hasInvalidLink()) void flush()
    return
  }
  if (preview.value || (event.target instanceof HTMLElement && event.target.closest('input,textarea,[contenteditable]'))) return
  if (key === 'z' || key === 'y') {
    event.preventDefault()
    if (key === 'y' || event.shiftKey) redo()
    else undo()
  }
})
</script>

<template>
  <div class="v2-studio" :data-preview="preview || undefined">
    <header class="v2-toolbar">
      <div class="v2-identity">
        <RouterLink class="v2-brand" to="/projects" :aria-label="label('back')"><span class="v2-logo">YK</span><span v-if="!compact">Studio</span></RouterLink>
        <NButton class="v2-switch" quaternary :aria-label="label('projects')" :title="doc.title" :disabled="state === 'loading'" @click="openProjects">
          <span class="v2-truncate">{{ doc.title || label('untitled') }}</span><IconDown class="v2-caret" />
        </NButton>
        <span v-if="!failed" role="status" class="v2-status">
          <IconCheck v-if="!invalidLinks.size && state === 'saved'" class="v2-caret" />{{ label(invalidLinks.size ? 'unsaved' : state) }}
        </span>
      </div>
      <div v-if="!small" class="v2-inline v2-center-tools">
        <div v-if="!preview" class="v2-tools">
          <ToolButton :name="label('undo')" :disabled="!canUndo" @click="undo"><IconUndo class="v2-icon" /></ToolButton>
          <ToolButton :name="label('redo')" :disabled="!canRedo" @click="redo"><IconRedo class="v2-icon" /></ToolButton>
        </div>
        <div class="v2-segment">
          <ToolButton :name="label('desktop')" :active="!phone" @click="phone = false"><IconDesktop class="v2-icon" /></ToolButton>
          <ToolButton :name="label('phone')" :active="phone" @click="phone = true"><IconMobile class="v2-icon" /></ToolButton>
        </div>
      </div>
      <div class="v2-actions">
        <NButton class="v2-command" :aria-label="label(preview ? 'exit' : 'preview')" :title="label(preview ? 'exit' : 'preview')" :disabled="state === 'loading'" @click="togglePreview">
          <template #icon><component :is="preview ? IconClose : IconEye" class="v2-icon" /></template>
          <template v-if="!compact">{{ label(preview ? 'exit' : 'preview') }}</template>
        </NButton>
        <NButton class="v2-command" type="primary" :aria-label="label('download')" :title="label('download')" :loading="downloading" :disabled="state === 'loading'" @click="download">
          <template #icon><IconDownload class="v2-icon" /></template>
          <template v-if="!compact">{{ label('download') }}</template>
        </NButton>
      </div>
    </header>
    <div v-if="failed" class="v2-banner" role="alert">
      {{ label(state) }}
      <NButton v-if="state === 'error'" size="small" @click="retry">{{ label('retry') }}</NButton>
      <NPopconfirm v-else :positive-text="label('reload')" :negative-text="label('cancel')" @positive-click="restore">
        <template #trigger><NButton size="small">{{ label('reload') }}</NButton></template>
        {{ label('confirmReload') }}
      </NPopconfirm>
      <NButton size="small" :loading="creating" @click="create()">{{ label('saveCopy') }}</NButton>
    </div>

    <DefineOutline><Outline :doc="doc" :selected="selected" @select="select($event, true)" @add="insert" @theme="theme" @rename="rename" /></DefineOutline>
    <DefineInspector>
      <Inspector v-if="block" :key="block.id" :block="block" :index="index" :count="doc.blocks.length"
        :invalid-link="invalidLinks.get(block.id)" @link="changeLink" @patch="patch" @move="reorder" @remove="remove(); drawer = undefined" />
    </DefineInspector>
    <div v-if="state === 'loading'" class="v2-loading"><NSpin :description="label('loading')" /></div>
    <div v-else class="v2-body">
      <aside v-if="!preview && !compact" class="v2-panel v2-left"><UseOutline /></aside>
      <main ref="canvas" class="v2-canvas" tabindex="0" @scroll.passive="onScroll">
        <div class="v2-paper" :data-phone="phone || undefined">
          <PortfolioSite :doc="doc" :selected="selected" :editing="!preview" @select="select" @jump="jump" />
          <div v-if="!doc.blocks.length && !preview" class="v2-blank">
            <NButton type="primary" secondary @click="insert('hero')">{{ label('emptyBlocks') }}</NButton>
          </div>
        </div>
      </main>
      <NButton v-if="showTop" circle class="v2-top" :aria-label="label('scrollTop')" @click="jump()">
        <template #icon><IconArrowUp class="v2-icon" /></template>
      </NButton>
      <aside v-if="!preview && !compact" class="v2-panel v2-right"><UseInspector /></aside>
    </div>
    <footer v-if="compact && !preview" class="v2-dock">
      <NButton quaternary aria-controls="v2-drawer" :aria-expanded="drawer === 'structure'" @click="drawer = 'structure'">
        <template #icon><IconLayers class="v2-icon" /></template>{{ label('structure') }}
      </NButton>
      <div v-if="small" class="v2-tools">
        <ToolButton :name="label('undo')" :disabled="!canUndo" @click="undo"><IconUndo class="v2-icon" /></ToolButton>
        <ToolButton :name="label('redo')" :disabled="!canRedo" @click="redo"><IconRedo class="v2-icon" /></ToolButton>
      </div>
      <NButton quaternary type="primary" :disabled="!block" aria-controls="v2-drawer" :aria-expanded="drawer === 'edit'" @click="drawer = 'edit'">
        <template #icon><IconEdit class="v2-icon" /></template>{{ label('edit') }}
      </NButton>
    </footer>
    <NDrawer v-if="compact" :show="!!drawer" :width="'min(360px, 96vw)'" :placement="drawer === 'structure' ? 'left' : 'right'"
      :style="{ '--studio-accent': 'var(--n-color-target, #14654f)' }" @update:show="drawer = undefined">
      <NDrawerContent id="v2-drawer" closable :title="label(drawer || 'edit')" :body-content-style="{ padding: '0' }">
        <UseOutline v-if="drawer === 'structure'" /><UseInspector v-else />
      </NDrawerContent>
    </NDrawer>
    <Projects v-if="projects" :owner="owner" :id="id" :busy="creating" @open="openProject" @create="create" @close="projects = false" />
  </div>
</template>
