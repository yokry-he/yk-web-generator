<script setup lang="ts">
import { computed, h, ref, useId, watch } from 'vue'
import { usePreferredReducedMotion } from '@vueuse/core'
import { NButton, NDrawer, NDrawerContent, NSelect, NSlider } from 'naive-ui'
import {
  IconAlignCenter,
  IconClose,
  IconDesktop,
  IconFullscreen,
  IconLayout,
  IconMoon,
  IconPalette,
  IconSettings,
  IconSun,
} from '@arco-design/web-vue/es/icon'
import { ChoiceCards, SegmentedControl, SettingsGroup, vSliderLabel } from './ui'
import WallpaperSettings from './appearance/WallpaperSettings.vue'
import { useAppearanceText } from './appearance/copy'
import {
  choices,
  defaults,
  fontSizes,
  paletteId,
  radii,
  swatches,
  type Look,
  type Palette,
} from './appearance/preferences'
import './appearance/theme.css'

const show = defineModel<boolean>('show', { required: true })
const look = defineModel<Look>('look', { required: true })
const reduced = usePreferredReducedMotion()
const t = useAppearanceText()
const layoutOpen = ref(true)
const colorsOpen = ref(true)
const feelOpen = ref(false)
const palette = computed(() => paletteId(look.value.style))
const usingSample = computed(() => look.value.visualStyle === 'wallpaper' && !!look.value.wallpaperExtracted)
const paletteName = computed(() => t(usingSample.value ? 'sampled' : palette.value))
const names = { 'zh-CN': '简体中文', en: 'English', ja: '日本語' }
const languages = choices.lang.map((value) => ({ value, label: names[value] }))
const icons = {
  light: IconSun,
  dark: IconMoon,
  system: IconDesktop,
  centered: IconAlignCenter,
  fluid: IconFullscreen,
}
const paletteOptions = computed(() =>
  (Object.keys(swatches) as Palette[]).map((value) => ({ value, label: t(value) })),
)
const fontLabelId = useId()
const fontMarks = computed(() => Object.fromEntries(choices.fontScale.map((size, i) => [i, t(size)])))

function options<K extends Exclude<keyof typeof choices, 'lang'>>(key: K) {
  return choices[key].map((value: (typeof choices)[K][number]) => ({
    value,
    label: t(value),
    icon: icons[value as keyof typeof icons],
  }))
}

function update(values: Partial<Look>) {
  look.value = { ...look.value, ...values }
}

function languageLabel(option: { value?: string | number; label?: unknown }) {
  return h('span', { class: 'appearance-language' }, [
    h('span', { class: 'appearance-badge' }, String(option.value).slice(0, 2).toUpperCase()),
    String(option.label),
  ])
}

// 默认首屏展示布局与配色；进入质感调整时收起上方选择器，避免抽屉反复滚动。
watch(feelOpen, (expanded) => {
  if (expanded) layoutOpen.value = colorsOpen.value = false
})
watch(show, (open) => {
  if (!open) return
  layoutOpen.value = colorsOpen.value = true
  feelOpen.value = false
})
</script>

<template>
  <NDrawer
    id="studio-appearance"
    v-model:show="show"
    width="min(420px, 100vw)"
    placement="right"
    :aria-label="t('title')"
    :mask-style="{ background: 'rgba(18, 18, 24, .27)' }"
  >
    <NDrawerContent :body-content-style="{ padding: 0 }" :header-style="{ padding: '0' }">
      <template #header>
        <div class="appearance-header">
          <strong class="appearance-title">{{ t('title') }}</strong>
          <NButton size="small" @click="look = { ...defaults }">{{ t('reset') }}</NButton>
          <NButton class="appearance-close" size="small" :aria-label="t('close')" @click="show = false">
            <template #icon><IconClose /></template>
          </NButton>
        </div>
      </template>
      <div class="appearance-stack">
        <SettingsGroup
          class="appearance-group"
          v-model="layoutOpen"
          :title="t('layout')"
          :summary="t(look.layout) + ' · ' + t(look.width)"
        >
          <template #icon><IconLayout aria-hidden="true" /></template>
          <ChoiceCards
            :model-value="look.layout"
            :label="t('layout')"
            :options="options('layout')"
            @update:model-value="update({ layout: $event })"
          >
            <template #default="{ value }">
              <span aria-hidden="true" class="appearance-wire" :data-position="value" />
            </template>
          </ChoiceCards>
          <div class="appearance-field">
            <strong>{{ t('width') }}</strong>
            <SegmentedControl
              :label="t('width')"
              :model-value="look.width"
              :options="options('width')"
              @update:model-value="update({ width: $event })"
            />
          </div>
        </SettingsGroup>

        <SettingsGroup
          class="appearance-group"
          v-model="colorsOpen"
          :title="t('colors')"
          :summary="t(look.mode) + ' · ' + paletteName"
        >
          <template #icon><IconPalette aria-hidden="true" /></template>
          <SegmentedControl
            :label="t('mode')"
            :model-value="look.mode"
            :options="options('mode')"
            @update:model-value="update({ mode: $event })"
          />
          <div class="appearance-field">
            <strong>{{ t('visualStyle') }}</strong>
            <ChoiceCards
              :model-value="look.visualStyle"
              :label="t('visualStyle')"
              :options="options('visualStyle')"
              @update:model-value="update({ visualStyle: $event })"
            >
              <template #default="{ value }">
                <span aria-hidden="true" class="appearance-style" :data-style="value" />
              </template>
            </ChoiceCards>
          </div>
          <div class="appearance-field">
            <div class="appearance-caption-line">
              <strong>{{ t('palette') }}</strong
              ><span class="appearance-value">{{ paletteName }}</span>
            </div>
            <ChoiceCards
              :model-value="usingSample ? '' : palette"
              :label="t('palette')"
              :options="paletteOptions"
              variant="swatches"
              @update:model-value="update({ style: $event || palette, wallpaperExtracted: null })"
            >
              <template #default="{ value }">
                <span
                  v-if="value"
                  aria-hidden="true"
                  class="appearance-swatch"
                  :style="{ '--swatch-main': swatches[value][0], '--swatch-side': swatches[value][1] }"
                />
              </template>
            </ChoiceCards>
          </div>
          <WallpaperSettings v-if="look.visualStyle === 'wallpaper'" v-model:look="look" />
        </SettingsGroup>

        <SettingsGroup class="appearance-group" v-model="feelOpen" :title="t('feel')">
          <template #icon><IconSettings aria-hidden="true" /></template>
          <div class="appearance-field">
            <strong>{{ t('radius') }}</strong>
            <ChoiceCards
              :model-value="look.radius"
              :label="t('radius')"
              :options="options('radius')"
              @update:model-value="update({ radius: $event })"
            >
              <template #default="{ value }">
                <span class="appearance-radius" :style="{ borderRadius: radii[value] + 'px' }" />
              </template>
            </ChoiceCards>
          </div>
          <div class="appearance-field">
            <strong>{{ t('density') }}</strong>
            <SegmentedControl
              :model-value="look.density"
              :label="t('density')"
              :options="options('density')"
              @update:model-value="update({ density: $event })"
            />
          </div>
          <div class="appearance-field">
            <strong>{{ t('surface') }}</strong>
            <ChoiceCards
              :model-value="look.surface"
              :label="t('surface')"
              :options="options('surface')"
              @update:model-value="update({ surface: $event })"
            >
              <template #default="{ value }">
                <span class="appearance-surface" :data-material="value" />
              </template>
            </ChoiceCards>
          </div>
          <div class="appearance-field">
            <strong>{{ t('motion') }}</strong>
            <SegmentedControl
              :model-value="look.motion"
              :label="t('motion')"
              :options="options('motion')"
              @update:model-value="update({ motion: $event })"
            />
            <small v-if="reduced === 'reduce'" class="appearance-value">{{ t('reduced') }}</small>
          </div>
          <div class="appearance-field">
            <strong :id="fontLabelId">{{ t('fontScale') }}</strong>
            <div class="appearance-scale">
              <span aria-hidden="true">A</span>
              <NSlider
                :min="0"
                :max="2"
                :step="1"
                :marks="fontMarks"
                :show-tooltip="false"
                v-slider-label="fontLabelId"
                :value="choices.fontScale.indexOf(look.fontScale)"
                @update:value="update({ fontScale: choices.fontScale[$event] })"
              />
              <span class="appearance-large" aria-hidden="true">A</span>
              <span class="appearance-badge">{{ fontSizes[look.fontScale] }}%</span>
            </div>
          </div>
        </SettingsGroup>
        <section class="appearance-group appearance-language-group">
          <h3 class="appearance-caption">{{ t('lang') }}</h3>
          <NSelect
            :aria-label="t('lang')"
            :value="look.lang"
            :options="languages"
            :render-label="languageLabel"
            @update:value="update({ lang: $event })"
          />
        </section>
      </div>
    </NDrawerContent>
  </NDrawer>
</template>
