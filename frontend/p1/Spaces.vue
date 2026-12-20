<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { NButton, NDropdown } from 'naive-ui'
import { IconDown, IconLayers } from '@arco-design/web-vue/es/icon'
import { session, type Space } from './studio'
import { accountMode } from './repository'

const emit = defineEmits<{ selected: [] }>()
const router = useRouter()
const spaces = computed(() => Object.entries(session.value.names).map(([key, label]) => ({ key, label })))
function choose(key: Space) {
  if (key !== session.value.space) {
    session.value.space = key
    router.push('/')
  }
  emit('selected')
}
</script>
<template>
  <span v-if="accountMode" class="space-switch account-space" :title="session.names.personal">
    <span class="space-tile"><IconLayers /></span
    ><span class="space-title truncate">{{ session.names.personal }}</span>
  </span>
  <NDropdown v-else trigger="click" :value="session.space" :options="spaces" @select="choose">
    <NButton class="space-switch" :aria-label="$t('workspace')" :title="session.names[session.space]">
      <span class="space-tile"><IconLayers /></span>
      <span class="space-title truncate">{{ session.names[session.space] }}</span>
      <IconDown class="tiny-icon space-chevron" />
    </NButton>
  </NDropdown>
</template>
