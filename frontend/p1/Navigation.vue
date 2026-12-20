<script setup lang="ts">
import { NButton } from 'naive-ui'
import { IconSettings, IconArchive, IconClose } from '@arco-design/web-vue/es/icon'
import { sections, session, starred, projectLink } from './studio'
import Brand from './Brand.vue'
import Mark from './Mark.vue'
import Spaces from './Spaces.vue'
import Tool from './Tool.vue'
defineProps<{ mobile?: boolean }>()
defineEmits<{ close: []; settings: [] }>()
</script>

<template>
  <nav class="navigation" :aria-label="session.names[session.space]">
    <div class="nav-brand">
      <Brand @click="$emit('close')" />
      <Tool v-if="mobile" :label="$t('close')" @click="$emit('close')"><IconClose /></Tool>
    </div>
    <Spaces @selected="$emit('close')" />
    <div class="nav-scroll">
      <RouterLink
        v-for="item in sections.slice(0, 4)"
        :key="item.key"
        class="nav-link"
        :to="item.path"
        :aria-label="$t(item.key)"
        :title="$t(item.key)"
        @click="$emit('close')"
      >
        <component :is="item.icon" /><span class="nav-text">{{ $t(item.key) }}</span>
      </RouterLink>
      <div v-if="starred.length" class="shortcuts">
        <div class="nav-heading">{{ $t('pinned') }}</div>
        <RouterLink
          v-for="p in starred"
          :key="p.id"
          class="nav-link quick-link"
          :title="p.name"
          :aria-label="p.name"
          :to="projectLink(p.id)"
          @click="$emit('close')"
        >
          <Mark :cover="p.cover" /><span class="nav-text truncate">{{ p.name }}</span>
        </RouterLink>
      </div>
    </div>
    <div class="nav-bottom">
      <RouterLink
        class="nav-link"
        to="/archive"
        :aria-label="$t('archive')"
        :title="$t('archive')"
        @click="$emit('close')"
      >
        <IconArchive /><span class="nav-text">{{ $t('archive') }}</span>
      </RouterLink>
      <NButton
        quaternary
        class="nav-settings"
        :aria-label="$t('settings')"
        :title="$t('settings')"
        @click="$emit('settings')"
      >
        <template #icon><IconSettings /></template>
        <span class="nav-text">{{ $t('settings') }}</span>
      </NButton>
    </div>
  </nav>
</template>
