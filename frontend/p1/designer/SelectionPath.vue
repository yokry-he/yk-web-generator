<script setup lang="ts">
import { computed } from 'vue'
import { NButton, NDropdown } from 'naive-ui'
import { IconRight, IconMore } from '@arco-design/web-vue/es/icon'
import type { indexLayers } from './layerMove'
import { labels } from './canvasStyle'

const props = defineProps<{
  id?: string | null
  index: ReturnType<typeof indexLayers>
  page: string
  active: string
  count: number
  multi: boolean
}>()
const emit = defineEmits<{ target: [id: string | null] }>()
const parents = computed(() => {
  const path: { key: string; label: string }[] = []
  for (let p = props.id ? props.index.get(props.id)?.parent : undefined; p; p = p.parent) {
    path.unshift({ key: p.node.id, label: p.node.name || p.node.text || labels[p.node.kind] })
  }
  return path
})
</script>
<template>
  <nav class="design-path path-nav" aria-label="画布层级">
    <span v-if="multi || count > 1" class="truncate">已选 {{ count }} 层</span>
    <template v-else>
      <NButton
        v-if="id"
        quaternary
        size="tiny"
        class="path-page"
        :aria-label="'取消选择，返回' + page"
        @click="emit('target', null)"
      >
        <span class="path-text truncate">{{ page }}</span>
      </NButton>
      <NDropdown
        v-if="parents.length > 1"
        trigger="click"
        :options="parents.slice(0, -1)"
        @select="emit('target', $event)"
      >
        <NButton class="path-more" quaternary size="tiny" aria-label="更多上级图层"
          ><template #icon><IconMore /></template
        ></NButton>
      </NDropdown>
      <template v-if="parents.length">
        <IconRight class="path-arrow" aria-hidden="true" />
        <NButton
          quaternary
          size="tiny"
          class="path-parent"
          :aria-label="'选中父层 ' + parents.at(-1)!.label"
          @click="emit('target', parents.at(-1)!.key)"
        >
          <span class="path-text truncate">{{ parents.at(-1)!.label }}</span>
        </NButton>
      </template>
      <IconRight v-if="id" class="path-arrow" aria-hidden="true" />
      <span class="path-active truncate" aria-current="location" :title="id ? active : page">{{
        id ? active : page
      }}</span>
    </template>
  </nav>
</template>
<style scoped>
.path-nav {
  display: flex;
  align-items: center;
  justify-content: center;
  container-type: inline-size;
  gap: 2px;
  overflow: hidden;
}
.path-active {
  color: var(--body);
  font-weight: 500;
}
.path-arrow {
  flex: none;
  width: 12px;
  height: 12px;
}
.path-text {
  max-width: 100px;
  font-size: 13px;
}
.path-nav .path-page,
.path-nav .path-parent {
  min-width: 0;
  color: var(--muted);
  padding: 0 5px;
}
@container (max-width:340px) {
  .path-page,
  .path-page + .path-arrow {
    display: none;
  }
  .path-text {
    max-width: 74px;
  }
}
@container (max-width:185px) {
  .path-parent,
  .path-more,
  .path-arrow {
    display: none;
  }
}
</style>
