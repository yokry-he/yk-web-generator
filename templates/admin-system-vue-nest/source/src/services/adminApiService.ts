import axios from "axios";
import type { AxiosRequestConfig } from "axios";
import type {
  AccessControlPayload,
  AdminSettings,
  AuthPayload,
  AuthUser,
  CustomerRecord,
  DashboardOverview,
  EmployeeOptionRecord,
  OrderRecord,
  OrganizationNodeMutationPayload,
  OrganizationTreeNode,
  OrganizationTreePayload,
  SettingsPayload,
  SmsCodePayload,
  RoleResourceMutationResponse,
  RoleMutationPayload,
  SystemResourceMutationPayload,
  SystemResourcesPayload,
  RuntimeResourcesPayload,
  UserMutationPayload,
  UserPasswordResetPayload,
} from "../types/admin";
import { clearAuthSession, getAccessToken } from "./authSession";

const API_BASE = import.meta.env.VITE_ADMIN_API_BASE ?? "http://127.0.0.1:5190/api";

interface ApiErrorPayload {
  error?: {
    message?: string;
    details?: string[];
  };
}

interface OrganizationMutationResponse {
  id: string;
}

const adminApi = axios.create({
  baseURL: API_BASE,
  headers: {
    "Content-Type": "application/json",
  },
});

adminApi.interceptors.request.use((config) => {
  const accessToken = getAccessToken();
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  return config;
});

adminApi.interceptors.response.use(
  (response) => response,
  (error) => {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      clearAuthSession();
    }

    return Promise.reject(error);
  }
);

function resolveApiError(error: unknown) {
  if (axios.isAxiosError<ApiErrorPayload>(error)) {
    const payload = error.response?.data;
    return payload?.error?.details?.join("；") || payload?.error?.message || error.message;
  }

  return error instanceof Error ? error.message : "请求失败";
}

async function requestJson<T>(path: string, config?: AxiosRequestConfig): Promise<T> {
  try {
    const response = await adminApi.request<T>({
      url: path,
      ...config,
    });
    return response.data;
  } catch (error) {
    throw new Error(resolveApiError(error));
  }
}

export function getDashboardOverview() {
  return requestJson<DashboardOverview>("/dashboard-overview");
}

export function login(account: string, password: string) {
  return requestJson<AuthPayload>("/auth/login", {
    method: "POST",
    data: { account, password },
  });
}

export function sendSmsCode(phone: string) {
  return requestJson<SmsCodePayload>("/auth/sms-code", {
    method: "POST",
    data: { phone },
  });
}

export function loginWithSmsCode(phone: string, code: string) {
  return requestJson<AuthPayload>("/auth/sms-login", {
    method: "POST",
    data: { phone, code },
  });
}

export function switchTenant(tenantId: string) {
  return requestJson<AuthPayload>("/auth/switch-tenant", {
    method: "POST",
    data: { tenantId },
  });
}

export function getProfile() {
  return requestJson<AuthUser>("/auth/profile");
}

export function getRuntimeResources() {
  return requestJson<RuntimeResourcesPayload>("/auth/runtime-resources");
}

export function getOrders() {
  return requestJson<OrderRecord[]>("/orders");
}

export function createOrder(order: Omit<OrderRecord, "id">) {
  return requestJson<OrderRecord>("/orders", {
    method: "POST",
    data: order,
  });
}

export function updateOrderStatus(id: string, status: OrderRecord["status"]) {
  return requestJson<OrderRecord>(`/orders/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    data: { status },
  });
}

export function approveOrders(ids: string[]) {
  return requestJson<OrderRecord[]>("/orders/bulk/approve", {
    method: "POST",
    data: { ids },
  });
}

export function getCustomers() {
  return requestJson<CustomerRecord[]>("/customers");
}

export function getAccessControl() {
  return requestJson<AccessControlPayload>("/access-control");
}

export function getSystemResources() {
  return requestJson<SystemResourcesPayload>("/system-resources", {
    params: { _ts: Date.now() },
  });
}

export function createSystemResource(payload: SystemResourceMutationPayload) {
  return requestJson<SystemResourcesPayload>("/system-resources", {
    method: "POST",
    data: payload,
  });
}

export function updateSystemResource(id: string, payload: SystemResourceMutationPayload) {
  return requestJson<SystemResourcesPayload>(`/system-resources/${encodeURIComponent(id)}`, {
    method: "PUT",
    data: payload,
  });
}

export function deleteSystemResource(id: string) {
  return requestJson<SystemResourcesPayload>(`/system-resources/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function getUserEmployeeOptions(userId?: string) {
  return requestJson<EmployeeOptionRecord[]>("/user-employee-options", {
    params: { ...(userId ? { userId } : {}), _ts: Date.now() },
  });
}

export function createUser(user: UserMutationPayload) {
  return requestJson<AccessControlPayload>("/users", {
    method: "POST",
    data: user,
  });
}

export function updateUser(id: string, user: UserMutationPayload) {
  return requestJson<AccessControlPayload>(`/users/${encodeURIComponent(id)}`, {
    method: "PUT",
    data: user,
  });
}

export function deleteUser(id: string) {
  return requestJson<AccessControlPayload>(`/users/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function resetUserPassword(id: string, payload: UserPasswordResetPayload) {
  return requestJson<AccessControlPayload>(`/users/${encodeURIComponent(id)}/password`, {
    method: "PATCH",
    data: payload,
  });
}

export function updateUserRoles(id: string, roleIds: string[]) {
  return requestJson<AccessControlPayload>(`/users/${encodeURIComponent(id)}/role`, {
    method: "PATCH",
    data: { roleIds },
  });
}

export function updateUserStatus(id: string, status: AccessControlPayload["users"][number]["status"]) {
  return requestJson<AccessControlPayload>(`/users/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    data: { status },
  });
}

export function getOrganizationTree(params: { organizationId?: string; organizationCode?: string } = {}) {
  return requestJson<OrganizationTreePayload>("/organization-tree", {
    params: { ...params, _ts: Date.now() },
  });
}

export function createOrganization(parentOrganizationId: string, payload: OrganizationNodeMutationPayload) {
  return requestJson<OrganizationMutationResponse>(`/organizations/${encodeURIComponent(parentOrganizationId)}/organizations`, {
    method: "POST",
    data: payload,
  });
}

export function updateOrganization(id: string, payload: OrganizationNodeMutationPayload) {
  return requestJson<OrganizationMutationResponse>(`/organizations/${encodeURIComponent(id)}`, {
    method: "PUT",
    data: payload,
  });
}

export function createDepartment(parentNode: OrganizationTreeNode, payload: OrganizationNodeMutationPayload) {
  const parentPath =
    parentNode.type === "department"
      ? `/departments/${encodeURIComponent(parentNode.rawId)}/departments`
      : `/organizations/${encodeURIComponent(parentNode.rawId)}/departments`;

  return requestJson<OrganizationMutationResponse>(parentPath, {
    method: "POST",
    data: payload,
  });
}

export function updateDepartment(id: string, payload: OrganizationNodeMutationPayload) {
  return requestJson<OrganizationMutationResponse>(`/departments/${encodeURIComponent(id)}`, {
    method: "PUT",
    data: payload,
  });
}

export function createEmployee(parentNode: OrganizationTreeNode, payload: OrganizationNodeMutationPayload) {
  const parentPath =
    parentNode.type === "department"
      ? `/departments/${encodeURIComponent(parentNode.rawId)}/employees`
      : `/organizations/${encodeURIComponent(parentNode.rawId)}/employees`;

  return requestJson<OrganizationMutationResponse>(parentPath, {
    method: "POST",
    data: payload,
  });
}

export function updateEmployee(id: string, payload: OrganizationNodeMutationPayload) {
  return requestJson<OrganizationMutationResponse>(`/employees/${encodeURIComponent(id)}`, {
    method: "PUT",
    data: payload,
  });
}

export function createRole(role: RoleMutationPayload) {
  return requestJson<AccessControlPayload>("/roles", {
    method: "POST",
    data: role,
  });
}

export function updateRolePermissions(id: string, permissions: string[]) {
  return requestJson<AccessControlPayload>(`/roles/${encodeURIComponent(id)}/permissions`, {
    method: "PUT",
    data: { permissions },
  });
}

export function updateRoleResources(id: string, resourceIds: string[]) {
  return requestJson<RoleResourceMutationResponse>(`/roles/${encodeURIComponent(id)}/resources`, {
    method: "PUT",
    data: { resourceIds },
  });
}

export function copyRole(id: string) {
  return requestJson<AccessControlPayload>(`/roles/${encodeURIComponent(id)}/copy`, {
    method: "POST",
  });
}

export function updateRoleStatus(id: string, status: AccessControlPayload["roles"][number]["status"]) {
  return requestJson<AccessControlPayload>(`/roles/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    data: { status },
  });
}

export function disableRoles(ids: string[]) {
  return requestJson<AccessControlPayload>("/roles/bulk/disable", {
    method: "POST",
    data: { ids },
  });
}

export function getSettings() {
  return requestJson<SettingsPayload>("/settings");
}

export function saveSettings(settings: AdminSettings) {
  return requestJson<SettingsPayload>("/settings", {
    method: "PUT",
    data: settings,
  });
}

export function resetSettings() {
  return requestJson<SettingsPayload>("/settings/reset", {
    method: "POST",
  });
}
