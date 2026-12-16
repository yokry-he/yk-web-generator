<script setup lang="ts">
import { computed, h, onMounted, reactive, ref, watch } from "vue";
import {
  NAlert,
  NButton,
  NDrawer,
  NDrawerContent,
  NDropdown,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NSelect,
  NSpace,
  NSwitch,
  NTag,
  NTree,
  useDialog,
  useMessage,
} from "naive-ui";
import type { TreeOption } from "naive-ui";
import { normalizeTreeOptionLeafState } from "../../components/treeOptionLeafState";
import {
  createSystemResource,
  deleteSystemResource,
  getSystemResources,
  updateSystemResource,
} from "../../services/adminApiService";
import type {
  SystemResourceMutationPayload,
  SystemResourceRecord,
  SystemResourceType,
} from "../../types/admin";

const message = useMessage();
const dialog = useDialog();
const loading = ref(true);
const submitting = ref(false);
const error = ref("");
const resources = ref<SystemResourceRecord[]>([]);
const flatResources = ref<SystemResourceRecord[]>([]);
const selectedKeys = ref<string[]>([]);
const drawerVisible = ref(false);
const drawerMode = ref<"create" | "edit">("create");
const contextMenuVisible = ref(false);
const contextMenuX = ref(0);
const contextMenuY = ref(0);
const contextMenuResourceId = ref("");

const form = reactive<SystemResourceMutationPayload>({
  parentId: null,
  type: "MENU",
  name: "",
  code: "",
  routePath: "",
  routeName: "",
  componentKey: "",
  redirect: "",
  icon: "",
  sortOrder: 10,
  visible: true,
  enabled: true,
  keepAlive: false,
  externalLink: "",
  description: "",
});

const typeLabels: Record<SystemResourceType, string> = {
  DIRECTORY: "目录",
  MENU: "菜单 / 路由",
  ACTION_GROUP: "功能组",
  ACTION: "功能",
};

const typeTagTypes: Record<SystemResourceType, "default" | "success" | "info" | "warning"> = {
  DIRECTORY: "success",
  MENU: "info",
  ACTION_GROUP: "warning",
  ACTION: "default",
};

const componentOptions = [
  { label: "工作台 dashboard.view", value: "dashboard.view" },
  { label: "订单管理 orders.view", value: "orders.view" },
  { label: "客户管理 customers.view", value: "customers.view" },
  { label: "组织架构 organization.view", value: "organization.view" },
  { label: "用户列表 users.view", value: "users.view" },
  { label: "角色列表 roles.view", value: "roles.view" },
  { label: "菜单与权限资源 resources.view", value: "resources.view" },
  { label: "系统设置 settings.view", value: "settings.view" },
  { label: "空白占位 blank.view", value: "blank.view" },
];

const treeData = computed<TreeOption[]>(() => resources.value.map(toTreeOption));
const selectedResource = computed(() =>
  flatResources.value.find((resource) => resource.id === selectedKeys.value[0]) ?? null
);
const parentResource = computed(() =>
  form.parentId ? flatResources.value.find((resource) => resource.id === form.parentId) ?? null : null
);
const selectedParentResource = computed(() =>
  selectedResource.value?.parentId
    ? flatResources.value.find((resource) => resource.id === selectedResource.value?.parentId) ?? null
    : null
);
const isRouteResource = computed(() => form.type === "MENU");
const drawerTitle = computed(() => (drawerMode.value === "create" ? "新增资源" : "编辑资源"));
const typeOptions = computed(() => {
  const parentType = parentResource.value?.type ?? null;
  const values = resolveAllowedChildTypes(parentType);
  return values.map((value) => ({ label: typeLabels[value], value }));
});
const contextMenuResource = computed(() =>
  flatResources.value.find((resource) => resource.id === contextMenuResourceId.value) ?? null
);
const contextMenuOptions = computed(() => {
  const resource = contextMenuResource.value;
  if (!resource) return [];
  const options = [];
  if (resolveAllowedChildTypes(resource.type).length) {
    options.push({ label: "新增下级", key: "create-child" });
  }
  options.push({ label: "编辑", key: "edit" });
  options.push({ label: "删除", key: "delete" });
  return options;
});
const parentOptions = computed(() =>
  flatResources.value
    .filter((resource) => resource.type !== "ACTION")
    .map((resource) => ({
      label: `${"　".repeat(Math.max(0, resource.depth - 1))}${resource.name} · ${typeLabels[resource.type]}`,
      value: resource.id,
    }))
);
const resourceStats = computed(() => {
  const counts = new Map<SystemResourceType, number>();
  flatResources.value.forEach((resource) => {
    counts.set(resource.type, (counts.get(resource.type) ?? 0) + 1);
  });
  return [
    { label: "目录", value: counts.get("DIRECTORY") ?? 0 },
    { label: "菜单路由", value: counts.get("MENU") ?? 0 },
    { label: "功能组", value: counts.get("ACTION_GROUP") ?? 0 },
    { label: "功能", value: counts.get("ACTION") ?? 0 },
  ];
});

function toTreeOption(resource: SystemResourceRecord): TreeOption {
  const children = resource.children?.map(toTreeOption) ?? [];

  return normalizeTreeOptionLeafState({
    key: resource.id,
    label: resource.name,
    children,
    prefix: () =>
      h(
        NTag,
        { size: "small", round: true, type: typeTagTypes[resource.type] },
        { default: () => typeLabels[resource.type].replace(" / 路由", "") },
      ),
    suffix: () =>
      resource.enabled
        ? null
        : h(NTag, { size: "small", round: true }, { default: () => "停用" }),
  });
}

function resolveAllowedChildTypes(parentType: SystemResourceType | null): SystemResourceType[] {
  if (!parentType) return ["DIRECTORY", "MENU"];
  if (parentType === "DIRECTORY") return ["DIRECTORY", "MENU"];
  if (parentType === "MENU") return ["MENU", "ACTION_GROUP", "ACTION"];
  if (parentType === "ACTION_GROUP") return ["ACTION"];
  return [];
}

function resetForm(resource?: SystemResourceRecord | null, parent?: SystemResourceRecord | null) {
  const nextType = resource?.type ?? resolveAllowedChildTypes(parent?.type ?? null)[0] ?? "MENU";
  Object.assign(form, {
    parentId: resource?.parentId ?? parent?.id ?? null,
    type: nextType,
    name: resource?.name ?? "",
    code: resource?.code ?? "",
    routePath: resource?.routePath ?? "",
    routeName: resource?.routeName ?? "",
    componentKey: resource?.componentKey ?? "",
    redirect: resource?.redirect ?? "",
    icon: resource?.icon ?? "",
    sortOrder: resource?.sortOrder ?? 10,
    visible: resource?.visible ?? (nextType === "DIRECTORY" || nextType === "MENU"),
    enabled: resource?.enabled ?? true,
    keepAlive: resource?.keepAlive ?? false,
    externalLink: resource?.externalLink ?? "",
    description: resource?.description ?? "",
  });
}

async function loadResources(focusId?: string) {
  loading.value = true;
  error.value = "";
  try {
    const payload = await getSystemResources();
    resources.value = payload.resources;
    flatResources.value = payload.flat;
    const nextSelectedId = focusId ?? selectedKeys.value[0] ?? payload.flat[0]?.id;
    selectedKeys.value = nextSelectedId ? [nextSelectedId] : [];
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : "系统资源加载失败";
  } finally {
    loading.value = false;
  }
}

function openCreateDrawer(parent: SystemResourceRecord | null = selectedResource.value) {
  if (parent?.type === "ACTION") {
    message.warning("功能节点不能添加下级资源");
    return;
  }
  drawerMode.value = "create";
  resetForm(null, parent);
  drawerVisible.value = true;
}

function openEditDrawer(resource: SystemResourceRecord | null = selectedResource.value) {
  if (!resource) return;
  drawerMode.value = "edit";
  resetForm(resource);
  drawerVisible.value = true;
}

async function submitResource() {
  submitting.value = true;
  try {
    const payload = { ...form };
    const nextPayload =
      drawerMode.value === "create"
        ? await createSystemResource(payload)
        : await updateSystemResource(selectedResource.value?.id ?? "", payload);
    resources.value = nextPayload.resources;
    flatResources.value = nextPayload.flat;
    const focusId =
      drawerMode.value === "edit"
        ? selectedResource.value?.id
        : nextPayload.flat.find((resource) => resource.code === payload.code)?.id;
    if (focusId) selectedKeys.value = [focusId];
    drawerVisible.value = false;
    message.success(drawerMode.value === "create" ? "资源已新增" : "资源已保存");
  } catch (requestError) {
    message.error(requestError instanceof Error ? requestError.message : "资源保存失败");
  } finally {
    submitting.value = false;
  }
}

function confirmDeleteResource() {
  const resource = selectedResource.value;
  if (!resource) return;
  confirmDeleteTarget(resource);
}

function confirmDeleteTarget(resource: SystemResourceRecord) {
  selectedKeys.value = [resource.id];

  dialog.warning({
    title: "删除资源",
    content: `确认删除「${resource.name}」？存在下级节点时后端会拒绝删除。`,
    positiveText: "删除",
    negativeText: "取消",
    onPositiveClick: async () => {
      try {
        const payload = await deleteSystemResource(resource.id);
        resources.value = payload.resources;
        flatResources.value = payload.flat;
        selectedKeys.value = payload.flat[0]?.id ? [payload.flat[0].id] : [];
        message.success("资源已删除");
      } catch (requestError) {
        message.error(requestError instanceof Error ? requestError.message : "资源删除失败");
      }
    },
  });
}

function nodeProps({ option }: { option: TreeOption }) {
  return {
    onContextmenu(event: MouseEvent) {
      event.preventDefault();
      const resourceId = String(option.key);
      selectedKeys.value = [resourceId];
      contextMenuResourceId.value = resourceId;
      contextMenuX.value = event.clientX;
      contextMenuY.value = event.clientY;
      contextMenuVisible.value = true;
    },
  };
}

function handleContextMenuSelect(key: string | number) {
  const resource = contextMenuResource.value;
  contextMenuVisible.value = false;
  if (!resource) return;

  if (key === "create-child") openCreateDrawer(resource);
  if (key === "edit") openEditDrawer(resource);
  if (key === "delete") confirmDeleteTarget(resource);
}

watch(
  () => form.parentId,
  () => {
    if (drawerMode.value === "edit") return;
    const allowedTypes = resolveAllowedChildTypes(parentResource.value?.type ?? null);
    if (!allowedTypes.includes(form.type)) {
      form.type = allowedTypes[0] ?? "MENU";
    }
  },
);

watch(
  () => form.type,
  (type) => {
    if (type !== "MENU") {
      form.routePath = "";
      form.routeName = "";
      form.componentKey = "";
      form.keepAlive = false;
    }
    if (drawerMode.value === "create") {
      form.visible = type === "DIRECTORY" || type === "MENU";
    }
  },
);

onMounted(() => {
  void loadResources();
});
</script>

<template>
  <section class="page-stack resources-page">
    <NAlert v-if="error" type="error" :show-icon="false">
      {{ error }}
    </NAlert>

    <div class="resource-stat-grid">
      <article
        v-for="item in resourceStats"
        :key="item.label"
        class="resource-stat-card"
      >
        <span>{{ item.label }}</span>
        <strong>{{ item.value }}</strong>
      </article>
    </div>

    <section class="resources-workspace">
      <article class="panel-card resources-tree-card">
        <header class="section-header section-header-row">
          <div>
            <h2>资源树</h2>
            <p>目录、菜单路由、功能组和功能统一维护。</p>
          </div>
          <NSpace>
            <NButton secondary :loading="loading" @click="loadResources()">刷新</NButton>
            <NButton type="primary" @click="openCreateDrawer(null)">新增根节点</NButton>
          </NSpace>
        </header>

        <div class="resources-tree-scroll">
          <NTree
            v-model:selected-keys="selectedKeys"
            class="resources-tree"
            block-line
            virtual-scroll
            :data="treeData"
            :loading="loading"
            :node-props="nodeProps"
            :style="{ height: '100%' }"
          />
        </div>
        <NDropdown
          placement="bottom-start"
          trigger="manual"
          :x="contextMenuX"
          :y="contextMenuY"
          :show="contextMenuVisible"
          :options="contextMenuOptions"
          @clickoutside="contextMenuVisible = false"
          @select="handleContextMenuSelect"
        />
      </article>

      <article class="panel-card resources-detail-card">
        <header class="section-header section-header-row">
          <div>
            <h2>资源详情</h2>
            <p>菜单类型即动态路由；功能类型用于按钮和 API 权限。</p>
          </div>
          <NSpace v-if="selectedResource">
            <NButton secondary @click="openCreateDrawer(selectedResource)">新增下级</NButton>
            <NButton secondary @click="openEditDrawer(selectedResource)">编辑</NButton>
            <NButton tertiary type="error" @click="confirmDeleteResource">删除</NButton>
          </NSpace>
        </header>

        <div v-if="selectedResource" class="resources-detail-content">
          <div class="resources-detail-title">
            <NTag :type="typeTagTypes[selectedResource.type]" round>
              {{ typeLabels[selectedResource.type] }}
            </NTag>
            <strong>{{ selectedResource.name }}</strong>
            <small>{{ selectedResource.code }}</small>
          </div>

          <dl class="resources-detail-grid">
            <div>
              <dt>父级</dt>
              <dd>{{ selectedParentResource?.name ?? "根节点" }}</dd>
            </div>
            <div>
              <dt>排序</dt>
              <dd>{{ selectedResource.sortOrder }}</dd>
            </div>
            <div>
              <dt>状态</dt>
              <dd>{{ selectedResource.enabled ? "启用" : "停用" }}</dd>
            </div>
            <div>
              <dt>菜单显示</dt>
              <dd>{{ selectedResource.visible ? "显示" : "隐藏" }}</dd>
            </div>
            <div v-if="selectedResource.type === 'MENU'">
              <dt>路由路径</dt>
              <dd>{{ selectedResource.routePath }}</dd>
            </div>
            <div v-if="selectedResource.type === 'MENU'">
              <dt>组件 Key</dt>
              <dd>{{ selectedResource.componentKey }}</dd>
            </div>
            <div class="resources-detail-grid__full">
              <dt>物化路径</dt>
              <dd>{{ selectedResource.path }}</dd>
            </div>
            <div class="resources-detail-grid__full">
              <dt>说明</dt>
              <dd>{{ selectedResource.description || "暂无说明" }}</dd>
            </div>
          </dl>
        </div>

        <p v-else class="resources-detail-empty">请选择左侧资源节点。</p>
      </article>
    </section>

    <NDrawer
      v-model:show="drawerVisible"
      placement="right"
      :width="620"
      class="app-drawer app-drawer--business"
    >
      <NDrawerContent :title="drawerTitle" closable :native-scrollbar="false">
        <NForm class="resource-form" :model="form" label-placement="top">
          <NFormItem label="父级资源">
            <NSelect
              v-model:value="form.parentId"
              clearable
              :disabled="drawerMode === 'edit'"
              :options="parentOptions"
              placeholder="不选择则作为根节点"
            />
          </NFormItem>
          <NFormItem label="资源类型">
            <NSelect
              v-model:value="form.type"
              :options="typeOptions"
              :disabled="drawerMode === 'edit'"
            />
          </NFormItem>
          <NFormItem label="资源名称">
            <NInput v-model:value="form.name" placeholder="例如 用户列表" />
          </NFormItem>
          <NFormItem label="资源编码">
            <NInput
              v-model:value="form.code"
              :disabled="drawerMode === 'edit'"
              placeholder="例如 system:user:view"
            />
          </NFormItem>
          <template v-if="isRouteResource">
            <NFormItem label="路由路径">
              <NInput v-model:value="form.routePath" placeholder="例如 /users" />
            </NFormItem>
            <NFormItem label="路由名称">
              <NInput v-model:value="form.routeName" placeholder="例如 users" />
            </NFormItem>
            <NFormItem label="组件 Key">
              <NSelect
                v-model:value="form.componentKey"
                filterable
                tag
                :options="componentOptions"
                placeholder="选择或输入白名单组件 Key"
              />
            </NFormItem>
          </template>
          <NFormItem label="图标 Key">
            <NInput v-model:value="form.icon" placeholder="例如 users、shield、settings" />
          </NFormItem>
          <NFormItem label="排序">
            <NInputNumber v-model:value="form.sortOrder" :min="0" :max="99999" />
          </NFormItem>
          <div class="resource-form-switches">
            <NFormItem label="启用">
              <NSwitch v-model:value="form.enabled" />
            </NFormItem>
            <NFormItem label="菜单显示">
              <NSwitch v-model:value="form.visible" />
            </NFormItem>
            <NFormItem label="页面缓存">
              <NSwitch v-model:value="form.keepAlive" :disabled="!isRouteResource" />
            </NFormItem>
          </div>
          <NFormItem label="资源说明">
            <NInput
              v-model:value="form.description"
              type="textarea"
              placeholder="说明此资源的业务用途、授权影响和注意事项"
            />
          </NFormItem>
        </NForm>

        <template #footer>
          <NSpace justify="end">
            <NButton secondary @click="drawerVisible = false">取消</NButton>
            <NButton type="primary" :loading="submitting" @click="submitResource">
              {{ drawerMode === "create" ? "创建资源" : "保存修改" }}
            </NButton>
          </NSpace>
        </template>
      </NDrawerContent>
    </NDrawer>
  </section>
</template>

<style scoped>
.resources-page {
  display: grid;
  gap: 14px;
}

.resource-stat-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.resource-stat-card {
  display: grid;
  gap: 10px;
  min-height: 96px;
  padding: 18px;
  border: 1px solid var(--line);
  border-radius: 20px;
  background: rgba(255, 255, 255, 0.9);
}

.resource-stat-card span {
  color: var(--muted);
  font-weight: 800;
}

.resource-stat-card strong {
  font-size: 30px;
  line-height: 1;
}

.resources-workspace {
  display: grid;
  grid-template-columns: minmax(340px, 0.42fr) minmax(0, 0.58fr);
  gap: 14px;
  align-items: stretch;
}

.resources-tree-card,
.resources-detail-card {
  display: flex;
  min-width: 0;
  min-height: 720px;
  flex-direction: column;
}

.resources-tree-card {
  overflow: hidden;
}

.resources-tree-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding-right: 4px;
}

.resources-tree {
  min-height: 100%;
}

.resources-detail-content {
  display: grid;
  flex: 1 1 auto;
  gap: 18px;
}

.resources-detail-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 18px;
  border: 1px solid var(--line);
  border-radius: 18px;
  background: linear-gradient(135deg, rgba(219, 249, 235, 0.8), rgba(239, 247, 255, 0.8));
}

.resources-detail-title strong {
  font-size: 24px;
}

.resources-detail-title small {
  color: var(--muted);
  font-weight: 800;
}

.resources-detail-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin: 0;
}

.resources-detail-grid div {
  min-height: 112px;
  padding: 18px;
  border: 1px solid var(--line);
  border-radius: 18px;
  background: rgba(255, 255, 255, 0.72);
}

.resources-detail-grid__full {
  grid-column: 1 / -1;
}

.resources-detail-grid dt {
  margin-bottom: 20px;
  color: var(--muted);
  font-weight: 800;
}

.resources-detail-grid dd {
  margin: 0;
  overflow-wrap: anywhere;
  font-size: 18px;
  font-weight: 900;
}

.resources-detail-empty {
  flex: 1 1 auto;
  margin: 120px 0 0;
  color: var(--muted);
  font-weight: 800;
}

.resource-form {
  display: grid;
  gap: 2px;
}

.resource-form-switches {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 960px) {
  .resource-stat-grid,
  .resources-workspace,
  .resources-detail-grid,
  .resource-form-switches {
    grid-template-columns: 1fr;
  }

  .resources-tree-card,
  .resources-detail-card {
    min-height: auto;
  }

  .resources-tree-scroll {
    max-height: 62vh;
  }
}
</style>
