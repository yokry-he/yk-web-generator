<script setup lang="ts">
import { computed, h, onMounted, reactive, ref } from "vue";
import {
  NButton,
  NDrawer,
  NDrawerContent,
  NForm,
  NFormItem,
  NInput,
  NSelect,
  NSpace,
  NTag,
  useMessage,
} from "naive-ui";
import type { DataTableColumns, DataTableRowKey } from "naive-ui";
import MetricCard from "../../components/MetricCard.vue";
import ResourceTable from "../../components/ResourceTable.vue";
import StatusPill from "../../components/StatusPill.vue";
import { useResponsiveDrawer } from "../../components/useResponsiveDrawer";
import { useAuthPermissions } from "../../composables/useAuthPermissions";
import {
  approveOrders,
  createOrder,
  getOrders,
  updateOrderStatus,
} from "../../services/adminApiService";
import type {
  MetricCard as MetricCardData,
  OrderRecord,
  OrderStatus,
} from "../../types/admin";

type DrawerMode = "detail" | "create";

interface OrderTableRow extends OrderRecord {
  statusText: string;
}

const message = useMessage();
const { can } = useAuthPermissions();
const orders = ref<OrderRecord[]>([]);
const priority = ref<string | null>(null);
const status = ref<OrderStatus | null>(null);
const checkedRowKeys = ref<DataTableRowKey[]>([]);
const drawerMode = ref<DrawerMode>("detail");
const selectedOrder = ref<OrderRecord | null>(null);
const loading = ref(true);
const error = ref("");
const { drawerHeight, drawerPlacement, drawerWidth } = useResponsiveDrawer(460);
const canCreateOrder = computed(() => can("订单"));
const canReviewOrder = computed(() => can("订单", "审核"));

const createForm = reactive({
  customer: "",
  owner: "林夏",
  amount: "",
  priority: "中" as OrderRecord["priority"],
  channel: "官网线索",
  note: "",
});

const priorityOptions = [
  { label: "全部优先级", value: "" },
  { label: "高", value: "高" },
  { label: "中", value: "中" },
  { label: "低", value: "低" },
];

const statusOptions = [
  { label: "全部状态", value: "" },
  { label: "已完成", value: "completed" },
  { label: "待审核", value: "review" },
  { label: "处理中", value: "processing" },
];

const createPriorityOptions = priorityOptions.slice(1);

const orderStatusText: Record<OrderStatus, string> = {
  completed: "已完成",
  review: "待审核",
  processing: "处理中",
};

const visibleOrders = computed<OrderTableRow[]>(() =>
  orders.value
    .filter((order) => {
      const matchesPriority =
        !priority.value || order.priority === priority.value;
      const matchesStatus = !status.value || order.status === status.value;
      return matchesPriority && matchesStatus;
    })
    .map((order) => ({
      ...order,
      statusText: orderStatusText[order.status],
    }))
);

const orderTopMetrics = computed<MetricCardData[]>(() => {
  const reviewCount = orders.value.filter(
    (order) => order.status === "review"
  ).length;
  const highPriorityCount = orders.value.filter(
    (order) => order.priority === "高"
  ).length;
  const mediumPriorityCount = orders.value.filter(
    (order) => order.priority === "中"
  ).length;
  const lowPriorityCount = orders.value.filter(
    (order) => order.priority === "低"
  ).length;
  const reviewAmount = orders.value
    .filter((order) => order.status === "review")
    .reduce(
      (total, order) => total + Number(order.amount.replace(/[¥,]/g, "")),
      0
    );
  const reviewAmountK = Math.round(reviewAmount / 100) / 10;
  const averageMinutes = 18;

  return [
    {
      key: "review-amount",
      label: "待审核金额",
      value: `¥${reviewAmountK.toFixed(1)}k`,
      delta: `${reviewCount} 个订单待确认`,
      tone: "mint",
      chartType: "area",
      chartValue: reviewAmountK,
      series: [12.8, 18.6, 24.4, 31.0, 36.8, 42.2, reviewAmountK],
    },
    {
      key: "today-new",
      label: "今日新增",
      value: String(orders.value.length),
      delta: "订单池实时同步",
      tone: "sky",
      chartType: "area",
      chartValue: orders.value.length,
      series: [3, 4, 5, 5, 6, 7, orders.value.length],
    },
    {
      key: "priority",
      label: "高优先级",
      value: String(highPriorityCount),
      delta: "需要优先分配",
      tone: "butter",
      chartType: "progress",
      chartValue: highPriorityCount,
      series: [highPriorityCount, mediumPriorityCount, lowPriorityCount],
    },
    {
      key: "sla",
      label: "平均处理时长",
      value: `${averageMinutes}m`,
      delta: "较昨日缩短 6 分钟",
      tone: "rose",
      chartType: "area",
      chartValue: averageMinutes,
      series: [24, 23, 22, 21, 20, 19, averageMinutes],
    },
  ];
});

const orderSearchOptions = [
  { label: "订单号", value: "id", placeholder: "搜索订单号" },
  { label: "客户", value: "customer", placeholder: "搜索客户名称" },
  { label: "负责人", value: "owner", placeholder: "搜索负责人" },
  { label: "渠道", value: "channel", placeholder: "搜索来源渠道" },
  { label: "备注", value: "note", placeholder: "搜索处理备注" },
];

const orderColumnOptions = [
  { label: "订单", value: "id", disabled: true },
  { label: "客户", value: "customer" },
  { label: "负责人", value: "owner" },
  { label: "状态", value: "status" },
  { label: "优先级", value: "priority" },
  { label: "金额", value: "amount" },
  { label: "操作", value: "actions", disabled: true },
];

const columns: DataTableColumns<OrderTableRow> = [
  { type: "selection", width: 44 },
  {
    title: "订单",
    key: "id",
    width: 150,
    sorter: "default",
    render(row) {
      return h("div", { class: "stacked-cell" }, [
        h("strong", `#${row.id}`),
        h("small", row.createdAt),
      ]);
    },
  },
  {
    title: "客户",
    key: "customer",
    minWidth: 180,
    sorter: "default",
    render(row) {
      return h("div", { class: "stacked-cell" }, [
        h("strong", row.customer),
        h("small", row.channel),
      ]);
    },
  },
  { title: "负责人", key: "owner", width: 110, sorter: "default" },
  {
    title: "状态",
    key: "status",
    width: 110,
    render(row) {
      return h(StatusPill, { status: row.status });
    },
  },
  {
    title: "优先级",
    key: "priority",
    width: 100,
    sorter: "default",
    render(row) {
      return h(
        NTag,
        {
          size: "small",
          round: true,
          type: row.priority === "高" ? "warning" : "default",
        },
        { default: () => row.priority }
      );
    },
  },
  { title: "金额", key: "amount", width: 120 },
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
          onClick: () => openDetail(row),
        },
        {
          default: () =>
            row.status === "review" && canReviewOrder.value ? "审核" : "查看",
        }
      );
    },
  },
];

async function loadOrders() {
  loading.value = true;
  error.value = "";
  try {
    orders.value = await getOrders();
  } catch (requestError) {
    error.value =
      requestError instanceof Error ? requestError.message : "订单数据加载失败";
  } finally {
    loading.value = false;
  }
}

onMounted(loadOrders);

function openDetail(order: OrderRecord) {
  drawerMode.value = "detail";
  selectedOrder.value = order;
}

function openCreateDrawer() {
  drawerMode.value = "create";
  selectedOrder.value = null;
}

function closeDrawer() {
  selectedOrder.value = null;
  drawerMode.value = "detail";
}

function updateDrawerOpen(value: boolean) {
  if (!value) closeDrawer();
}

async function saveOrder() {
  if (drawerMode.value === "create") {
    if (!canCreateOrder.value) {
      message.warning("当前账号没有新建订单权限");
      return;
    }

    try {
      const createdOrder = await createOrder({
        customer: createForm.customer || "未命名客户",
        owner: createForm.owner,
        status: "review",
        amount: createForm.amount || "¥0",
        priority: createForm.priority,
        channel: createForm.channel,
        createdAt: "刚刚",
        note: createForm.note || "新建订单待补充处理备注。",
      });
      orders.value = [createdOrder, ...orders.value];
      message.success("订单已创建，进入待审核队列");
    } catch (requestError) {
      message.error(
        requestError instanceof Error ? requestError.message : "订单创建失败"
      );
      return;
    }
  } else if (selectedOrder.value) {
    if (!canReviewOrder.value) {
      message.warning("当前账号没有订单审核权限");
      return;
    }

    const nextStatus =
      selectedOrder.value.status === "review" ? "processing" : "completed";
    try {
      const updatedOrder = await updateOrderStatus(
        selectedOrder.value.id,
        nextStatus
      );
      orders.value = orders.value.map((order) =>
        order.id === updatedOrder.id ? updatedOrder : order
      );
      message.success("订单状态已更新");
    } catch (requestError) {
      message.error(
        requestError instanceof Error
          ? requestError.message
          : "订单状态更新失败"
      );
      return;
    }
  }
  closeDrawer();
}

async function approveSelectedOrders() {
  if (!canReviewOrder.value) {
    message.warning("当前账号没有批量审核权限");
    return;
  }

  const selectedIds = checkedRowKeys.value.map(String);
  try {
    orders.value = await approveOrders(selectedIds);
    message.success(`已处理 ${selectedIds.length} 个订单`);
    checkedRowKeys.value = [];
  } catch (requestError) {
    message.error(
      requestError instanceof Error ? requestError.message : "批量审核失败"
    );
  }
}

function exportSelectedOrders() {
  message.success(`已生成 ${checkedRowKeys.value.length} 条订单的导出任务`);
}
</script>

<template>
  <section class="page-stack">
    <div class="metric-grid">
      <MetricCard
        v-for="metric in orderTopMetrics"
        :key="metric.key"
        :metric="metric"
      />
    </div>

    <ResourceTable
      v-model:checked-row-keys="checkedRowKeys"
      title="订单管理"
      subtitle="筛选、批量操作、详情抽屉和状态标签是后台模板的核心能力。"
      :columns="columns"
      :data="visibleOrders"
      :row-key="(row) => String(row.id)"
      :column-options="orderColumnOptions"
      :default-visible-column-keys="[
        'id',
        'customer',
        'owner',
        'status',
        'priority',
        'amount',
        'actions',
      ]"
      :search-options="orderSearchOptions"
      :loading="loading"
      :error="error"
      mobile-title-key="id"
      mobile-subtitle-key="customer"
      :mobile-fields="[
        { label: '状态', value: 'statusText' },
        { label: '负责人', value: 'owner' },
        { label: '金额', value: 'amount' },
        { label: '优先级', value: 'priority' },
      ]"
      empty-text="没有符合条件的订单"
      clickable-rows
      @row-click="openDetail"
    >
      <template #actions>
        <NButton v-if="canCreateOrder" type="primary" @click="openCreateDrawer"
          >新建订单</NButton
        >
      </template>

      <template #toolbar-extra>
        <div class="filter-strip">
          <NSelect
            v-model:value="status"
            :options="statusOptions"
            clearable
            placeholder="状态"
          />
          <NSelect
            v-model:value="priority"
            :options="priorityOptions"
            clearable
            placeholder="优先级"
          />
        </div>
      </template>

      <template #batch-actions>
        <NButton
          v-if="canReviewOrder"
          size="small"
          secondary
          @click="approveSelectedOrders"
        >
          批量审核
        </NButton>
        <NButton size="small" secondary @click="exportSelectedOrders"
          >导出选中</NButton
        >
      </template>

      <template #mobile-card-actions="{ row }">
        <NButton size="small" secondary @click.stop="openDetail(row)">
          {{ row.status === "review" && canReviewOrder ? "审核" : "查看详情" }}
        </NButton>
      </template>
    </ResourceTable>

    <NDrawer
      :show="Boolean(selectedOrder) || drawerMode === 'create'"
      class="app-drawer app-drawer--business"
      :placement="drawerPlacement"
      :width="drawerWidth"
      :height="drawerHeight"
      @update:show="updateDrawerOpen"
    >
      <NDrawerContent
        :title="drawerMode === 'create' ? '新建订单' : '订单详情'"
        closable
        :native-scrollbar="false"
      >
        <div
          v-if="drawerMode === 'detail' && selectedOrder"
          class="drawer-stack"
        >
          <p class="eyebrow">#{{ selectedOrder.id }}</p>
          <h3>{{ selectedOrder.customer }}</h3>
          <dl class="detail-list">
            <div>
              <dt>负责人</dt>
              <dd>{{ selectedOrder.owner }}</dd>
            </div>
            <div>
              <dt>渠道</dt>
              <dd>{{ selectedOrder.channel }}</dd>
            </div>
            <div>
              <dt>金额</dt>
              <dd>{{ selectedOrder.amount }}</dd>
            </div>
            <div>
              <dt>优先级</dt>
              <dd>{{ selectedOrder.priority }}</dd>
            </div>
            <div>
              <dt>状态</dt>
              <dd><StatusPill :status="selectedOrder.status" /></dd>
            </div>
            <div>
              <dt>创建时间</dt>
              <dd>{{ selectedOrder.createdAt }}</dd>
            </div>
          </dl>
          <article class="drawer-note">
            <strong>处理备注</strong>
            <p>{{ selectedOrder.note }}</p>
          </article>
        </div>

        <NForm
          v-else
          class="drawer-form"
          :model="createForm"
          label-placement="top"
        >
          <NFormItem label="客户名称">
            <NInput
              v-model:value="createForm.customer"
              placeholder="输入客户名称"
            />
          </NFormItem>
          <NFormItem label="负责人">
            <NInput v-model:value="createForm.owner" />
          </NFormItem>
          <NFormItem label="订单金额">
            <NInput
              v-model:value="createForm.amount"
              placeholder="例如 ¥12,900"
            />
          </NFormItem>
          <NFormItem label="优先级">
            <NSelect
              v-model:value="createForm.priority"
              :options="createPriorityOptions"
            />
          </NFormItem>
          <NFormItem label="渠道">
            <NInput v-model:value="createForm.channel" />
          </NFormItem>
          <NFormItem label="备注">
            <NInput
              v-model:value="createForm.note"
              type="textarea"
              placeholder="记录订单背景、风险和下一步动作"
            />
          </NFormItem>
        </NForm>

        <template #footer>
          <NSpace justify="end">
            <NButton secondary @click="closeDrawer">取消</NButton>
            <NButton
              v-if="drawerMode === 'create' ? canCreateOrder : canReviewOrder"
              type="primary"
              @click="saveOrder"
            >
              {{ drawerMode === "create" ? "保存订单" : "更新状态" }}
            </NButton>
          </NSpace>
        </template>
      </NDrawerContent>
    </NDrawer>
  </section>
</template>
