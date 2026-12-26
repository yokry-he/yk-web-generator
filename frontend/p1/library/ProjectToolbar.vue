<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { NButton, NDropdown, NInput } from 'naive-ui'
import { IconApps, IconDown, IconFilter, IconList, IconSearch, IconSort } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import type { ProjectFilter } from './filterProjects'

const props = defineProps<{
  home: boolean
  count: number
  types: { label: string; key: string }[]
}>()
const view = defineModel<'grid' | 'list'>('view', { required: true })
const kind = defineModel<string>('kind', { required: true })
const order = defineModel<ProjectFilter['order']>('order', { required: true })
const query = defineModel<string>('query', { required: true })
const { t } = useI18n()
const searchLabel = computed(() => t(props.home ? 'searchOtherProjects' : 'searchProjects'))
const activeType = computed(() => props.types.find((option) => option.key === kind.value)?.label)
const sortOptions = computed(() => ['updated', 'newest', 'sortName'].map((key) => ({ label: t(key), key })))
</script>

<template>
  <div class="section-line library-controls">
    <h2 v-if="home" class="other-title">{{ $t('otherProjects') }}</h2>
    <span v-else class="muted" role="status">{{ $t('projectCount', { n: count }) }}</span>
    <div class="filters">
      <NInput
        v-model:value="query"
        class="project-search"
        :placeholder="searchLabel"
        :input-props="{ 'aria-label': searchLabel }"
        clearable
      >
        <template #prefix><IconSearch aria-hidden="true" /></template>
      </NInput>
      <template v-if="!home">
        <NDropdown trigger="click" :options="types" :value="kind" @select="kind = $event">
          <NButton
            quaternary
            class="filter-trigger"
            :type="kind ? 'primary' : 'default'"
            :aria-label="$t('kind')"
            :title="activeType"
          >
            <template #icon><IconFilter /></template>
            <span class="filter-label">{{ activeType }}<IconDown class="tiny-icon" /></span>
          </NButton>
        </NDropdown>
        <NDropdown trigger="click" :options="sortOptions" :value="order" @select="order = $event">
          <NButton quaternary class="filter-trigger" :aria-label="$t('order')" :title="$t(order)">
            <template #icon><IconSort /></template>
            <span class="filter-label">{{ $t(order) }}<IconDown class="tiny-icon" /></span>
          </NButton>
        </NDropdown>
      </template>
      <div class="segment">
        <Tool :label="$t('grid')" :aria-pressed="view === 'grid'" @click="view = 'grid'"><IconApps /></Tool>
        <Tool :label="$t('list')" :aria-pressed="view === 'list'" @click="view = 'list'"><IconList /></Tool>
      </div>
    </div>
  </div>
</template>

<style scoped>
.library-controls {
  flex-wrap: wrap;
  margin-bottom: var(--gap);
}
.other-title {
  font-size: clamp(1.3rem, 1.95cqw, 1.85rem);
  font-weight: 700;
}
.filters {
  min-width: 0;
  max-width: 100%;
}
.project-search {
  min-width: 0;
  flex: 1 1 auto;
  width: clamp(12rem, 22cqw, 22rem);
}
.segment {
  flex: none;
}
.filter-trigger {
  flex: none;
}
@container workspace (max-width: 840px) {
  .filter-label {
    display: none;
  }
  .filters .filter-trigger {
    width: 34px;
    padding: 0;
  }
}
@container workspace (max-width: 560px) {
  .filters {
    width: 100%;
    gap: 2px;
  }
  .project-search {
    margin-inline-end: 4px;
  }
}
</style>
