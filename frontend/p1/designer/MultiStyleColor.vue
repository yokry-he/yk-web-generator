<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NColorPicker, NInput } from 'naive-ui'
import { readColor } from './colorShelf'

const props = defineProps<{ label: string; value?: string; placeholder: string }>()
const emit = defineEmits<{ change: [value: string] }>()
const draft = ref<string>()
const open = ref(false)
const color = computed(() => draft.value === undefined ? props.value : readColor(draft.value))
watch(() => props.value, reset)
function reset() {
  draft.value = undefined
  open.value = false
}
function commit() {
  const next = color.value
  reset()
  if (next && next !== props.value) emit('change', next)
}
</script>

<template>
  <div class="multi-color" @keydown.esc.stop="reset">
    <NColorPicker :value="color ?? null" :modes="['hex']" :show-alpha="false" :actions="['confirm']"
      placement="bottom-end" :show="open" @update:show="$event ? open = true : reset()"
      @update:value="draft = $event ?? ''" @confirm="commit">
      <template #trigger="{ onClick, ref: triggerRef }">
        <NButton :ref="triggerRef" size="small" class="multi-swatch" :aria-label="label" :aria-expanded="open"
          :title="label" @click="open ? reset() : onClick()">
          <span class="multi-sample" :class="{ 'multi-sample-mixed': !color && placeholder === '混合' }"
            :style="{ backgroundColor: color ?? undefined }" />
        </NButton>
      </template>
    </NColorPicker>
    <NInput size="small" :value="draft ?? value ?? ''" :placeholder="placeholder"
      :status="draft && !color ? 'error' : undefined"
      :input-props="{ 'aria-label': label + '十六进制值', spellcheck: false }"
      @update:value="draft = $event" @keydown.enter.prevent="commit" @blur="commit" />
  </div>
</template>

<style scoped>
.multi-color {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr);
  gap: 5px;
}
.multi-swatch { width: 28px; height: 28px; padding: 0; }
.multi-sample {
  width: 17px;
  height: 17px;
  border-radius: 3px;
  box-shadow: inset 0 0 0 1px var(--line);
}
.multi-sample-mixed {
  background: repeating-linear-gradient(135deg, var(--muted) 0 2px, var(--surface) 2px 5px);
}
</style>
