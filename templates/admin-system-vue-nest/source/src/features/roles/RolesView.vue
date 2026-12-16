<script setup lang="ts">
import { computed, h, onMounted, reactive, ref } from "vue";
import {
  NButton,
  NDrawer,
  NDrawerContent,
  NDropdown,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NSpace,
  NTag,
  NTree,
  useMessage,
} from "naive-ui";
import type { DataTableColumns, DataTableRowKey, TreeOption } from "naive-ui";
import MetricCard from "../../components/MetricCard.vue";
import ResourceTable from "../../components/ResourceTable.vue";
import { normalizeTreeOptionLeafState } from "../../components/treeOptionLeafState";
import { useResponsiveDrawer } from "../../components/useResponsiveDrawer";
import { useAuthPermissions } from "../../composables/useAuthPermissions";
import {
  copyRole as copyRoleRequest,
  createRole as createRoleRequest,
  disableRoles,
  getAccessControl,
  getSystemResources,
  updateRoleResources,
  updateRoleStatus,
} from "../../services/adminApiService";
import type {
  MetricCard as MetricCardData,
  RoleRecord,
  SystemResourceRecord,
  SystemResourceType,
} from "../../types/admin";

type DrawerMode = "config" | "create";

interface RoleTableRow extends RoleRecord {
  resourceText: string;
  statusLabel: string;
}

type ResourceTreeOption = TreeOption & {
  resource: SystemResourceRecord;
  children?: ResourceTreeOption[];
};

const message = useMessage();
const { can } = useAuthPermissions();
const roleRecords = ref<RoleRecord[]>([]);
const resourceRecords = ref<SystemResourceRecord[]>([]);
const resourceFlat = ref<SystemResourceRecord[]>([]);
const checkedRoleKeys = ref<DataTableRowKey[]>([]);
const drawerMode = ref<DrawerMode>("config");
const configDrawerOpen = ref(false);
const configRoleId = ref("");
const draftResourceIds = ref<string[]>([]);
const expandedResourceKeys = ref<Array<string | number>>([]);
const loading = ref(true);
const error = ref("");
const { drawerHeight, drawerPlacement, drawerWidth } = useResponsiveDrawer(560);
const canManageUsers = computed(() => can("用户"));

const createRoleForm = reactive({
  name: "",
  scope: "",
  members: 1,
});

const resourceTypeLabels: Record<SystemResourceType, string> = {
  DIRECTORY: "目录",
  MENU: "菜单",
  ACTION_GROUP: "功能组",
  ACTION: "功能",
};

const resourceTypeTagTypes: Record<SystemResourceType, "default" | "info" | "success" | "warning"> = {
  DIRECTORY: "success",
  MENU: "info",
  ACTION_GROUP: "warning",
  ACTION: "default",
};

const configRole = computed(
  () => roleRecords.value.find((role) => role.id === configRoleId.value) ?? null
);

const activeRoles = computed(
  () => roleRecords.value.filter((role) => role.status === "active").length
);

const roleRows = computed<RoleTableRow[]>(() =>
  roleRecords.value.map((role) => {
    const resourceNames = role.resourceNames?.length ? role.resourceNames : role.permissions ?? [];
    return {
      ...role,
      resourceText: resourceNames.join(" "),
      statusLabel: role.status === "active" ? "启用" : "停用",
    };
  })
);

const resourceTreeOptions = computed<ResourceTreeOption[]>(() =>
  resourceRecords.value.map((resource) => buildResourceTreeOption(resource))
);

const selectedResources = computed(() => {
  const selectedIds = new Set(draftResourceIds.value);
  return resourceFlat.value.filter((resource) => selectedIds.has(resource.id));
});

const resourceTypeCounts = computed(() => {
  const counts = new Map<SystemResourceType, number>();
  for (const resource of resourceFlat.value) {
    counts.set(resource.type, (counts.get(resource.type) ?? 0) + 1);
  }
  return counts;
});

const accessTopMetrics = computed<MetricCardData[]>(() => {
  const memberTotal = roleRecords.value.reduce((total, role) => total + role.members, 0);
  const activeMemberTotal = roleRecords.value
    .filter((role) => role.status === "active")
    .reduce((total, role) => total + role.members, 0);
  const disabledMemberTotal = memberTotal - activeMemberTotal;
  const menuCount = resourceTypeCounts.value.get("MENU") ?? 0;
  const actionCount = resourceTypeCounts.value.get("ACTION") ?? 0;
  const directoryCount = resourceTypeCounts.value.get("DIRECTORY") ?? 0;
  const actionGroupCount = resourceTypeCounts.value.get("ACTION_GROUP") ?? 0;

  return [
    {
      key: "active-roles",
      label: "启用角色",
      value: String(activeRoles.value),
      delta: "按岗位分配权限",
      tone: "mint",
      chartType: "area",
      chartValue: activeRoles.value,
      series: [5, 6, 7, 8, 8, 9, activeRoles.value],
    },
    {
      key: "permission-modules",
      label: "资源节点",
      value: String(resourceFlat.value.length),
      delta: `${menuCount} 个菜单路由`,
      tone: "sky",
      chartType: "progress",
      chartValue: resourceFlat.value.length,
      series: [directoryCount, menuCount, actionGroupCount, actionCount],
    },
    {
      key: "member-coverage",
      label: "成员覆盖",
      value: String(memberTotal),
      delta: "角色成员总数",
      tone: "rose",
      chartType: "progress",
      chartValue: memberTotal,
      series: [activeMemberTotal, disabledMemberTotal, roleRecords.value.length],
    },
  ];
});

const roleColumns: DataTableColumns<RoleTableRow> = [
  { type: "selection", width: 44 },
  {
    title: "角色",
    key: "name",
    minWidth: 180,
    sorter: "default",
    render(row) {
      return h("div", { class: "stacked-cell" }, [
        h("strong", row.name),
        h("small", row.scope),
      ]);
    },
  },
  { title: "成员数", key: "members", width: 100, sorter: (left, right) => left.members - right.members },
  {
    title: "状态",
    key: "status",
    width: 90,
    render(row) {
      return h(
        NTag,
        { size: "small", round: true, type: row.status === "active" ? "success" : "default" },
        { default: () => row.statusLabel }
      );
    },
  },
  {
    title: "资源授权",
    key: "resources",
    minWidth: 180,
    render(row) {
      const resources = row.resourceNames?.length ? row.resourceNames : row.permissions ?? [];
      const visibleResources = resources.slice(0, 6);
      return h(
        "div",
        { class: "inline-tags" },
        [
          ...visibleResources.map((resource) =>
            h(NTag, { size: "small", round: true }, { default: () => resource })
          ),
          resources.length > visibleResources.length
            ? h(NTag, { size: "small", round: true, type: "info" }, { default: () => `+${resources.length - visibleResources.length}` })
            : null,
        ].filter(Boolean)
      );
    },
  },
  {
    title: "操作",
    key: "actions",
    width: 150,
    fixed: "right",
    render(row) {
      if (!canManageUsers.value) {
        return h(
          NButton,
          {
            size: "small",
            secondary: true,
            onClick: () => openConfigDrawer(row),
          },
          { default: () => "查看" }
        );
      }

      return h(NSpace, { size: 6 }, () => [
        h(
          NButton,
          {
            size: "small",
            secondary: true,
            onClick: () => openConfigDrawer(row),
          },
          { default: () => "配置" }
        ),
        h(
          NDropdown,
          {
            trigger: "click",
            options: [
              { label: "复制角色", key: "copy" },
              { label: row.status === "active" ? "停用角色" : "启用角色", key: "toggle" },
            ],
            onSelect: (key: string) => handleRoleAction(row, key),
          },
          {
            default: () =>
              h(NButton, { size: "small", secondary: true }, { default: () => "更多" }),
          }
        ),
      ]);
    },
  },
];

const roleColumnOptions = [
  { label: "角色", value: "name", disabled: true },
  { label: "成员数", value: "members" },
  { label: "状态", value: "status" },
  { label: "资源授权", value: "resources" },
  { label: "操作", value: "actions", disabled: true },
];

const roleSearchOptions = [
  { label: "角色", value: "name", placeholder: "搜索角色名称" },
  { label: "成员范围", value: "scope", placeholder: "搜索成员范围" },
  { label: "状态", value: "statusLabel", placeholder: "搜索启用或停用" },
  { label: "资源授权", value: "resourceText", placeholder: "搜索菜单或功能" },
  { label: "成员数", value: "members", placeholder: "输入成员数" },
];

function applyAccessPayload(payload: { roles: RoleRecord[] }) {
  roleRecords.value = payload.roles;
}

async function loadAccessControl() {
  loading.value = true;
  error.value = "";
  try {
    const [accessPayload, resourcePayload] = await Promise.all([
      getAccessControl(),
      getSystemResources(),
    ]);
    applyAccessPayload(accessPayload);
    resourceRecords.value = resourcePayload.resources;
    resourceFlat.value = resourcePayload.flat;
    expandedResourceKeys.value = resourcePayload.flat
      .filter((resource) => resource.type === "DIRECTORY" || resource.type === "MENU")
      .map((resource) => resource.id);
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : "权限数据加载失败";
  } finally {
    loading.value = false;
  }
}

onMounted(loadAccessControl);

function openConfigDrawer(role: RoleRecord) {
  drawerMode.value = "config";
  configRoleId.value = role.id;
  draftResourceIds.value = [...(role.resourceIds ?? [])];
  configDrawerOpen.value = true;
}

function openCreateDrawer() {
  if (!canManageUsers.value) {
    message.warning("当前账号没有新增角色权限");
    return;
  }

  drawerMode.value = "create";
  configRoleId.value = "";
  createRoleForm.name = "";
  createRoleForm.scope = "";
  createRoleForm.members = 1;
  draftResourceIds.value = [];
  configDrawerOpen.value = true;
}

function selectAllResources() {
  if (!canManageUsers.value) return;
  draftResourceIds.value = resourceFlat.value
    .filter((resource) => resource.enabled)
    .map((resource) => resource.id);
}

function clearResources() {
  if (!canManageUsers.value) return;
  draftResourceIds.value = [];
}

async function saveRolePermissions() {
  if (!canManageUsers.value) {
    message.warning("当前账号没有角色权限配置权限");
    return;
  }

  if (drawerMode.value === "create") {
    const role = {
      name: createRoleForm.name || "新角色",
      members: createRoleForm.members,
      scope: createRoleForm.scope || "自定义范围",
      status: "active" as RoleRecord["status"],
      permissions: [],
    };
    try {
      const payload = await createRoleRequest(role);
      const createdRole = payload.roles.find((item) => item.name === role.name);
      if (createdRole && draftResourceIds.value.length) {
        await updateRoleResources(createdRole.id, draftResourceIds.value);
      }
      await loadAccessControl();
      message.success("角色已创建");
    } catch (requestError) {
      message.error(requestError instanceof Error ? requestError.message : "角色创建失败");
      return;
    }
  } else if (configRole.value) {
    try {
      const payload = await updateRoleResources(configRole.value.id, draftResourceIds.value);
      await loadAccessControl();
      message.success(`资源授权已保存，新增 ${payload.changes.added.length} 项，移除 ${payload.changes.removed.length} 项`);
    } catch (requestError) {
      message.error(requestError instanceof Error ? requestError.message : "权限保存失败");
      return;
    }
  }
  configDrawerOpen.value = false;
}

async function copyRole(role: RoleRecord) {
  if (!canManageUsers.value) {
    message.warning("当前账号没有复制角色权限");
    return;
  }

  try {
    applyAccessPayload(await copyRoleRequest(role.id));
    message.success("角色已复制");
  } catch (requestError) {
    message.error(requestError instanceof Error ? requestError.message : "角色复制失败");
  }
}

function buildResourceTreeOption(resource: SystemResourceRecord): ResourceTreeOption {
  const children = resource.children?.map((child) => buildResourceTreeOption(child)) ?? [];

  return normalizeTreeOptionLeafState<ResourceTreeOption>({
    key: resource.id,
    label: `${resource.name} · ${resource.code}`,
    resource,
    disabled: !resource.enabled,
    children,
  });
}

function renderResourcePrefix({ option }: { option: TreeOption }) {
  const resource = (option as ResourceTreeOption).resource;
  return h(
    NTag,
    {
      size: "small",
      round: true,
      type: resourceTypeTagTypes[resource.type],
    },
    { default: () => resourceTypeLabels[resource.type] },
  );
}

async function toggleRoleStatus(role: RoleRecord) {
  if (!canManageUsers.value) {
    message.warning("当前账号没有启停角色权限");
    return;
  }

  const nextStatus = role.status === "active" ? "disabled" : "active";
  try {
    applyAccessPayload(await updateRoleStatus(role.id, nextStatus));
    message.success(`${role.name} 已${nextStatus === "active" ? "启用" : "停用"}`);
  } catch (requestError) {
    message.error(requestError instanceof Error ? requestError.message : "角色状态更新失败");
  }
}

function handleRoleAction(row: RoleRecord, key: string) {
  if (key === "copy") copyRole(row);
  if (key === "toggle") toggleRoleStatus(row);
}

async function disableSelectedRoles() {
  if (!canManageUsers.value) {
    message.warning("当前账号没有批量停用角色权限");
    return;
  }

  const selectedIds = checkedRoleKeys.value.map(String);
  try {
    applyAccessPayload(await disableRoles(selectedIds));
    message.success(`已停用 ${selectedIds.length} 个角色`);
    checkedRoleKeys.value = [];
  } catch (requestError) {
    message.error(requestError instanceof Error ? requestError.message : "批量停用失败");
  }
}
</script>

<template>
  <section class="page-stack">
    <div class="metric-grid">
      <MetricCard
        v-for="metric in accessTopMetrics"
        :key="metric.key"
        :metric="metric"
      />
    </div>

    <ResourceTable
      v-model:checked-row-keys="checkedRoleKeys"
      title="角色列表"
      subtitle="角色、成员范围与权限摘要集中维护，点击配置进入抽屉编辑。"
      :columns="roleColumns"
      :data="roleRows"
      :row-key="(row) => String(row.id)"
      :column-options="roleColumnOptions"
      :default-visible-column-keys="['name', 'members', 'status', 'resources', 'actions']"
      :search-options="roleSearchOptions"
      :loading="loading"
      :error="error"
      mobile-title-key="name"
      mobile-subtitle-key="scope"
      :mobile-fields="[
        { label: '成员数', value: 'members' },
        { label: '状态', value: 'statusLabel' },
        { label: '资源授权', value: 'resourceText' }
      ]"
      :page-size="8"
      empty-text="暂无角色"
    >
      <template #actions>
        <NButton v-if="canManageUsers" type="primary" @click="openCreateDrawer">新增角色</NButton>
      </template>

      <template #batch-actions>
        <NButton v-if="canManageUsers" size="small" secondary @click="disableSelectedRoles">
          批量停用
        </NButton>
      </template>

      <template #mobile-card-actions="{ row }">
        <NButton size="small" secondary @click.stop="openConfigDrawer(row)">
          {{ canManageUsers ? "配置权限" : "查看权限" }}
        </NButton>
      </template>
    </ResourceTable>

    <NDrawer
      v-model:show="configDrawerOpen"
      class="app-drawer app-drawer--business"
      :placement="drawerPlacement"
      :width="drawerWidth"
      :height="drawerHeight"
    >
      <NDrawerContent
        :title="drawerMode === 'create' ? '新增角色' : '配置角色权限'"
        closable
        :native-scrollbar="false"
      >
        <div class="drawer-stack">
          <template v-if="drawerMode === 'create'">
            <NForm class="drawer-form" :model="createRoleForm" label-placement="top">
              <NFormItem label="角色名称">
                <NInput v-model:value="createRoleForm.name" placeholder="例如：区域运营主管" />
              </NFormItem>
              <NFormItem label="适用范围">
                <NInput v-model:value="createRoleForm.scope" placeholder="例如：华东业务数据" />
              </NFormItem>
              <NFormItem label="成员数">
                <NInputNumber v-model:value="createRoleForm.members" :min="1" :max="200" />
              </NFormItem>
            </NForm>
          </template>

          <template v-else-if="configRole">
            <p class="eyebrow">{{ configRole.id }}</p>
            <h3>{{ configRole.name }}</h3>
            <dl class="detail-list">
              <div><dt>成员数</dt><dd>{{ configRole.members }}</dd></div>
              <div><dt>适用范围</dt><dd>{{ configRole.scope }}</dd></div>
              <div><dt>已授权资源</dt><dd>{{ draftResourceIds.length }} 个</dd></div>
            </dl>
          </template>

          <div class="drawer-action-strip">
            <NButton size="small" secondary @click="selectAllResources">全选资源</NButton>
            <NButton size="small" secondary @click="clearResources">清空</NButton>
            <NTag round type="info">已选 {{ draftResourceIds.length }} / {{ resourceFlat.length }}</NTag>
          </div>

          <div class="role-resource-tree">
            <NTree
              v-model:checked-keys="draftResourceIds"
              v-model:expanded-keys="expandedResourceKeys"
              :data="resourceTreeOptions"
              :render-prefix="renderResourcePrefix"
              block-line
              cascade
              checkable
              virtual-scroll
              :style="{ height: '360px' }"
              :disabled="!canManageUsers"
            />
          </div>

          <div class="inline-tags">
            <NTag
              v-for="resource in selectedResources.slice(0, 16)"
              :key="resource.id"
              size="small"
              round
              :type="resourceTypeTagTypes[resource.type]"
            >
              {{ resource.name }}
            </NTag>
            <NTag v-if="selectedResources.length > 16" size="small" round type="info">
              +{{ selectedResources.length - 16 }}
            </NTag>
          </div>

          <article class="drawer-note">
            <strong>资源授权说明</strong>
            <p>菜单资源决定运行时侧边菜单和动态路由，功能资源用于按钮、接口和业务操作权限控制。</p>
          </article>
        </div>

        <template #footer>
          <NSpace justify="end">
            <NButton secondary @click="configDrawerOpen = false">取消</NButton>
            <NButton v-if="canManageUsers" type="primary" @click="saveRolePermissions">
              {{ drawerMode === "create" ? "创建角色" : "保存权限" }}
            </NButton>
          </NSpace>
        </template>
      </NDrawerContent>
    </NDrawer>
  </section>
</template>
