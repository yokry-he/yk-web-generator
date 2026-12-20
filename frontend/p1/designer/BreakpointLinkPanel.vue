<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { NButton, NCheckbox, NRadioButton, NRadioGroup, NTable } from 'naive-ui'
import { IconDown, IconUp } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { canLink, canLinkMember, linkCommand, type BreakpointLink, type LinkField, type LinkSource } from './breakpointLink'
import { linkValue } from './breakpointLinkLabels'
import { breakpoints, devices } from './breakpointPreview'
import { styleFieldName } from './instanceOverrides'
import { selectionLabel } from './selectionQuickAi'
import type { Command, DesignDoc, Device } from './model'

const props = defineProps<{
  link: BreakpointLink
  device: Device
  media?: DesignDoc['media']
  execute: (command: Command, snapshot: BreakpointLink) => boolean
}>()
const expanded = defineModel<boolean>('expanded', { required: true })
const id = useId()
const source = ref<LinkSource>(props.device)
const fields = ref<LinkField[]>([])
const targets = ref<Device[]>([])
const detail = ref<LinkField>()
const batch = computed(() => props.link.nodes.length > 1)
const changes = computed(() => props.link.rows.filter((row) => row.different).length)
const label = computed(() => selectionLabel(props.link.nodes))
const command = computed(() => linkCommand(props.link, source.value, targets.value, fields.value))
const selectable = computed(() => props.link.rows.filter(available).map((row) => row.field))
const status = ref('')
const tableTheme = { tdPaddingSmall: '4px', thPaddingSmall: '4px', fontSizeSmall: '12px' }
const checkTheme = { labelPadding: '0 0 0 4px', fontSizeSmall: '12px' }
function available(row: BreakpointLink['rows'][number]) {
  return targets.value.some((target) => canLink(row, source.value, target))
}
type Member = BreakpointLink['rows'][number]['members'][number]
function reason(member: Member) {
  if (member.constraint) return member.constraint
  if (source.value !== 'inherit' && member.bound) return '令牌保护'
  if (source.value !== 'inherit' && member.cells[source.value].value === undefined) return '源端未设置'
  return ''
}
function affected(member: Member) {
  return targets.value.some((target) => canLinkMember(member, source.value, target))
}
function scopeNote(members: Member[]) {
  const count = members.filter(affected).length
  const protectedCount = members.filter(reason).length
  const note = count ? '可改 ' + count + ' 层' : ''
  return [note, protectedCount ? protectedCount + ' 层受限' : ''].filter(Boolean).join(' · ')
}
function isTarget(device: Device) {
  return source.value === 'inherit' ? device !== 'desktop' : device !== source.value
}
watch(source, () => {
  // 反向写入桌面会影响所有跟随端，必须主动勾选。
  targets.value = devices.filter((device) => device !== 'desktop' && isTarget(device))
}, { immediate: true })
watch([() => props.link, source], () => {
  fields.value = []
  detail.value = undefined
  status.value = ''
})
watch(fields, () => { status.value = '' })
watch(targets, () => {
  fields.value = props.link.rows.filter((row) => fields.value.includes(row.field) && available(row)).map((row) => row.field)
  status.value = ''
})
function toggle<T>(items: T[], item: T, checked: boolean) {
  return checked ? [...items, item] : items.filter((value) => value !== item)
}
async function apply() {
  if (!command.value) return
  const result = source.value === 'inherit' ? '已恢复继承' : '已同步所选样式'
  const affectedCount = command.value.commands.length
  if (!props.execute(command.value, props.link)) {
    status.value = '未能应用本次修改'
    return
  }
  await nextTick()
  status.value = batch.value ? result + ' · ' + affectedCount + ' 层' : result
}
</script>

<template>
  <section class="link-panel" aria-label="三端联动">
    <div class="link-bar">
      <div class="link-heading">
        <NButton
          quaternary size="small" :aria-expanded="expanded" :aria-controls="id" :disabled="!link.nodes.length"
          @click="expanded = !expanded"
        >
          <template #icon><IconUp v-if="expanded" /><IconDown v-else /></template>
          三端联动
        </NButton>
        <span v-if="label" class="link-layer truncate" :title="label">
          {{ batch ? link.nodes.length + ' 层 · ' + link.rows.length + ' 个共享字段' : label }}
        </span>
        <span v-if="link.nodes.length" class="link-count">{{ changes }} 项差异</span>
      </div>
      <span v-if="link.issue" class="link-issue" role="status">{{ link.issue }}</span>
      <template v-else-if="expanded && link.rows.length">
        <NRadioGroup v-model:value="source" class="link-method" size="small" aria-label="联动方式" :name="id">
          <NRadioButton v-for="device in devices" :key="device" :value="device">取{{ breakpoints[device].label }}</NRadioButton>
          <NRadioButton value="inherit">恢复继承</NRadioButton>
        </NRadioGroup>
        <div class="link-actions">
          <span class="link-feedback" role="status">
            {{ status || (fields.length ? '已选 ' + fields.length + ' 项' : targets.length ? '未选样式' : '未选目标端') }}
            <template v-if="batch && command"> · 将改 {{ command.commands.length }} 层</template>
          </span>
          <NButton size="small" type="primary" :disabled="!command" @click="apply">
            {{ source === 'inherit' ? '恢复所选' : '同步所选' }}
          </NButton>
        </div>
      </template>
    </div>
    <div v-if="expanded && link.nodes.length" :id="id" class="link-detail">
      <div v-if="!link.rows.length" class="link-note">{{ batch ? '所选图层没有共享样式字段' : '当前图层没有样式设置' }}</div>
      <template v-else>
        <div v-if="!link.issue && targets.includes('desktop')" class="link-note" role="status">
          写入桌面基础样式，未覆盖的端会随之更新。
        </div>
        <div class="link-scroll" tabindex="0" role="region" aria-label="三端样式明细">
          <NTable class="link-table" size="small" :bordered="false" :theme-overrides="tableTheme">
            <thead>
              <tr>
                <th class="link-head link-field-head" scope="col">
                  <NCheckbox v-if="batch && !link.issue" size="small" :theme-overrides="checkTheme"
                    :disabled="!selectable.length" :checked="!!selectable.length && fields.length === selectable.length"
                    :indeterminate="fields.length > 0 && fields.length < selectable.length"
                    @update:checked="fields = $event ? selectable : []"
                  >全选可用</NCheckbox>
                  <template v-else>{{ link.issue ? '样式' : '样式 / 目标' }}</template>
                </th>
                <th v-for="device in devices" :key="device" class="link-head" scope="col">
                  <NCheckbox
                    v-if="!link.issue && isTarget(device)"
                    size="small" :theme-overrides="checkTheme"
                    :checked="targets.includes(device)" :aria-label="'目标' + breakpoints[device].label"
                    @update:checked="targets = toggle(targets, device, $event)"
                  >{{ breakpoints[device].label }}</NCheckbox>
                  <template v-else>{{ breakpoints[device].label }}{{ link.issue ? '' : ' · 源' }}</template>
                </th>
              </tr>
            </thead>
            <tbody>
              <template v-for="row in link.rows" :key="row.field">
                <tr :data-link-field="row.field">
                  <td class="link-field">
                    <div class="link-field-tools">
                      <NCheckbox
                        v-if="!link.issue"
                        size="small" :theme-overrides="checkTheme"
                        :checked="fields.includes(row.field)"
                        :disabled="!available(row)"
                        @update:checked="fields = toggle(fields, row.field, $event)"
                      >{{ styleFieldName(row.field) }}</NCheckbox>
                      <template v-else>{{ styleFieldName(row.field) }}</template>
                      <Tool v-if="batch" size="tiny" class="link-disclose"
                        :label="styleFieldName(row.field) + '逐层明细'" :aria-expanded="detail === row.field"
                        @click="detail = detail === row.field ? undefined : row.field"
                      ><IconUp v-if="detail === row.field" /><IconDown v-else /></Tool>
                    </div>
                    <div v-if="batch && !link.issue" class="link-origin">{{ scopeNote(row.members) }}</div>
                  </td>
                  <td v-for="device in devices" :key="device" class="link-cell" :data-link-device="device">
                    <div class="link-value" :class="{ 'link-different': row.cells[device].different }">
                      <strong>{{ row.cells[device].mixed ? '混合值' : linkValue(row.field, row.cells[device].value, media) }}</strong>
                      <span class="link-origin">{{ row.cells[device].from }}</span>
                    </div>
                  </td>
                </tr>
                <template v-if="detail === row.field">
                  <tr v-for="member in row.members" :key="member.node.id" class="link-member">
                    <th scope="row" class="link-field">
                      {{ selectionLabel([member.node]) }}
                      <div v-if="!link.issue" class="link-origin">
                        {{ reason(member) || (affected(member) ? '可修改' : '无改动') }}
                      </div>
                    </th>
                    <td v-for="device in devices" :key="device" class="link-cell">
                      <div class="link-value" :class="{ 'link-different': member.cells[device].different }">
                        <strong>{{ linkValue(row.field, member.cells[device].value, media) }}</strong>
                        <span class="link-origin">{{ member.cells[device].from }}</span>
                      </div>
                    </td>
                  </tr>
                </template>
              </template>
            </tbody>
          </NTable>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.link-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  max-height: 44dvh;
  overflow: auto;
  padding: 6px 18px;
  background: var(--surface);
  border-bottom: 1px solid var(--line);
  font-size: 13px;
}
.link-bar, .link-heading, .link-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.link-bar { flex-wrap: wrap; flex: none; justify-content: space-between; }
.link-field-tools { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.link-field-tools .link-disclose { width: 24px; height: 24px; flex: none; }
.link-heading { flex: 1 1 260px; min-width: 0; }
.link-layer { min-width: 0; color: var(--body); }
.link-count { flex: none; color: var(--muted); font-size: 12px; }
.link-actions { margin-left: auto; }
.link-issue, .link-feedback, .link-note { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.link-detail { display: flex; flex-direction: column; min-height: 94px; margin-top: 6px; }
.link-note { padding: 4px 0; }
.link-scroll { overflow: auto; overscroll-behavior: contain; scroll-padding-top: 40px; }
.link-scroll:focus-visible { outline-offset: -2px; }
.link-table { table-layout: fixed; overflow: visible; }
.link-head { position: sticky; top: 0; z-index: 1; }
.link-field, .link-cell { overflow-wrap: anywhere; }
.link-member .link-field { white-space: normal; }
.link-value {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 0 8px;
  padding: 3px 6px;
  border-radius: 4px;
}
.link-origin { color: var(--muted); }
.link-different { background: var(--wash); box-shadow: inset 3px 0 var(--accent); }
.link-different .link-origin { color: var(--ink); }
@media (max-width: 1024px) {
  .link-panel { padding: 6px 10px; }
  .link-heading { flex-basis: 100%; }
}
@media (max-width: 600px) {
  .link-panel { padding: 4px 8px; }
  .link-bar, .link-heading { gap: 4px; }
  .link-value { padding: 2px 4px; flex-direction: column; }
  .link-actions { flex: 1 1 auto; justify-content: space-between; }
  .link-field-head { width: 32%; }
  .link-bar .link-method { margin-inline: auto; }
}
</style>
