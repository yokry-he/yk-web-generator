<script setup lang="ts">
import { computed, useId } from 'vue'
import { NButton, NTag } from 'naive-ui'
import { IconBranch, IconBulb, IconUndo } from '@arco-design/web-vue/es/icon'
import { blueprintDiff } from './blueprintDiff'
import type { Project } from './studio'

const props = defineProps<{ before: Project; after: Project }>()
const emit = defineEmits<{ reset: [] }>()
const titleId = useId()
const review = computed(() => blueprintDiff(props.before, props.after))
const labels = { goal: '项目目标', pages: '页面', roles: '使用角色', data: '数据对象', rules: '业务规则' }
</script>

<template>
  <section v-if="review" class="blueprint-review" :aria-labelledby="titleId">
    <div class="review-header">
      <h3 :id="titleId" class="review-title">
        <IconBranch class="review-icon" aria-hidden="true" />
        蓝图变更
        <span class="review-count" role="status">{{ review.changes.length }} 项</span>
      </h3>
      <NButton size="small" secondary @click="emit('reset')">
        <template #icon><IconUndo /></template>撤销本次修改
      </NButton>
    </div>

    <dl class="review-changes">
      <div v-for="change in review.changes" :key="change.field" class="review-field">
        <dt class="review-label">{{ labels[change.field] }}</dt>
        <dd class="review-values">
          <template v-if="'before' in change">
            <div v-if="change.before" class="review-line">
              <NTag size="small" :bordered="false" :type="change.after ? 'default' : 'error'">
                {{ change.after ? '原文' : '移除' }}
              </NTag>
              <span class="review-previous">{{ change.before }}</span>
            </div>
            <div v-if="change.after" class="review-line">
              <NTag size="small" :bordered="false" :type="change.before ? 'primary' : 'success'">
                {{ change.before ? '改为' : '新增' }}
              </NTag>
              <span class="review-current">{{ change.after }}</span>
            </div>
          </template>
          <template v-else>
            <div v-if="change.removed.length" class="review-line">
              <NTag size="small" type="error" :bordered="false">移除</NTag>
              <span class="review-previous">{{ change.removed.join('、') }}</span>
            </div>
            <div v-if="change.added.length" class="review-line">
              <NTag size="small" type="success" :bordered="false">新增</NTag>
              <span class="review-current">{{ change.added.join('、') }}</span>
            </div>
            <template v-if="change.order">
              <div class="review-line">
                <NTag size="small" :bordered="false">原序</NTag>
                <span class="review-previous">{{ change.order.before.join(' → ') }}</span>
              </div>
              <div class="review-line">
                <NTag size="small" type="primary" :bordered="false">调序</NTag>
                <span class="review-current">{{ change.order.after.join(' → ') }}</span>
              </div>
            </template>
          </template>
        </dd>
      </div>
    </dl>

    <div class="review-suggestions">
      <div class="review-heading">
        <h4 class="review-subtitle"><IconBulb class="review-icon" aria-hidden="true" />复核建议</h4>
        <span class="review-note">未执行验证，非测试结果</span>
      </div>
      <p class="review-pages">
        <strong class="review-label">建议复核页面：</strong>
        {{ review.reviewPages.length ? review.reviewPages.join('、') : '当前没有页面，请先补充页面。' }}
      </p>
      <p
        v-if="review.reviewPages.length && review.changes.some((item) => item.field === 'rules')"
        class="review-note"
      >
        蓝图未标注规则适用的页面，建议逐页确认实际影响。
      </p>
      <strong class="review-label">建议验证场景</strong>
      <ul class="review-scenarios">
        <li v-for="scenario in review.scenarios" :key="scenario">{{ scenario }}</li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.blueprint-review {
  grid-column: 1 / -1;
  min-width: 0;
  container: blueprint-review / inline-size;
  padding-top: 18px;
  border-top: 1px solid var(--line);
  color: var(--body);
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.review-header,
.review-title,
.review-heading,
.review-subtitle {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
}
.review-header {
  justify-content: space-between;
}
.review-title {
  font-size: 16px;
}
.review-icon {
  flex: none;
  width: 17px;
  height: 17px;
  color: var(--accent);
}
.review-count,
.review-note {
  margin: 0;
  font-size: 13px;
  font-weight: 400;
  color: var(--muted);
}
.review-changes,
.review-values,
.review-suggestions,
.review-scenarios {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  margin: 0;
  gap: 6px;
}
.review-changes {
  margin: 16px 0;
  gap: 14px;
}
.review-field,
.review-line {
  display: grid;
  align-items: start;
  gap: 10px;
  grid-template-columns: 5em minmax(0, 1fr);
}
.review-label,
.review-subtitle {
  color: var(--ink);
  font-size: 14px;
  font-weight: 600;
}
.review-line {
  grid-template-columns: max-content minmax(0, 1fr);
}
.review-previous,
.review-current {
  white-space: pre-wrap;
}
.review-previous {
  color: var(--muted);
}
.review-suggestions {
  padding: 14px 16px;
  background: var(--subtle);
  border-inline-start: 3px solid var(--accent);
  font-size: 13px;
}
.review-pages {
  margin: 0;
}
.review-scenarios {
  padding-inline-start: 1.4em;
  gap: 4px;
}
@container blueprint-review (max-width: 400px) {
  .review-field {
    grid-template-columns: minmax(0, 1fr);
    gap: 5px;
  }
  .review-heading {
    flex-direction: column;
    align-items: start;
    gap: 2px;
  }
  .review-suggestions {
    padding: 12px;
  }
}
</style>
