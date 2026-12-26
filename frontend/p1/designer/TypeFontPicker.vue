<script setup lang="ts">
import { computed, h } from 'vue'
import { NSelect, type SelectOption } from 'naive-ui'
import { IconStar, IconStarFill } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { fontOptions } from './inspector'
import { fonts } from './richText'
import { typeFavorites, type Family } from './typeFavorites'

const props = defineProps<{ value?: Family; label: string; placeholder?: string; clearable?: boolean }>()
defineEmits<{ change: [value: Family | null] }>()
const favorites = computed(() => typeFavorites.value.state.list)
const favorite = computed(() => props.value && favorites.value.includes(props.value))
const options = computed(() => {
  const rank = (v: Family) => favorites.value.indexOf(v) < 0 ? fontOptions.length : favorites.value.indexOf(v)
  return [...fontOptions].sort((a, b) => rank(a.value) - rank(b.value))
})
function renderLabel(option: SelectOption, selected: boolean) {
  const family = option.value as Family
  const mark = favorites.value.includes(family) ? '常用 · ' : ''
  return h('span', { style: { fontFamily: fonts[family] } },
    selected ? String(option.label) : mark + option.label + '  Aa')
}
</script>
<template>
  <div class="type-font">
    <NSelect size="small" :aria-label="label" :placeholder="placeholder" :options="options" :render-label="renderLabel"
      :clearable="clearable" :value="value ?? null" @update:value="$emit('change', $event)" />
    <Tool :label="favorite ? '移出常用字体' : '加入常用字体'" :aria-pressed="!!favorite" :disabled="!value"
      size="small" @click="value && typeFavorites.toggle(value)">
      <IconStarFill v-if="favorite" class="type-star" /><IconStar v-else />
    </Tool>
    <span v-if="typeFavorites.state.temporary" class="type-temporary" role="status">常用字体仅本次有效</span>
  </div>
</template>
<style scoped>
.type-font { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:2px; min-width:0; }
.type-star { color:var(--primary); }
.type-temporary { grid-column:1/-1; font-size:12px; color:var(--muted); }
</style>
