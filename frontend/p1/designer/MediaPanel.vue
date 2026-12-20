<script setup lang="ts">
import { computed, h, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, watchPostEffect } from 'vue'
import {
  NAlert,
  NButton,
  NDrawer,
  NDrawerContent,
  NDropdown,
  NEmpty,
  NInput,
  NModal,
  NPagination,
  NSelect,
  NSlider,
  type InputInst,
} from 'naive-ui'
import {
  IconDelete,
  IconEdit,
  IconLeft,
  IconMore,
  IconRight,
  IconSearch,
  IconStar,
  IconStarFill,
  IconUpload,
} from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import type { DesignDoc, MediaItem } from './model'
import { assetUrl } from './canvasStyle'
import { builtinNames, componentTitle } from './reusableCatalog'
import { maxMediaCount, mediaBatchProblem, mediaFields, mediaRoom, mediaUsage, validMedia, validMediaName } from './media'
import { acceptedImages, cropRegion, decodeMedia, encodeMedia, imageTitle, paintMedia } from './mediaImage'
import MediaBatch from './MediaBatch.vue'
import MediaReferences from './MediaReferences.vue'

const props = defineProps<{
  doc: DesignDoc
  assets: Record<string, string>
  canApply: boolean
  uploadBudget?: number
  onLocate?: (pageId: string, nodeId: string) => void
}>()
const emit = defineEmits<{
  close: []
  change: [media: MediaItem[]]
  apply: [id: string]
  locate: [pageId: string, nodeId: string]
}>()
const show = ref(false)
onMounted(() => (show.value = true))
const media = computed(() => props.doc.media ?? [])
const valid = computed(() => validMedia(media.value))
const remaining = computed(() => mediaRoom(media.value, props.uploadBudget))
const remainingKB = computed(() =>
  remaining.value > 0 && remaining.value < 1024 ? '< 1' : Math.floor(remaining.value / 1024),
)
const references = computed(() => mediaUsage(props.doc, componentTitle))
const usageId = ref('')
const batch = shallowRef<File[]>()
const drop = ref<HTMLElement>()
let usageTrigger: HTMLElement | null = null
function inspectUsage(id: string, event: MouseEvent) {
  usageTrigger = event.currentTarget as HTMLElement
  usageId.value = id
}
async function closeUsage() {
  usageId.value = ''
  await nextTick()
  if (show.value) (usageTrigger?.isConnected ? usageTrigger : grid.value)?.focus()
  usageTrigger = null
}
function locate(pageId: string, nodeId: string) {
  if (!props.onLocate) return
  usageId.value = ''
  show.value = false
  emit('locate', pageId, nodeId)
}
const full = computed(() => {
  if (!valid.value) return '素材数据无效，请检查项目文档'
  if (media.value.length >= maxMediaCount) return '项目最多保存 24 张上传图片'
  if (!remaining.value) return '项目可用容量不足，暂时无法上传图片'
  return ''
})

const library = computed(() => {
  // 父组件可传入基础表或已经合并的表；上传项的元数据和内容始终取自文档。
  const builtins = Object.keys(props.assets).flatMap((id) => {
    if (id.startsWith('upload-')) return []
    const src = assetUrl(props.assets, id)
    return src ? [{ id, src, name: builtinNames[id] ?? id, favorite: false, builtin: true }] : []
  })
  const uploads = valid.value ? media.value.map((item) => ({ ...item, builtin: false })) : []
  return [...uploads, ...builtins]
})
const usage = computed(() => library.value.find((item) => item.id === usageId.value))
const query = ref('')
const filter = ref('all')
const filters = [
  { label: '全部素材', value: 'all' },
  { label: '已上传', value: 'uploads' },
  { label: '已收藏', value: 'favorite' },
  { label: '使用中', value: 'used' },
  { label: '组件引用', value: 'component' },
  ...Object.entries(mediaFields).map(([value, label]) => ({ value, label })),
  { label: '未使用', value: 'unused' },
  { label: '内置', value: 'builtin' },
]
const filtered = computed(() => {
  const term = query.value.trim().toLowerCase()
  const byField = Object.hasOwn(mediaFields, filter.value)
  return library.value.filter(({ id, name, favorite, builtin }) => {
    const uses = references.value.get(id) ?? []
    const byName = name.toLowerCase().includes(term) || (builtin && id.toLowerCase().includes(term))
    // 搜索与用途必须命中同一条引用，不能把甲页的名称和乙页的背景拼成一次命中。
    if (!byName || byField || filter.value === 'component') {
      const found = uses.some((row) => {
        if (filter.value === 'component' && !row.component) return false
        if (byField && row.field !== filter.value) return false
        return byName || (row.path + ' ' + row.label).toLowerCase().includes(term)
      })
      if (!found) return false
    }
    switch (filter.value) {
      case 'uploads':
        return !builtin
      case 'favorite':
        return favorite
      case 'used':
        return references.value.has(id)
      case 'unused':
        return !references.value.has(id)
      case 'builtin':
        return builtin
      default:
        return true
    }
  })
})
const pageSize = 6
const page = ref(1)
const grid = ref<HTMLElement>()
watch([query, filter], () => (page.value = 1))
watch(filtered, (items) => (page.value = Math.min(page.value, Math.ceil(items.length / pageSize) || 1)))
const visible = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize))
async function turnPage(value: number) {
  page.value = value
  await nextTick()
  grid.value?.focus({ preventScroll: true })
  grid.value?.scrollIntoView({ block: 'start' })
}

const menu = ref('')
function dismissMenu(event: KeyboardEvent) {
  if (!menu.value) return
  event.stopPropagation()
  menu.value = ''
}
const titles = { upload: '添加图片', rename: '重命名素材', remove: '删除素材' }
const action = ref<keyof typeof titles>('upload')
const editing = ref(false)
const target = ref('')
const current = computed(() => media.value.find((item) => item.id === target.value))
const name = ref('')
const input = ref<InputInst>()
const error = ref('')
const busy = ref(false)
const picker = ref<HTMLInputElement>()
const dragging = ref(false)
const bitmap = shallowRef<ImageBitmap>()
const canvas = ref<HTMLCanvasElement>()
const aspect = ref(0)
const position = ref(50)
const ratios = [
  { label: '原比例', value: 0 },
  { label: '正方形 1:1', value: 1 },
  { label: '横向 4:3', value: 4 / 3 },
  { label: '宽屏 16:9', value: 16 / 9 },
  { label: '竖向 3:4', value: 3 / 4 },
]
const region = computed(() => bitmap.value && cropRegion(bitmap.value, aspect.value, position.value))
const paintError = ref('')
watchPostEffect(() => {
  if (!canvas.value || !bitmap.value || !region.value) return
  try {
    paintMedia(canvas.value, bitmap.value, region.value)
    paintError.value = ''
  } catch {
    paintError.value = '无法绘制图片，请更换图片或浏览器'
  }
})
function release() {
  bitmap.value?.close()
  bitmap.value = undefined
  error.value = ''
}
watch(editing, (open) => {
  if (!open) release()
})
onBeforeUnmount(() => {
  show.value = false
  release()
})

async function upload(files?: FileList | null) {
  dragging.value = false
  if (!show.value || !files?.length || busy.value || editing.value || full.value || batch.value || usage.value) return
  error.value = ''
  if (files.length > 1) {
    if (files.length > maxMediaCount) error.value = '每批最多选择 24 张图片，请分批处理'
    else batch.value = Array.from(files)
    return
  }
  const file = files[0]
  busy.value = true
  try {
    const image = await decodeMedia(file)
    if (!show.value) return image.close()
    bitmap.value = image
    name.value = imageTitle(file)
    aspect.value = 0
    position.value = 50
    action.value = 'upload'
    editing.value = true
  } catch (e) {
    error.value =
      e instanceof Error && !(e instanceof DOMException) ? e.message : '无法读取图片，请检查文件是否损坏'
  } finally {
    busy.value = false
  }
}
function pick() {
  void upload(picker.value?.files)
  if (picker.value) picker.value.value = ''
}

function addItems(staged: MediaItem[]) {
  const issue = mediaBatchProblem(media.value, props.uploadBudget, staged)
  if (issue) {
    error.value = issue
    return false
  }
  emit('change', [...staged, ...media.value])
  query.value = ''
  filter.value = 'all'
  page.value = 1
  return true
}
function submitBatch(staged: MediaItem[]) {
  if (!show.value || !batch.value) return
  addItems(staged)
  void closeBatch()
}
async function closeBatch() {
  batch.value = undefined
  await nextTick()
  if (!show.value) return
  const upload = drop.value?.querySelector<HTMLButtonElement>('.media-upload')
  if (upload && !upload.disabled) upload.focus()
  else grid.value?.focus()
}

function options(id: string) {
  const used = references.value.has(id)
  return [
    { label: '重命名', key: 'rename', icon: () => h(IconEdit), props: { role: 'menuitem' } },
    {
      label: used ? '使用中，无法删除' : '删除',
      key: 'remove',
      icon: () => h(IconDelete),
      disabled: used,
      props: { role: 'menuitem', 'aria-disabled': used },
    },
  ]
}
function edit(key: string, item: MediaItem) {
  menu.value = ''
  if (key !== 'rename' && key !== 'remove') return
  if (key === 'remove' && references.value.has(item.id)) return
  target.value = item.id
  name.value = item.name
  action.value = key
  error.value = ''
  editing.value = true
}
function favorite(id: string) {
  emit(
    'change',
    media.value.map((item) => (item.id === id ? { ...item, favorite: !item.favorite } : item)),
  )
}
const problem = computed(() => {
  if (action.value !== 'upload' && !current.value) return '素材已不存在'
  if (action.value === 'remove') return references.value.has(target.value) ? '素材仍在使用，无法删除' : ''
  if (!validMediaName(name.value.trim())) return '名称不能为空，最多 80 个字符'
  return action.value === 'upload' ? full.value || paintError.value : ''
})
function submitName(event: KeyboardEvent) {
  if (event.isComposing) return
  // 关闭弹窗会同步恢复焦点，阻止同一次回车继续触发素材菜单。
  event.preventDefault()
  void confirm()
}
async function confirm() {
  if (!editing.value || busy.value || problem.value) return
  const title = name.value.trim()
  if (action.value === 'upload') {
    const image = bitmap.value
    if (!image || !canvas.value) return
    busy.value = true
    try {
      const src = await encodeMedia(canvas.value, remaining.value)
      // 编码期间可能已取消、卸载或收到新的文档，始终基于最新素材清单提交。
      if (!show.value || !editing.value || bitmap.value !== image || problem.value) return
      if (!addItems([{ id: 'upload-' + crypto.randomUUID(), name: title, src, favorite: false }])) return
    } catch (e) {
      if (bitmap.value === image) error.value = e instanceof Error ? e.message : '图片处理失败'
      return
    } finally {
      busy.value = false
    }
  } else if (action.value === 'remove') {
    emit(
      'change',
      media.value.filter((item) => item.id !== target.value),
    )
  } else if (title !== current.value?.name) {
    emit(
      'change',
      media.value.map((item) => (item.id === target.value ? { ...item, name: title } : item)),
    )
  }
  editing.value = false
}
</script>

<template>
  <NDrawer
    v-model:show="show"
    placement="right"
    width="min(500px, 100vw)"
    aria-label="素材库"
    :close-on-esc="!editing && !menu && !batch && !usage"
    @after-leave="emit('close')"
  >
    <NDrawerContent title="素材库" closable :body-content-style="{ padding: '16px' }">
      <div class="media-panel" @dragover.prevent @drop.prevent="upload($event.dataTransfer?.files)">
        <div class="media-stats">
          <span>已上传 {{ media.length }} / {{ maxMediaCount }}</span>
          <span v-if="valid">项目可用 {{ remainingKB }} KB</span>
        </div>
        <div
          ref="drop"
          class="media-drop"
          :class="{ 'media-drop-active': dragging }"
          @dragover.prevent="dragging = !full && !busy"
          @dragleave="dragging = false"
        >
          <input ref="picker" type="file" hidden multiple :accept="acceptedImages" @change="pick" />
          <NButton
            block
            dashed
            native-focus-behavior
            class="media-upload"
            :disabled="!!full || busy"
            :loading="busy"
            @click="picker?.click()"
          >
            <template #icon><IconUpload /></template>
            {{ busy ? '正在处理图片' : '上传图片或拖入此处' }}
          </NButton>
          <div class="media-help">PNG、JPG、WebP · 单张不超过 12 MB · 可多选</div>
        </div>
        <NAlert v-if="full || (error && !editing)" type="warning" :show-icon="false" role="alert">
          {{ full || error }}
        </NAlert>
        <div class="media-search">
          <NInput
            v-model:value="query"
            clearable
            placeholder="素材、页面或图层"
            :input-props="{ 'aria-label': '搜索素材' }"
          >
            <template #prefix><IconSearch aria-hidden="true" /></template>
          </NInput>
          <NSelect v-model:value="filter" :options="filters" role="group" aria-label="筛选素材" />
        </div>
        <NEmpty v-if="!visible.length" :description="library.length ? '没有匹配的素材' : '暂无素材'" />
        <div
          v-else
          ref="grid"
          class="media-grid"
          role="group"
          tabindex="-1"
          :aria-label="'素材第 ' + page + ' 页'"
        >
          <article v-for="item in visible" :key="item.id" class="media-card" :aria-label="item.name">
            <img :src="item.src" :alt="item.name" class="media-thumb" draggable="false" />
            <div class="media-info">
              <strong class="media-name" :title="item.name">{{ item.name }}</strong>
              <span class="media-usage">
                {{ item.builtin ? '内置' : '上传' }}
                ·
                <NButton
                  v-if="references.has(item.id)" text type="primary" size="small" native-focus-behavior
                  :aria-label="'查看素材引用 ' + item.name" aria-haspopup="dialog" @click="inspectUsage(item.id, $event)"
                >{{ references.get(item.id)?.length }} 处引用</NButton>
                <template v-else>未使用</template>
              </span>
              <div class="media-actions">
                <NButton
                  size="small"
                  secondary
                  type="primary"
                  :disabled="!canApply"
                  :aria-label="'应用素材 ' + item.name"
                  @click="canApply && emit('apply', item.id)"
                  >应用</NButton
                >
                <template v-if="!item.builtin">
                  <Tool
                    :label="(item.favorite ? '取消收藏 ' : '收藏 ') + item.name"
                    :aria-pressed="item.favorite"
                    native-focus-behavior
                    @click="favorite(item.id)"
                  >
                    <IconStarFill v-if="item.favorite" class="media-star" />
                    <IconStar v-else />
                  </Tool>
                  <NDropdown
                    placement="bottom-end"
                    trigger="click"
                    role="menu"
                    :aria-label="'管理素材 ' + item.name"
                    :show="menu === item.id"
                    :options="options(item.id)"
                    @update:show="menu = $event ? item.id : ''"
                    @select="edit($event, item)"
                  >
                    <NButton
                      quaternary
                      native-focus-behavior
                      class="icon-tool"
                      aria-haspopup="menu"
                      :aria-expanded="menu === item.id"
                      :aria-label="'管理素材 ' + item.name"
                      title="管理素材"
                      @keydown.esc="dismissMenu"
                      @keydown.tab="menu = ''"
                    >
                      <template #icon><IconMore /></template>
                    </NButton>
                  </NDropdown>
                </template>
              </div>
            </div>
          </article>
        </div>
      </div>
      <template v-if="filtered.length > pageSize" #footer>
        <NPagination
          :page="page"
          class="media-pagination"
          :item-count="filtered.length"
          :page-size="pageSize"
          :page-slot="5"
          :theme-overrides="{ itemPaddingMedium: '0', itemMarginMedium: '0 0 0 4px' }"
          @update:page="turnPage"
        >
          <template #prev>
            <NButton size="small" quaternary :disabled="page === 1" aria-label="上一页">
              <template #icon><IconLeft /></template>
            </NButton>
          </template>
          <template #label="{ node, active, type }">
            <NButton
              text
              class="media-page"
              :aria-current="active ? 'page' : undefined"
              :aria-label="
                type === 'page' ? '第 ' + node + ' 页' : type === 'fast-forward' ? '向后翻页' : '向前翻页'
              "
              >{{ type === 'page' ? node : '...' }}</NButton
            >
          </template>
          <template #next="{ pageCount }">
            <NButton size="small" quaternary :disabled="page === pageCount" aria-label="下一页">
              <template #icon><IconRight /></template>
            </NButton>
          </template>
        </NPagination>
      </template>
    </NDrawerContent>
  </NDrawer>
  <MediaBatch
    v-if="batch && show" :files="batch" :media="media" :budget="uploadBudget"
    @cancel="closeBatch" @confirm="submitBatch"
  />
  <MediaReferences
    v-if="usage && show" :name="usage.name" :uses="references.get(usage.id) ?? []"
    :can-locate="!!onLocate" @locate="locate" @close="closeUsage"
  />
  <NModal
    v-model:show="editing"
    preset="card"
    style="width: min(420px, calc(100vw - 24px))"
    :title="titles[action]"
    :aria-label="titles[action]"
    :closable="false"
    @after-enter="input?.select()"
  >
    <div class="media-fields">
      <div v-if="action === 'remove'" class="media-question">确认删除「{{ current?.name }}」？</div>
      <template v-else>
        <template v-if="action === 'upload'">
          <canvas ref="canvas" class="media-preview" role="img" aria-label="裁剪预览" />
          <label class="media-field">
            裁剪比例
            <NSelect
              v-model:value="aspect"
              :disabled="busy"
              :options="ratios"
              role="group"
              aria-label="裁剪比例"
            />
          </label>
          <div v-if="region?.axis" class="media-field" role="group" :aria-label="region.axis">
            {{ region.axis }}
            <NSlider v-model:value="position" :disabled="busy" />
          </div>
        </template>
        <label class="media-field">
          素材名称
          <NInput
            ref="input"
            v-model:value="name"
            :disabled="busy"
            :input-props="{ 'aria-label': '素材名称' }"
            @keydown.enter="submitName"
          />
        </label>
      </template>
      <NAlert v-if="problem || error" type="error" :show-icon="false" role="alert">{{ problem || error }}</NAlert>
    </div>
    <template #footer>
      <div class="media-confirm">
        <NButton @click="editing = false">取消</NButton>
        <NButton
          :type="action === 'remove' ? 'error' : 'primary'"
          :disabled="!!problem || busy"
          :loading="busy"
          @click="confirm"
          >{{ action === 'remove' ? '确认删除' : action === 'upload' ? '添加到素材库' : '保存' }}</NButton
        >
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.media-panel,
.media-fields,
.media-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}
.media-panel {
  container-type: inline-size;
}
.media-stats,
.media-help,
.media-usage {
  color: var(--muted);
  font-size: 13px;
}
.media-stats {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px;
}
.media-drop {
  text-align: center;
}
.media-upload {
  height: 52px;
}
.media-drop-active {
  background: var(--wash);
  outline: 2px solid var(--accent);
}
.media-help {
  margin-top: 6px;
}
.media-search,
.media-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 112px;
  gap: 10px;
  align-items: center;
}
.media-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.media-card {
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
}
.media-thumb,
.media-preview {
  display: block;
  width: 100%;
  height: 108px;
  border-radius: 7px 7px 0 0;
  object-fit: contain;
  background: var(--subtle);
}
.media-info {
  padding: 10px;
  min-width: 0;
}
.media-name {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--ink);
}
.media-actions,
.media-confirm {
  display: flex;
  align-items: center;
  gap: 6px;
}
.media-actions {
  margin-top: 6px;
  min-height: 36px;
}
.media-star {
  color: var(--accent);
}
.media-pagination {
  margin-inline: auto;
}
.media-page {
  width: 28px;
  height: 28px;
}
.media-question {
  overflow-wrap: anywhere;
}
.media-field {
  grid-template-columns: auto minmax(0, 1fr);
}
.media-preview {
  height: min(240px, 32vh);
  border-radius: 6px;
}
.media-confirm {
  justify-content: flex-end;
  gap: 10px;
}
@container (max-width: 365px) {
  .media-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .media-card {
    display: grid;
    grid-template-columns: 36% minmax(0, 1fr);
    align-items: center;
  }
  .media-thumb {
    height: 100%;
    border-radius: 7px 0 0 7px;
  }
}
</style>
