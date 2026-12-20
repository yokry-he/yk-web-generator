<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { NButton, useMessage } from 'naive-ui'
import IconUpload from '@arco-design/web-vue/es/icon/icon-upload'
import { imageUrl, readData } from '../runtime/images'
import { label } from './ui'

defineProps<{ image: string }>()
const emit = defineEmits<{ change: [image: string] }>()
const file = ref<HTMLInputElement>()
const busy = ref(false)
const message = useMessage()
let closed = false
onBeforeUnmount(() => { closed = true })

async function replace() {
  const source = file.value?.files?.[0]
  if (!source || !file.value) return
  file.value.value = ''
  busy.value = true
  try {
    if (source.size > 12 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(source.type)) {
      throw new Error('不支持的文件')
    }
    const bitmap = await createImageBitmap(source)
    const canvas = document.createElement('canvas')
    try {
      const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height))
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('图像解码失败')
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    } finally {
      bitmap.close()
    }
    // 只存降采样后的内容，丢弃照片定位等元数据；为 base64 编码预留容量。
    for (const quality of [0.86, 0.68, 0.48]) {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', quality))
      if (!blob || blob.size > 1_570_000) continue
      const data = await readData(blob)
      if (!closed) emit('change', data)
      return
    }
    throw new Error('图片压缩后仍然过大')
  } catch {
    if (!closed) message.error(label('pickError'))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="v2-picture">
    <img v-if="image" class="v2-thumbnail" :src="imageUrl(image)" alt="" />
    <input ref="file" hidden type="file" accept="image/jpeg,image/png,image/webp" @change="replace" />
    <NButton class="v2-replace" :class="{ 'v2-overlay': image }" size="small" :loading="busy" @click="file?.click()">
      <template #icon><IconUpload class="v2-icon" /></template>{{ label(image ? 'replace' : 'upload') }}
    </NButton>
  </div>
</template>
