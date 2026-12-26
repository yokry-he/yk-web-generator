<script setup lang="ts">
import { computed } from 'vue'
import { usePreferredReducedMotion } from '@vueuse/core'
import { NButton, NInputNumber, NRadioButton, NRadioGroup, NSlider, NSwitch } from 'naive-ui'
import { IconPlayArrow } from '@arco-design/web-vue/es/icon'
import {
  easingNames, easings, languageNames, layoutNames, layouts, locales, motionNames, motions, pageMotion, type Presentation,
} from './presentation'

const props = defineProps<{ tab: string; value: Presentation }>()
const emit = defineEmits<{ change: [patch: Partial<Presentation>]; replay: [] }>()
const reduced = usePreferredReducedMotion()
const duration = computed(() => pageMotion(props.value)['--yk-page-duration'])
</script>

<template>
  <template v-if="tab === '布局'">
    <strong class="pref-title">页面导航</strong>
    <div class="pref-layouts">
      <NButton v-for="option in layouts" :key="option" secondary class="pref-choice"
        :aria-pressed="value.layout === option" :type="value.layout === option ? 'primary' : 'default'"
        @click="emit('change', { layout: option })">
        <span class="pref-item">
          <span class="pref-drawing" aria-hidden="true" :data-kind="option"></span>
          {{ layoutNames[option] }}
        </span>
      </NButton>
    </div>
  </template>
  <template v-else-if="tab === '动效'">
    <strong class="pref-title">页面过渡</strong>
    <div class="pref-motions">
      <NButton v-for="option in motions" :key="option" secondary :aria-pressed="value.motion === option"
        :type="value.motion === option ? 'primary' : 'default'" @click="emit('change', { motion: option })">
        {{ motionNames[option] }}
      </NButton>
    </div>
    <template v-if="duration !== '0ms'">
      <div class="pref-line">
        <span>播放速度</span>
        <NInputNumber class="pref-speed" size="small" :value="value.speed" :min="50" :max="200"
          :step="10" :precision="0" :input-props="{ 'aria-label': '播放速度' }"
          @update:value="emit('change', { speed: $event ?? 100 })">
          <template #suffix>%</template>
        </NInputNumber>
      </div>
      <NSlider aria-label="过渡速度" :value="value.speed" :min="50" :max="200"
        @update:value="emit('change', { speed: $event })" />
      <strong class="pref-title">缓动曲线</strong>
      <NRadioGroup :value="value.easing" aria-label="缓动曲线" @update:value="emit('change', { easing: $event })">
        <NRadioButton v-for="key in easings" :key="key" :value="key">{{ easingNames[key] }}</NRadioButton>
      </NRadioGroup>
      <div class="pref-line">
        <span>{{ reduced === 'reduce' ? '系统已减少动态效果' : duration }}</span>
        <NButton :disabled="reduced === 'reduce'" @click="emit('replay')">
          <template #icon><IconPlayArrow /></template>重播
        </NButton>
      </div>
    </template>
  </template>
  <template v-else>
    <strong class="pref-title">默认语言</strong>
    <NRadioGroup size="small" :value="value.locale" aria-label="默认语言"
      @update:value="emit('change', { locale: $event })">
      <NRadioButton v-for="key in locales" :key="key" :value="key">{{ languageNames[key] }}</NRadioButton>
    </NRadioGroup>
    <div class="pref-line">
      访客语言切换器
      <NSwitch :value="value.languageSwitch" aria-label="访客语言切换器"
        @update:value="emit('change', { languageSwitch: $event })" />
    </div>
    <span class="pref-note">未翻译或原文已变更的内容显示原文</span>
  </template>
</template>

<style scoped>
.pref-title { color: var(--ink); font-size: 15px; }
.pref-layouts, .pref-motions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.pref-motions { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.pref-choice { height: 98px; }
.pref-choice[aria-pressed='true'] { box-shadow: inset 0 0 0 2px var(--accent); }
.pref-item { display: grid; justify-items: center; gap: 10px; }
.pref-drawing {
  display: block;
  position: relative;
  width: 86px;
  height: 48px;
  border-radius: 4px;
  background: var(--surface);
  border: 1px solid var(--line);
  overflow: hidden;
}
.pref-drawing::before, .pref-drawing::after {
  position: absolute;
  content: '';
  background: currentColor;
  opacity: .72;
  border-radius: 2px;
}
.pref-drawing::before { inset: 4px auto 4px 4px; width: 16px; }
.pref-drawing::after { inset: 4px 4px 4px 24px; opacity: .12; }
.pref-drawing[data-kind='top']::before { inset: 4px 4px auto; width: auto; height: 9px; }
.pref-drawing[data-kind='top']::after { inset: 17px 4px 4px; }
.pref-drawing[data-kind='mixed']::before { inset: 0; width: auto; clip-path: polygon(0 0,100% 0,100% 22%,22% 22%,22% 100%,0 100%); }
.pref-drawing[data-kind='mixed']::after { top: 15px; }
.pref-drawing[data-kind='double']::before { width: 8px; box-shadow: 12px 0 currentColor; }
.pref-drawing[data-kind='double']::after { left: 28px; }
.pref-drawing[data-kind='floating']::before { inset: 8px auto 10px 7px; width: 13px; box-shadow: 1px 2px 4px var(--line); }
.pref-drawing[data-kind='focus']::before { inset: 4px 4px auto auto; width: 9px; height: 7px; }
.pref-drawing[data-kind='focus']::after { inset: 15px 4px 4px; }
.pref-drawing[data-kind='original']::before { display: none; }
.pref-drawing[data-kind='original']::after { inset: 4px; }
.pref-line { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.pref-speed { width: 136px; }
.pref-note { color: var(--muted); font-size: 13px; }
</style>
