<script setup lang="ts">
import { computed, h, onMounted, reactive, ref } from "vue";
import {
  NButton,
  NDataTable,
  NDrawer,
  NDrawerContent,
  NDropdown,
  NForm,
  NFormItem,
  NInput,
  NInputGroup,
  NModal,
  NSelect,
  NSpace,
  NTag,
  NTransfer,
  useDialog,
  useMessage,
} from "naive-ui";
import type { DataTableColumns } from "naive-ui";
import MetricCard from "../../components/MetricCard.vue";
import ResourceTable from "../../components/ResourceTable.vue";
import { useResponsiveDrawer } from "../../components/useResponsiveDrawer";
import { useAuthPermissions } from "../../composables/useAuthPermissions";
import {
  createUser,
  deleteUser,
  getAccessControl,
  getUserEmployeeOptions,
  resetUserPassword,
  updateUser,
  updateUserRoles,
  updateUserStatus,
} from "../../services/adminApiService";
import type {
  AccessControlPayload,
  EmployeeOptionRecord,
  MetricCard as MetricCardData,
  RoleRecord,
  UserMutationPayload,
  UserPasswordResetPayload,
  UserRecord,
} from "../../types/admin";
import { getRoleAuthorizationChanges } from "./roleAuthorizationChanges";
import { buildUserMutationPayload } from "./userFormPayload";

interface UserTableRow extends UserRecord {
  statusLabel: string;
  accountText: string;
  organizationText: string;
}

const message = useMessage();
const dialog = useDialog();
const { can } = useAuthPermissions();
const userRecords = ref<UserRecord[]>([]);
const roleRecords = ref<RoleRecord[]>([]);
const loading = ref(true);
const error = ref("");
const authorizeDrawerOpen = ref(false);
const authorizeUserId = ref("");
const draftRoleIds = ref<string[]>([]);
const savingAuthorization = ref(false);
const userDrawerOpen = ref(false);
const userFormMode = ref<"create" | "edit">("create");
const editingUserId = ref("");
const savingUser = ref(false);
const employeePickerOpen = ref(false);
const employeeLoading = ref(false);
const employeeOptions = ref<EmployeeOptionRecord[]>([]);
const employeeSearch = ref("");
const employeeDetailOpen = ref(false);
const employeeDetailUser = ref<UserRecord | null>(null);
const passwordDrawerOpen = ref(false);
const passwordUserId = ref("");
const savingPassword = ref(false);
const canManageUsers = computed(() => can("用户"));
const { drawerHeight, drawerPlacement, drawerWidth } = useResponsiveDrawer(520);
const { drawerWidth: wideDrawerWidth } = useResponsiveDrawer(720);

const userForm = reactive({
  name: "",
  email: "",
  phone: "",
  status: "active" as UserRecord["status"],
  password: "",
  roleIds: [] as string[],
  employeeId: null as string | null,
  employeeText: "",
});

const passwordForm = reactive({
  password: "",
  confirmPassword: "",
});

const selectedAuthorizeUser = computed(
  () => userRecords.value.find((user) => user.id === authorizeUserId.value) ?? null
);

const selectedPasswordUser = computed(
  () => userRecords.value.find((user) => user.id === passwordUserId.value) ?? null
);

const roleTransferOptions = computed(() =>
  roleRecords.value.map((role) => ({
    label: role.status === "active" ? `${role.name} · ${role.scope}` : `${role.name} · 已停用`,
    value: role.id,
    disabled: role.status !== "active" && !draftRoleIds.value.includes(role.id),
  }))
);

const roleSelectOptions = computed(() =>
  roleRecords.value.map((role) => ({
    label: role.status === "active" ? `${role.name} · ${role.scope}` : `${role.name} · 已停用`,
    value: role.id,
    disabled: role.status !== "active" && !userForm.roleIds.includes(role.id),
  }))
);

const userStatusOptions = [
  { label: "启用", value: "active" },
  { label: "停用", value: "disabled" },
];

const authorizationChanges = computed(() =>
  getRoleAuthorizationChanges({
    roles: roleRecords.value,
    originalRoleIds: selectedAuthorizeUser.value?.roleIds ?? [],
    draftRoleIds: draftRoleIds.value,
  })
);

const employeeRows = computed(() => {
  const keyword = employeeSearch.value.trim().toLowerCase();
  if (!keyword) return employeeOptions.value;

  return employeeOptions.value.filter((employee) =>
    [
      employee.name,
      employee.employeeNo,
      employee.title,
      employee.phone,
      employee.email,
      employee.organizationName,
      employee.departmentName,
      employee.boundUserName,
    ]
      .join(" ")
      .toLowerCase()
      .includes(keyword)
  );
});

const userRows = computed<UserTableRow[]>(() =>
  userRecords.value.map((user) => ({
    ...user,
    statusLabel: user.status === "active" ? "启用" : "停用",
    accountText: `${user.email} ${user.phone}`,
    organizationText: `${user.organizationName} ${user.departmentName}`,
  }))
);

const userMetrics = computed<MetricCardData[]>(() => {
  const total = userRecords.value.length;
  const active = userRecords.value.filter((user) => user.status === "active").length;
  const boundEmployees = userRecords.value.filter((user) => user.employeeNo !== "-").length;
  const roles = new Set(userRecords.value.flatMap((user) => user.roleIds)).size;

  return [
    {
      key: "users-total",
      label: "用户总数",
      value: String(total),
      delta: "登录账号规模",
      tone: "mint",
      chartType: "area",
      chartValue: total,
      series: [1, 2, 3, 3, 4, 4, total],
    },
    {
      key: "active-users",
      label: "启用用户",
      value: String(active),
      delta: "可登录账号",
      tone: "sky",
      chartType: "donut",
      chartValue: total ? Math.round((active / total) * 100) : 0,
      series: [active, Math.max(total - active, 0)],
    },
    {
      key: "bound-employees",
      label: "员工绑定",
      value: String(boundEmployees),
      delta: "一对一员工档案",
      tone: "butter",
      chartType: "progress",
      chartValue: boundEmployees,
      series: [boundEmployees, Math.max(total - boundEmployees, 0)],
    },
    {
      key: "role-count",
      label: "关联角色",
      value: String(roles),
      delta: "RBAC 角色覆盖",
      tone: "rose",
      chartType: "progress",
      chartValue: roles,
      series: [roles, Math.max(total - roles, 0)],
    },
  ];
});

const employeeColumns: DataTableColumns<EmployeeOptionRecord> = [
  {
    title: "员工",
    key: "name",
    minWidth: 180,
    render(row) {
      return h("div", { class: "stacked-cell" }, [
        h("strong", row.name),
        h("small", `${row.employeeNo} · ${row.title}`),
      ]);
    },
  },
  {
    title: "组织部门",
    key: "organizationName",
    minWidth: 180,
    render(row) {
      return h("div", { class: "stacked-cell" }, [
        h("strong", row.organizationName),
        h("small", row.departmentName),
      ]);
    },
  },
  {
    title: "联系方式",
    key: "phone",
    minWidth: 170,
    render(row) {
      return h("div", { class: "stacked-cell" }, [
        h("strong", row.phone),
        h("small", row.email),
      ]);
    },
  },
  {
    title: "绑定状态",
    key: "boundUserName",
    minWidth: 160,
    render(row) {
      if (!row.boundUserId) return h(NTag, { size: "small", round: true }, { default: () => "未绑定" });
      return h("div", { class: "stacked-cell" }, [
        h(
          NTag,
          { size: "small", round: true, type: row.selectedByCurrentUser ? "success" : "warning" },
          { default: () => (row.selectedByCurrentUser ? "当前用户" : "已绑定") }
        ),
        h("small", row.boundUserEmail),
      ]);
    },
  },
  {
    title: "操作",
    key: "actions",
    width: 100,
    render(row) {
      return h(
        NButton,
        {
          size: "small",
          type: row.id === userForm.employeeId ? "primary" : "default",
          secondary: true,
          disabled: !row.selectable,
          onClick: () => selectEmployee(row),
        },
        { default: () => (row.id === userForm.employeeId ? "已选择" : "选择") }
      );
    },
  },
];

const userColumns: DataTableColumns<UserTableRow> = [
  {
    title: "用户",
    key: "name",
    minWidth: 180,
    sorter: "default",
    render(row) {
      return h("div", { class: "stacked-cell" }, [
        h("strong", row.name),
        h("small", row.email),
      ]);
    },
  },
  { title: "手机号", key: "phone", minWidth: 130 },
  {
    title: "角色",
    key: "roleName",
    minWidth: 130,
    sorter: "default",
    render(row) {
      return h(
        "div",
        { class: "inline-tags" },
        row.roleNames.map((roleName) =>
          h(NTag, { size: "small", round: true }, { default: () => roleName })
        )
      );
    },
  },
  {
    title: "员工档案",
    key: "employeeName",
    minWidth: 160,
    render(row) {
      return h("div", { class: "stacked-cell" }, [
        h("strong", row.employeeName),
        h("small", `${row.employeeNo} · ${row.employeeTitle}`),
      ]);
    },
  },
  {
    title: "组织部门",
    key: "organizationName",
    minWidth: 180,
    render(row) {
      return h("div", { class: "stacked-cell" }, [
        h("strong", row.organizationName),
        h("small", row.departmentName),
      ]);
    },
  },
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
  { title: "创建日期", key: "createdAt", width: 120 },
  {
    title: "操作",
    key: "actions",
    width: 170,
    fixed: "right",
    render(row) {
      if (!canManageUsers.value) {
        return h(
          NButton,
          {
            size: "small",
            secondary: true,
            onClick: () => openAuthorizeDrawer(row),
          },
          { default: () => "查看授权" }
        );
      }

      return h(NSpace, { size: 6 }, () => [
        h(
          NButton,
          {
            size: "small",
            type: "primary",
            secondary: true,
            onClick: () => openUserDrawer("edit", row),
          },
          { default: () => "编辑" }
        ),
        h(
          NDropdown,
          {
            trigger: "click",
            options: [
              { label: "授权角色", key: "authorize" },
              { label: "重置密码", key: "resetPassword" },
              { label: "查看员工", key: "employee", disabled: !row.employeeId },
              { label: row.status === "active" ? "停用账号" : "启用账号", key: "toggle" },
              { label: "删除用户", key: "delete" },
            ],
            onSelect: (key: string) => handleUserAction(row, key),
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

const userColumnOptions = [
  { label: "用户", value: "name", disabled: true },
  { label: "手机号", value: "phone" },
  { label: "角色", value: "roleName" },
  { label: "员工档案", value: "employeeName" },
  { label: "组织部门", value: "organizationName" },
  { label: "状态", value: "status" },
  { label: "创建日期", value: "createdAt" },
  { label: "操作", value: "actions", disabled: true },
];

const userSearchOptions = [
  { label: "用户", value: "name", placeholder: "搜索用户姓名" },
  { label: "账号", value: "accountText", placeholder: "搜索邮箱或手机号" },
  { label: "角色", value: "roleName", placeholder: "搜索角色名称" },
  { label: "员工", value: "employeeName", placeholder: "搜索员工姓名" },
  { label: "组织部门", value: "organizationText", placeholder: "搜索组织或部门" },
  { label: "状态", value: "statusLabel", placeholder: "搜索启用或停用" },
];

function applyAccessPayload(payload: AccessControlPayload) {
  userRecords.value = payload.users;
  roleRecords.value = payload.roles;
}

async function loadUsers() {
  loading.value = true;
  error.value = "";
  try {
    applyAccessPayload(await getAccessControl());
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : "用户数据加载失败";
  } finally {
    loading.value = false;
  }
}

onMounted(loadUsers);

function resetUserForm() {
  userForm.name = "";
  userForm.email = "";
  userForm.phone = "";
  userForm.status = "active";
  userForm.password = "";
  userForm.roleIds = roleRecords.value.find((role) => role.status === "active")?.id
    ? [roleRecords.value.find((role) => role.status === "active")!.id]
    : [];
  userForm.employeeId = null;
  userForm.employeeText = "";
}

function formatEmployeeText(employee: Pick<UserRecord, "employeeName" | "employeeNo" | "employeeTitle">) {
  if (!employee.employeeName || employee.employeeNo === "-") return "";
  return `${employee.employeeName} · ${employee.employeeNo} · ${employee.employeeTitle}`;
}

function openUserDrawer(mode: "create" | "edit", user?: UserRecord) {
  userFormMode.value = mode;
  editingUserId.value = user?.id ?? "";

  if (!user) {
    resetUserForm();
  } else {
    userForm.name = user.name;
    userForm.email = user.email;
    userForm.phone = user.phone;
    userForm.status = user.status;
    userForm.password = "";
    userForm.roleIds = [...user.roleIds];
    userForm.employeeId = user.employeeId;
    userForm.employeeText = formatEmployeeText(user);
  }

  userDrawerOpen.value = true;
}

function toUserPayload(): UserMutationPayload {
  return buildUserMutationPayload({
    mode: userFormMode.value,
    form: userForm,
  });
}

function resetPasswordForm() {
  passwordForm.password = "";
  passwordForm.confirmPassword = "";
}

function openPasswordDrawer(user: UserRecord) {
  passwordUserId.value = user.id;
  resetPasswordForm();
  passwordDrawerOpen.value = true;
}

function toPasswordPayload(): UserPasswordResetPayload {
  return {
    password: passwordForm.password.trim(),
    confirmPassword: passwordForm.confirmPassword.trim(),
  };
}

async function savePasswordReset() {
  const user = selectedPasswordUser.value;
  if (!canManageUsers.value || !user) {
    message.warning("当前账号没有重置密码权限");
    return;
  }
  if (!passwordForm.password.trim() || !passwordForm.confirmPassword.trim()) {
    message.warning("请填写新密码和确认密码");
    return;
  }
  if (passwordForm.password.trim() !== passwordForm.confirmPassword.trim()) {
    message.warning("两次输入的密码不一致");
    return;
  }

  savingPassword.value = true;
  try {
    applyAccessPayload(await resetUserPassword(user.id, toPasswordPayload()));
    message.success(`${user.name} 的密码已重置`);
    passwordDrawerOpen.value = false;
  } catch (requestError) {
    message.error(requestError instanceof Error ? requestError.message : "密码重置失败");
  } finally {
    savingPassword.value = false;
  }
}

async function saveUser() {
  if (!canManageUsers.value) {
    message.warning("当前账号没有维护用户权限");
    return;
  }
  if (!userForm.name.trim() || !userForm.email.trim() || !userForm.phone.trim()) {
    message.warning("请填写用户姓名、邮箱和手机号");
    return;
  }
  if (userFormMode.value === "create" && !userForm.roleIds.length) {
    message.warning("请至少选择一个角色");
    return;
  }

  savingUser.value = true;
  try {
    const payload = toUserPayload();
    const nextPayload =
      userFormMode.value === "create"
        ? await createUser(payload)
        : await updateUser(editingUserId.value, payload);
    applyAccessPayload(nextPayload);
    message.success(userFormMode.value === "create" ? "用户已新增" : "用户已更新");
    userDrawerOpen.value = false;
  } catch (requestError) {
    message.error(requestError instanceof Error ? requestError.message : "用户保存失败");
  } finally {
    savingUser.value = false;
  }
}

async function openEmployeePicker() {
  employeePickerOpen.value = true;
  employeeLoading.value = true;
  employeeSearch.value = "";
  try {
    employeeOptions.value = await getUserEmployeeOptions(editingUserId.value || undefined);
  } catch (requestError) {
    message.error(requestError instanceof Error ? requestError.message : "员工列表加载失败");
  } finally {
    employeeLoading.value = false;
  }
}

function selectEmployee(employee: EmployeeOptionRecord) {
  if (!employee.selectable) return;
  userForm.employeeId = employee.id;
  userForm.employeeText = `${employee.name} · ${employee.employeeNo} · ${employee.title}`;
  employeePickerOpen.value = false;
}

function clearEmployee() {
  userForm.employeeId = null;
  userForm.employeeText = "";
}

async function confirmDeleteUser(user: UserRecord) {
  dialog.warning({
    title: "删除用户",
    content: `确认删除用户「${user.name}」？删除后员工档案会自动解除账号绑定。`,
    positiveText: "删除",
    negativeText: "取消",
    onPositiveClick: async () => {
      try {
        applyAccessPayload(await deleteUser(user.id));
        message.success("用户已删除");
      } catch (requestError) {
        message.error(requestError instanceof Error ? requestError.message : "用户删除失败");
      }
    },
  });
}

function openEmployeeDetail(user: UserRecord) {
  employeeDetailUser.value = user;
  employeeDetailOpen.value = true;
}

function openAuthorizeDrawer(user: UserRecord) {
  authorizeUserId.value = user.id;
  draftRoleIds.value = [...user.roleIds];
  authorizeDrawerOpen.value = true;
}

function updateDraftRoleIds(nextRoleIds: Array<string | number>) {
  draftRoleIds.value = Array.from(new Set(nextRoleIds.map(String).filter(Boolean)));
}

async function saveUserAuthorization() {
  if (!canManageUsers.value || !selectedAuthorizeUser.value || !draftRoleIds.value.length) {
    message.warning("请选择要授予的角色");
    return;
  }

  savingAuthorization.value = true;
  try {
    applyAccessPayload(await updateUserRoles(selectedAuthorizeUser.value.id, draftRoleIds.value));
    message.success("用户角色已更新");
    authorizeDrawerOpen.value = false;
  } catch (requestError) {
    message.error(requestError instanceof Error ? requestError.message : "用户授权失败");
  } finally {
    savingAuthorization.value = false;
  }
}

async function toggleUserStatus(user: UserRecord) {
  if (!canManageUsers.value) {
    message.warning("当前账号没有启停用户权限");
    return;
  }

  const nextStatus = user.status === "active" ? "disabled" : "active";
  try {
    applyAccessPayload(await updateUserStatus(user.id, nextStatus));
    message.success(`${user.name} 已${nextStatus === "active" ? "启用" : "停用"}`);
  } catch (requestError) {
    message.error(requestError instanceof Error ? requestError.message : "用户状态更新失败");
  }
}

function handleUserAction(user: UserRecord, key: string) {
  if (key === "authorize") openAuthorizeDrawer(user);
  if (key === "resetPassword") openPasswordDrawer(user);
  if (key === "employee") openEmployeeDetail(user);
  if (key === "toggle") toggleUserStatus(user);
  if (key === "delete") confirmDeleteUser(user);
}
</script>

<template>
  <section class="page-stack">
    <div class="metric-grid">
      <MetricCard
        v-for="metric in userMetrics"
        :key="metric.key"
        :metric="metric"
      />
    </div>

    <ResourceTable
      title="用户列表"
      subtitle="集中查看登录账号、角色、员工档案和组织归属。"
      :columns="userColumns"
      :data="userRows"
      :row-key="(row) => String(row.id)"
      :column-options="userColumnOptions"
      :default-visible-column-keys="[
        'name',
        'phone',
        'roleName',
        'employeeName',
        'organizationName',
        'status',
        'createdAt',
        'actions'
      ]"
      :search-options="userSearchOptions"
      :loading="loading"
      :error="error"
      mobile-title-key="name"
      mobile-subtitle-key="roleName"
      :mobile-fields="[
        { label: '手机号', value: 'phone' },
        { label: '员工', value: 'employeeName' },
        { label: '组织', value: 'organizationText' }
      ]"
      :mobile-show-fields="true"
      :page-size="8"
      empty-text="暂无用户"
    >
      <template #actions>
        <NSpace :size="8">
          <NButton
            v-if="canManageUsers"
            type="primary"
            @click="openUserDrawer('create')"
          >
            新增用户
          </NButton>
          <NButton secondary @click="loadUsers">刷新</NButton>
        </NSpace>
      </template>

      <template #mobile-card-actions="{ row }">
        <NSpace :size="8">
          <NButton
            v-if="canManageUsers"
            size="small"
            type="primary"
            secondary
            @click.stop="openUserDrawer('edit', row)"
          >
            编辑
          </NButton>
          <NButton size="small" secondary @click.stop="openAuthorizeDrawer(row)">
            {{ canManageUsers ? "授权角色" : "查看授权" }}
          </NButton>
          <NButton
            v-if="canManageUsers"
            size="small"
            secondary
            @click.stop="openPasswordDrawer(row)"
          >
            重置密码
          </NButton>
        </NSpace>
      </template>
    </ResourceTable>

    <NDrawer
      v-model:show="userDrawerOpen"
      class="app-drawer app-drawer--business"
      :placement="drawerPlacement"
      :width="wideDrawerWidth"
      :height="drawerHeight"
    >
      <NDrawerContent
        :title="userFormMode === 'create' ? '新增用户' : '编辑用户'"
        closable
        :native-scrollbar="false"
      >
        <NForm class="drawer-form" :model="userForm" label-placement="top">
          <NFormItem label="用户姓名" required>
            <NInput v-model:value="userForm.name" placeholder="请输入用户姓名" />
          </NFormItem>
          <NFormItem label="邮箱" required>
            <NInput v-model:value="userForm.email" placeholder="请输入邮箱账号" />
          </NFormItem>
          <NFormItem label="手机号" required>
            <NInput v-model:value="userForm.phone" placeholder="请输入手机号" />
          </NFormItem>
          <NFormItem v-if="userFormMode === 'create'" label="初始密码">
            <NInput
              v-model:value="userForm.password"
              type="password"
              show-password-on="click"
              placeholder="留空使用 AdminBloom@2026"
            />
          </NFormItem>
          <NFormItem label="用户状态">
            <NSelect v-model:value="userForm.status" :options="userStatusOptions" />
          </NFormItem>
          <NFormItem v-if="userFormMode === 'create'" label="授权角色" required>
            <NSelect
              v-model:value="userForm.roleIds"
              multiple
              filterable
              :options="roleSelectOptions"
              placeholder="请选择一个或多个角色"
            />
          </NFormItem>
          <NFormItem label="关联员工">
            <NInputGroup>
              <NInput
                :value="userForm.employeeText"
                readonly
                placeholder="请选择员工档案"
              />
              <NButton secondary @click="openEmployeePicker">选择员工</NButton>
              <NButton secondary :disabled="!userForm.employeeId" @click="clearEmployee">清空</NButton>
            </NInputGroup>
          </NFormItem>
        </NForm>

        <template #footer>
          <NSpace justify="end">
            <NButton secondary @click="userDrawerOpen = false">取消</NButton>
            <NButton type="primary" :loading="savingUser" @click="saveUser">
              {{ userFormMode === "create" ? "保存用户" : "保存修改" }}
            </NButton>
          </NSpace>
        </template>
      </NDrawerContent>
    </NDrawer>

    <NDrawer
      v-model:show="passwordDrawerOpen"
      class="app-drawer app-drawer--business"
      :placement="drawerPlacement"
      :width="drawerWidth"
      :height="drawerHeight"
    >
      <NDrawerContent
        title="重置密码"
        closable
        :native-scrollbar="false"
      >
        <div v-if="selectedPasswordUser" class="drawer-stack">
          <article class="drawer-summary-card">
            <small>当前用户</small>
            <strong>{{ selectedPasswordUser.name }}</strong>
            <span>{{ selectedPasswordUser.email }} · {{ selectedPasswordUser.phone }}</span>
          </article>

          <NForm class="drawer-form" :model="passwordForm" label-placement="top">
            <NFormItem label="新密码" required>
              <NInput
                v-model:value="passwordForm.password"
                type="password"
                show-password-on="click"
                placeholder="请输入至少 8 位的新密码"
              />
            </NFormItem>
            <NFormItem label="确认密码" required>
              <NInput
                v-model:value="passwordForm.confirmPassword"
                type="password"
                show-password-on="click"
                placeholder="请再次输入新密码"
              />
            </NFormItem>
          </NForm>
        </div>

        <template #footer>
          <NSpace justify="end">
            <NButton secondary @click="passwordDrawerOpen = false">取消</NButton>
            <NButton type="primary" :loading="savingPassword" @click="savePasswordReset">
              保存新密码
            </NButton>
          </NSpace>
        </template>
      </NDrawerContent>
    </NDrawer>

    <NDrawer
      v-model:show="authorizeDrawerOpen"
      class="app-drawer app-drawer--business"
      :placement="drawerPlacement"
      :width="drawerWidth"
      :height="drawerHeight"
    >
      <NDrawerContent
        title="用户授权"
        closable
        :native-scrollbar="false"
      >
        <div v-if="selectedAuthorizeUser" class="drawer-stack">
          <article class="drawer-summary-card">
            <small>当前用户</small>
            <strong>{{ selectedAuthorizeUser.name }}</strong>
            <span>{{ selectedAuthorizeUser.email }} · {{ selectedAuthorizeUser.phone }}</span>
          </article>

          <section class="authorization-transfer-section">
            <div class="authorization-transfer-section__header">
              <strong>角色授权</strong>
              <span>左侧为未授权角色，右侧为已授权角色。用户最终权限取已授权角色权限并集。</span>
            </div>
            <NTransfer
              :value="draftRoleIds"
              :options="roleTransferOptions"
              source-title="未授权角色"
              target-title="已授权角色"
              source-filterable
              target-filterable
              source-filter-placeholder="搜索未授权角色"
              target-filter-placeholder="搜索已授权角色"
              :disabled="!canManageUsers"
              class="authorization-transfer"
              @update:value="updateDraftRoleIds"
            />
          </section>

          <section class="authorization-change-summary">
            <article class="authorization-change-panel authorization-change-panel--added">
              <small class="authorization-change-panel__label">本次新增角色</small>
              <strong class="authorization-change-panel__count">{{ authorizationChanges.added.length }} 个</strong>
              <div
                v-if="authorizationChanges.added.length"
                class="authorization-change-list"
              >
                <NTag
                  v-for="role in authorizationChanges.added"
                  :key="role.id"
                  type="success"
                  round
                >
                  {{ role.name }}
                </NTag>
              </div>
              <span v-else class="authorization-change-panel__empty">暂无新增角色</span>
            </article>
            <article class="authorization-change-panel authorization-change-panel--removed">
              <small class="authorization-change-panel__label">本次移除角色</small>
              <strong class="authorization-change-panel__count">{{ authorizationChanges.removed.length }} 个</strong>
              <div
                v-if="authorizationChanges.removed.length"
                class="authorization-change-list"
              >
                <NTag
                  v-for="role in authorizationChanges.removed"
                  :key="role.id"
                  type="warning"
                  round
                >
                  {{ role.name }}
                </NTag>
              </div>
              <span v-else class="authorization-change-panel__empty">暂无移除角色</span>
            </article>
          </section>
        </div>

        <template #footer>
          <NSpace justify="end">
            <NButton secondary @click="authorizeDrawerOpen = false">取消</NButton>
            <NButton
              v-if="canManageUsers"
              type="primary"
              :loading="savingAuthorization"
              @click="saveUserAuthorization"
            >
              保存授权
            </NButton>
          </NSpace>
        </template>
      </NDrawerContent>
    </NDrawer>

    <NDrawer
      v-model:show="employeeDetailOpen"
      class="app-drawer app-drawer--business"
      :placement="drawerPlacement"
      :width="drawerWidth"
      :height="drawerHeight"
    >
      <NDrawerContent title="关联员工信息" closable :native-scrollbar="false">
        <div v-if="employeeDetailUser" class="drawer-stack">
          <article class="drawer-summary-card">
            <small>员工档案</small>
            <strong>{{ employeeDetailUser.employeeName }}</strong>
            <span>{{ employeeDetailUser.employeeNo }} · {{ employeeDetailUser.employeeTitle }}</span>
          </article>
          <dl class="detail-list">
            <div>
              <dt>手机号</dt>
              <dd>{{ employeeDetailUser.employeePhone }}</dd>
            </div>
            <div>
              <dt>邮箱</dt>
              <dd>{{ employeeDetailUser.employeeEmail }}</dd>
            </div>
            <div>
              <dt>组织</dt>
              <dd>{{ employeeDetailUser.organizationName }}</dd>
            </div>
            <div>
              <dt>部门</dt>
              <dd>{{ employeeDetailUser.departmentName }}</dd>
            </div>
            <div>
              <dt>状态</dt>
              <dd>{{ employeeDetailUser.employeeStatus }}</dd>
            </div>
          </dl>
        </div>
      </NDrawerContent>
    </NDrawer>

    <NModal
      v-model:show="employeePickerOpen"
      preset="card"
      title="选择关联员工"
      class="employee-picker-modal"
      :bordered="false"
    >
      <div class="employee-picker">
        <NInput
          v-model:value="employeeSearch"
          placeholder="搜索员工姓名、工号、组织、部门或联系方式"
          clearable
        />
        <NDataTable
          :columns="employeeColumns"
          :data="employeeRows"
          :loading="employeeLoading"
          :row-key="(row) => row.id"
          :pagination="{ pageSize: 8, pageSizes: [5, 8, 10, 20], showSizePicker: true }"
          :scroll-x="760"
        />
      </div>
    </NModal>
  </section>
</template>
