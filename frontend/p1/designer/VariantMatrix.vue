<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { NButton, NInput, NModal, NRadio, NRadioGroup, NTable, NText } from 'naive-ui'
import type { ComponentVariant } from './model'
import { combineVariants, variantConflicts, variantLabels, variantLimit, variantNameError,
  variantNameLimit, variantValue, type VariantField } from './variant'

const props = defineProps<{ items: ComponentVariant[]; locked: boolean }>()
const emit = defineEmits<{ close: []; apply: [items: ComponentVariant[]] }>()
const id = useId()
const open = ref(true)
const failure = ref('')
const drafts = ref<{ base: number; overlay: number; name: string; keep: VariantField[] }[]>([])
const remaining = computed(() => variantLimit - props.items.length - drafts.value.length)
const pairs = computed(() => drafts.value.map(draft => {
  const base = props.items[draft.base]
  const overlay = props.items[draft.overlay]
  const conflicts = variantConflicts(base.style, overlay.style)
  const style = combineVariants(base.style, overlay.style, draft.keep)
  const error = variantNameError(draft.name, props.items) ||
    (drafts.value.some(other => other !== draft && other.name.trim() === draft.name.trim()) ? '组合名称重复' : '')
  return { draft, base, overlay, conflicts, style, error }
}))
const canApply = computed(() => open.value && !props.locked && remaining.value >= 0 &&
  pairs.value.length > 0 && pairs.value.every(pair => !pair.error))
watch([() => props.items, () => props.locked], () => { open.value = false })

function chosen(base: number, overlay: number) {
  return drafts.value.find(draft => draft.base === base && draft.overlay === overlay)
}
function toggle(base: number, overlay: number) {
  if (!open.value || props.locked || base === overlay) return
  const current = chosen(base, overlay)
  if (current) {
    drafts.value.splice(drafts.value.indexOf(current), 1)
    return
  }
  if (remaining.value <= 0) return
  const names = new Set([...props.items, ...drafts.value].map(item => item.name.trim()))
  const title = props.items[base].name.trim() + ' + ' + props.items[overlay].name.trim()
  for (let i = 1; i <= variantLimit; i++) {
    const suffix = i === 1 ? '' : ' ' + i
    const name = [...title].slice(0, variantNameLimit - suffix.length).join('').trimEnd() + suffix
    if (!names.has(name)) {
      drafts.value.push({ base, overlay, name, keep: [] })
      return
    }
  }
}
function priority(base: boolean) {
  for (const pair of pairs.value) pair.draft.keep = base ? pair.conflicts : []
}
function apply() {
  if (!canApply.value) return
  let additions: ComponentVariant[]
  try {
    additions = pairs.value.map(({ draft, style }) => ({
      id: crypto.randomUUID(), name: draft.name.trim(), style,
    }))
  } catch {
    failure.value = '无法生成变体标识，请在安全连接中重试。'
    return
  }
  open.value = false
  emit('apply', additions)
}
</script>

<template>
  <NModal v-model:show="open" preset="card" size="small" title="变体矩阵" aria-label="变体矩阵"
    style="width: min(680px, 94%)" :closable="false" @after-leave="emit('close')" @keydown.delete.stop>
    <div class="matrix-content">
      <div class="matrix-scroll">
        <NTable size="small" :single-line="false" aria-label="基础与叠加组合">
          <thead>
            <tr>
              <th scope="col">基础 / 叠加</th>
              <th v-for="(item, i) in items" :key="item.id" scope="col" class="matrix-cell" :title="item.name">{{ i + 1 }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(base, i) in items" :key="base.id">
              <th scope="row" class="matrix-name">{{ i + 1 }} · {{ base.name }}</th>
              <td v-for="(overlay, j) in items" :key="overlay.id" class="matrix-cell">
                <template v-if="i === j">/</template>
                <NButton v-else size="small" :type="chosen(i, j) ? 'primary' : 'default'"
                  :aria-label="base.name + ' 叠加 ' + overlay.name" :title="base.name + ' 叠加 ' + overlay.name"
                  :aria-pressed="!!chosen(i, j)" :disabled="locked || (!remaining && !chosen(i, j))"
                  @click="toggle(i, j)">
                  {{ variantConflicts(base.style, overlay.style).length || '无' }}
                </NButton>
              </td>
            </tr>
          </tbody>
        </NTable>
      </div>
      <div class="matrix-tools">
        <span role="status">字段冲突数 · 剩余 {{ remaining }} 个名额</span>
        <template v-if="pairs.some(pair => pair.conflicts.length)">
          <NButton size="small" @click="priority(true)">全部基础优先</NButton>
          <NButton size="small" @click="priority(false)">全部叠加优先</NButton>
        </template>
      </div>
      <div v-for="{ base, overlay, draft, conflicts, style, error } in pairs"
        :key="base.id + ':' + overlay.id" class="matrix-pair">
        <div class="matrix-heading">
          <slot :style="style" />
          <strong>{{ base.name }} + {{ overlay.name }}</strong>
        </div>
        <NInput v-model:value="draft.name" size="small" :status="error ? 'error' : undefined"
          :input-props="{ 'aria-label': '组合名称：' + base.name + ' + ' + overlay.name }" />
        <NText v-if="error" type="error" role="alert">{{ error }}</NText>
        <div v-for="field in conflicts" :key="field" class="matrix-tools">
          <span>{{ variantLabels[field] }}</span>
          <NRadioGroup class="matrix-tools" :name="[id, base.id, overlay.id, field].join(':')" role="radiogroup"
            :aria-label="draft.name + '：' + variantLabels[field]" :value="draft.keep.includes(field) ? 'base' : 'overlay'"
            @update:value="draft.keep = $event === 'base' ? [...draft.keep, field] : draft.keep.filter(key => key !== field)">
            <NRadio value="base">基础 {{ variantValue(field, base.style) }}</NRadio>
            <NRadio value="overlay">叠加 {{ variantValue(field, overlay.style) }}</NRadio>
          </NRadioGroup>
        </div>
      </div>
    </div>
    <template #footer>
      <div class="matrix-tools">
        <NText v-if="failure" type="error" role="alert">{{ failure }}</NText>
        <NButton @click="open = false">取消</NButton>
        <NButton type="primary" :disabled="!canApply" @click="apply">新增 {{ pairs.length }} 个变体</NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.matrix-content, .matrix-pair {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  overflow-wrap: anywhere;
  font-size: 13px;
}
.matrix-content {
  max-height: max(144px, calc(100dvh - 168px));
  overflow: auto;
  padding: 4px;
}
.matrix-scroll {
  overflow-x: auto;
}
.matrix-name {
  min-width: 88px;
  max-width: 180px;
}
.matrix-cell {
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.matrix-pair {
  border-top: 1px solid var(--line);
  padding-block: 10px 2px;
}
.matrix-heading, .matrix-tools {
  display: flex;
  align-items: center;
  gap: 6px 10px;
  flex-wrap: wrap;
}
.matrix-tools {
  justify-content: flex-end;
}
</style>
