<script setup lang="ts">
import { useId } from 'vue'
import { NButton, NCollapseTransition } from 'naive-ui'
import { IconDown } from '@arco-design/web-vue/es/icon'

defineProps<{ title: string; summary?: string }>()
const expanded = defineModel<boolean>({ required: true })
const id = useId()
</script>

<template>
  <section class="yk-settings-group">
    <h3 class="yk-group-caption">
      <NButton
        text
        class="yk-group-toggle"
        :aria-expanded="expanded"
        :aria-controls="id"
        @click="expanded = !expanded"
      >
        <span class="yk-group-toggle-inner">
          <slot name="icon" />{{ title }}
          <span v-if="!expanded" class="yk-group-summary">{{ summary }}</span>
          <IconDown aria-hidden="true" class="yk-group-chevron" />
        </span>
      </NButton>
    </h3>
    <NCollapseTransition :show="expanded">
      <div :id="id" class="yk-group-fields"><slot /></div>
    </NCollapseTransition>
  </section>
</template>

<style scoped>
.yk-group-caption {
  margin: 0;
  font-size: 1.08rem;
}
.yk-group-toggle.n-button {
  display: grid;
  justify-content: stretch;
  grid-template-columns: minmax(0, 1fr);
  width: 100%;
  padding: 0;
  font-size: inherit;
  color: var(--ink);
}
.yk-group-toggle-inner {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  font-weight: 650;
  white-space: nowrap;
}
.yk-group-summary {
  margin-left: auto;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 0.88rem;
  font-weight: 400;
  color: var(--muted);
}
.yk-group-chevron {
  flex: none;
  width: 15px;
  height: 15px;
  transition: transform 0.18s ease;
}
.yk-group-toggle[aria-expanded='true'] .yk-group-chevron {
  margin-left: auto;
  transform: rotate(180deg);
}
.yk-group-fields {
  display: grid;
  gap: 14px;
  padding: 4px 0 10px;
}
</style>
