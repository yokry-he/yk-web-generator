export type OrderStatus = "completed" | "review" | "processing";
export type CustomerTier = "strategic" | "growth" | "standard";

export interface MetricCard {
  key: string;
  label: string;
  value: string;
  delta: string;
  tone: "mint" | "sky" | "butter" | "rose";
  chartType: "area" | "donut" | "progress" | "gauge";
  chartValue?: number;
  series: number[];
}

export interface TrendPoint {
  label: string;
  orders: number;
  revenue: number;
  exceptionRate: number;
}

export interface QueueItem {
  label: string;
  count: number;
  tone: "warning" | "success" | "info";
}

export interface DashboardOverview {
  metrics: MetricCard[];
  queues: QueueItem[];
  trendPoints: TrendPoint[];
}

export interface OrderRecord {
  id: string;
  customer: string;
  owner: string;
  status: OrderStatus;
  amount: string;
  priority: "高" | "中" | "低";
  channel: string;
  createdAt: string;
  note: string;
}

export interface CustomerRecord {
  id: string;
  name: string;
  tier: CustomerTier;
  contact: string;
  health: number;
  lastTouch: string;
  owner: string;
  contractValue: string;
  nextAction: string;
}

export interface RoleRecord {
  id: string;
  name: string;
  members: number;
  scope: string;
  status: "active" | "disabled";
  permissions: string[];
  resourceIds: string[];
  resourceCodes: string[];
  resourceNames: string[];
}

export interface RoleMutationPayload {
  name: string;
  members: number;
  scope: string;
  status: "active" | "disabled";
  permissions: string[];
}

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  phone: string;
  status: "active" | "disabled";
  roleId: string;
  roleIds: string[];
  roleName: string;
  roleNames: string[];
  employeeId: string | null;
  employeeName: string;
  employeeNo: string;
  employeeTitle: string;
  employeePhone: string;
  employeeEmail: string;
  employeeStatus: string;
  organizationName: string;
  departmentName: string;
  createdAt: string;
}

export interface UserMutationPayload {
  name: string;
  email: string;
  phone: string;
  status: "active" | "disabled";
  password?: string;
  roleIds: string[];
  employeeId: string | null;
}

export interface UserPasswordResetPayload {
  password: string;
  confirmPassword: string;
}

export interface EmployeeOptionRecord {
  id: string;
  name: string;
  employeeNo: string;
  title: string;
  phone: string;
  email: string;
  status: string;
  organizationName: string;
  departmentName: string;
  boundUserId: string | null;
  boundUserName: string;
  boundUserEmail: string;
  boundRoleName: string;
  selectable: boolean;
  selectedByCurrentUser: boolean;
}

export interface AuditLog {
  id: string;
  actor: string;
  action: string;
  target: string;
  time: string;
}

export interface AdminSettings {
  pageSize: number;
  auditRetention: number;
  notifyEmail: string;
  riskMode: "balanced" | "strict" | "relaxed";
  autoSync: boolean;
  requireReview: boolean;
}

export interface IntegrationStatus {
  name: string;
  status: string;
  tone: "success" | "warning" | "info";
  detail: string;
}

export interface AccessControlPayload {
  users: UserRecord[];
  roles: RoleRecord[];
  auditLogs: AuditLog[];
}

export interface SettingsPayload {
  settings: AdminSettings;
  integrations: IntegrationStatus[];
}

export type SystemResourceType = "DIRECTORY" | "MENU" | "ACTION_GROUP" | "ACTION";

export interface SystemResourceRecord {
  id: string;
  parentId: string | null;
  type: SystemResourceType;
  name: string;
  code: string;
  routePath: string | null;
  routeName: string | null;
  componentKey: string | null;
  redirect: string | null;
  icon: string | null;
  sortOrder: number;
  visible: boolean;
  enabled: boolean;
  keepAlive: boolean;
  externalLink: string | null;
  path: string;
  depth: number;
  description: string;
  children?: SystemResourceRecord[];
}

export interface SystemResourcesPayload {
  resources: SystemResourceRecord[];
  flat: SystemResourceRecord[];
  types: SystemResourceType[];
}

export interface RuntimeResourcesPayload {
  menus: SystemResourceRecord[];
  routes: SystemResourceRecord[];
  permissions: string[];
}

export interface SystemResourceMutationPayload {
  parentId: string | null;
  type: SystemResourceType;
  name: string;
  code: string;
  routePath?: string;
  routeName?: string;
  componentKey?: string;
  redirect?: string;
  icon?: string;
  sortOrder: number;
  visible: boolean;
  enabled: boolean;
  keepAlive: boolean;
  externalLink?: string;
  description?: string;
}

export interface RoleResourceMutationPayload {
  resourceIds: string[];
}

export interface RoleResourceMutationResponse extends SystemResourcesPayload {
  changes: {
    added: SystemResourceRecord[];
    removed: SystemResourceRecord[];
  };
}

export interface TenantSummary {
  id: string;
  code: string;
  name: string;
  planCode: string;
}

export interface AuthUser {
  id: string;
  email: string;
  phone: string;
  name: string;
  role: string;
  permissions: string[];
  activeTenant: TenantSummary;
  availableTenants: TenantSummary[];
}

export interface AuthPayload {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

export interface SmsCodePayload {
  phone: string;
  expiresInSeconds: number;
  demoCode: string;
}

export type OrganizationTreeNodeType = "organization" | "department" | "employee";

export type OrganizationCreatableNodeType = OrganizationTreeNodeType;

export type OrganizationNodeMutationMode = "create" | "edit";

export interface OrganizationEmployeeDetails {
  title?: string;
  phone?: string;
  email?: string;
  status?: string;
  userBound?: boolean;
  userRole?: string;
}

export interface OrganizationNodeMutationPayload {
  nodeType: OrganizationCreatableNodeType;
  name: string;
  code: string;
  description: string;
  employeeNo?: string;
  employee?: OrganizationEmployeeDetails;
}

export type OrganizationNodeCreatePayload = OrganizationNodeMutationPayload;

export interface OrganizationTreeNode {
  id: string;
  rawId: string;
  type: OrganizationTreeNodeType;
  label: string;
  subtitle?: string;
  code?: string;
  status?: string;
  icon: OrganizationTreeNodeType;
  employeeNo?: string;
  userBound?: boolean;
  userRole?: string;
  employee?: OrganizationEmployeeDetails;
  children?: OrganizationTreeNode[];
}

export interface OrganizationTreePayload {
  rootOrganizationId: string;
  rootOrganizationCode: string;
  scopeOrganizationId: string;
  scopeOrganizationCode: string;
  codeRule: string;
  nodes: OrganizationTreeNode[];
}
