<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import { NButton, NInput, NSlider, NUpload, NUploadDragger, type UploadProps } from 'naive-ui'
import { IconFullscreen, IconImage, IconUpload } from '@arco-design/web-vue/es/icon'
import { vSliderLabel } from '../ui/sliderLabel'
import ChoiceCards from '../ui/ChoiceCards.vue'
import SegmentedControl from '../ui/SegmentedControl.vue'
import { choices, defaults, safeImage, wallpaperUrl, type Look } from './preferences'
import { useAppearanceText, type Label } from './copy'
import { loadImage, sampleImage, shrinkImage } from './wallpaper'

const look = defineModel<Look>('look', { required: true })
const t = useAppearanceText()
const url = ref('')
const error = ref<Label | ''>('')
const busy = ref(false)
const images = computed(() => choices.wallpaperId.map((value) => ({ value, label: t(value) })))
const positions = computed(() =>
  choices.wallpaperMode.map((value) => ({
    value,
    label: t(value),
    icon: value === 'hero' ? IconImage : IconFullscreen,
  })),
)
const sliderId = useId()
const sliders = [
  { key: 'wallpaperBlur', min: 0, max: 24, unit: 'px' },
  { key: 'wallpaperScrim', min: 10, max: 85, unit: '%' },
  { key: 'wallpaperGlass', min: 50, max: 95, unit: '%' },
] as const

function update(patch: Partial<Look>) {
  look.value = { ...look.value, ...patch }
}

// 异步解码期间用户可能已关闭抽屉、恢复默认或换图，过期结果不能再写回偏好。
let revision = 0
function invalidate() {
  revision++
  error.value = ''
  busy.value = false
}
onBeforeUnmount(invalidate)
watch([() => look.value.wallpaperCustom, () => look.value.wallpaperId, () => look.value.style], invalidate)

function choose(id: Look['wallpaperId']) {
  invalidate()
  url.value = ''
  update({ wallpaperCustom: '', wallpaperId: id, wallpaperExtracted: null })
}

async function processImage(action: 'url' | 'extract' | File) {
  const request = ++revision
  busy.value = true
  error.value = ''
  try {
    if (action === 'extract') {
      const pair = await sampleImage(wallpaperUrl(look.value))
      if (request === revision) update({ wallpaperExtracted: pair })
      return
    }
    if (
      action !== 'url' &&
      (!['image/png', 'image/jpeg', 'image/webp'].includes(action.type) || action.size > 10 * 1024 * 1024)
    ) {
      error.value = 'uploadLimit'
      return
    }
    const source = safeImage(action === 'url' ? url.value.trim() : await shrinkImage(action))
    if (!source) {
      if (request === revision) error.value = 'imageError'
      return
    }
    await loadImage(source)
    if (request !== revision) return
    update({ wallpaperCustom: source, wallpaperExtracted: null })
    url.value = ''
  } catch {
    if (request === revision) error.value = action === 'extract' ? 'sampleError' : 'imageError'
  } finally {
    if (request === revision) busy.value = false
  }
}
const beforeUpload: UploadProps['onBeforeUpload'] = ({ file }) => {
  if (file.file) void processImage(file.file)
  return false
}
</script>

<template>
  <div class="appearance-wallpaper">
    <SegmentedControl
      :model-value="look.wallpaperMode"
      :options="positions"
      :label="t('wallpaperMode')"
      @update:model-value="
        update({ wallpaperMode: $event, wallpaperBlur: $event === 'hero' ? 0 : defaults.wallpaperBlur })
      "
    />
    <ChoiceCards
      :model-value="look.wallpaperCustom ? '' : look.wallpaperId"
      :options="images"
      :label="t('wallpaperId')"
      @update:model-value="choose($event || defaults.wallpaperId)"
    >
      <template #default="{ value }">
        <img
          v-if="value"
          class="appearance-wall-thumb"
          alt=""
          :src="'/auth-brand/v1/login-' + value + '-128.webp'"
        />
      </template>
    </ChoiceCards>
    <NUpload
      :default-upload="false"
      :show-file-list="false"
      accept="image/jpeg,image/png,image/webp"
      :on-before-upload="beforeUpload"
      :disabled="busy"
      :aria-label="t('upload')"
    >
      <NUploadDragger :style="{ padding: '12px' }">
        <span class="wall-tool"><IconUpload aria-hidden="true" />{{ t('upload') }}</span>
      </NUploadDragger>
    </NUpload>
    <form class="wall-tool" @submit.prevent="processImage('url')">
      <NInput
        v-model:value="url"
        clearable
        :input-props="{ 'aria-label': t('link') }"
        :placeholder="t('link')"
      />
      <NButton :disabled="!url.trim()" :loading="busy" attr-type="submit">{{ t('use') }}</NButton>
    </form>
    <div class="wall-tool">
      <NButton size="small" :loading="busy" @click="processImage('extract')">{{ t('sample') }}</NButton>
      <NButton size="small" @click="choose(defaults.wallpaperId)">{{ t('clear') }}</NButton>
    </div>
    <span v-if="error" class="wall-error" role="alert">{{ t(error) }}</span>
    <div v-for="slider in sliders" :key="slider.key" class="wall-slider">
      <span :id="sliderId + slider.key">{{ t(slider.key) }}</span>
      <NSlider
        :value="look[slider.key]"
        v-slider-label="sliderId + slider.key"
        :min="slider.min"
        :max="slider.max"
        @update:value="update({ [slider.key]: $event })"
      />
      <span class="appearance-value">{{ look[slider.key] }}{{ slider.unit }}</span>
    </div>
  </div>
</template>

<style scoped>
.appearance-wallpaper {
  display: grid;
  gap: 12px;
  grid-template-columns: minmax(0, 1fr);
}
.appearance-wall-thumb {
  height: 40px;
  width: 100%;
  border-radius: 5px;
  object-fit: cover;
}
.wall-tool {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.wall-slider {
  display: grid;
  align-items: center;
  grid-template-columns: 8em minmax(0, 1fr) 3.5em;
  gap: 8px;
}
.wall-error {
  color: var(--accent);
}
</style>
