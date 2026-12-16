export const orderStatuses = new Set(["completed", "review", "processing"]);
export const orderPriorities = new Set(["高", "中", "低"]);
export const roleStatuses = new Set(["active", "disabled"]);
export const userStatuses = new Set(["active", "disabled"]);
export const riskModes = new Set(["balanced", "strict", "relaxed"]);
export const organizationStatuses = new Set(["active", "disabled"]);
export const departmentStatuses = new Set(["active", "disabled"]);
export const employeeStatuses = new Set(["active", "pending", "disabled", "inactive"]);
export const systemResourceTypes = new Set(["DIRECTORY", "MENU", "ACTION_GROUP", "ACTION"]);

export interface OrderInput {
  customer?: unknown;
  owner?: unknown;
  status?: unknown;
  amount?: unknown;
  priority?: unknown;
  channel?: unknown;
  createdAt?: unknown;
  note?: unknown;
}

export interface RoleInput {
  name?: unknown;
  members?: unknown;
  scope?: unknown;
  status?: unknown;
  permissions?: unknown;
}

export interface UserInput {
  name?: unknown;
  email?: unknown;
  phone?: unknown;
  status?: unknown;
  password?: unknown;
  roleIds?: unknown;
  employeeId?: unknown;
}

export interface UserPasswordInput {
  password?: unknown;
  confirmPassword?: unknown;
}

export interface SettingsInput {
  pageSize?: unknown;
  auditRetention?: unknown;
  notifyEmail?: unknown;
  riskMode?: unknown;
  autoSync?: unknown;
  requireReview?: unknown;
}

export interface OrganizationInput {
  name?: unknown;
  code?: unknown;
  description?: unknown;
  status?: unknown;
}

export interface DepartmentInput {
  name?: unknown;
  code?: unknown;
  description?: unknown;
  status?: unknown;
}

export interface EmployeeInput {
  name?: unknown;
  code?: unknown;
  description?: unknown;
  employeeNo?: unknown;
  employee?: {
    title?: unknown;
    phone?: unknown;
    email?: unknown;
    status?: unknown;
    membershipId?: unknown;
    userBound?: unknown;
    userRole?: unknown;
  };
}

export interface SystemResourceInput {
  parentId?: unknown;
  type?: unknown;
  name?: unknown;
  code?: unknown;
  routePath?: unknown;
  routeName?: unknown;
  componentKey?: unknown;
  redirect?: unknown;
  icon?: unknown;
  sortOrder?: unknown;
  visible?: unknown;
  enabled?: unknown;
  keepAlive?: unknown;
  externalLink?: unknown;
  description?: unknown;
}

function requireString(value: unknown, field: string, errors: string[]) {
  if (typeof value !== "string" || !value.trim()) {
    errors.push(`${field} 不能为空`);
    return "";
  }

  return value.trim();
}

function optionalString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function validateCode(value: string, field: string, errors: string[]) {
  if (!/^[A-Z0-9-]{2,64}$/i.test(value)) {
    errors.push(`${field} 只能包含字母、数字和短横线，长度为 2 到 64`);
  }
}

function validatePermissionCode(value: string, field: string, errors: string[]) {
  if (!/^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*){1,4}$/.test(value)) {
    errors.push(`${field} 建议使用模块:资源:动作格式，例如 system:user:create`);
  }
}

function validatePhone(value: string, errors: string[]) {
  if (!/^1[3-9]\d{9}$/.test(value)) {
    errors.push("手机号必须是 11 位中国大陆手机号");
  }
}

function validateEmail(value: string | undefined, errors: string[]) {
  if (value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    errors.push("邮箱格式不合法");
  }
}

export function normalizeOrderInput(input: OrderInput, id: string) {
  const errors: string[] = [];
  const status = input.status ?? "review";
  const priority = input.priority ?? "中";

  if (!orderStatuses.has(String(status))) errors.push("status 必须是 completed、review 或 processing");
  if (!orderPriorities.has(String(priority))) errors.push("priority 必须是 高、中 或 低");

  const value = {
    id,
    customer: requireString(input.customer, "customer", errors),
    owner: requireString(input.owner, "owner", errors),
    status: String(status),
    amount: requireString(input.amount, "amount", errors),
    priority: String(priority),
    channel: requireString(input.channel, "channel", errors),
    createdAt: typeof input.createdAt === "string" && input.createdAt.trim() ? input.createdAt.trim() : "刚刚",
    note:
      typeof input.note === "string" && input.note.trim()
        ? input.note.trim()
        : "新建订单待补充处理备注。",
  };

  return { errors, value };
}

export function normalizeOrganizationInput(input: OrganizationInput) {
  const errors: string[] = [];
  const status = String(input.status ?? "active");
  const name = requireString(input.name, "组织名称", errors);
  const code = requireString(input.code, "组织编码", errors).toUpperCase();

  if (!organizationStatuses.has(status)) errors.push("组织状态必须是 active 或 disabled");
  if (code) validateCode(code, "组织编码", errors);

  return {
    errors,
    value: {
      name,
      code,
      shortName: optionalString(input.description),
      status,
    },
  };
}

export function normalizeDepartmentInput(input: DepartmentInput) {
  const errors: string[] = [];
  const status = String(input.status ?? "active");
  const name = requireString(input.name, "部门名称", errors);
  const code = requireString(input.code, "部门编码", errors).toUpperCase();

  if (!departmentStatuses.has(status)) errors.push("部门状态必须是 active 或 disabled");
  if (code) validateCode(code, "部门编码", errors);

  return {
    errors,
    value: {
      name,
      code,
      status,
      description: optionalString(input.description),
    },
  };
}

export function normalizeEmployeeInput(input: EmployeeInput) {
  const errors: string[] = [];
  const employee = input.employee ?? {};
  const status = String(employee.status ?? "active");
  const name = requireString(input.name, "员工姓名", errors);
  const employeeNo = requireString(input.employeeNo, "员工工号", errors).toUpperCase();
  const phone = requireString(employee.phone, "手机号", errors);
  const email = optionalString(employee.email);
  const membershipId = Object.hasOwn(employee, "membershipId")
    ? employee.membershipId === null
      ? null
      : optionalString(employee.membershipId)
    : undefined;

  if (!employeeStatuses.has(status)) {
    errors.push("员工状态必须是 active、pending、disabled 或 inactive");
  }
  if (employeeNo) validateCode(employeeNo, "员工工号", errors);
  if (phone) validatePhone(phone, errors);
  validateEmail(email, errors);

  return {
    errors,
    value: {
      name,
      employeeNo,
      title: optionalString(employee.title) ?? optionalString(input.description),
      phone,
      email,
      membershipId,
      status,
      description: optionalString(input.description),
    },
  };
}

export function normalizeSystemResourceInput(input: SystemResourceInput) {
  const errors: string[] = [];
  const type = String(input.type ?? "MENU").toUpperCase();
  const name = requireString(input.name, "资源名称", errors);
  const code = requireString(input.code, "资源编码", errors).toLowerCase();
  const routePath = optionalString(input.routePath);
  const routeName = optionalString(input.routeName);
  const componentKey = optionalString(input.componentKey);
  const sortOrder = Number(input.sortOrder ?? 0);

  if (!systemResourceTypes.has(type)) {
    errors.push("资源类型必须是 DIRECTORY、MENU、ACTION_GROUP 或 ACTION");
  }
  if (code) validatePermissionCode(code, "资源编码", errors);
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 99999) {
    errors.push("排序值必须是 0 到 99999 的整数");
  }

  if (type === "MENU") {
    if (!routePath) errors.push("菜单资源必须配置路由路径");
    if (!routeName) errors.push("菜单资源必须配置路由名称");
    if (!componentKey) errors.push("菜单资源必须配置组件 Key");
  }

  if (type !== "MENU" && (routePath || routeName || componentKey)) {
    errors.push("只有菜单类型资源可以配置路由路径、路由名称和组件 Key");
  }

  return {
    errors,
    value: {
      parentId: optionalString(input.parentId) ?? null,
      type,
      name,
      code,
      routePath,
      routeName,
      componentKey,
      redirect: optionalString(input.redirect),
      icon: optionalString(input.icon),
      sortOrder,
      visible: typeof input.visible === "boolean" ? input.visible : type === "DIRECTORY" || type === "MENU",
      enabled: typeof input.enabled === "boolean" ? input.enabled : true,
      keepAlive: typeof input.keepAlive === "boolean" ? input.keepAlive : false,
      externalLink: optionalString(input.externalLink),
      description: optionalString(input.description),
    },
  };
}

export function normalizeRoleInput(input: RoleInput, id: string) {
  const errors: string[] = [];
  const members = Number(input.members);
  const permissions = Array.isArray(input.permissions) ? input.permissions : [];
  const status = input.status ?? "active";

  if (!Number.isInteger(members) || members < 1 || members > 200) {
    errors.push("members 必须是 1 到 200 的整数");
  }
  if (!roleStatuses.has(String(status))) errors.push("status 必须是 active 或 disabled");
  if (!permissions.every((permission) => typeof permission === "string" && permission.trim())) {
    errors.push("permissions 必须是权限名称数组");
  }

  const value = {
    id,
    name: requireString(input.name, "name", errors),
    members,
    scope: requireString(input.scope, "scope", errors),
    status: String(status),
    permissions: Array.from(new Set(permissions.map((permission) => String(permission).trim()))),
  };

  return { errors, value };
}

export function normalizeUserInput(input: UserInput, mode: "create" | "update") {
  const errors: string[] = [];
  const status = String(input.status ?? "active");
  const name = requireString(input.name, "用户姓名", errors);
  const email = requireString(input.email, "邮箱", errors).toLowerCase();
  const phone = requireString(input.phone, "手机号", errors);
  const password = optionalString(input.password);
  const roleIds = Array.isArray(input.roleIds)
    ? Array.from(new Set(input.roleIds.map((roleId) => String(roleId).trim()).filter(Boolean)))
    : [];
  const employeeId = optionalString(input.employeeId) ?? null;

  if (!userStatuses.has(status)) errors.push("用户状态必须是 active 或 disabled");
  validateEmail(email, errors);
  if (phone) validatePhone(phone, errors);
  if (!roleIds.length) errors.push("用户至少需要授权一个角色");
  if (password && password.length < 8) errors.push("密码长度至少 8 位");
  if (mode === "create" && !password) {
    // 商业后台常见做法是创建账号时允许使用默认初始密码，再由用户首次登录后修改。
    // 模板项目固定使用演示密码，便于本地验证完整登录链路。
  }

  return {
    errors,
    value: {
      name,
      email,
      phone,
      status,
      password,
      roleIds,
      employeeId,
    },
  };
}

export function normalizeUserPasswordInput(input: UserPasswordInput) {
  const errors: string[] = [];
  const password = requireString(input.password, "密码", errors);
  const confirmPassword = requireString(input.confirmPassword, "确认密码", errors);

  if (password && password.length < 8) errors.push("密码长度至少 8 位");
  if (password && confirmPassword && password !== confirmPassword) {
    errors.push("两次输入的密码不一致");
  }

  return {
    errors,
    value: {
      password,
    },
  };
}

export function normalizeSettingsInput(input: SettingsInput) {
  const errors: string[] = [];
  const pageSize = Number(input.pageSize);
  const auditRetention = Number(input.auditRetention);

  if (!Number.isInteger(pageSize) || pageSize < 5 || pageSize > 500) {
    errors.push("pageSize 必须是 5 到 500 的整数");
  }
  if (!Number.isInteger(auditRetention) || auditRetention < 30 || auditRetention > 365) {
    errors.push("auditRetention 必须是 30 到 365 的整数");
  }
  if (typeof input.notifyEmail !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.notifyEmail)) {
    errors.push("notifyEmail 必须是合法邮箱");
  }
  if (!riskModes.has(String(input.riskMode))) errors.push("riskMode 必须是 balanced、strict 或 relaxed");
  if (typeof input.autoSync !== "boolean") errors.push("autoSync 必须是布尔值");
  if (typeof input.requireReview !== "boolean") errors.push("requireReview 必须是布尔值");

  return {
    errors,
    value: {
      pageSize,
      auditRetention,
      notifyEmail: String(input.notifyEmail),
      riskMode: String(input.riskMode),
      autoSync: Boolean(input.autoSync),
      requireReview: Boolean(input.requireReview),
    },
  };
}
