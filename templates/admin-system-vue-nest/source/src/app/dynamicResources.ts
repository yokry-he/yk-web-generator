import type { Router, RouteRecordRaw } from "vue-router";
import { getRuntimeResources } from "../services/adminApiService";
import type { SystemResourceRecord } from "../types/admin";

const componentRegistry: Record<string, RouteRecordRaw["component"]> = {
  "dashboard.view": () => import("../features/dashboard/DashboardView.vue"),
  "orders.view": () => import("../features/orders/OrdersView.vue"),
  "customers.view": () => import("../features/customers/CustomersView.vue"),
  "organization.view": () => import("../features/organization/OrganizationView.vue"),
  "users.view": () => import("../features/users/UsersView.vue"),
  "roles.view": () => import("../features/roles/RolesView.vue"),
  "resources.view": () => import("../features/resources/ResourcesView.vue"),
  "settings.view": () => import("../features/settings/SettingsView.vue"),
  "blank.view": () => import("../features/blank/BlankView.vue"),
};

let runtimeResourcesPromise: Promise<void> | null = null;
let cachedRuntimeMenus: SystemResourceRecord[] = [];

export function getCachedRuntimeMenus() {
  return cachedRuntimeMenus;
}

export function resetRuntimeResources() {
  runtimeResourcesPromise = null;
  cachedRuntimeMenus = [];
}

export function ensureRuntimeRoutes(router: Router) {
  if (runtimeResourcesPromise) return runtimeResourcesPromise;

  runtimeResourcesPromise = getRuntimeResources().then((payload) => {
    cachedRuntimeMenus = payload.menus;
    for (const resource of payload.routes) {
      registerRuntimeRoute(router, resource);
    }
  });

  return runtimeResourcesPromise;
}

function registerRuntimeRoute(router: Router, resource: SystemResourceRecord) {
  if (!resource.routeName || !resource.routePath || !resource.componentKey) return;
  if (router.hasRoute(resource.routeName)) return;

  const component = componentRegistry[resource.componentKey];
  if (!component) return;

  router.addRoute({
    path: resource.routePath,
    name: resource.routeName,
    component,
    meta: {
      title: resource.name,
      description: resource.description,
      icon: resource.icon,
      permissions: [resource.code],
      keepAlive: resource.keepAlive,
    },
  });
}
