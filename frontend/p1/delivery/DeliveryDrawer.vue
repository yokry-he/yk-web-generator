<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { NButton, NDrawer, NDrawerContent, NAlert, NInputNumber, NCheckbox, NCheckboxGroup } from 'naive-ui'
import { IconCheckCircle, IconDownload, IconFile, IconStorage, IconCode } from '@arco-design/web-vue/es/icon'
import { canEdit, snapshot, type Project } from '../studio'
import { useAssets } from '../designer/assets'
import { planDelivery } from './manifest'
import PreflightReport from './PreflightReport.vue'
import ApiWorkbench from './ApiWorkbench.vue'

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
const port = ref<number | null>(8080)
const feeds = ref<string[]>([])
const models = computed(() => props.project.design?.collections ?? [])
const local = computed(() => plan.value?.snapshots.filter(item =>
  !item.reason && !models.value.some(model => model.publish && model.key === item.feed)) ?? [])
const reviews = computed(() => plan.value?.forms.filter(form => form.records?.workflow === 'review').length)
const validPort = computed(() => port.value !== null && Number.isInteger(port.value) && port.value >= 1 && port.value <= 65535)
const missing = computed(() => plan.value?.site.builtins.some((k) => !assets.value[k]))
let current: AbortController | undefined
function invalidate() {
  current?.abort()
  busy.value = false
  status.value = ''
  failure.value = ''
}
watch(plan, () => {
  feeds.value = []
  port.value = 8080
}, { flush: 'sync' })
watch([plan, port, feeds, canEdit, show], invalidate, { flush: 'sync' })
onBeforeUnmount(invalidate)

async function download() {
  if (!canEdit.value || !plan.value || busy.value || !show.value || !validPort.value || !port.value) return
  invalidate()
  const controller = (current = new AbortController())
  busy.value = true
  const saved = snapshot(props.project)
  const options = { port: port.value, feeds: [...feeds.value] }
  try {
    const { pack } = await import('./pack')
    const { blob, extension } = await pack(saved, assets.value, controller.signal, options)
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
                  ? [plan.bookings && '预约管理', plan.forms.length && '表单收件', models.length && '内容管理'].filter(Boolean).join('、')
                  : plan.snapshots.length ? '公开数据读取' : '纯静态'
              }}
            </dd>
            <dt class="delivery-key"><IconCode aria-hidden="true" />独立工程</dt>
            <dd class="delivery-value">{{ plan.dynamic || feeds.length ? 'Vue + Go' : 'Vue · 可选 Go 托管' }}</dd>
          </dl>
          <PreflightReport :plan="plan" :assets="assets" />
          <section class="delivery-environment" aria-label="运行环境">
            <h3 class="delivery-heading">运行环境</h3>
            <p class="delivery-note">Node 22.13+ 或 24 · npm · Go 1.24+</p>
            <div class="delivery-port">
              <span>本机端口</span>
              <NInputNumber v-model:value="port" :min="1" :max="65535" :precision="0" :disabled="busy"
                :input-props="{ 'aria-label': '本机端口' }" class="delivery-number" />
            </div>
            <p v-if="!validPort" class="delivery-note" role="alert">请输入 1 至 65535 的端口。</p>
            <template v-if="models.length">
              <strong>内容管理 · {{ models.length }} 个集合</strong>
              <p v-for="model in models" :key="model.key" class="delivery-note">
                {{ model.name }} · {{ model.publish ? model.key + ' 公开列：' + model.publish.label + '、' + model.publish.value : '仅后台可见' }}
              </p>
              <p class="delivery-note">在服务端配置 STUDIO_CMS_USERS 后启用 /cms/，公开列仅返回已发布记录。</p>
            </template>
            <template v-if="plan.snapshots.length">
              <strong>本地公开快照</strong>
              <NCheckboxGroup v-if="local.length" v-model:value="feeds" class="delivery-feeds" :disabled="busy">
                <NCheckbox v-for="item in local" :key="item.feed" :value="item.feed">
                  {{ item.feed }} · {{ item.rows.length }} 行
                </NCheckbox>
              </NCheckboxGroup>
              <ApiWorkbench :sources="local.filter(item => !feeds.includes(item.feed))" :disabled="busy" />
              <p class="delivery-note">
                <template v-if="feeds.length">Go 提供 {{ feeds.length }} 个只读接口。</template>
                <template v-if="feeds.length < plan.snapshots.length">{{ plan.snapshots.length - feeds.length }} 个数据源由 CMS 或同源接口提供。</template>
                读取失败时显示随包快照。
              </p>
            </template>
            <code v-if="validPort" class="delivery-command">STUDIO_ADDR=127.0.0.1:{{ port }} STUDIO_PUBLIC_DATASETS={{ feeds.join(',') }} npm start</code>
            <p class="delivery-note">配置仅写入 runtime.example，启动时需显式加载。密码和业务目录由运行环境单独提供。</p>
            <NAlert v-if="reviews" type="warning">
              {{ reviews }} 张表单需要店员审核。启动前注入 STUDIO_STAFF_PASSWORD 才能访问 /api/staff/。
            </NAlert>
          </section>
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
        <NButton type="primary" block :loading="busy" :disabled="!canEdit || !plan || missing || !validPort" @click="download">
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
  grid-template-columns: minmax(0, 1fr);
  gap: 22px;
  color: var(--body);
  overflow-wrap: anywhere;
}
.delivery-environment,
.delivery-feeds {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
.delivery-heading { margin: 0; }
.delivery-feeds {
  max-height: 180px;
  overflow: auto;
  padding: 3px;
}
.delivery-port {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
.delivery-number { width: 148px; }
.delivery-command {
  padding: 10px 12px;
  border-left: 2px solid var(--accent);
  background: var(--line);
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  user-select: all;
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
