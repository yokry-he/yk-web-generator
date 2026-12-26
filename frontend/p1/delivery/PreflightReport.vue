<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { NAlert, NButton, NPagination, NSelect, NTag } from 'naive-ui'
import { IconLeft, IconRefresh, IconRight } from '@arco-design/web-vue/es/icon'
import { preflight, type DeliveryPlan, type Finding } from './preflight'
import { preflightMedia } from './preflightMedia'

const props = defineProps<{ plan: DeliveryPlan; assets: Record<string, string> }>()
const checks = ref(0)
const busy = ref(false)
const failed = ref(false)
const findings = shallowRef<Finding[]>([])
const widths = ref<string[]>([])
const category = ref('全部')
const page = ref(1)
const list = ref<HTMLOListElement>()
const pageSize = 3
const repairs = computed(() => findings.value.filter(item => item.level === '修复').length)
const options = computed(() => ['全部', '页面', '交互', '断点', '无障碍', '资源', '运行环境'].flatMap(value => {
  const count = findings.value.filter(item => value === '全部' || item.category === value).length
  return count ? [{ value, label: value + ' · ' + count }] : []
}))
const filtered = computed(() => category.value === '全部'
  ? findings.value : findings.value.filter(item => item.category === category.value))
const visible = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize))
watch(category, () => { page.value = 1 })
watch(page, () => {
  if (!busy.value) list.value?.focus()
}, { flush: 'post' })

// 图集在挂载后拆分。只有当前计划用到的图片就绪时才重检，旧任务不能回写新结果。
watch([() => props.plan, () => props.plan.site.builtins.map(key => props.assets[key]).join('|'), checks],
  async ([plan], _, cleanup) => {
    const controller = new AbortController()
    cleanup(() => controller.abort())
    busy.value = true
    failed.value = false
    page.value = 1
    category.value = '全部'
    try {
      const result = preflight(plan)
      const media = await preflightMedia(plan, props.assets, controller.signal)
      if (controller.signal.aborted) return
      widths.value = result.widths
      findings.value = [...result.findings, ...media].sort((a, b) =>
        Number(b.level === '修复') - Number(a.level === '修复'))
    } catch {
      if (!controller.signal.aborted) failed.value = true
    } finally {
      if (!controller.signal.aborted) busy.value = false
    }
  }, { immediate: true })
</script>

<template>
  <section class="preflight" aria-label="智能交付检查">
    <div class="preflight-header">
      <h3 class="preflight-title">智能交付检查</h3>
      <NButton size="small" :loading="busy" @click="checks++">
        <template #icon><IconRefresh aria-hidden="true" /></template>复检
      </NButton>
    </div>
    <div role="status" class="preflight-status">
      <template v-if="busy">正在检查页面与图片…</template>
      <template v-else-if="!failed">
        {{ checks ? '复检完成 · ' : '' }}{{ plan.site.design.pages.length }} 页 ·
        <template v-if="findings.length">需修复 {{ repairs }} · 待核对 {{ findings.length - repairs }}</template>
        <template v-else>未发现预检问题</template>
      </template>
    </div>
    <NAlert v-if="failed" type="warning" role="alert">预检未完成，请重试或在设计器中核对。</NAlert>
    <template v-else-if="!busy">
      <p class="preflight-note">
        按断点最窄宽度估算：{{ widths.join('、') }}。静态检查不模拟实际显隐和条件路径，不能替代浏览器实测。
      </p>
      <NSelect v-if="findings.length > pageSize" v-model:value="category" aria-label="问题类别"
        :options="options" size="small" />
      <ol v-if="visible.length" ref="list" class="preflight-items" tabindex="-1"
        :aria-label="'预检问题第 ' + page + ' 页'" aria-live="polite">
        <li v-for="(item, i) in visible" :key="i" class="preflight-item">
          <div class="preflight-heading">
            <NTag :type="item.level === '修复' ? 'error' : 'warning'" :bordered="false" size="small">
              {{ item.level }} · {{ item.category }}
            </NTag>
            <strong>{{ item.title }}</strong>
          </div>
          <span class="preflight-location">{{ item.location }}</span>
          <p class="preflight-note">{{ item.advice }}</p>
        </li>
      </ol>
      <NPagination v-if="filtered.length > pageSize" v-model:page="page" :item-count="filtered.length"
        :page-size="pageSize" :page-slot="5" size="small" class="preflight-pages">
        <template #prev>
          <NButton secondary size="small" aria-label="上一页问题" :disabled="page === 1">
            <template #icon><IconLeft aria-hidden="true" /></template>
          </NButton>
        </template>
        <template #next>
          <NButton secondary size="small" aria-label="下一页问题" :disabled="page * pageSize >= filtered.length">
            <template #icon><IconRight aria-hidden="true" /></template>
          </NButton>
        </template>
      </NPagination>
    </template>
  </section>
</template>

<style scoped>
.preflight,
.preflight-items,
.preflight-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  min-width: 0;
  margin: 0;
}
.preflight-header,
.preflight-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.preflight-header { justify-content: space-between; }
.preflight-title { margin: 0; }
.preflight-status,
.preflight-heading { color: var(--ink); }
.preflight-items {
  padding: 0;
  list-style: none;
}
.preflight-items:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.preflight-item {
  gap: 4px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
}
.preflight-location,
.preflight-note {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
}
.preflight-note { color: var(--muted); }
.preflight-pages { justify-content: center; }
</style>
