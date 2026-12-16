import { createApp } from "vue";
import { createRouter, createWebHistory } from "vue-router";
import App from "./App.vue";
import { ensureRuntimeRoutes } from "./app/dynamicResources";
import { adminRoutes } from "./app/routes";
import { getAccessToken, getStoredAuthUser } from "./services/authSession";
import "./styles/tokens.css";
import "./styles/global.css";
import "./theme/generated-tokens.css";

const router = createRouter({
  history: createWebHistory(),
  routes: adminRoutes,
});

router.beforeEach(async (to) => {
  const accessToken = getAccessToken();
  const isPublicRoute = Boolean(to.meta.public);
  const requiredPermissions = (to.meta.permissions ?? []) as string[];

  if (!isPublicRoute && !accessToken) {
    return {
      path: "/login",
      query: {
        redirect: to.fullPath,
      },
    };
  }

  if (to.path === "/login" && accessToken) {
    return "/dashboard";
  }

  if (!isPublicRoute && accessToken) {
    await ensureRuntimeRoutes(router);
    // 动态资源路由是在守卫内注册的；直接访问新增路由时需要重新匹配一次当前地址。
    if (!to.matched.length && router.resolve(to.fullPath).matched.length) {
      return to.fullPath;
    }
  }

  if (requiredPermissions.length) {
    const userPermissions = new Set(getStoredAuthUser()?.permissions ?? []);
    const canAccessRoute = requiredPermissions.every((permission) =>
      userPermissions.has(permission)
    );

    if (!canAccessRoute && userPermissions.size) return "/dashboard";
  }

  return true;
});

createApp(App).use(router).mount("#app");
