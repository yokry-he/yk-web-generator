export interface NavigationItem {
  key: string;
  label: string;
  path: string;
  badge?: string;
  permissions?: string[];
}

export const navigationItems: NavigationItem[] = [
  { key: "dashboard", label: "工作台", path: "/dashboard" },
  { key: "orders", label: "订单管理", path: "/orders", badge: "7", permissions: ["订单"] },
  { key: "customers", label: "客户管理", path: "/customers", permissions: ["客户"] },
  { key: "organization", label: "组织架构", path: "/organization" },
  { key: "users", label: "用户列表", path: "/users", permissions: ["用户"] },
  { key: "roles", label: "角色列表", path: "/roles", permissions: ["用户"] },
  { key: "resources", label: "菜单与权限", path: "/resources", permissions: ["用户"] },
  { key: "settings", label: "系统设置", path: "/settings", permissions: ["设置"] },
];
