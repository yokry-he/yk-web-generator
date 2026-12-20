<script setup lang="ts">
import { computed, inject, ref, useId, watch } from 'vue'
import { NButton, NCheckbox, NInput, NPagination, NSelect } from 'naive-ui'
import { IconBookmark, IconLeft, IconLink, IconLocation, IconRight, IconUndo } from '@arco-design/web-vue/es/icon'
import type { DesignDoc, DesignNode, InstanceText } from './model'
import { canOverrideText } from './instances'
import ComponentProperties from './ComponentProperties.vue'
import InstanceOverrides from './InstanceOverrides.vue'
import InstancePanelSlots from './InstancePanelSlots.vue'
import { overrideCount } from './instanceOverrides'
import { instanceOwner } from './instanceState'
import { systemEditorKey } from './systemEditor'
import { childTextLayers, componentTitle, reusableCatalog } from './reusableCatalog'

const props = defineProps<{ node: DesignNode; doc: DesignDoc; locked: boolean }>()
const emit = defineEmits<{
  locate: [pageId: string, nodeId: string]
  detach: []
  override: [value: string]
  texts: [values: InstanceText[], id: string]
}>()

const isInstance = computed(() => props.node.kind === 'instance')
const catalog = computed(() => reusableCatalog(props.doc))
const source = computed(() => catalog.value.sources.get(props.node.sourceId ?? ''))
function locateProperty(id: string) {
  const origin = source.value ?? catalog.value.sources.get(props.node.id)
  if (origin?.node.componentProps?.some(field => field.targetId === id)) emit('locate', origin.page.id, id)
}
const sourceLabel = computed(() => {
  const entry = source.value
  return entry ? entry.page.name + ' / ' + componentTitle(entry.node) : '未找到源组件'
})
const editor = inject(systemEditorKey, null)
const owner = computed(() => isInstance.value && source.value ? instanceOwner(props.doc, props.node.id) : undefined)
const readOnly = computed(() => props.locked || !!props.node.locked || !!editor?.locked.value || !source.value)
const countCodePoints = (value: string) => Array.from(value).length
const textLimit = 500
const overrideLimit = 32
const hintId = useId()
const propertyTargets = computed(() => new Set(source.value?.node.componentProps?.map((field) => field.targetId)))
const rootText = computed(() =>
  !!source.value && canOverrideText(source.value.node) && !propertyTargets.value.has(source.value.node.id),
)
const children = computed(() => source.value
  ? childTextLayers(source.value.node).filter((item) => !propertyTargets.value.has(item.id))
  : [],
)
const selectedId = ref<string>()
const overrides = computed(() => props.node.textOverrides ?? [])
const options = computed(() => {
  const changed = new Set(overrides.value.map((item) => item.id))
  return children.value.map((child, index) => ({
    value: child.id,
    label: index + 1 + ' · ' + componentTitle(child) + (changed.has(child.id) ? '（已覆盖）' : ''),
  }))
})

// 源层改名、重排或撤销后仍按 ID 编辑，切换实例时不沿用上个实例的选区。
watch(
  [() => props.node.id, children],
  ([id, layers], [previousId]) => {
    if (id !== previousId || !layers.some((layer) => layer.id === selectedId.value)) {
      selectedId.value = layers[0]?.id
    }
  },
  { immediate: true },
)
const target = computed(() =>
  rootText.value ? source.value?.node : children.value.find((layer) => layer.id === selectedId.value),
)
const fieldLabel = computed(() => (rootText.value ? '实例根文案' : '实例子层文案'))
const text = computed(() => {
  if (rootText.value) return props.node.customText ?? ''
  return overrides.value.find((item) => item.id === target.value?.id)?.text ?? ''
})
const atLimit = computed(() => !rootText.value && !text.value && overrides.value.length >= overrideLimit)

function updateText(value: string) {
  if (readOnly.value || !target.value || atLimit.value) return
  if (rootText.value) {
    emit('override', value)
    return
  }
  const { id } = target.value
  const items = overrides.value
  const index = items.findIndex((item) => item.id === id)
  if (!value.trim()) {
    if (index !== -1)
      emit(
        'texts',
        items.filter((item) => item.id !== id),
        id,
      )
    return
  }
  const next = items.slice()
  next[index === -1 ? items.length : index] = { id, text: value }
  emit('texts', next, id)
}

const instances = computed(() => catalog.value.instances.get(props.node.id) ?? [])
const hasOverrides = computed(() => instances.value.some(({ node }) => node.textOverrides?.length))
const search = ref('')
const changedOnly = ref(false)
const pageSize = 5
const page = ref(1)
const start = computed(() => (page.value - 1) * pageSize)
const matches = computed(() => {
  const term = search.value.trim().toLowerCase()
  const variants = new Map(props.node.variants?.map((v) => [v.id, v.name]))
  return instances.value.flatMap(({ node, page }, index) => {
    const title = componentTitle(node)
    const number = index + 1
    const count = overrideCount(node)
    if (changedOnly.value && !count) return []
    const variant = variants.get(node.variantId ?? '')
    if (term && ![
      page.name, title, variant, node.customText,
      ...(node.textOverrides ?? []).map((v) => v.text),
      ...(node.propValues ?? []).map((v) => typeof v.value === 'string' ? v.value : ''),
    ].some((value) => value?.toLowerCase().includes(term))) return []
    const label =
      '定位实例 ' + number + '：' + page.name + ' / ' + title + (count ? '，覆盖 ' + count + ' 项' : '') +
      (variant ? '，变体 ' + variant : '')
    return [{ id: node.id, page, title, number, count, label, variant }]
  })
})
const entries = computed(() => matches.value.slice(start.value, start.value + pageSize))
watch(() => props.node.id, () => {
  search.value = ''
  changedOnly.value = false
  page.value = 1
})
watch([search, changedOnly], () => (page.value = 1))
watch(
  () => matches.value.length,
  (count) => {
    page.value = Math.min(page.value, Math.max(1, Math.ceil(count / pageSize)))
  },
)
</script>

<template>
  <section
    v-if="isInstance || node.reusable"
    class="instance-panel"
    :aria-label="isInstance ? '关联实例' : '源组件'"
  >
    <h3 class="instance-heading">
      <IconLink v-if="isInstance" class="instance-icon" aria-hidden="true" />
      <IconBookmark v-else class="instance-icon" aria-hidden="true" />
      {{ isInstance ? '关联实例' : '源组件' }}
      <span class="instance-name truncate" :title="componentTitle(node)">{{ componentTitle(node) }}</span>
    </h3>
    <template v-if="isInstance" :key="node.id">
      <div class="instance-origin" :title="sourceLabel">
        来源：
        <template v-if="source">
          <span class="instance-page truncate">{{ source.page.name }}</span>
          <span aria-hidden="true">/</span>
          <span class="truncate">{{ componentTitle(source.node) }}</span>
        </template>
        <span v-else role="status">未找到源组件</span>
      </div>
      <span v-if="owner" class="instance-owner">{{ owner }}</span>
      <div class="instance-actions">
        <NButton
          size="small"
          :disabled="!source"
          @click="source && emit('locate', source.page.id, source.node.id)"
        >
          <template #icon><IconLocation aria-hidden="true" /></template>
          定位源组件
        </NButton>
        <NButton size="small" :disabled="readOnly" @click="emit('detach')">解除关联</NButton>
      </div>
      <InstanceOverrides
        v-if="source" :doc="doc" :source="source.node" :node="node" :locked="readOnly" :owner="owner"
        @locate="source && emit('locate', source.page.id, $event)"
      />
      <template v-if="target">
        <div v-if="!rootText" class="instance-layers">
          <div class="instance-layer-label">
            选择子层
            <span class="instance-count">已覆盖 {{ overrides.length }} / {{ overrideLimit }}</span>
          </div>
          <NSelect
            aria-label="选择实例子层"
            :input-props="{ 'aria-label': '搜索实例子层' }"
            size="small"
            filterable
            :options="options"
            :value="target.id"
            @update:value="selectedId = $event"
          />
        </div>
        <div class="instance-field">
          {{ fieldLabel }}
          <span class="instance-count">{{ countCodePoints(text) }} / {{ textLimit }}</span>
          <NButton
            text
            size="small"
            type="primary"
            :aria-label="rootText ? '重置实例文案' : '重置实例子层文案'"
            :disabled="readOnly || !text"
            @click="updateText('')"
          >
            <template #icon><IconUndo aria-hidden="true" /></template>重置
          </NButton>
        </div>
        <span v-if="atLimit" :id="hintId" class="instance-status" role="status">
          已覆盖 {{ overrideLimit }} 个子层，请先重置一项再新增。
        </span>
        <span v-else :id="hintId" hidden>最多 {{ textLimit }} 个字符，留空跟随源组件</span>
        <NInput
          :key="target.id"
          type="textarea"
          size="small"
          :autosize="{ minRows: 2, maxRows: 5 }"
          :input-props="{ 'aria-label': fieldLabel, 'aria-describedby': hintId }"
          :value="text"
          :placeholder="target.text ? '跟随源：' + target.text : '跟随源组件'"
          :disabled="readOnly || atLimit"
          :maxlength="textLimit"
          :count-graphemes="countCodePoints"
          @update:value="updateText"
        />
      </template>
      <span v-else-if="source && !propertyTargets.size" class="instance-status">暂无可覆盖的文案</span>
    </template>
    <template v-else>
      <div class="instance-status" role="status">
        {{ instances.length ? instances.length + ' 个关联实例' : '暂无关联实例' }}
      </div>
      <div v-if="hasOverrides" class="instance-status" role="status">
        删除或移出子层前，请先重置相关实例对该子层的文案覆盖。
      </div>
      <template v-if="instances.length">
        <NInput
          v-model:value="search" clearable size="small" placeholder="页面、实例、变体或文案"
          :input-props="{ 'aria-label': '搜索关联实例' }"
        />
        <NCheckbox v-model:checked="changedOnly" size="small">仅看有覆盖的实例</NCheckbox>
        <span v-if="search || changedOnly" class="instance-status" role="status">
          {{ matches.length ? '匹配 ' + matches.length + ' 个实例' : '没有匹配的实例' }}
        </span>
      </template>
      <NButton
        v-for="entry in entries"
        :key="entry.id"
        class="instance-target"
        block
        quaternary
        size="small"
        :aria-label="entry.label"
        :title="entry.label"
        @click="emit('locate', entry.page.id, entry.id)"
      >
        <span class="instance-entry">
          <span class="instance-number">{{ entry.number }}.</span>
          <span class="instance-page truncate">{{ entry.page.name }}</span>
          <span class="instance-entry-title">
            <span class="truncate">{{ entry.title }}{{ entry.variant ? ' · ' + entry.variant : '' }}</span>
            <span v-if="entry.count" class="instance-mark">覆盖 {{ entry.count }}</span>
          </span>
          <IconLocation class="instance-icon" aria-hidden="true" />
        </span>
      </NButton>
      <NPagination
        v-if="matches.length > pageSize"
        v-model:page="page"
        class="instance-pagination"
        size="small"
        :item-count="matches.length"
        :page-size="pageSize"
        :page-slot="5"
        :theme-overrides="{ itemPaddingSmall: '0', itemMarginSmall: '0 0 0 4px' }"
      >
        <template #prev>
          <NButton text :disabled="page === 1" aria-label="上一页">
            <template #icon><IconLeft aria-hidden="true" /></template>
          </NButton>
        </template>
        <template #label="{ node: label, active, type }">
          <NButton
            text
            size="small"
            :aria-current="active ? 'page' : undefined"
            :aria-label="
              type === 'page' ? '第 ' + label + ' 页' : type === 'fast-forward' ? '向后翻页' : '向前翻页'
            "
          >
            {{ type === 'page' ? label : '...' }}
          </NButton>
        </template>
        <template #next="{ pageCount }">
          <NButton text :disabled="page === pageCount" aria-label="下一页">
            <template #icon><IconRight aria-hidden="true" /></template>
          </NButton>
        </template>
      </NPagination>
    </template>
    <InstancePanelSlots
      v-if="(source?.node ?? node).allowNested"
      :key="'slots:' + node.id" :doc="doc" :source="source?.node ?? node" :sources="catalog.sources"
      @locate="(pageId, id) => emit('locate', pageId, id)"
    />
    <ComponentProperties
      v-if="!isInstance || source"
      :key="node.id"
      :source="source?.node ?? node"
      :node="node"
      :instances="instances"
      :locked="locked || !!node.locked"
      :owner="owner"
      @locate="locateProperty"
    />
  </section>
</template>

<style scoped>
.instance-panel {
  container-type: inline-size;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--line);
  color: var(--body);
  font-size: 13px;
}
.instance-heading,
.instance-actions,
.instance-layer-label,
.instance-field {
  display: flex;
  align-items: center;
  gap: 8px;
}
.instance-heading {
  font-size: 14px;
  white-space: nowrap;
}
.instance-icon {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--accent);
}
.instance-name {
  margin-left: auto;
  padding-left: 6px;
  font-weight: 500;
  color: var(--ink);
}
.instance-origin,
.instance-status,
.instance-count,
.instance-number,
.instance-page {
  color: var(--muted);
}
.instance-origin {
  display: flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.instance-origin .instance-page {
  flex: none;
  max-width: 38%;
}
.instance-owner {
  overflow-wrap: anywhere;
  color: var(--accent);
  font-size: 12px;
}
.instance-actions,
.instance-field {
  flex-wrap: wrap;
}
.instance-layers {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  margin-top: 4px;
}
.instance-field {
  margin-top: 4px;
}
.instance-count {
  margin-right: auto;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.instance-panel .instance-target {
  padding-inline: 4px;
}
.instance-entry {
  display: grid;
  grid-template-columns: 3.5ch minmax(0, 2fr) minmax(0, 3fr) 16px;
  align-items: center;
  width: calc(100cqi - 8px);
  gap: 6px;
  text-align: left;
}
.instance-number {
  font-variant-numeric: tabular-nums;
}
.instance-entry-title {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.instance-mark {
  flex: none;
  color: var(--accent);
  font-size: 12px;
}
.instance-pagination {
  justify-content: center;
}
</style>
