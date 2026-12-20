<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { NAlert, NButton, NModal, NProgress, NText } from 'naive-ui'
import { IconFileImage, IconCheckCircle, IconCloseCircle } from '@arco-design/web-vue/es/icon'
import type { MediaItem } from './model'
import { maxMediaCount, mediaBatchProblem, mediaLength, mediaRoom, validUpload } from './media'
import { cropRegion, decodeMedia, encodeMedia, imageTitle, paintMedia } from './mediaImage'

const props = defineProps<{ files: File[]; media: MediaItem[]; budget?: number }>()
const emit = defineEmits<{ cancel: []; confirm: [items: MediaItem[]] }>()
const controller = new AbortController()
const { signal } = controller
const rows = ref<{ name: string; item?: MediaItem; error?: string }[]>(
  props.files.map((file) => ({ name: file.name })),
)
const done = ref(0)
const busy = computed(() => done.value < rows.value.length)
const ready = computed(() => rows.value.flatMap((row) => row.item ?? []))
const problem = computed(() => busy.value ? '' : mediaBatchProblem(props.media, props.budget, ready.value))

// 串行复用小画布。浏览器解码不能强制中断，迟到的位图也必须释放且不能进入下一轮。
async function prepare() {
  const canvas = document.createElement('canvas')
  for (const [i, file] of props.files.entries()) {
    if (signal.aborted) return
    const row = rows.value[i]
    let image: ImageBitmap | undefined
    try {
      if (props.media.length + ready.value.length >= maxMediaCount)
        throw new Error('项目最多保存 24 张上传图片')
      const room = mediaRoom(props.media, props.budget, ready.value)
      if (!room) throw new Error('项目剩余容量不足')
      image = await decodeMedia(file)
      if (signal.aborted) return
      paintMedia(canvas, image, cropRegion(image, 0, 50))
      image.close()
      image = undefined
      const src = await encodeMedia(canvas, room, signal)
      if (signal.aborted) return
      const id = 'upload-' + crypto.randomUUID()
      if (src.length > room || !validUpload(id, src)) throw new Error('图片格式或容量不符合要求')
      row.item = { id, name: imageTitle(file), src, favorite: false }
    } catch (e) {
      if (signal.aborted) return
      row.error = e instanceof Error && !(e instanceof DOMException) ? e.message : '无法读取图片，请检查文件是否损坏'
    } finally {
      image?.close()
    }
    done.value++
  }
  canvas.width = canvas.height = 0
}
function cancel() {
  controller.abort()
  emit('cancel')
}
function confirm() {
  if (!signal.aborted && !busy.value && !problem.value) emit('confirm', ready.value)
}
onMounted(prepare)
onBeforeUnmount(() => controller.abort())
</script>

<template>
  <NModal
    show preset="card" title="批量添加图片" aria-label="批量添加图片"
    style="width: min(480px, calc(100vw - 24px))" :closable="false" @update:show="cancel"
  >
    <div class="batch-content">
      <div role="status">
        {{ busy ? '正在处理 ' + done + ' / ' + rows.length : '可添加 ' + ready.length + ' 张，失败 ' + (done - ready.length) + ' 张' }}
        · {{ Math.ceil(mediaLength(ready) / 1024) }} KB
      </div>
      <NProgress v-if="busy" :percentage="Math.round(done * 100 / rows.length)" :show-indicator="false" />
      <ol class="batch-list" tabindex="0" aria-label="图片处理结果">
        <li v-for="(row, i) in rows" :key="i" class="batch-row">
          <img v-if="row.item" class="batch-thumb" :src="row.item.src" alt="" />
          <IconFileImage v-else class="batch-thumb" aria-hidden="true" />
          <div class="batch-description">
            <strong>{{ row.name }}</strong>
            <NText v-if="row.error" type="error">{{ row.error }}</NText>
            <span v-else-if="row.item">{{ Math.ceil(row.item.src.length / 1024) }} KB · 原比例</span>
            <span v-else>{{ i === done ? '正在处理' : '等待处理' }}</span>
          </div>
          <IconCloseCircle v-if="row.error" aria-label="失败" />
          <IconCheckCircle v-else-if="row.item" aria-label="可添加" />
        </li>
      </ol>
      <NAlert v-if="problem" type="warning" role="alert" :show-icon="false">{{ problem }}</NAlert>
    </div>
    <template #footer>
      <div class="batch-actions">
        <NButton native-focus-behavior @click="cancel">取消</NButton>
        <NButton type="primary" :disabled="busy || !!problem" @click="confirm">添加 {{ ready.length }} 张图片</NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.batch-content, .batch-description {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.batch-list {
  margin: 0;
  padding: 0;
  max-height: 42vh;
  overflow: auto;
}
.batch-row {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) 18px;
  gap: 10px;
  align-items: center;
  border-top: 1px solid var(--line);
  padding: 10px 0;
}
.batch-thumb {
  width: 40px;
  height: 40px;
  object-fit: contain;
}
.batch-description {
  gap: 2px;
  overflow-wrap: anywhere;
  font-size: 13px;
}
.batch-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  flex-wrap: wrap;
}
</style>
