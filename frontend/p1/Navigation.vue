<script setup lang="ts">
import { computed, h, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { RailHint } from './ui'
import { NButton } from 'naive-ui'
import { IconSettings, IconArchive, IconClose } from '@arco-design/web-vue/es/icon'
import { sections, session, starred, projectLink } from './studio'
import { useSpaceNames } from './useSpaceNames'
import Brand from './Brand.vue'
import Mark from './Mark.vue'
import Spaces from './Spaces.vue'
import Tool from './Tool.vue'
const spaceNames = useSpaceNames()
const props = defineProps<{ mobile?: boolean; rail?: boolean }>()
defineEmits<{ close: []; settings: [] }>()

const router = useRouter()
const activeHint = ref('')
watch(
  () => props.rail,
  () => {
    activeHint.value = ''
  },
)
const shortcuts = computed(() =>
  starred.value.map((project) => ({
    key: project.id,
    icon: () => h(Mark, { cover: project.cover, class: 'rail-project-mark' }),
    label: () => h('span', { class: 'rail-project-name truncate' }, project.name),
  })),
)
</script>

<template>
  <nav class="navigation" :aria-label="spaceNames[session.space]">
    <div class="nav-brand">
      <Brand @click="$emit('close')" />
      <Tool v-if="mobile" :label="$t('close')" @click="$emit('close')"><IconClose /></Tool>
    </div>
    <Spaces v-if="!rail" @selected="$emit('close')" />
    <div class="nav-scroll">
      <RailHint
        v-for="item in sections.slice(0, 4)"
        :key="item.key"
        v-model:active="activeHint"
        :enabled="rail"
        :name="item.key"
        :label="$t(item.key)"
        :options="item.key === 'saved' ? shortcuts : undefined"
        @select="router.push(projectLink(String($event)))"
        v-slot="{ trigger }"
      >
        <RouterLink
          v-bind="trigger"
          class="nav-link"
          :to="item.path"
          :aria-label="$t(item.key)"
          @click="$emit('close')"
        >
          <component :is="item.icon" /><span class="nav-text">{{ $t(item.key) }}</span>
        </RouterLink>
      </RailHint>
      <div v-if="!rail && starred.length" class="shortcuts">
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
      <RailHint
        v-model:active="activeHint"
        :enabled="rail"
        name="archive"
        :label="$t('archive')"
        v-slot="{ trigger }"
      >
        <RouterLink
          v-bind="trigger"
          class="nav-link"
          to="/archive"
          :aria-label="$t('archive')"
          @click="$emit('close')"
        >
          <IconArchive /><span class="nav-text">{{ $t('archive') }}</span>
        </RouterLink>
      </RailHint>
      <RailHint
        v-model:active="activeHint"
        :enabled="rail"
        name="settings"
        :label="$t('settings')"
        v-slot="{ trigger }"
      >
        <NButton
          v-bind="trigger"
          quaternary
          class="nav-settings"
          :aria-label="$t('settings')"
          @click="$emit('settings')"
        >
          <template #icon><IconSettings /></template>
          <span class="nav-text">{{ $t('settings') }}</span>
        </NButton>
      </RailHint>
    </div>
  </nav>
</template>
