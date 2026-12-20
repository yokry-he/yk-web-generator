<script setup lang="ts">
import { computed, h } from 'vue'
import { NButton, NDropdown, NInput } from 'naive-ui'
import IconPlus from '@arco-design/web-vue/es/icon/icon-plus'
import IconCheck from '@arco-design/web-vue/es/icon/icon-check'
import IconArrowLeft from '@arco-design/web-vue/es/icon/icon-arrow-left'
import type { Block, Portfolio, Theme } from '../model'
import { icons, label, themes } from './ui'

defineProps<{ doc: Portfolio; selected?: string }>()
defineEmits<{ select: [id: string]; add: [kind: Block['kind']]; rename: [title: string]; theme: [theme: Theme] }>()
const choices = computed(() => Object.entries(icons).map(([key, icon]) => ({
  key, label: label(key), icon: () => h(icon, { class: 'v2-icon' }),
})))
</script>

<template>
  <nav class="v2-outline" :aria-label="label('structure')">
    <div class="v2-group">
      <label class="v2-heading" for="site-name">{{ label('name') }}</label>
      <NInput :input-props="{ id: 'site-name' }" :value="doc.title" :maxlength="60" :placeholder="label('untitled')"
        :status="doc.title.trim() ? undefined : 'error'" @update:value="$emit('rename', $event)" />
    </div>
    <div class="v2-group">
      <div class="v2-row"><h2 class="v2-heading">{{ label('structure') }}</h2><span class="v2-count">{{ doc.blocks.length }}</span></div>
      <div class="v2-sections">
        <NButton v-for="block in doc.blocks" :key="block.id" quaternary class="v2-section"
          :aria-current="selected === block.id ? 'true' : undefined" @click="$emit('select', block.id)">
          <template #icon><component :is="icons[block.kind]" class="v2-icon" /></template>
          <span class="v2-truncate" :title="block.title">{{ block.kind === 'hero' ? label('hero') : block.title || label(block.kind) }}</span>
        </NButton>
      </div>
      <NDropdown :options="choices" trigger="click" placement="bottom-start" @select="$emit('add', $event)">
        <NButton block dashed :disabled="doc.blocks.length >= 16" class="v2-add">
          <template #icon><IconPlus class="v2-icon" /></template>{{ label('addBlock') }}
        </NButton>
      </NDropdown>
    </div>
    <div class="v2-group">
      <h2 class="v2-heading">{{ label('theme') }}</h2>
      <div class="v2-swatches">
        <NButton v-for="(tone, key) in themes" :key="key" class="v2-swatch" :bordered="doc.theme !== key" :aria-pressed="doc.theme === key"
          :aria-label="label(key)" @click="$emit('theme', key)">
          <span class="v2-dot" :data-color="key" :style="{ background: tone }">
            <IconCheck v-if="doc.theme === key" class="v2-check" />
          </span>{{ label(key) }}
        </NButton>
      </div>
    </div>
    <RouterLink to="/projects" class="v2-back"><IconArrowLeft class="v2-icon" />{{ label('back') }}</RouterLink>
  </nav>
</template>
