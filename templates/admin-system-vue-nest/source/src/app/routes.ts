import type { RouteRecordRaw } from "vue-router";

export const adminRoutes: RouteRecordRaw[] = [
  {
    path: "/",
    redirect: "/dashboard",
  },
  {
    path: "/login",
    name: "login",
    component: () => import("../features/login/LoginView.vue"),
    meta: { public: true, title: "登录", description: "进入 Admin Bloom 运营管理套件" },
  },
  {
    path: "/dashboard",
    name: "dashboard",
    component: () => import("../features/dashboard/DashboardView.vue"),
    meta: { title: "运营概览", description: "订单、客户、审核与系统健康的实时指挥台", icon: "dashboard" },
  },
  {
    path: "/orders",
    name: "orders",
    component: () => import("../features/orders/OrdersView.vue"),
    meta: {
      title: "订单管理",
      description: "从筛选、批量处理到订单详情的完整业务闭环",
      icon: "orders",
      permissions: ["订单"],
    },
  },
  {
    path: "/customers",
    name: "customers",
    component: () => import("../features/customers/CustomersView.vue"),
    meta: {
      title: "客户管理",
      description: "客户分层、健康度、合同与下一步动作集中运营",
      icon: "customers",
      permissions: ["客户"],
    },
  },
  {
    path: "/access-control",
    redirect: "/roles",
  },
  {
    path: "/users",
    name: "users",
    component: () => import("../features/users/UsersView.vue"),
    meta: {
      title: "用户列表",
      description: "登录账号、角色、员工档案和组织归属集中管理",
      icon: "users",
      permissions: ["用户"],
    },
  },
  {
    path: "/roles",
    name: "roles",
    component: () => import("../features/roles/RolesView.vue"),
    meta: {
      title: "角色列表",
      description: "角色权限、成员范围与审计记录的 RBAC 模版",
      icon: "shield",
      permissions: ["用户"],
    },
  },
  {
    path: "/resources",
    name: "resources",
    component: () => import("../features/resources/ResourcesView.vue"),
    meta: {
      title: "菜单与权限资源",
      description: "统一维护目录、菜单路由、功能组和功能权限点",
      icon: "resources",
      permissions: ["用户"],
    },
  },
  {
    path: "/organization",
    name: "organization",
    component: () => import("../features/organization/OrganizationView.vue"),
    meta: {
      title: "组织架构",
      description: "按当前登录人组织范围查看组织、部门和员工机构树",
      icon: "organization",
    },
  },
  {
    path: "/settings",
    name: "settings",
    component: () => import("../features/settings/SettingsView.vue"),
    meta: {
      title: "系统设置",
      description: "系统偏好、集成状态和风控策略的配置中心",
      icon: "settings",
      permissions: ["设置"],
    },
  },
];
