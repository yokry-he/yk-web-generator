<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { motion } from 'motion-v'
import { NRadio, NRadioGroup } from 'naive-ui'
import { useI18n } from 'vue-i18n'

import { builtInLoginVisuals, type LoginVisualID } from '../brandAssets'

const props = defineProps<{ reducedMotion: boolean }>()
const { t } = useI18n()
const selectedID = ref<LoginVisualID>('login-studio')
const imageFailed = ref(false)
const selected = computed(() =>
  builtInLoginVisuals.find((visual) => visual.id === selectedID.value) ?? builtInLoginVisuals[0]
)

watch(selectedID, () => { imageFailed.value = false })
</script>

<template>
  <section class="auth-brand-visual" data-testid="login-brand-panel" aria-labelledby="login-visual-title">
    <div class="auth-brand-visual__media" :class="{ 'auth-brand-visual__media--failed': imageFailed }">
      <motion.div
        :key="selected.id"
        class="auth-brand-visual__motion"
        :initial="reducedMotion ? false : { opacity: 0, scale: 1.015 }"
        :animate="{ opacity: 1, scale: 1 }"
        :transition="reducedMotion ? { duration: 0 } : { duration: 0.42, ease: [0.16, 1, 0.3, 1] }"
      >
        <picture v-show="!imageFailed" class="auth-brand-visual__picture">
          <source :srcset="selected.sources.webp" type="image/webp">
          <source :srcset="selected.sources.jpeg" type="image/jpeg">
          <img
            class="auth-brand-visual__image"
            data-testid="login-brand-image"
            :src="selected.fallback"
            :width="selected.width"
            :height="selected.height"
            :style="{ objectPosition: `${selected.focus.x * 100}% ${selected.focus.y * 100}%` }"
            :fetchpriority="selected.id === 'login-studio' ? 'high' : 'auto'"
            sizes="(max-width: 899px) 100vw, (max-width: 1099px) 48vw, 46vw"
            alt=""
            aria-hidden="true"
            @error="imageFailed = true"
          >
        </picture>
      </motion.div>
      <div
        v-show="imageFailed"
        class="auth-brand-visual__fallback"
        data-testid="login-visual-fallback"
        aria-hidden="true"
      />
      <p class="auth-brand-visual__image-status" data-testid="login-image-status" aria-live="polite">
        {{ imageFailed ? t('loginImageUnavailable') : '' }}
      </p>
    </div>

    <div class="auth-brand-visual__content">
      <div class="auth-brand-visual__copy">
        <h2 id="login-visual-title" class="auth-brand-visual__title">{{ t(selected.labelKey) }}</h2>
        <p class="auth-brand-visual__description">{{ t(selected.descriptionKey) }}</p>
      </div>
      <NRadioGroup
        v-model:value="selectedID"
        class="auth-brand-visual__picker"
        name="login-visual"
        :aria-label="t('loginVisualPicker')"
      >
        <NRadio
          v-for="visual in builtInLoginVisuals"
          :key="visual.id"
          class="auth-brand-visual__choice"
          :value="visual.id"
          :label="t(visual.labelKey)"
        />
      </NRadioGroup>
    </div>
  </section>
</template>
