<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NCheckbox, NInput, NSelect } from 'naive-ui'
import { IconDownload } from '@arco-design/web-vue/es/icon'
import type { PublicSnapshot } from './publicSnapshots'
import { dataLimit, readData } from '../designer/dataset'

const props = defineProps<{ sources: PublicSnapshot[]; disabled: boolean }>()
const selected = ref('')
const url = ref('')
const path = ref('')
const bearer = ref(false)
const sample = ref('')
const mapping = ref<string[]>([])
const source = computed(() => props.sources.find(s => s.feed === selected.value))
const fields = computed(() => Object.keys(source.value?.rows[0] ?? {}))
const choices = computed(() => props.sources.map(s => ({ label: s.feed, value: s.feed })))
function change(key: string) {
  selected.value = key
  mapping.value = fields.value.map(label => /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(label) ? label : '')
  url.value = path.value = sample.value = ''
  bearer.value = false
}
function extract(row: unknown, route: string) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}([.][a-zA-Z_][a-zA-Z0-9_-]{0,63}){0,5}$/.test(route))
    throw Error('字段路径使用英文字母、数字、短横线或下划线，以点分隔，最多 6 层')
  for (const part of route.split('.')) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || !Object.hasOwn(row, part)) throw Error('找不到字段：' + route)
    row = (row as Record<string, unknown>)[part]
  }
  return row
}
const result = computed(() => {
  try {
    if (!source.value || fields.value.length !== 2) throw Error('请选择可用的双列数据源')
    if (!URL.canParse(url.value)) throw Error('请输入公开 HTTPS 地址')
    const endpoint = new URL(url.value)
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.port || endpoint.hash ||
      endpoint.href.length > 2048 || [...endpoint.searchParams.keys()].some(k => /key|secret|pass|token|auth|sign/i.test(k)))
      throw Error('仅使用标准 HTTPS 地址和公开查询参数，凭据由服务端提供')
    if (new TextEncoder().encode(sample.value).length > dataLimit) throw Error('样例超过 256 KiB')
    let data: unknown
    try { data = JSON.parse(sample.value) } catch { throw Error('请填写 JSON 响应样例') }
    const list = path.value ? extract(data, path.value) : data
    if (!Array.isArray(list) || !list.length || list.length > 100) throw Error('样例应包含 1 至 100 行记录')
    const columns = Object.fromEntries(fields.value.map((key, i) => [key, mapping.value[i] ?? '']))
    const rows = list.map(row => Object.fromEntries(Object.entries(columns).map(([k,v]) => {
      const value = extract(row, v)
      if (typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) throw Error('请选择文本或数值字段')
      return [k, String(value)]
    })))
    readData(JSON.stringify(rows))
    return { config: {id: selected.value, url: endpoint.href, path: path.value, columns, bearer: bearer.value}, rows }
  } catch (e) { return { error: (e as Error).message } }
})
function download() {
  if (!result.value.config || props.disabled) return
  const link = document.createElement('a')
  link.download = selected.value + '.connector.json'
  link.href = URL.createObjectURL(new Blob([JSON.stringify([result.value.config], null, 2)], { type: 'application/json' }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
</script>
<template>
  <details v-if="sources.length" class="api-workbench">
    <summary class="api-summary">外部 API 映射</summary>
    <div class="api-fields">
      <NSelect :value="source?.feed ?? null" placeholder="选择未启用快照的数据源" :options="choices" @update:value="change" />
      <template v-if="source">
        <label>GET 地址与公开参数
          <NInput v-model:value="url" placeholder="https://example.org/items?limit=20" maxlength="2048" />
        </label>
        <NCheckbox v-model:checked="bearer">Bearer 鉴权（仅在服务端补充 token）</NCheckbox>
        <label>脱敏响应样例
          <NInput v-model:value="sample" type="textarea" :rows="3" placeholder='{"data":[{"name":"示例","count":3}]}' />
        </label>
        <label>列表路径<NInput v-model:value="path" placeholder="data，根数组留空" /></label>
        <label v-for="(key,i) in fields" :key="key">公开列 · {{ key }}
          <NInput v-model:value="mapping[i]" :placeholder="i ? 'count' : 'name'" />
        </label>
        <div role="status">{{ result.error || result.rows?.length + ' 行 · 首行 ' + JSON.stringify(result.rows?.[0]) }}</div>
        <NButton :disabled="disabled || !result.config" @click="download">
          <template #icon><IconDownload /></template>下载 STUDIO_CONNECTORS 配置
        </NButton>
      </template>
    </div>
  </details>
</template>
<style scoped>
.api-workbench { min-width: 0; overflow-wrap: anywhere; font-size: 13px; }
.api-summary { cursor: pointer; font-weight: 600; padding-block: 6px; }
.api-fields { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; padding-block: 8px; }
</style>
