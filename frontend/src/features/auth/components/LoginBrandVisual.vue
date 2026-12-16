<script setup lang="ts">
import { ref, watch } from 'vue'
import { NRadioButton, NRadioGroup } from 'naive-ui'
import { useI18n } from 'vue-i18n'
import { loginThemeCopy, type BuiltInLoginVisual, type LoginVisualID } from '../brandAssets'

const props = defineProps<{ reducedMotion: boolean; selected: BuiltInLoginVisual; visuals: BuiltInLoginVisual[]; initialId: LoginVisualID }>()
const transparency = defineModel<number>('transparency', { required: true })
const emit = defineEmits<{ select: [id: LoginVisualID] }>()
const { t, locale } = useI18n()
const imageFailed = ref(false)
const ready = ref(false)
const previousSource = ref('')
let loadedSource = ''
let loadedPosition = ''
const previousPosition = ref('')

// 加载新图时保留最近已加载的画面，连续切换也不会露出空白底色。
watch(() => props.selected.id, () => {
  previousSource.value = loadedSource
  previousPosition.value = loadedPosition
  ready.value = false
  imageFailed.value = false
})

function imageLoaded(event: Event) {
  const img = event.currentTarget as HTMLImageElement
  if (img.dataset.visual !== props.selected.id) return
  loadedSource = img.currentSrc || img.src
  loadedPosition = img.style.objectPosition
  ready.value = true
  if (props.reducedMotion) previousSource.value = ''
}

function imageError(event: Event) {
  if ((event.currentTarget as HTMLImageElement).dataset.visual === props.selected.id) imageFailed.value = true
}
</script>

<template>
  <section class="auth-brand-visual" data-testid="login-brand-panel" aria-labelledby="login-visual-title">
    <div class="auth-brand-visual__media" aria-hidden="true">
      <img v-if="previousSource && !imageFailed" class="auth-brand-visual__image" :src="previousSource" :style="{ objectPosition: previousPosition }" alt="">
      <picture v-show="!imageFailed" :key="selected.id">
        <source :srcset="selected.sources.webp" sizes="100vw" type="image/webp">
        <source :srcset="selected.sources.jpeg" sizes="100vw" type="image/jpeg">
        <img class="auth-brand-visual__image auth-brand-visual__incoming" :class="{ 'is-ready': ready }"
          :data-visual="selected.id" data-testid="login-brand-image" :src="selected.fallback" sizes="100vw"
          :width="selected.width" :height="selected.height"
          :style="{ objectPosition: `${selected.focus.x * 100}% ${selected.focus.y * 100}%` }"
          :fetchpriority="selected.id === initialId ? 'high' : 'auto'" alt=""
          @load="imageLoaded" @error="imageError" @animationend.self="previousSource = ''">
      </picture>
      <div v-show="imageFailed" class="auth-brand-visual__fallback" data-testid="login-visual-fallback" />
    </div>
    <div class="auth-brand-visual__content">
      <div :key="selected.id" class="auth-brand-visual__caption">
        <h2 id="login-visual-title" class="auth-brand-visual__title">{{ loginThemeCopy(selected, locale).name }}</h2>
        <p class="auth-brand-visual__description">{{ loginThemeCopy(selected, locale).description }}</p>
      </div>
      <NRadioGroup :value="selected.id" @update:value="emit('select', $event)" name="login-visual"
        class="auth-brand-visual__picker" :aria-label="t('loginVisualPicker')">
        <div class="auth-brand-visual__swatches">
          <NRadioButton v-for="visual in visuals" :key="visual.id" :value="visual.id"
          class="auth-brand-visual__choice" :class="{ 'is-selected': visual.id === selected.id }" :title="loginThemeCopy(visual, locale).name">
          <img class="auth-brand-visual__thumb" :src="`/auth-brand/v1/${visual.id}-128.jpg`" :alt="loginThemeCopy(visual, locale).name" width="64" height="44">
          <span v-if="visual.id === selected.id" class="auth-brand-visual__check" aria-hidden="true">✓</span>
          </NRadioButton>
        </div>
      </NRadioGroup>
      <div class="auth-glass-control">
        <label for="login-glass-transparency">{{ t('loginGlassTransparency') }}</label>
        <input id="login-glass-transparency" v-model.number="transparency" class="auth-glass-control__range"
          type="range" min="0" max="100" step="1" :aria-valuetext="transparency + '%'">
        <span class="auth-glass-control__value" aria-hidden="true">{{ transparency }}%</span>
      </div>
      <p v-if="imageFailed" class="auth-brand-visual__description" data-testid="login-image-status" role="status">{{ t('loginImageUnavailable') }}</p>
    </div>
  </section>
</template>
