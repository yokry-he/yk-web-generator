<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { NButton, NDrawer, NDrawerContent, NAlert } from 'naive-ui'
import { IconCheckCircle, IconDownload, IconFile, IconStorage, IconCode } from '@arco-design/web-vue/es/icon'
import { canEdit, snapshot, type Project } from '../studio'
import { useAssets } from '../designer/assets'
import { planDelivery } from './manifest'

const props = defineProps<{ project: Project }>()
const emit = defineEmits<{ close: [] }>()
const show = ref(true)
const busy = ref(false)
const assets = useAssets()
const status = ref('')
const failure = ref('')
const check = computed(() => {
  try {
    return { plan: planDelivery(props.project) }
  } catch (e) {
    return { error: e instanceof Error ? e.message : '无法校验项目' }
  }
})
const plan = computed(() => check.value.plan)
const missing = computed(() => plan.value?.site.builtins.some((k) => !assets.value[k]))
let current: AbortController | undefined
function invalidate() {
  current?.abort()
  busy.value = false
  status.value = ''
  failure.value = ''
}
watch([() => props.project, canEdit, show], invalidate, { flush: 'sync' })
onBeforeUnmount(invalidate)

async function download() {
  if (!canEdit.value || !plan.value || busy.value || !show.value) return
  invalidate()
  const controller = (current = new AbortController())
  busy.value = true
  const saved = snapshot(props.project)
  try {
    const { pack } = await import('./pack')
    const { blob, extension } = await pack(saved, assets.value, controller.signal)
    if (controller.signal.aborted || !canEdit.value) return
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download =
      'studio-' +
      saved.name.replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 60) +
      '-' +
      (saved.revision ?? saved.updated) +
      '.' +
      extension
    try {
      a.click()
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 30000)
    }
    status.value = '已生成工程包 · ' + (blob.size / 1024).toFixed(0) + ' KB'
  } catch {
    if (!controller.signal.aborted) failure.value = '打包失败，未生成不完整的工程。请检查图片资源和网络后重试。'
  } finally {
    if (current === controller) busy.value = false
  }
}
</script>

<template>
  <NDrawer v-model:show="show" width="min(460px, 100vw)" placement="right" @after-leave="emit('close')">
    <NDrawerContent title="交付工程" closable>
      <div class="delivery-body">
        <header>
          <h2>{{ project.name }}</h2>
          <div class="delivery-revision">
            {{ project.revision ? '修订 ' + project.revision + ' · ' : ''
            }}{{ new Date(project.updated).toLocaleString('zh-CN') }} 保存
          </div>
        </header>
        <NAlert v-if="check.error" type="error" role="alert">{{ check.error }}</NAlert>
        <template v-else-if="plan">
          <dl class="delivery-summary">
            <dt class="delivery-key"><IconFile aria-hidden="true" />访客页面</dt>
            <dd class="delivery-value">{{ plan.site.design.pages.length }} 页</dd>
            <dt class="delivery-key"><IconStorage aria-hidden="true" />业务服务</dt>
            <dd class="delivery-value">
              {{
                plan.dynamic
                  ? [plan.bookings && '预约管理', plan.forms.length && '表单收件'].filter(Boolean).join('、')
                  : '纯静态'
              }}
            </dd>
            <dt class="delivery-key"><IconCode aria-hidden="true" />独立工程</dt>
            <dd class="delivery-value">{{ plan.dynamic ? 'Vue + Go' : 'Vue · 可选 Go 托管' }}</dd>
          </dl>
          <NAlert v-if="plan.empty.length" type="warning">空白页面：{{ plan.empty.join('、') }}</NAlert>
          <NAlert v-if="plan.unlinked.length" type="warning"
            >从首页没有找到通往以下页面的站内链接：{{
              plan.unlinked.join('、')
            }}。请检查导航或准备直达链接。</NAlert
          >
          <NAlert v-if="missing" type="warning">部分图片尚未就绪。若持续缺失，请返回设计器替换素材。</NAlert>
          <section>
            <h3>交付清单</h3>
            <ul class="delivery-files">
              <li
                v-for="name in [
                  '多页源码与引用的图片',
                  '项目蓝图与依赖锁',
                  plan.dynamic ? '业务服务、店员后台与测试' : '静态构建与本地测试',
                  'Git 版本发布、回退与本机运维台',
                ]"
                :key="name"
                class="delivery-item"
              >
                <IconCheckCircle class="delivery-check" aria-hidden="true" />{{ name }}
              </li>
            </ul>
          </section>
          <NAlert v-if="plan.forms.some((form) => form.records?.workflow === 'review')" type="warning">
            存在待审核流程。启用店员后台后，可在 /api/staff/ 处理申请。
          </NAlert>
          <p class="delivery-note">
            仅导出当前保存的版本。工程包含蓝图、隐藏图层与项目变量，请先检查敏感内容。不会复制工作台账号、业务记录或发布到外网。
          </p>
          <p v-if="plan.dynamic" class="delivery-note">
            工作台预览仍使用样例数据。独立服务启动后，预约和表单才会写入本地数据目录。
          </p>
          <NAlert v-if="failure" type="error" role="alert">{{ failure }}</NAlert>
          <NAlert v-if="status" type="success" role="status"
            >{{ status }}。解压后查看 README.md。本机运维台：<code>node release.mjs ops</code></NAlert
          >
        </template>
      </div>
      <template #footer>
        <NButton type="primary" block :loading="busy" :disabled="!canEdit || !plan || missing" @click="download">
          <template #icon><IconDownload /></template>
          {{ busy ? '正在打包' : status ? '再次下载' : '下载源码包' }}
        </NButton>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>
<style scoped>
.delivery-body {
  display: grid;
  gap: 22px;
  color: var(--body);
  overflow-wrap: anywhere;
}
.delivery-revision {
  color: var(--muted);
  margin-top: 6px;
  font-size: 13px;
}
.delivery-summary {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 16px;
  margin: 0;
  padding: 20px 0;
  border-block: 1px solid var(--line);
}
.delivery-key,
.delivery-item {
  display: flex;
  gap: 9px;
  align-items: center;
}
.delivery-key,
.delivery-note {
  color: var(--muted);
}
.delivery-value {
  margin: 0;
  font-weight: 600;
  text-align: right;
  color: var(--ink);
}
.delivery-files {
  display: grid;
  gap: 12px;
  list-style: none;
  padding: 0;
  margin: 14px 0 0;
}
.delivery-check {
  color: var(--accent);
  flex: none;
}
.delivery-note {
  font-size: 13px;
  line-height: 1.7;
  margin: 0;
}
</style>
