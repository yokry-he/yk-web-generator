<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, shallowRef } from 'vue'
import {
  NAlert,
  NButton,
  NCheckbox,
  NDrawer,
  NDrawerContent,
  NEmpty,
  NInput,
  NRadioButton,
  NRadioGroup,
  useMessage,
} from 'naive-ui'
import type { Project } from '../studio'
import type { Command, DesignPage, DesignDoc, Device } from './model'
import { labels } from './canvasStyle'
import { copyTargets, writingRequest, readSuggestions, reviewCommand, type Suggestion } from './writingReview'
import CreationReview from './CreationReview.vue'
import type { CreationTask, Reference } from './creationPlan'
import CreationSource from './CreationSource.vue'

const SelectionReview = defineAsyncComponent(() => import('./SelectionReview.vue'))
const tasks = [
  ['pages', '新建页面', '页面'],
  ['blocks', '追加区块', '区块'],
  ['writing', '改写文案', '文案'],
  ['redesign', '局部重设计', '改版'],
  ['flow', '交互编排', '交互'],
] as const

const props = defineProps<{
  page: DesignPage
  project: Project
  doc: DesignDoc
  assets: Record<string, string>
  initial: CreationTask
  device: Device
  selection: string[]
  execute: (command: Command) => boolean
}>()
const emit = defineEmits<{ close: [] }>()
const message = useMessage()
const pageId = props.page.id
const mode = ref<CreationTask>(props.initial)
const plan = ref<{ count: number; cancel: () => void; apply: () => void }>()
const scope = ref<Reference>(props.selection.length ? 'selection' : 'page')
const selected = computed(() => (scope.value === 'selection' ? props.selection : []))
const initialDoc = props.doc
const initialPage = props.page
const initialSelection = [...props.selection]
const targets = computed(() => copyTargets(initialPage, scope.value === 'selection' ? initialSelection : []))
const opened = ref(false)
const instruction = ref('')
const pending = ref(false)
const error = ref('')
const source = ref<InstanceType<typeof CreationSource>>()
const suggestions = shallowRef<Suggestion[]>([])
const accepted = ref<string[]>([])
const proposed = computed(() => new Map(suggestions.value.map((row) => [row.key, row.text])))
const chosen = computed(() => suggestions.value.filter((row) => accepted.value.includes(row.key)))
const count = computed(() => (mode.value === 'writing' ? chosen.value.length : (plan.value?.count ?? 0)))
const request = computed(
  () =>
    writingRequest(targets.value, instruction.value) +
    (scope.value === 'project'
      ? '\n参考项目（只读）：' +
        JSON.stringify({
          name: props.project.name,
          goal: props.project.goal.slice(0, 400),
          pages: props.doc.pages.map((p) => p.name.slice(0, 40)),
        })
      : ''),
)
onMounted(() => {
  opened.value = true
})
function close() {
  plan.value?.cancel()
  source.value?.cancel()
  opened.value = false
}
function reset() {
  error.value = ''
  accepted.value = []
  suggestions.value = []
}
function review(response: string) {
  reset()
  try {
    suggestions.value = readSuggestions(response, targets.value)
    if (!suggestions.value.length) message.info('提案未改变原文')
  } catch (e) {
    error.value = (e as Error).message
  }
}
function apply() {
  if (!count.value || pending.value || !opened.value) return
  if (mode.value !== 'writing') return plan.value?.apply()
  try {
    if (pageId !== props.page.id || initialDoc !== props.doc) throw Error('设计已变化，请重新打开')
    const command = reviewCommand(props.page, selected.value, targets.value, chosen.value)
    if (props.execute(command)) {
      message.success('已更新 ' + chosen.value.length + ' 处文案')
      close()
    }
  } catch (e) {
    error.value = (e as Error).message
  }
}
</script>
<template>
  <NDrawer
    :show="opened"
    placement="right"
    width="min(540px, 100vw)"
    @update:show="close"
    @after-leave="emit('close')"
  >
    <NDrawerContent title="AI 创作" closable>
      <div class="writing-body">
        <NRadioGroup
          class="writing-tasks"
          v-model:value="mode"
          size="small"
          aria-label="创作任务"
          :disabled="pending"
          @update:value="reset"
        >
          <NRadioButton
            v-for="[value, label, short] in tasks"
            :key="value"
            class="writing-task"
            :value="value"
            :aria-label="label"
          >
            <span class="writing-task-long">{{ label }}</span>
            <span class="writing-task-short">{{ short }}</span>
          </NRadioButton>
        </NRadioGroup>
        <div v-if="mode !== 'redesign' && mode !== 'flow'" class="writing-range">
          <strong>参考范围</strong>
          <NRadioGroup
            v-model:value="scope"
            size="small"
            aria-label="参考范围"
            :disabled="pending"
            @update:value="reset"
          >
            <NRadioButton value="selection" :disabled="!selection.length">选区</NRadioButton>
            <NRadioButton value="page">页面</NRadioButton>
            <NRadioButton value="project">项目</NRadioButton>
          </NRadioGroup>
        </div>
        <SelectionReview
          v-if="mode === 'redesign' || mode === 'flow'"
          ref="plan"
          :key="mode"
          :mode="mode"
          :page="page"
          :doc="doc"
          :assets="assets"
          :device="device"
          :selection="selection"
          :execute="execute"
          @busy="pending = $event"
          @close="close"
        />
        <CreationReview
          v-else-if="mode !== 'writing'"
          ref="plan"
          :key="mode"
          :mode="mode"
          :scope="scope"
          :page="page"
          :project="project"
          :doc="doc"
          :assets="assets"
          :selection="selection"
          :execute="execute"
          @busy="pending = $event"
          @close="close"
        />
        <template v-else>
          <div class="writing-range">
            <strong>{{ scope === 'selection' ? '当前选区' : '当前页面' }} · {{ targets.length }} 处</strong
            ><span>最多 12 处</span>
          </div>
          <NEmpty v-if="!targets.length" description="当前范围没有可单独编辑的标题、正文或按钮" />
          <template v-else>
            <NInput
              v-model:value="instruction"
              :disabled="pending"
              type="textarea"
              placeholder="例如：保留原意，让标题更简洁，按钮更明确"
              :maxlength="300"
              :autosize="{ minRows: 2, maxRows: 5 }"
              :input-props="{ 'aria-label': '改写要求' }"
              @update:value="reset"
            />
            <CreationSource
              ref="source"
              task-type="writing"
              :request="request"
              :ready="!!instruction.trim()"
              @reset="reset"
              @busy="pending = $event"
              @result="review"
            />
          </template>
          <NAlert v-if="error" role="alert" type="warning" :show-icon="false">{{ error }}</NAlert>
          <div class="writing-range" role="status">
            <strong>{{ suggestions.length ? '改动对照' : '原文' }}</strong
            ><span v-if="suggestions.length">已选 {{ chosen.length }} / {{ suggestions.length }}</span>
          </div>
          <template v-for="row in targets" :key="row.key">
            <div v-if="!suggestions.length || proposed.has(row.key)" class="writing-row">
              <NCheckbox
                v-if="proposed.has(row.key)"
                :checked="accepted.includes(row.key)"
                @update:checked="
                  accepted = $event ? [...accepted, row.key] : accepted.filter((k) => k !== row.key)
                "
                >{{ row.key }} · {{ labels[row.kind] }}</NCheckbox
              >
              <strong v-else>{{ row.key }} · {{ labels[row.kind] }}</strong>
              <p class="writing-previous">{{ row.text }}</p>
              <p v-if="proposed.has(row.key)" class="writing-next">{{ proposed.get(row.key) }}</p>
            </div>
          </template>
        </template>
      </div>
      <template #footer>
        <div class="writing-line">
          <NButton @click="close">取消</NButton>
          <NButton type="primary" :disabled="!count || pending" @click="apply"
            >应用所选{{ count ? ' · ' + count : '' }}</NButton
          >
        </div>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>
<style scoped>
.writing-body .writing-tasks {
  display: flex;
}
.writing-tasks .writing-task {
  flex: 1 0 auto;
  padding-inline: 8px;
  text-align: center;
}
.writing-task-short {
  display: none;
}
@media (max-width: 460px) {
  .writing-task-long {
    display: none;
  }
  .writing-task-short {
    display: inline;
  }
  .writing-tasks .writing-task {
    padding-inline: 5px;
  }
}
.writing-body,
.writing-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  color: var(--body);
}
.writing-range,
.writing-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  color: var(--muted);
  font-size: 13px;
}
.writing-row {
  border-top: 1px solid var(--line);
  padding-top: 12px;
  gap: 6px;
}
.writing-previous,
.writing-next {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 0;
  line-height: 1.6;
}
.writing-previous {
  color: var(--muted);
}
.writing-next {
  padding: 8px 12px;
  color: var(--body);
  border-inline-start: 2px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 6%, transparent);
}
</style>
