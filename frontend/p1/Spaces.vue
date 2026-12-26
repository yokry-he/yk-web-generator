<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { NButton, NDropdown } from 'naive-ui'
import { IconDown, IconLayers } from '@arco-design/web-vue/es/icon'
import { session, type Space } from './studio'
import { useSpaceNames } from './useSpaceNames'
import { accountMode } from './repository'
const spaceNames = useSpaceNames()

defineProps<{ compact?: boolean }>()
const emit = defineEmits<{ selected: [] }>()
const router = useRouter()
const spaces = computed(() => Object.entries(spaceNames.value).map(([key, label]) => ({ key, label })))
function choose(key: Space) {
  if (key !== session.value.space) {
    session.value.space = key
    router.push('/')
  }
  emit('selected')
}
</script>
<template>
  <span v-if="accountMode" class="space-switch account-space" :title="spaceNames.personal">
    <span class="space-tile"><IconLayers /></span
    ><span class="space-title truncate">{{ spaceNames.personal }}</span>
  </span>
  <NDropdown v-else trigger="click" :value="session.space" :options="spaces" @select="choose">
    <NButton
      :bordered="!compact"
      :quaternary="compact"
      class="space-switch"
      :aria-label="$t('workspace')"
      :title="spaceNames[session.space]"
    >
      <span class="space-tile"><IconLayers /></span>
      <span class="space-title truncate">{{ spaceNames[session.space] }}</span>
      <IconDown class="tiny-icon space-chevron" />
    </NButton>
  </NDropdown>
</template>
