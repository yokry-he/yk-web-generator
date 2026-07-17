<script setup lang="ts">
import { builderT } from '../builderI18n'
import { onErrorCaptured, ref, watch } from 'vue'

const props = defineProps<{ componentType: string; resetToken: object }>()

const failed = ref(false)

watch(
  () => props.resetToken,
  () => {
    failed.value = false
  },
)

onErrorCaptured(() => {
  failed.value = true
  return false
})
</script>

<template>
  <div v-if="failed" class="builder-node-boundary__error" role="alert">
    {{ builderT('builder.node.renderError', { component: componentType }) }}
  </div>
  <slot v-else />
</template>

<style scoped>
.builder-node-boundary__error {
  box-sizing: border-box;
  min-height: 3rem;
  padding: 0.75rem;
  border: 1px solid var(--builder-error-border, #d96c75);
  border-radius: 0.5rem;
  color: var(--builder-error-text, #8f2630);
  background: var(--builder-error-surface, #fff4f5);
  font-size: 0.875rem;
}
</style>
