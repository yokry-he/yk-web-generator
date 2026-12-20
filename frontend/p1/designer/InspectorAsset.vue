<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { NButton, NTooltip } from 'naive-ui'
import { IconCheck, IconImage, IconSwap } from '@arco-design/web-vue/es/icon'

const props = defineProps<{ label: string; value?: string; assets: Record<string, string> }>()
const emit = defineEmits<{ change: [key: string] }>()
const id = useId()
const open = ref(false)
const keys = computed(() => Object.keys(props.assets))
const preview = computed(() =>
  props.value && Object.hasOwn(props.assets, props.value) ? props.assets[props.value] : '',
)
function close() {
  open.value = false
  document.getElementById(id + '-trigger')?.focus()
}
function select(key: string) {
  close()
  if (key !== props.value) emit('change', key)
}
</script>

<template>
  <div class="inspector-asset">
    <div class="asset-current">
      <div class="asset-preview">
        <img v-if="preview" class="asset-image" :src="preview" :alt="label" />
        <IconImage v-else aria-hidden="true" />
      </div>
      <NButton
        :id="id + '-trigger'"
        size="small"
        secondary
        :aria-label="(value ? '替换' : '选择') + label"
        :aria-expanded="open"
        :aria-controls="id"
        :disabled="!keys.length"
        @click="open = !open"
      >
        <template #icon><IconSwap /></template>
        {{ !keys.length ? '暂无素材' : open ? '收起' : value ? '替换' : '选择' }}
      </NButton>
    </div>
    <div
      v-if="open"
      :id="id"
      class="asset-grid"
      role="group"
      :aria-label="label + '素材'"
      @keydown.esc.stop="close"
    >
      <NTooltip v-for="key in keys" :key="key" :delay="300">
        <template #trigger>
          <NButton
            class="asset-choice"
            :aria-label="key"
            :aria-pressed="key === value"
            :type="key === value ? 'primary' : 'default'"
            ghost
            @click="select(key)"
          >
            <img :src="assets[key]" class="asset-thumb" loading="lazy" alt="" />
            <IconCheck v-if="key === value" class="asset-check" aria-hidden="true" />
          </NButton>
        </template>
        {{ key }}
      </NTooltip>
    </div>
  </div>
</template>

<style scoped>
.asset-current {
  display: flex;
  align-items: center;
  gap: 10px;
}
.asset-preview {
  display: grid;
  place-items: center;
  flex: 1;
  min-width: 0;
  height: 54px;
  color: var(--muted);
  background: var(--subtle);
  box-shadow: inset 0 0 0 1px var(--line);
  border-radius: 6px;
  overflow: hidden;
}
.asset-image,
.asset-thumb {
  width: 100%;
  height: 54px;
  object-fit: cover;
}
.asset-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(50px, 1fr));
  gap: 6px;
  margin-top: 8px;
}
.asset-choice {
  position: relative;
  height: 46px;
  min-width: 0;
}
.asset-thumb {
  position: absolute;
  inset: 3px;
  width: calc(100% - 6px);
  height: calc(100% - 6px);
  border-radius: 5px;
}
.asset-check {
  position: absolute;
  right: 4px;
  bottom: 4px;
  padding: 2px;
  color: var(--surface);
  background: var(--accent);
  border-radius: 5px;
}
</style>
