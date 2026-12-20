<script setup lang="ts">
import { computed, h, ref, useId, watch, type Component } from 'vue'
import { NButton, NDropdown, NInput, NModal, NText, type DropdownOption, type InputInst } from 'naive-ui'
import {
  IconArrowDown,
  IconArrowUp,
  IconCopy,
  IconDelete,
  IconEdit,
  IconMore,
  IconPlus,
} from '@arco-design/web-vue/es/icon'
import type { Command, DesignPage } from './model'
import { blankPage } from './pages'

const props = defineProps<{ pages: DesignPage[]; page: DesignPage }>()
const emit = defineEmits<{ pageCommand: [command: Command] }>()

const menuOpen = ref(false)
const dialogOpen = ref(false)
const titles = { addPage: '新增页面', renamePage: '重命名页面', removePage: '删除页面' }
const action = ref<keyof typeof titles>('addPage')
const input = ref<InputInst | null>(null)
const errorId = useId()
const draft = ref<string | null>(null)
const name = computed(() => draft.value?.trim() ?? '')
const index = computed(() => props.pages.findIndex((p) => p.id === props.page.id))
const full = computed(() => props.pages.length >= 40)

function menuItem(key: string, label: string, icon: Component, disabled = false) {
  return {
    key,
    label,
    icon: () => h(icon, { 'aria-hidden': true }),
    disabled,
    props: { role: 'menuitem', 'aria-disabled': disabled },
  }
}

const options = computed<DropdownOption[]>(() => [
  menuItem('addPage', titles.addPage, IconPlus, full.value),
  menuItem('renamePage', titles.renamePage, IconEdit),
  menuItem('duplicatePage', '复制页面', IconCopy, full.value),
  { type: 'divider', key: 'order' },
  menuItem('up', '上移页面', IconArrowUp, index.value <= 0),
  menuItem('down', '下移页面', IconArrowDown, index.value >= props.pages.length - 1),
  { type: 'divider', key: 'delete' },
  menuItem('removePage', titles.removePage, IconDelete, props.pages.length <= 1),
])

// 切页后不把上一个页面的命名或删除确认应用到新页面。
watch(
  () => props.page.id,
  () => {
    menuOpen.value = false
    dialogOpen.value = false
  },
)

function dismissMenu(event: KeyboardEvent) {
  if (!menuOpen.value) return
  // 窄屏时先收起菜单，下一次 Escape 才交给外层抽屉。
  event.stopPropagation()
  menuOpen.value = false
}

function select(key: string) {
  if (index.value < 0 || options.value.find((item) => item.key === key)?.disabled) return
  const { id } = props.page
  if (key === 'up' || key === 'down') {
    // 页面移动使用最终下标，不是节点拖放的插入槽位。
    emit('pageCommand', { type: 'movePage', id, index: index.value + (key === 'up' ? -1 : 1) })
  } else if (key === 'duplicatePage') {
    const names = new Set(props.pages.map((p) => p.name.trim()))
    const base = props.page.name.trim() + ' 副本'
    let copy = base
    for (let n = 2; names.has(copy); n++) copy = base + ' ' + n
    emit('pageCommand', { type: 'duplicatePage', id, name: copy })
  } else if (key === 'addPage' || key === 'renamePage' || key === 'removePage') {
    action.value = key
    draft.value = key === 'renamePage' ? props.page.name : null
    dialogOpen.value = true
  }
}

const error = computed(() => {
  if (action.value === 'removePage') return props.pages.length <= 1 ? '至少保留一个页面' : ''
  if (action.value === 'addPage' && full.value) return '最多添加 40 个页面'
  if (draft.value === null) return ''
  if (!name.value) return '页面名称不能为空'
  const except = action.value === 'renamePage' ? props.page.id : undefined
  return props.pages.some((p) => p.id !== except && p.name.trim() === name.value) ? '页面名称不能重复' : ''
})
const canConfirm = computed(() => {
  if (index.value < 0 || error.value) return false
  if (action.value === 'removePage') return true
  return !!name.value && (action.value !== 'renamePage' || name.value !== props.page.name.trim())
})

function confirm() {
  if (!dialogOpen.value || !canConfirm.value) return
  const id = props.page.id
  if (action.value === 'addPage') emit('pageCommand', { type: 'addPage', page: blankPage(name.value) })
  else if (action.value === 'renamePage') emit('pageCommand', { type: 'renamePage', id, name: name.value })
  else emit('pageCommand', { type: 'removePage', id })
  dialogOpen.value = false
}
</script>

<template>
  <NDropdown
    v-model:show="menuOpen"
    placement="bottom-end"
    trigger="click"
    role="menu"
    aria-label="页面管理"
    :options="options"
    @select="select"
  >
    <NButton
      quaternary
      native-focus-behavior
      class="icon-tool"
      title="页面管理"
      aria-label="页面管理"
      aria-haspopup="menu"
      :aria-expanded="menuOpen"
      @keydown.esc="dismissMenu"
      @keydown.tab="menuOpen = false"
      @keydown.delete.stop
    >
      <template #icon><IconMore aria-hidden="true" /></template>
    </NButton>
  </NDropdown>
  <NModal
    v-model:show="dialogOpen"
    preset="card"
    class="dialog"
    :title="titles[action]"
    :aria-label="titles[action]"
    :closable="false"
    @after-enter="input?.select()"
    @keydown.delete.stop
  >
    <div v-if="action === 'removePage'" class="layer-page-warning">
      确认删除「{{ page.name }}」？页面内容和指向该页的内部链接将一并移除。
    </div>
    <label v-else class="field">
      页面名称
      <NInput
        ref="input"
        v-model:value="draft"
        placeholder="输入页面名称"
        :status="error ? 'error' : undefined"
        :input-props="{
          'aria-label': '页面名称',
          'aria-invalid': !!error,
          'aria-describedby': error ? errorId : undefined,
        }"
        @keydown.enter="!$event.isComposing && confirm()"
      />
    </label>
    <NText v-if="error" :id="errorId" type="error" role="alert">{{ error }}</NText>
    <template #footer>
      <div class="layer-page-actions">
        <NButton @click="dialogOpen = false">取消</NButton>
        <NButton :type="action === 'removePage' ? 'error' : 'primary'" :disabled="!canConfirm" @click="confirm">
          {{ action === 'removePage' ? '确认删除' : '确定' }}
        </NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.layer-page-warning {
  overflow-wrap: anywhere;
}
.layer-page-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
