<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { NInput, NEmpty } from 'naive-ui'
import { IconSearch } from '@arco-design/web-vue/es/icon'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { active, canEdit, projectLink, templates } from './studio'
import { nextCommand } from './ui/commands'
import { useProjectKind } from './library/useProjectKind'
import Mark from './Mark.vue'

const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const router = useRouter()
const kindLabel = useProjectKind()
const id = useId()
const search = ref('')
const current = ref(0)
const input = ref<InstanceType<typeof NInput>>()
defineExpose({ focus: () => input.value?.focus() })
const matches = computed(() => {
  const q = search.value.trim().toLowerCase()
  return [
    ...active.value.map((p) => ({
      name: p.name,
      cover: p.cover,
      to: projectLink(p.id),
      type: kindLabel(p.kind),
    })),
    ...(canEdit.value ? templates : []).map((p) => ({
      name: p.name,
      cover: p.cover,
      type: t('templates'),
      to: { name: 'create', query: { template: p.cover } },
    })),
  ].filter((item) => (item.name + item.type).toLowerCase().includes(q))
})
watch(matches, () => {
  current.value = 0
})
function navigate(event: KeyboardEvent) {
  if (event.isComposing || !matches.value.length) return
  if (event.key === 'Enter') {
    event.preventDefault()
    void router.push(matches.value[current.value].to)
    emit('close')
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()
    current.value = nextCommand(matches.value, current.value, event.key === 'ArrowDown' ? 1 : -1)
    nextTick(() => document.getElementById(id + '-' + current.value)?.scrollIntoView({ block: 'nearest' }))
  }
}
</script>
<template>
  <NInput
    ref="input"
    v-model:value="search"
    clearable
    :placeholder="$t('search')"
    @keydown="navigate"
    :input-props="{
      'aria-label': $t('search'),
      role: 'combobox',
      'aria-controls': id,
      'aria-expanded': true,
      'aria-activedescendant': matches.length ? id + '-' + current : undefined,
    }"
  >
    <template #prefix><IconSearch /></template>
  </NInput>
  <div :id="id" class="results" role="listbox" :aria-label="$t('search')">
    <RouterLink
      v-for="(item, index) in matches"
      :id="id + '-' + index"
      :key="JSON.stringify(item.to)"
      class="result-link"
      :to="item.to"
      role="option"
      :aria-selected="index === current"
      tabindex="-1"
      @pointermove="current = index"
      @click="emit('close')"
    >
      <Mark :cover="item.cover" /><span class="truncate">{{ item.name }}</span>
      <small class="result-meta">{{ item.type }}</small>
    </RouterLink>
  </div>
  <NEmpty v-if="!matches.length" :description="$t('empty')" />
</template>
