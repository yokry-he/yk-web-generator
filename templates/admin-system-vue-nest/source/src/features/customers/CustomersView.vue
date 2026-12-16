<script setup lang="ts">
import { computed, h, onMounted, ref } from "vue";
import { NButton, NDrawer, NDrawerContent, NProgress, NTag } from "naive-ui";
import type { DataTableColumns } from "naive-ui";
import MetricCard from "../../components/MetricCard.vue";
import ResourceTable from "../../components/ResourceTable.vue";
import { useResponsiveDrawer } from "../../components/useResponsiveDrawer";
import { getCustomers } from "../../services/adminApiService";
import type { CustomerRecord, MetricCard as MetricCardData } from "../../types/admin";

interface CustomerTableRow extends CustomerRecord {
  tierLabel: string;
}

const customers = ref<CustomerRecord[]>([]);
const selectedCustomer = ref<CustomerRecord | null>(null);
const loading = ref(true);
const error = ref("");
const { drawerHeight, drawerPlacement, drawerWidth } = useResponsiveDrawer(430);

const tierLabel: Record<CustomerRecord["tier"], string> = {
  strategic: "战略客户",
  growth: "成长客户",
  standard: "标准客户",
};

const customerRows = computed<CustomerTableRow[]>(() =>
  customers.value.map((customer) => ({
    ...customer,
    tierLabel: tierLabel[customer.tier],
  }))
);

const customerTopMetrics = computed<MetricCardData[]>(() => {
  const strategicCount = customers.value.filter((customer) => customer.tier === "strategic").length;
  const growthCount = customers.value.filter((customer) => customer.tier === "growth").length;
  const standardCount = customers.value.filter((customer) => customer.tier === "standard").length;
  const warningCount = customers.value.filter((customer) => customer.health < 75).length;
  const stableCount = customers.value.filter((customer) => customer.health >= 80).length;
  const attentionCount = customers.value.length - stableCount - warningCount;
  const todayTouches = customers.value.filter((customer) => customer.lastTouch.startsWith("今天")).length;
  const averageHealth = customers.value.length
    ? Math.round(customers.value.reduce((total, customer) => total + customer.health, 0) / customers.value.length)
    : 0;

  return [
    {
      key: "strategic",
      label: "战略客户",
      value: String(strategicCount),
      delta: "客户分层构成",
      tone: "mint",
      chartType: "progress",
      chartValue: strategicCount,
      series: [strategicCount, growthCount, standardCount],
    },
    {
      key: "health-warning",
      label: "健康预警",
      value: String(warningCount),
      delta: "48 小时内触达",
      tone: "butter",
      chartType: "progress",
      chartValue: warningCount,
      series: [warningCount, attentionCount, stableCount],
    },
    {
      key: "weekly-touch",
      label: "今日触达",
      value: String(todayTouches),
      delta: "来自最近触达记录",
      tone: "sky",
      chartType: "area",
      chartValue: todayTouches,
      series: [1, 1, 2, 2, 3, 2, todayTouches],
    },
    {
      key: "renewal",
      label: "平均健康度",
      value: `${averageHealth}%`,
      delta: "客户健康均值",
      tone: "rose",
      chartType: "gauge",
      chartValue: averageHealth,
      series: [averageHealth],
    },
  ];
});

async function loadCustomers() {
  loading.value = true;
  error.value = "";
  try {
    customers.value = await getCustomers();
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : "客户数据加载失败";
  } finally {
    loading.value = false;
  }
}

onMounted(loadCustomers);

const customerColumnOptions = [
  { label: "客户", value: "name", disabled: true },
  { label: "分层", value: "tier" },
  { label: "负责人", value: "owner" },
  { label: "合同金额", value: "contractValue" },
  { label: "健康度", value: "health" },
  { label: "最近触达", value: "lastTouch" },
  { label: "操作", value: "actions", disabled: true },
];

const customerSearchOptions = [
  { label: "客户", value: "name", placeholder: "搜索客户名称" },
  { label: "分层", value: "tierLabel", placeholder: "搜索客户分层" },
  { label: "联系人", value: "contact", placeholder: "搜索联系人" },
  { label: "负责人", value: "owner", placeholder: "搜索负责人" },
  { label: "下一步", value: "nextAction", placeholder: "搜索下一步动作" },
];

const columns: DataTableColumns<CustomerTableRow> = [
  {
    title: "客户",
    key: "name",
    minWidth: 180,
    sorter: "default",
    render(row) {
      return h("div", { class: "stacked-cell" }, [
        h("strong", row.name),
        h("small", `${row.id} · ${row.contact}`),
      ]);
    },
  },
  {
    title: "分层",
    key: "tier",
    width: 120,
    render(row) {
      return h(
        NTag,
        {
          size: "small",
          round: true,
          type: row.tier === "strategic" ? "success" : "default",
        },
        { default: () => tierLabel[row.tier] }
      );
    },
  },
  { title: "负责人", key: "owner", width: 110, sorter: "default" },
  { title: "合同金额", key: "contractValue", width: 130 },
  {
    title: "健康度",
    key: "health",
    width: 170,
    sorter: (left, right) => left.health - right.health,
    render(row) {
      return h(NProgress, {
        type: "line",
        percentage: row.health,
        height: 8,
        borderRadius: 999,
        fillBorderRadius: 999,
        showIndicator: true,
        status: row.health > 80 ? "success" : row.health > 70 ? "info" : "warning",
      });
    },
  },
  { title: "最近触达", key: "lastTouch", width: 130 },
  {
    title: "操作",
    key: "actions",
    width: 110,
    fixed: "right",
    render(row) {
      return h(
        NButton,
        {
          size: "small",
          secondary: true,
          onClick: () => {
            selectedCustomer.value = row;
          },
        },
        { default: () => "查看" }
      );
    },
  },
];
</script>

<template>
  <section class="page-stack">
    <div class="metric-grid">
      <MetricCard
        v-for="metric in customerTopMetrics"
        :key="metric.key"
        :metric="metric"
      />
    </div>

    <ResourceTable
      title="客户管理"
      subtitle="客户分层、健康度、合同金额和下一步运营动作集中管理。"
      :columns="columns"
      :data="customerRows"
      :row-key="(row) => String(row.id)"
      :column-options="customerColumnOptions"
      :default-visible-column-keys="['name', 'tier', 'owner', 'contractValue', 'health', 'lastTouch', 'actions']"
      :search-options="customerSearchOptions"
      :loading="loading"
      :error="error"
      mobile-title-key="name"
      mobile-subtitle-key="contact"
      :mobile-fields="[
        { label: '分层', value: 'tierLabel' },
        { label: '负责人', value: 'owner' },
        { label: '合同金额', value: 'contractValue' },
        { label: '最近触达', value: 'lastTouch' }
      ]"
      empty-text="没有符合条件的客户"
      clickable-rows
      @row-click="(row) => (selectedCustomer = row)"
    >
      <template #actions>
        <span class="soft-chip">客户健康分已同步</span>
      </template>

      <template #mobile-card-actions="{ row }">
        <NButton size="small" secondary @click.stop="selectedCustomer = row">查看详情</NButton>
      </template>
    </ResourceTable>

    <NDrawer
      :show="Boolean(selectedCustomer)"
      class="app-drawer app-drawer--business"
      :placement="drawerPlacement"
      :width="drawerWidth"
      :height="drawerHeight"
      @update:show="(value) => !value && (selectedCustomer = null)"
    >
      <NDrawerContent
        v-if="selectedCustomer"
        title="客户详情"
        closable
        :native-scrollbar="false"
      >
        <div class="drawer-stack">
          <p class="eyebrow">{{ selectedCustomer.id }}</p>
          <h3>{{ selectedCustomer.name }}</h3>
          <dl class="detail-list">
            <div><dt>客户分层</dt><dd>{{ tierLabel[selectedCustomer.tier] }}</dd></div>
            <div><dt>联系人</dt><dd>{{ selectedCustomer.contact }}</dd></div>
            <div><dt>负责人</dt><dd>{{ selectedCustomer.owner }}</dd></div>
            <div><dt>合同金额</dt><dd>{{ selectedCustomer.contractValue }}</dd></div>
            <div><dt>最近触达</dt><dd>{{ selectedCustomer.lastTouch }}</dd></div>
          </dl>
          <article class="drawer-note">
            <strong>下一步动作</strong>
            <p>{{ selectedCustomer.nextAction }}</p>
          </article>
        </div>
      </NDrawerContent>
    </NDrawer>
  </section>
</template>
