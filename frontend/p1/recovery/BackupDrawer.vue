<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { NAlert, NButton, NDrawer, NDrawerContent, NInput, NUpload, useMessage, type UploadFileInfo } from 'naive-ui'
import { IconDownload, IconImport, IconUpload } from '@arco-design/web-vue/es/icon'
import { accountMode, ProjectError } from '../repository'
import { account, downloadProject, localConflict, recoveryDestination, saving, session, snapshot, type Project } from '../studio'
import { BackupError, backupFileLimit, freshProject, nameBudget, nameFits, readBackup, suggestedName, validateBackup } from './backup'

const props = defineProps<{ project: Project }>()
const emit = defineEmits<{ close: [created?: string] }>()
const message = useMessage()
const destination = recoveryDestination(props.project)
const show = ref(true)
const reading = ref(false)
const creating = ref(false)
const uncertain = ref(false)
const detail = shallowRef<Project>()
const title = ref('')
const error = ref('')
const filename = ref('')
const target = [account.value?.user.displayName, session.value.names[session.value.space]].filter(Boolean).join(' · ')
const current = computed(destination.current)
const writable = computed(destination.writable)
const titleValid = computed(() => !!title.value.trim() && Array.from(title.value.trim()).length <= 100)
const budget = computed(() => accountMode && detail.value ? nameBudget(detail.value) : undefined)
const oversized = computed(() => budget.value !== undefined && !nameFits(title.value, budget.value))
const blocked = computed(() => !writable.value || saving.value || localConflict.value || uncertain.value || creating.value)
let generation = 0
let created: string | undefined

function clearFile() {
  generation++
  detail.value = undefined
  reading.value = false
  filename.value = ''
  title.value = ''
  error.value = ''
}
watch([show, writable], clearFile, { flush: 'sync' })
onBeforeUnmount(clearFile)

function download() {
  if (!current.value || saving.value) return
  try {
    const project = snapshot(props.project)
    validateBackup(project)
    const bytes = new Blob([JSON.stringify(project, null, 2)]).size
    downloadProject(project)
    if (bytes > backupFileLimit) message.warning('已请求下载，文件超过 4 MiB，当前版本无法直接恢复。')
  } catch (reason) {
    error.value = reason instanceof BackupError ? reason.message : '无法导出项目备份，请检查浏览器下载设置。'
  }
}

// NUpload 只作文件选择器，文件不会进入上传队列。每次重选立即作废上一次预览。
async function choose({ file }: { file: UploadFileInfo }) {
  if (blocked.value || !show.value || !file.file) return false
  clearFile()
  const request = generation
  filename.value = file.file.name
  reading.value = true
  try {
    const project = await readBackup(file.file)
    if (request === generation && writable.value) {
      detail.value = project
      title.value = suggestedName(project.name)
    }
  } catch (reason) {
    if (request === generation)
      error.value = reason instanceof BackupError ? reason.message : '无法校验项目备份，请重新导出。'
  } finally {
    if (request === generation) reading.value = false
  }
  return false
}

const failures: Record<string, string> = {
  conflict: '项目标识冲突或工作区已有更新，未覆盖原稿。请刷新后核对项目列表。',
  localError: '无法安全读取本机工作区，已停止写入。请检查浏览器存储设置。',
  writeFailed: '未能写入本机工作区，请检查浏览器存储权限和剩余空间后重试。',
  invalidProject: '服务端未接受项目内容，请核对备份格式和版本。',
  denied: '账号或编辑权限已变化，请重新登录后再试。',
  expired: '会话已过期，请重新登录后核对项目列表。',
  tooLarge: '项目保存请求超过 1 MiB，请精简项目后重新导出。',
}
async function create() {
  if (!show.value || blocked.value || !detail.value || !titleValid.value || oversized.value) return
  creating.value = true
  error.value = ''
  const request = generation
  try {
    const draft = freshProject(detail.value, title.value, accountMode)
    await destination.create(draft)
    if (request !== generation || !current.value) return
    created = draft.id
    message.success('已恢复为新项目，原项目未修改')
    show.value = false
  } catch (reason) {
    if (request !== generation) return
    if (reason instanceof BackupError) error.value = reason.message
    else if (reason instanceof ProjectError && Object.hasOwn(failures, reason.message))
      error.value = failures[reason.message]
    else {
      // 网络中断不等于服务端未创建，禁止在本次操作中盲目再发一个新 ID。
      uncertain.value = accountMode
      error.value = accountMode ? '无法确认创建结果。请刷新项目列表核对后再操作。' : failures.writeFailed
    }
  } finally {
    creating.value = false
  }
}
</script>

<template>
  <NDrawer v-model:show="show" width="min(460px, 100vw)" aria-label="项目备份"
    :mask-closable="!creating" :close-on-esc="!creating" @after-leave="emit('close', created)">
    <NDrawerContent title="项目备份" :closable="!creating"
      :body-content-style="{ padding: '18px' }"
      :footer-style="{ padding: '12px 18px max(12px, env(safe-area-inset-bottom))' }">
      <div class="backup-stack">
        <NAlert v-if="!current" type="warning" role="alert">项目或账号已变化，请关闭后重新打开。</NAlert>
        <template v-else>
          <section class="backup-section">
            <h3 class="backup-heading">{{ project.name }}</h3>
            <span class="backup-meta">{{ project.pages.length }} 页 · {{ project.design ? '蓝图与设计' : '仅蓝图' }}</span>
            <NButton block :disabled="saving" @click="download">
              <template #icon><IconDownload /></template>导出项目备份
            </NButton>
          </section>
          <section v-if="writable" class="backup-section backup-restore">
            <h3 class="backup-heading">从备份恢复</h3>
            <span class="backup-meta">Studio 项目 JSON，最大 4 MiB{{ accountMode ? '，保存请求不超过 1 MiB' : '' }}。</span>
            <NAlert v-if="localConflict" type="warning" role="alert">工作区已有更新，请刷新后再恢复。</NAlert>
            <NUpload accept=".json,application/json" :default-upload="false" :show-file-list="false"
              :disabled="blocked" :on-before-upload="choose">
              <NButton dashed :disabled="blocked">
                <template #icon><IconUpload /></template>{{ filename ? '重新选择备份' : '选择备份文件' }}
              </NButton>
            </NUpload>
            <span v-if="filename" class="backup-meta">{{ filename }}</span>
            <span v-if="reading" role="status">正在校验备份…</span>
            <template v-if="detail">
              <NAlert :type="oversized ? 'warning' : 'success'" role="status"
                :title="oversized ? '备份超出账号容量' : '备份校验通过'">
                <div class="backup-summary">{{ detail.name }} · {{ detail.pages.length }} 页 ·
                  {{ detail.design ? (detail.design.media?.length ?? 0) + ' 张上传素材' : '仅蓝图，不含画布' }}
                </div>
              </NAlert>
              <label class="backup-field">
                新项目名称
                <NInput v-model:value="title" :disabled="blocked" :status="titleValid ? undefined : 'error'"
                  :input-props="{ 'aria-label': '新项目名称', 'aria-invalid': !titleValid }" />
              </label>
              <span v-if="!titleValid" role="alert">新项目名称须为 1 至 100 个字符。</span>
              <NAlert v-if="oversized" type="error" role="alert">
                新项目保存请求超过 1 MiB。请缩短名称或精简原项目后重新导出。
              </NAlert>
              <span class="backup-meta">
                将在「{{ target }}」新建项目，不覆盖原稿。历史修订、收藏和归档状态不会带入。
              </span>
            </template>
          </section>
          <span v-else class="backup-meta">当前为只读账号，无法新建项目。</span>
          <NAlert v-if="error" type="error" role="alert">{{ error }}</NAlert>
        </template>
      </div>
      <template #footer>
        <div class="backup-actions">
          <NButton :disabled="creating" @click="show = false">{{ writable ? '取消' : '关闭' }}</NButton>
          <NButton v-if="writable" type="primary" :disabled="blocked || !detail || !titleValid || oversized"
            :loading="creating" @click="create">
            <template #icon><IconImport /></template>恢复为新项目
          </NButton>
        </div>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>

<style scoped>
.backup-stack,
.backup-section,
.backup-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  overflow-wrap: anywhere;
}
.backup-stack {
  gap: 20px;
}
.backup-heading {
  margin: 0;
  font-size: 16px;
  color: var(--ink);
}
.backup-meta {
  font-size: 13px;
  color: var(--muted);
}
.backup-restore {
  border-top: 1px solid var(--line);
  padding-top: 20px;
}
.backup-summary {
  overflow-wrap: anywhere;
}
.backup-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}
</style>
