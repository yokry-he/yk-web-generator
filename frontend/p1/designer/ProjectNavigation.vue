<script setup lang="ts">
import { computed } from 'vue'
import { NInput, NSelect } from 'naive-ui'
import type { DesignPage } from './model'
import type { Presentation } from './presentation'

const props = defineProps<{ value: Presentation; pages: DesignPage[] }>()
const emit = defineEmits<{ change: [patch: Partial<Presentation>] }>()
const membership = computed(() => new Map(props.value.groups?.map((row) => [row.id, row.label])))
const options = computed(() => [...new Set(membership.value.values())].map((label) => ({ label, value: label })))

function assign(id: string, name: string | null) {
  const groups = props.pages.flatMap((page) => {
    const label = page.id === id ? name?.trim() : membership.value.get(page.id)
    return label ? [{ id: page.id, label }] : []
  })
  emit('change', { groups: groups.length ? groups : undefined })
}
</script>

<template>
  <section class="nav-config" aria-label="导航与页脚">
    <template v-if="value.layout !== 'original'">
      <strong class="nav-caption">页眉品牌</strong>
      <NInput :value="value.brandText" :maxlength="64" clearable placeholder="跟随项目品牌"
        :input-props="{ 'aria-label': '页眉品牌' }" @update:value="emit('change', { brandText: $event || undefined })" />
      <strong class="nav-caption">二级导航</strong>
      <div v-for="page in pages" :key="page.id" class="nav-row">
        <span class="nav-name" :title="page.name">{{ page.name }}</span>
        <NSelect size="small" tag filterable clearable :options="options" :value="membership.get(page.id) ?? null"
          :aria-label="page.name + '的上级菜单'" placeholder="选择或新建分组"
          @update:value="assign(page.id, $event)" />
      </div>
    </template>
    <strong class="nav-caption">页脚文字</strong>
    <NInput :value="value.footerText" :maxlength="180" clearable placeholder="未设置"
      :input-props="{ 'aria-label': '页脚文字' }" @update:value="emit('change', { footerText: $event || undefined })" />
  </section>
</template>

<style scoped>
.nav-config { display: grid; gap: 10px; grid-template-columns: minmax(0, 1fr); }
.nav-row { display: grid; align-items: center; grid-template-columns: minmax(0, 2fr) minmax(165px, 3fr); gap: 8px; }
.nav-name { font-size: 13px; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.nav-caption { border-top: 1px solid var(--line); padding-top: 16px; margin-top: 4px; color: var(--ink); }
</style>
