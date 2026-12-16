<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { NAlert } from "naive-ui";
import DashboardTrendChart from "../../components/DashboardTrendChart.vue";
import MetricCard from "../../components/MetricCard.vue";
import { useAuthPermissions } from "../../composables/useAuthPermissions";
import { getDashboardOverview, getOrders } from "../../services/adminApiService";
import type { DashboardOverview, OrderRecord } from "../../types/admin";

const overview = ref<DashboardOverview>({
  metrics: [],
  queues: [],
  trendPoints: [],
});
const orders = ref<OrderRecord[]>([]);
const loading = ref(true);
const error = ref("");
const { can } = useAuthPermissions();

const recentOrders = computed(() => orders.value.slice(0, 5));
const quickActions = computed(() =>
  [
    { label: "新建订单", permissions: ["订单"] },
    { label: "批量审核", permissions: ["订单", "审核"] },
    { label: "导出报表", permissions: ["报表"] },
  ].filter((action) => can(...action.permissions))
);

async function loadDashboard() {
  loading.value = true;
  error.value = "";
  try {
    const [overviewPayload, ordersPayload] = await Promise.all([
      getDashboardOverview(),
      getOrders(),
    ]);
    overview.value = overviewPayload;
    orders.value = ordersPayload;
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : "工作台数据加载失败";
  } finally {
    loading.value = false;
  }
}

onMounted(loadDashboard);
</script>

<template>
  <section class="page-stack">
    <NAlert v-if="error" type="error" :show-icon="false">
      {{ error }}
    </NAlert>

    <div class="metric-grid">
      <MetricCard
        v-for="metric in overview.metrics"
        :key="metric.key"
        :metric="metric"
      />
    </div>

    <section class="workflow-strip" aria-label="今日运营路径">
      <article>
        <span class="workflow-dot mint"></span>
        <div>
          <strong>线索进入</strong>
          <small>42 条新线索已归因</small>
        </div>
      </article>
      <article>
        <span class="workflow-dot sky"></span>
        <div>
          <strong>订单审核</strong>
          <small>7 条高优先级待复核</small>
        </div>
      </article>
      <article>
        <span class="workflow-dot butter"></span>
        <div>
          <strong>交付排期</strong>
          <small>12 个项目本周启动</small>
        </div>
      </article>
      <article>
        <span class="workflow-dot rose"></span>
        <div>
          <strong>客户回访</strong>
          <small>健康分低于 75 的客户优先</small>
        </div>
      </article>
    </section>

    <div class="dashboard-workspace">
      <div class="dashboard-main-column">
        <article class="panel-card panel-card-compact">
          <header class="section-header">
            <div>
              <h2>业务趋势</h2>
              <p>最近 7 天订单、收入与异常率趋势</p>
            </div>
            <span class="soft-chip">自动刷新</span>
          </header>
          <div class="trend-summary">
            <article>
              <span>目标完成</span>
              <strong>86%</strong>
              <i><b style="width: 86%"></b></i>
            </article>
            <article>
              <span>订单峰值</span>
              <strong>1,248</strong>
              <i><b style="width: 72%"></b></i>
            </article>
            <article>
              <span>异常率</span>
              <strong>1.8%</strong>
              <i><b style="width: 18%"></b></i>
            </article>
          </div>
          <DashboardTrendChart :points="overview.trendPoints" />
        </article>

        <article class="panel-card panel-card-compact">
          <header class="section-header">
            <div>
              <h2>订单列表</h2>
              <p>第一屏直接进入处理状态，行点击可扩展为详情页或抽屉。</p>
            </div>
            <span class="soft-chip">5 条待关注</span>
          </header>
          <div class="simple-table">
            <div class="table-head">
              <span>订单</span>
              <span>客户</span>
              <span>金额</span>
              <span>优先级</span>
            </div>
            <div v-for="order in recentOrders" :key="order.id" class="table-row">
              <strong>#{{ order.id }}</strong>
              <span>{{ order.customer }}</span>
              <span>{{ order.amount }}</span>
              <span>{{ order.priority }}</span>
            </div>
          </div>
        </article>
      </div>

      <aside class="dashboard-side-column">
        <article class="panel-card panel-card-compact">
          <header class="section-header">
            <h2>风险雷达</h2>
            <span class="soft-chip">实时</span>
          </header>
          <div class="risk-radar">
            <div><span>折扣超阈值</span><strong>3</strong></div>
            <div><span>交付延期</span><strong>2</strong></div>
            <div><span>客户健康低</span><strong>5</strong></div>
          </div>
        </article>

        <article class="panel-card panel-card-compact">
          <header class="section-header">
            <h2>处理队列</h2>
          </header>
          <div class="queue-list">
            <div
              v-for="queue in overview.queues"
              :key="queue.label"
              class="queue-item"
              :data-tone="queue.tone"
            >
              <span>{{ queue.label }}</span>
              <strong>{{ queue.count }}</strong>
            </div>
          </div>
        </article>

        <article class="panel-card panel-card-compact">
          <header class="section-header">
            <h2>系统提醒</h2>
          </header>
          <div class="notice-list">
            <span>库存同步将在 18:00 自动执行</span>
            <span>2 个角色权限需要复核</span>
            <span>本周客户健康分已更新</span>
          </div>
        </article>

        <article class="panel-card panel-card-compact">
          <header class="section-header">
            <h2>快捷操作</h2>
          </header>
          <div class="quick-actions">
            <button v-for="action in quickActions" :key="action.label" type="button">
              {{ action.label }}
            </button>
            <span v-if="!quickActions.length" class="quick-actions-empty">暂无可用操作</span>
          </div>
        </article>
      </aside>
    </div>
  </section>
</template>
