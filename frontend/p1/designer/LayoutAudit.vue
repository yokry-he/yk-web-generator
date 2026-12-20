<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { NAlert, NButton, NDrawer, NDrawerContent, NEmpty, NPagination } from 'naive-ui'
import { IconClose, IconLeft, IconLocation, IconRefresh, IconRight } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { auditLayout, issueTitles, type LayoutAuditInput } from './layoutAudit'

const props = defineProps<LayoutAuditInput>()
const emit = defineEmits<{ locate: [id: string]; close: [] }>()
const devices = { desktop: '桌面端', tablet: '平板端', mobile: '移动端' }
const show = ref(false)
const checking = ref(false)
const message = ref('')
const result = shallowRef<ReturnType<typeof auditLayout>>()
const pageSize = 8
const current = ref(1)
const list = ref<HTMLElement>()
const entries = computed(() =>
  result.value?.issues.slice((current.value - 1) * pageSize, current.value * pageSize),
)
let frame: number

function check() {
  if (!show.value || checking.value) return
  checking.value = true
  result.value = null
  message.value = ''
  current.value = 1
  // 等画布提交本轮 DOM 后集中读取，复检期间合并重复点击。
  frame = requestAnimationFrame(() => {
    if (!show.value) return
    try {
      result.value = auditLayout(props)
      if (!result.value) message.value = '画布尚未就绪，请稍后复检。'
    } catch {
      message.value = '布局检查失败，请重新打开画布后复检。'
    } finally {
      checking.value = false
    }
  })
}

onMounted(() => {
  show.value = true
  check()
})
onBeforeUnmount(() => cancelAnimationFrame(frame))
// 页面使用不可变更新；仅让旧快照失效，不跟随编辑或切换断点反复测量。
watch([() => props.page, () => props.device, () => props.zoom, () => props.viewport], () => {
  if (!show.value || checking.value) return
  result.value = null
  message.value = '画布已变化，请复检。'
})

async function turnPage(page: number) {
  current.value = page
  await nextTick()
  list.value?.focus({ preventScroll: true })
  list.value?.scrollIntoView({ block: 'start' })
}

function locate(id: string) {
  if (!show.value || !result.value) return
  show.value = false
  emit('locate', id)
}
</script>

<template>
  <NDrawer
    v-model:show="show"
    placement="right"
    width="min(400px, 96vw)"
    aria-label="布局检查"
    @after-leave="emit('close')"
  >
    <NDrawerContent
      :header-style="{ padding: '12px 16px' }"
      :body-content-style="{ padding: '16px' }"
      :footer-style="{ justifyContent: 'center', padding: '12px 8px' }"
    >
      <template #header>
        <div class="audit-header">
          <span class="audit-title">布局检查</span>
          <NButton size="small" :loading="checking" @click="check">
            <template #icon><IconRefresh aria-hidden="true" /></template>
            复检
          </NButton>
          <Tool label="关闭布局检查" @click="show = false"><IconClose aria-hidden="true" /></Tool>
        </div>
      </template>
      <div class="audit-body">
        <div class="audit-status" role="status" aria-atomic="true">
          {{ devices[device] }}
          <template v-if="checking"> · 正在检查…</template>
          <template v-else-if="result">
            · 已检查 {{ result.checked }} 个图层 · {{ result.issues.length }} 项提示
          </template>
        </div>
        <NAlert v-if="message" type="warning" :show-icon="false" role="alert">{{ message }}</NAlert>
        <ul
          v-else-if="entries?.length"
          ref="list"
          class="audit-list"
          tabindex="-1"
          :aria-label="'布局问题第 ' + current + ' 页'"
        >
          <li v-for="(issue, index) in entries" :key="index" class="audit-entry">
            <NButton
              block
              text
              class="audit-locate"
              :aria-label="'定位图层：' + issue.label + '，' + issueTitles[issue.kind] + '，' + issue.detail"
              @click="locate(issue.id)"
            >
              <span class="audit-row">
                <span class="audit-kind">{{ issueTitles[issue.kind] }}</span>
                <span class="audit-name">{{ issue.label }}</span>
                <span class="audit-detail">{{ issue.detail }}</span>
                <IconLocation class="audit-icon" aria-hidden="true" />
              </span>
            </NButton>
          </li>
        </ul>
        <NEmpty
          v-else-if="result"
          class="audit-empty"
          :description="result.checked ? '未发现布局问题' : '暂无可检查的图层'"
        />
      </div>
      <template v-if="result && result.issues.length > pageSize" #footer>
        <NPagination
          :page="current"
          size="small"
          :item-count="result.issues.length"
          :page-size="pageSize"
          :page-slot="5"
          :theme-overrides="{ itemPaddingSmall: '0', itemMarginSmall: '0 0 0 4px' }"
          @update:page="turnPage"
        >
          <template #prev>
            <NButton text :disabled="current === 1" aria-label="上一页">
              <template #icon><IconLeft aria-hidden="true" /></template>
            </NButton>
          </template>
          <template #label="{ node, type, active }">
            <NButton
              text
              size="small"
              :aria-current="active ? 'page' : undefined"
              :aria-label="
                type === 'page' ? '第 ' + node + ' 页' : type === 'fast-forward' ? '向后翻页' : '向前翻页'
              "
              >{{ type === 'page' ? node : '...' }}</NButton
            >
          </template>
          <template #next="{ pageCount }">
            <NButton text :disabled="current === pageCount" aria-label="下一页">
              <template #icon><IconRight aria-hidden="true" /></template>
            </NButton>
          </template>
        </NPagination>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>

<style scoped>
.audit-header {
  display: flex;
  align-items: center;
  gap: 8px;
}
.audit-title {
  flex: 1;
  color: var(--ink);
}
.audit-body,
.audit-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}
.audit-body {
  gap: 12px;
}
.audit-status,
.audit-detail {
  font-size: 13px;
  color: var(--muted);
}
.audit-list {
  list-style: none;
  padding: 0;
  margin: 0;
}
.audit-entry {
  border-top: 1px solid var(--line);
}
.audit-locate.n-button {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  height: auto;
  padding: 12px 8px;
  border-radius: 6px;
}
.audit-locate:hover,
.audit-locate:focus-visible {
  background: var(--wash);
}
.audit-row {
  width: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 20px;
  gap: 2px 12px;
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: start;
  line-height: 1.5;
}
.audit-kind {
  color: var(--ink);
  font-weight: 600;
}
.audit-name {
  color: var(--body);
}
.audit-icon {
  grid-area: 1 / 2 / 4;
  align-self: center;
  width: 18px;
  height: 18px;
  color: var(--accent);
}
.audit-empty {
  margin-block: 48px;
}
</style>
