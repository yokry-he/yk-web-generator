<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  NAlert, NButton, NCheckbox, NDrawer, NDrawerContent, NEmpty, NModal, NRadioButton, NRadioGroup,
  NSelect, NSpin, useMessage,
} from 'naive-ui'
import { IconImport, IconUndo } from '@arco-design/web-vue/es/icon'
import { accountMode, fetchProject, fetchRevision, fetchRevisions, ProjectError, type Revision } from '../repository'
import {
  canEdit, localConflict, onFailure, persist, projects, saveError, saving, session, snapshot, type Project,
} from '../studio'
import { checkProject, copyMedia, mediaBudget, mediaChoices, restoreDraft } from './changes'
import { compareProjects } from './compare'
import { historyLimit, localRevision, localRevisions } from './local'
import RevisionDiff from './RevisionDiff.vue'

const props = defineProps<{ project: Project }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const message = useMessage()
const baseline = props.project
const space = session.value.space
const editable = computed(() => canEdit.value && !baseline.archived)
const show = ref(true)
const tab = ref<'history' | 'media'>('history')
const history = computed(() => tab.value === 'history')
const revisions = shallowRef<Revision[]>([])
const missed = ref(false)
const revision = ref<number>()
const sourceId = ref<string>()
const selected = ref<string[]>([])
const detail = shallowRef<Project>()
const busy = ref(false)
const error = ref('')
const conflict = ref(false)
const confirming = ref(false)
const submitting = ref(false)
const sources = computed(() => projects.value.filter((p) => p.id !== baseline.id && !p.archived))
const sourceOptions = computed(() => sources.value.map((p) => ({ label: p.name, value: p.id })))
const date = (time: number) => new Date(time).toLocaleString('zh-CN', { hour12: false })
const options = computed(() => revisions.value.map((r) => ({
  label: '修订 ' + r.revision + ' · ' + date(r.updated), value: r.revision,
})))
const comparison = computed(() => history.value && detail.value ? compareProjects(baseline, detail.value) : null)
const choices = computed(() => !history.value && detail.value ? mediaChoices(baseline, detail.value) : [])
const budget = computed(() => mediaBudget(baseline, accountMode))
const length = computed(() => choices.value.reduce(
  (sum, { item }) => sum + (selected.value.includes(item.id) ? item.src.length : 0), 0,
))
const over = computed(() => selected.value.length > budget.value.count || length.value > budget.value.length)
const blocked = computed(() =>
  conflict.value || localConflict.value || (show.value && !submitting.value && props.project !== baseline),
)
const allowed = computed(() =>
  editable.value && !busy.value && !saving.value && !blocked.value && !!detail.value &&
  (history.value ? !!comparison.value?.changes.length : selected.value.length > 0 && !over.value),
)

// 切换项目、修订或关闭抽屉后，迟到的成功和错误都不能覆盖新的选择。
let generation = 0
onBeforeUnmount(() => generation++)
watch(show, () => generation++)
async function load(list = false) {
  const request = ++generation
  selected.value = []
  detail.value = undefined
  error.value = ''
  busy.value = true
  try {
    checkProject(baseline, baseline.id)
    if (history.value) {
      if (list) {
        revisions.value = []
        revision.value = undefined
        const result = accountMode
          ? { revisions: await fetchRevisions(baseline.id), missed: false }
          : await localRevisions(space, baseline.id)
        if (request !== generation) return
        missed.value = result.missed
        if (accountMode && result.revisions.some((r) => r.revision > baseline.revision!)) conflict.value = true
        revisions.value = result.revisions.filter((r) => !accountMode || r.revision < baseline.revision!)
        revision.value = revisions.value[0]?.revision
      }
      const row = revisions.value.find((r) => r.revision === revision.value)
      if (!row) return
      const old = accountMode
        ? await fetchRevision(baseline.id, row.revision)
        : await localRevision(space, baseline.id, row)
      if (request !== generation) return
      checkProject(old, baseline.id)
      detail.value = old
    } else {
      const source = sources.value.find((p) => p.id === sourceId.value)
      if (!source) return
      const full = accountMode ? await fetchProject(source) : snapshot(source)
      if (request !== generation) return
      checkProject(full, source.id)
      if (full.archived) throw new ProjectError('unavailable')
      detail.value = full
    }
  } catch (e) {
    if (e instanceof ProjectError && e.message === 'expired') onFailure(e)
    if (request !== generation) return
    error.value = e instanceof ProjectError ? t(e.message) : accountMode ? t('unavailable') : '无法读取本机历史缓存。'
  } finally {
    if (request === generation) busy.value = false
  }
}
watch(tab, () => void load(true), { immediate: true })

function toggle(id: string, checked: boolean) {
  selected.value = checked ? [...selected.value, id] : selected.value.filter((value) => value !== id)
}
async function submit() {
  confirming.value = false
  if (!allowed.value || !detail.value || submitting.value || !show.value || space !== session.value.space) return
  submitting.value = true
  error.value = ''
  try {
    const next = history.value
      ? restoreDraft(baseline, detail.value)
      : copyMedia(baseline, detail.value, selected.value, accountMode)
    if (await persist(next)) {
      message.success(history.value ? '已将修订 ' + revision.value + ' 保存为新版本' : '已复制 ' + selected.value.length + ' 张素材')
      show.value = false
    } else if (saveError.value === 'conflict') conflict.value = true
    else error.value = t(saveError.value || 'writeFailed')
  } catch (e) {
    error.value = e instanceof ProjectError ? t(e.message) : t('invalidProject')
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <NDrawer v-model:show="show" width="min(550px, 100vw)" :mask-closable="!submitting"
    :close-on-esc="!submitting && !confirming" @after-leave="emit('close')">
    <NDrawerContent title="版本历史" :closable="!submitting">
      <div class="history-stack">
        <header>
          <h2 class="history-title">{{ baseline.name }}</h2>
          <div class="history-note">
            {{ accountMode ? '云端 · 当前修订 ' + baseline.revision : '本机 · 当前版本' }} · {{ date(baseline.updated) }}
          </div>
        </header>
        <NRadioGroup v-if="editable" v-model:value="tab" aria-label="项目操作" :disabled="submitting">
          <NRadioButton value="history">版本对比</NRadioButton>
          <NRadioButton value="media">复用素材</NRadioButton>
        </NRadioGroup>
        <template v-if="history">
          <div v-if="!accountMode" class="history-note">当前浏览器最多保留 {{ historyLimit }} 个旧版本。</div>
          <NAlert v-if="missed" type="warning">最近一次历史缓存未写入，当前项目已保存。</NAlert>
          <NSelect v-if="options.length" :value="revision" :options="options" :disabled="submitting"
            aria-label="选择历史版本" @update:value="revision = $event; load()" />
        </template>
        <NSelect v-else-if="sourceOptions.length" :value="sourceId" :options="sourceOptions" filterable
          placeholder="选择来源项目" :input-props="{ 'aria-label': '来源项目' }" :disabled="submitting"
          @update:value="sourceId = $event; load()" />
        <NAlert v-if="blocked" type="warning" role="alert">
          项目已有更新，未覆盖其他更改。请刷新页面后重新核对版本。
        </NAlert>
        <NAlert v-if="error" type="error" role="alert">
          {{ error }}
          <NButton v-if="!detail" size="small" text type="primary" @click="load(!options.length)">重新读取</NButton>
        </NAlert>
        <NSpin v-if="busy" size="small" description="正在读取" />
        <RevisionDiff v-else-if="comparison" :key="revision" :comparison="comparison" :revision="revision!" />
        <template v-else-if="!history && choices.length">
          <div class="history-note history-budget" role="status">
            <span>已选 {{ selected.length }} / {{ budget.count }} 张</span>
            <span>编码 {{ length }} / {{ budget.length }} 字符</span>
          </div>
          <NAlert v-if="over" type="warning">已超过当前项目的素材容量，请减少选择。</NAlert>
          <div class="history-media">
            <NCheckbox v-for="{ item, duplicate } in choices" :key="item.id" :checked="selected.includes(item.id)"
              :disabled="duplicate || submitting" :aria-label="item.name" class="history-choice"
              @update:checked="toggle(item.id, $event)">
              <img class="history-thumb" :src="item.src" alt="" />
              <span class="history-caption">{{ item.name }}{{ duplicate ? '（重复）' : '' }}</span>
            </NCheckbox>
          </div>
        </template>
        <NEmpty v-else-if="!error && history" description="暂无更早的版本" />
        <NEmpty v-else-if="!error && !sourceOptions.length" description="暂无其他可用项目" />
        <NEmpty v-else-if="!error && detail" description="来源项目暂无上传素材" />
      </div>
      <template v-if="editable" #footer>
        <NButton block type="primary" :disabled="!allowed" :loading="submitting" @click="confirming = true">
          <template #icon><IconUndo v-if="history" /><IconImport v-else /></template>
          {{ history ? '恢复为新版本' : '复制到本项目' }}
        </NButton>
      </template>
    </NDrawerContent>
    <NModal v-model:show="confirming" preset="dialog" style="width: min(430px, 92vw)" type="warning"
      :title="history ? '恢复修订 ' + revision + '？' : '复制所选素材？'"
      :positive-text="history ? '确认恢复' : '确认复制'" negative-text="取消" @positive-click="submit">
      <div class="history-confirm">
        <template v-if="history">
          将以所选修订的蓝图、设计和素材创建新版本，替换「{{ baseline.name }}」当前内容。收藏与归档状态不变。
          {{ !detail?.design ? '此版本只有蓝图，不含画布和上传素材。' : '' }}
        </template>
        <template v-else>
          将 {{ selected.length }} 张素材独立复制到「{{ baseline.name }}」，不修改来源项目。
          {{ !baseline.design ? '同时将按当前蓝图初始化设计画布。' : '' }}
        </template>
      </div>
    </NModal>
  </NDrawer>
</template>

<style scoped>
.history-stack,
.history-media {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  color: var(--body);
  overflow-wrap: anywhere;
}
.history-title {
  font-size: 17px;
  color: var(--ink);
  margin: 0 0 4px;
}
.history-note {
  color: var(--muted);
  font-size: 13px;
}
.history-budget {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
}
.history-media {
  grid-template-columns: repeat(auto-fit, minmax(min(170px, 100%), 1fr));
}
.history-choice {
  min-width: 0;
  align-items: start;
}
.history-thumb {
  display: block;
  width: 100%;
  height: 108px;
  object-fit: contain;
  background: var(--subtle);
  border-radius: 6px;
}
.history-caption {
  display: block;
  margin-top: 5px;
}
.history-confirm {
  overflow-wrap: anywhere;
  max-height: 50vh;
  overflow: auto;
}
</style>
