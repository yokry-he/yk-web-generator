<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { NAlert, NButton, NSelect } from 'naive-ui'
import { IconUpload } from '@arco-design/web-vue/es/icon'
import type { Project } from '../studio'
import { accountMode, uploadBudget } from '../repository'
import { mergeMedia } from './assets'
import { componentFileLimit, parseComponent, planComponentImport, type ComponentFile } from './componentFile'
import { webpPrefix } from './media'
import { decodeMedia } from './mediaImage'
import { componentTitle } from './reusableCatalog'
import type { Command, DesignDoc, DesignPage } from './model'
import LibraryPreview from './LibraryPreview.vue'

const props = defineProps<{
  doc: DesignDoc
  page: DesignPage
  project: Project
  assets: Record<string, string>
  locked: boolean
}>()
const emit = defineEmits<{ apply: [command: Command] }>()
const input = ref<HTMLInputElement>()
const busy = ref(false)
const error = ref('')
const file = shallowRef<ComponentFile>()
const pages = computed(() => props.doc.pages.map(({ id, name }) => ({ label: name, value: id })))
const targets = ref(new Map<string, string>())

async function read() {
  const selected = input.value?.files?.[0]
  if (!selected || busy.value) return
  input.value!.value = ''
  busy.value = true
  error.value = ''
  file.value = undefined
  targets.value.clear()
  try {
    if (!/\.json$/i.test(selected.name)) throw new Error('请选择 .json 组件文件')
    if (selected.size > componentFileLimit) throw new Error('组件文件不能超过 1 MiB')
    const parsed = parseComponent(await selected.text())
    // 引擎已检查格式和总量，再按上传路径逐张验证真实图片，预览前释放临时位图。
    for (const item of parsed.design.media ?? []) {
      const bytes = Uint8Array.from(atob(item.src.slice(webpPrefix.length)), (c) => c.charCodeAt(0))
      const bitmap = await decodeMedia(new File([bytes], 'image.webp', { type: 'image/webp' }))
      const size = Math.max(bitmap.width, bitmap.height)
      bitmap.close()
      if (size > 1600) throw new Error('组件图片长边不能超过 1600px')
    }
    for (const page of parsed.pages) {
      const match = props.doc.pages.find((candidate) => candidate.name === page.name)
      if (match) targets.value.set(page.id, match.id)
    }
    file.value = parsed
  } catch (e) {
    error.value = e instanceof Error && !(e instanceof DOMException) ? e.message : '无法读取组件或图片已损坏'
  } finally {
    busy.value = false
  }
}

const previewAssets = computed(() => mergeMedia(props.assets, file.value?.design.media))
const review = computed(() => {
  if (!file.value) return
  try {
    const plan = planComponentImport(props.doc, props.page, file.value, targets.value)
    if (accountMode && !uploadBudget({ ...props.project, design: plan.next, pages: plan.next.pages.map((p) => p.name) }))
      return { error: '导入后项目保存空间不足，请精简图层或素材' }
    return { plan }
  } catch (e) {
    return { error: e instanceof Error ? e.message : '无法导入组件' }
  }
})
function apply() {
  if (!props.locked && review.value?.plan) emit('apply', review.value.plan.command)
}
</script>

<template>
  <section class="import-review" aria-label="导入组件">
    <input ref="input" type="file" hidden accept=".json,application/json" @change="read" />
    <NButton dashed block :loading="busy" :disabled="busy" @click="input?.click()">
      <template #icon><IconUpload /></template>
      {{ busy ? '正在检查组件' : file ? '重新选择组件文件' : '选择组件文件' }}
    </NButton>
    <span v-if="!file && !busy" class="import-summary">.yk-component.json · 最大 1 MiB</span>
    <NAlert v-if="error" type="error" role="alert">{{ error }}</NAlert>
    <template v-if="file">
      <strong>{{ componentTitle(file.root) }}</strong>
      <span class="import-summary">
        {{ file.root.variants?.length ?? 0 }} 个变体 · {{ file.design.variables?.length ?? 0 }} 个变量 ·
        {{ file.design.styleTokens?.length ?? 0 }} 个令牌 · {{ file.design.media?.length ?? 0 }} 张上传图片
      </span>
      <LibraryPreview :doc="file.design" :node="file.root" :assets="previewAssets" />
      <label v-for="target in file.pages" :key="target.id" class="import-mapping">
        跳转目标：{{ target.name }}
        <NSelect
          :aria-label="'映射页面 ' + target.name"
          :options="pages"
          :value="targets.get(target.id) ?? null"
          placeholder="选择对应的项目页面"
          @update:value="targets.set(target.id, $event)"
        />
      </label>
      <span v-if="file.design.pages[0].nodes.length > 1" class="import-summary">
        另有 {{ file.design.pages[0].nodes.length - 1 }} 个源组件将放入初始隐藏的「组件依赖」容器。
      </span>
      <NAlert v-if="review?.error" type="warning" role="alert">{{ review.error }}</NAlert>
      <NAlert v-if="review?.plan?.changes.length" type="info" title="保留本地资源，导入项已改名">
        <div v-for="change in review.plan.changes" :key="change">{{ change }}</div>
      </NAlert>
      <NButton block type="primary" :disabled="locked || !review?.plan" @click="apply">确认导入到当前页</NButton>
    </template>
  </section>
</template>

<style scoped>
.import-review, .import-mapping {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  overflow-wrap: anywhere;
}
.import-mapping {
  gap: 6px;
}
.import-summary {
  font-size: 13px;
  color: var(--muted);
}
</style>
