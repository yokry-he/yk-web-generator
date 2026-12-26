<script setup lang="ts">
import { ref } from 'vue'
import { NButton, NInput } from 'naive-ui'
import { IconArrowRight } from '@arco-design/web-vue/es/icon'

const props = defineProps<{
  placeholder: string
  submitLabel: string
  maxLength: number
  disabled?: boolean
  loading?: boolean
}>()
const value = defineModel<string>({ required: true })
const emit = defineEmits<{ submit: [value: string] }>()
const input = ref<InstanceType<typeof NInput>>()
defineExpose({ focus: () => input.value?.focus() })

function submit() {
  if (!props.disabled && !props.loading) emit('submit', value.value.trim())
}

function onKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
  event.preventDefault()
  submit()
}
</script>
<template>
  <form class="yk-composer" @submit.prevent="submit">
    <NInput
      ref="input"
      v-model:value="value"
      class="yk-composer-field"
      type="textarea"
      :disabled="disabled || loading"
      :maxlength="maxLength"
      :placeholder="placeholder"
      :autosize="{ minRows: 2, maxRows: 6 }"
      :bordered="false"
      :input-props="{ 'aria-label': placeholder }"
      :theme-overrides="{
        color: 'transparent',
        colorFocus: 'transparent',
        boxShadowFocus: 'none',
        paddingMedium: '0',
        fontSizeMedium: '1.19rem',
      }"
      @keydown="onKeydown"
    />
    <div class="yk-composer-row">
      <div class="yk-composer-tools"><slot name="tools" /></div>
      <NButton
        class="yk-composer-submit"
        type="primary"
        size="large"
        attr-type="submit"
        :disabled="disabled"
        :loading="loading"
        icon-placement="right"
      >
        {{ submitLabel }}<template #icon><IconArrowRight class="yk-submit-icon" /></template>
      </NButton>
    </div>
  </form>
</template>
<style scoped>
.yk-submit-icon {
  transform: rotate(-45deg);
}
.yk-composer {
  display: grid;
  gap: 1rem;
  padding: 1.05rem 1.25rem 1rem;
  border: 1px solid color-mix(in srgb, var(--primary) 46%, var(--line));
  border-radius: calc(var(--radius) + 7px);
  background: var(--panel-surface, var(--surface));
  backdrop-filter: var(--panel-filter, none);
  box-shadow: var(--shadow);
  transition:
    border-color 160ms,
    box-shadow 180ms;
}
.yk-composer:focus-within {
  border-color: var(--accent);
  box-shadow:
    0 0 0 3px color-mix(in srgb, var(--accent) 14%, transparent),
    var(--shadow);
}
.yk-composer-row,
.yk-composer-tools {
  display: flex;
  align-items: center;
  gap: 0.72rem;
}
.yk-composer-row {
  justify-content: space-between;
  flex-wrap: wrap;
}
.yk-composer-tools {
  min-width: 0;
}
.yk-composer-submit.n-button {
  min-height: 3rem;
  padding-inline: 1.12rem;
  font-size: 1.1rem;
  font-weight: 600;
  margin-left: auto;
}
@container workspace (max-width: 480px) {
  .yk-composer {
    padding: 12px;
  }
  .yk-composer-row,
  .yk-composer-tools {
    gap: 6px;
  }
  .yk-composer-submit.n-button {
    padding-inline: 10px;
    font-size: 1rem;
  }
}
</style>
