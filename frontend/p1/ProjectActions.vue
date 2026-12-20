<script setup lang="ts">
import { computed, h } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NDropdown } from 'naive-ui'
import {
  IconStar,
  IconStarFill,
  IconMore,
  IconEdit,
  IconCopy,
  IconArchive,
  IconHistory,
} from '@arco-design/web-vue/es/icon'
import Tool from './Tool.vue'
import { canEdit, type Project } from './studio'
const props = defineProps<{ project: Project; minimal?: boolean }>()
const emit = defineEmits<{ action: [key: string, project: Project] }>()
const { t } = useI18n()
const options = computed(() => {
  const p = props.project
  const list = p.archived
    ? [{ key: 'restore', icon: IconHistory }]
    : [
        ...(props.minimal ? [{ key: p.favorite ? 'unstar' : 'star', icon: IconStar }] : []),
        { key: 'rename', icon: IconEdit },
        { key: 'copy', icon: IconCopy },
        { key: 'archiveAction', icon: IconArchive },
      ]
  return list.map((item) => ({ key: item.key, label: t(item.key), icon: () => h(item.icon) }))
})
</script>

<template>
  <div v-if="canEdit" class="item-actions">
    <Tool
      v-if="!minimal && !project.archived"
      :label="$t(project.favorite ? 'unstar' : 'star')"
      :aria-pressed="project.favorite"
      @click="emit('action', project.favorite ? 'unstar' : 'star', project)"
    >
      <IconStarFill v-if="project.favorite" class="gold" /><IconStar v-else class="not-starred" />
    </Tool>
    <NDropdown trigger="click" placement="bottom-end" :options="options" @select="emit('action', $event, project)">
      <NButton quaternary class="icon-tool" :title="$t('more')" :aria-label="project.name + ' · ' + $t('more')">
        <template #icon><IconMore class="more-icon" /></template>
      </NButton>
    </NDropdown>
  </div>
</template>
