<script setup lang="ts">
import SiteThemeSelect from "../components/SiteThemeSelect.vue";
import { computed, onMounted, ref } from "vue";
import { RouterLink, RouterView, useRoute, useRouter } from "vue-router";
import { NButton, NDrawer, NDrawerContent, NDropdown, NSelect } from "naive-ui";
import { resetRuntimeResources } from "../app/dynamicResources";
import { navigationItems } from "../app/navigation";
import adminBloomLogo from "../assets/admin-bloom-logo.svg";
import TenantSwitcher from "../components/TenantSwitcher.vue";
import { useAuthPermissions } from "../composables/useAuthPermissions";
import { getProfile, getRuntimeResources } from "../services/adminApiService";
import {
  clearAuthSession,
  getAccessToken,
  getStoredAuthUser,
  updateStoredAuthUser,
} from "../services/authSession";
import type { AuthPayload, AuthUser } from "../types/admin";
import type { SystemResourceRecord } from "../types/admin";

interface RuntimeNavigationItem {
  key: string;
  label: string;
  path?: string;
  type: "DIRECTORY" | "MENU";
  depth: number;
  badge?: string;
  collapsible: boolean;
  ancestorCollapsibleKeys: string[];
  permissions: string[];
}

const route = useRoute();
const router = useRouter();
const mobileMenuOpen = ref(false);
const currentUser = ref<AuthUser | null>(getStoredAuthUser());
const runtimeMenus = ref<SystemResourceRecord[]>([]);
const expandedNavigationKeys = ref<Set<string>>(new Set());
const { can } = useAuthPermissions();

const pageTitle = computed(() => String(route.meta.title ?? "运营概览"));
const pageDescription = computed(() =>
  String(route.meta.description ?? "实时查看订单、客户、审核与系统健康")
);
const userInitials = computed(
  () => currentUser.value?.name?.slice(0, 2).toUpperCase() || "YK"
);
const userDisplayName = computed(() => currentUser.value?.name || "演示管理员");
const userRole = computed(() => currentUser.value?.role || "系统所有者");
const userMenuOptions = computed(() => [
  {
    key: "profile",
    label: `${userDisplayName.value} · ${userRole.value}`,
    disabled: true,
  },
  {
    key: "logout",
    label: "退出登录",
  },
]);
const runtimeNavigationItems = computed(() =>
  buildRuntimeNavigationItems(runtimeMenus.value).filter(
    (item) => !item.permissions?.length || can(...item.permissions)
  )
);
const visibleRuntimeNavigationItems = computed(() =>
  runtimeNavigationItems.value.filter((item) =>
    item.ancestorCollapsibleKeys.every((key) =>
      expandedNavigationKeys.value.has(key)
    )
  )
);
const visibleNavigationItems = computed(() =>
  runtimeNavigationItems.value.length
    ? visibleRuntimeNavigationItems.value
    : navigationItems
        .filter((item) => can(...(item.permissions ?? [])))
        .map((item) => ({
          key: item.key,
          label: item.label,
          path: item.path,
          type: "MENU" as const,
          depth: 0,
          badge: item.badge,
          collapsible: false,
          ancestorCollapsibleKeys: [],
          permissions: item.permissions ?? [],
        }))
);
const searchablePages = computed(() => {
  const entries = runtimeNavigationItems.value.length ? runtimeNavigationItems.value : visibleNavigationItems.value;
  return entries.flatMap(item => item.type === "MENU" && item.path ? [{label:item.label,value:item.path}] : []);
});
function openSearchResult(path: string) {
  if (searchablePages.value.some(item => item.value === path)) void router.push(path);
}
const projectVersion = `v${__APP_VERSION__}`;
const projectEnv = computed(() =>
  import.meta.env.PROD ? "生产环境" : "开发环境"
);

function closeMobileMenu() {
  mobileMenuOpen.value = false;
}

async function refreshProfile() {
  if (!getAccessToken()) return;

  try {
    const [profile, runtimeResources] = await Promise.all([
      getProfile(),
      getRuntimeResources(),
    ]);
    currentUser.value = profile;
    runtimeMenus.value = runtimeResources.menus;
    expandedNavigationKeys.value = collectCollapsibleNavigationKeys(
      runtimeResources.menus
    );
    updateStoredAuthUser(profile);
  } catch {
    clearAuthSession();
    await router.replace({
      path: "/login",
      query: { redirect: route.fullPath },
    });
  }
}

function canAccessCurrentRoute() {
  const requiredPermissions = (route.meta.permissions ?? []) as string[];
  return !requiredPermissions.length || requiredPermissions.every((permission) => can(permission));
}

async function handleTenantSwitched(payload: AuthPayload) {
  currentUser.value = payload.user;
  runtimeMenus.value = [];
  resetRuntimeResources();
  await refreshProfile();
  if (!canAccessCurrentRoute()) await router.replace("/dashboard");
  closeMobileMenu();
}

async function logout() {
  clearAuthSession();
  resetRuntimeResources();
  currentUser.value = null;
  closeMobileMenu();
  await router.replace("/login");
}

function handleUserMenuSelect(key: string | number) {
  if (key === "logout") void logout();
}

function buildRuntimeNavigationItems(
  menus: SystemResourceRecord[],
  depth = 0,
  ancestorCollapsibleKeys: string[] = []
): RuntimeNavigationItem[] {
  return menus.flatMap((menu) => {
    const collapsible = hasNavigationChildren(menu);
    const nextAncestorCollapsibleKeys = collapsible
      ? [...ancestorCollapsibleKeys, menu.id]
      : ancestorCollapsibleKeys;
    const children = buildRuntimeNavigationItems(
      menu.children ?? [],
      depth + 1,
      nextAncestorCollapsibleKeys
    );

    if (menu.type !== "DIRECTORY" && menu.type !== "MENU") return children;
    if (menu.type === "MENU" && !menu.routePath) return children;

    const current: RuntimeNavigationItem = {
      key: menu.id,
      label: menu.name,
      path: menu.routePath ?? undefined,
      type: menu.type,
      depth,
      collapsible,
      ancestorCollapsibleKeys,
      permissions: menu.type === "MENU" ? [menu.code] : [],
    };

    return [current, ...children];
  });
}

function hasNavigationChildren(resource: SystemResourceRecord): boolean {
  return (resource.children ?? []).some(
    (child) =>
      child.type === "DIRECTORY" ||
      (child.type === "MENU" && Boolean(child.routePath)) ||
      hasNavigationChildren(child)
  );
}

function collectCollapsibleNavigationKeys(
  menus: SystemResourceRecord[]
): Set<string> {
  const keys = new Set<string>();

  function collect(nodes: SystemResourceRecord[]) {
    nodes.forEach((node) => {
      if (
        (node.type === "DIRECTORY" || node.type === "MENU") &&
        hasNavigationChildren(node)
      ) {
        keys.add(node.id);
      }
      collect(node.children ?? []);
    });
  }

  collect(menus);
  return keys;
}

function isNavigationExpanded(item: RuntimeNavigationItem) {
  return expandedNavigationKeys.value.has(item.key);
}

function toggleNavigationItem(item: RuntimeNavigationItem) {
  if (!item.collapsible) return;
  const nextExpandedKeys = new Set(expandedNavigationKeys.value);
  if (nextExpandedKeys.has(item.key)) {
    nextExpandedKeys.delete(item.key);
  } else {
    nextExpandedKeys.add(item.key);
  }
  expandedNavigationKeys.value = nextExpandedKeys;
}

function isNavigationActive(item: RuntimeNavigationItem) {
  if (!item.path) return false;
  return route.path === item.path || route.path.startsWith(`${item.path}/`);
}

onMounted(() => {
  void refreshProfile();
});
</script>

<template>
  <div class="admin-shell">
    <aside class="admin-sidebar">
      <RouterLink class="brand-lockup shell-brand-lockup" to="/dashboard">
        <img
          class="shell-brand-logo"
          :src="adminBloomLogo"
          alt="Admin Bloom 运营管理套件"
        />
      </RouterLink>

      <nav class="sidebar-nav" aria-label="后台导航">
        <template v-for="item in visibleNavigationItems">
          <button
            v-if="item.type === 'DIRECTORY'"
            :key="item.key"
            class="nav-directory"
            type="button"
            :style="{ '--nav-depth': item.depth }"
            :aria-expanded="isNavigationExpanded(item)"
            @click="toggleNavigationItem(item)"
          >
            <span>{{ item.label }}</span>
            <span
              class="nav-directory__chevron"
              :class="{
                'nav-directory__chevron--expanded': isNavigationExpanded(item),
              }"
              aria-hidden="true"
            >
              ›
            </span>
          </button>
          <div
            v-else-if="item.collapsible"
            :key="item.key"
            class="nav-item nav-item--collapsible"
            :class="{ 'nav-item--active': isNavigationActive(item) }"
            :style="{ '--nav-depth': item.depth }"
          >
            <RouterLink :to="item.path || '/dashboard'" class="nav-item__link">
              <span>{{ item.label }}</span>
            </RouterLink>
            <button
              class="nav-item__toggle"
              type="button"
              :aria-label="(isNavigationExpanded(item) ? '收起' : '展开') + item.label"
              :aria-expanded="isNavigationExpanded(item)"
              @click="toggleNavigationItem(item)"
            >
              <span
                class="nav-directory__chevron"
                :class="{
                  'nav-directory__chevron--expanded':
                    isNavigationExpanded(item),
                }"
                aria-hidden="true"
              >
                ›
              </span>
            </button>
          </div>
          <RouterLink
            v-else
            :key="item.key"
            :to="item.path || '/dashboard'"
            class="nav-item"
            :style="{ '--nav-depth': item.depth }"
          >
            <span>{{ item.label }}</span>
            <em v-if="item.badge">{{ item.badge }}</em>
          </RouterLink>
        </template>
      </nav>

      <section class="sidebar-project-card" aria-label="当前项目版本和环境信息">
        <strong>{{ projectVersion }}</strong>
        <small>{{ projectEnv }}</small>
      </section>
    </aside>

    <main class="admin-main">
      <header class="mobile-appbar">
        <RouterLink class="mobile-brand" to="/dashboard">
          <img
            class="shell-brand-logo"
            :src="adminBloomLogo"
            alt="Admin Bloom 运营管理套件"
          />
        </RouterLink>
        <NButton secondary @click="mobileMenuOpen = true"> 菜单 </NButton>
      </header>

      <header class="topbar">
        <SiteThemeSelect />
        <div>
          <h1>{{ pageTitle }}</h1>
          <p>{{ pageDescription }}</p>
        </div>
        <div class="topbar-actions">
          <TenantSwitcher
            class="topbar-tenant-switcher"
            :user="currentUser"
            @switched="handleTenantSwitched"
          />
          <NSelect class="global-search" filterable :value="null" :options="searchablePages"
            placeholder="查找功能" aria-label="查找功能" @update:value="openSearchResult" />
          <NDropdown
            trigger="click"
            :options="userMenuOptions"
            @select="handleUserMenuSelect"
          >
            <button
              class="avatar-button"
              type="button"
              :aria-label="`${userDisplayName} 用户菜单`"
            >
              <span class="avatar">{{ userInitials }}</span>
            </button>
          </NDropdown>
        </div>
      </header>

      <RouterView />
    </main>

    <NDrawer
      v-model:show="mobileMenuOpen"
      placement="left"
      :width="310"
      class="mobile-menu-drawer"
    >
      <NDrawerContent title="导航菜单" closable :native-scrollbar="false">
        <div class="mobile-menu-panel">
          <RouterLink
            class="brand-lockup shell-brand-lockup"
            to="/dashboard"
            @click="closeMobileMenu"
          >
            <img
              class="shell-brand-logo"
              :src="adminBloomLogo"
              alt="Admin Bloom 运营管理套件"
            />
          </RouterLink>

          <TenantSwitcher
            class="mobile-tenant-switcher"
            compact
            :user="currentUser"
            @switched="handleTenantSwitched"
          />

          <nav class="sidebar-nav" aria-label="移动端后台导航">
            <template v-for="item in visibleNavigationItems">
              <button
                v-if="item.type === 'DIRECTORY'"
                :key="item.key"
                class="nav-directory"
                type="button"
                :style="{ '--nav-depth': item.depth }"
                :aria-expanded="isNavigationExpanded(item)"
                @click="toggleNavigationItem(item)"
              >
                <span>{{ item.label }}</span>
                <span
                  class="nav-directory__chevron"
                  :class="{
                    'nav-directory__chevron--expanded':
                      isNavigationExpanded(item),
                  }"
                  aria-hidden="true"
                >
                  ›
                </span>
              </button>
              <div
                v-else-if="item.collapsible"
                :key="item.key"
                class="nav-item nav-item--collapsible"
                :class="{ 'nav-item--active': isNavigationActive(item) }"
                :style="{ '--nav-depth': item.depth }"
              >
                <RouterLink
                  :to="item.path || '/dashboard'"
                  class="nav-item__link"
                  @click="closeMobileMenu"
                >
                  <span>{{ item.label }}</span>
                </RouterLink>
                <button
                  class="nav-item__toggle"
                  type="button"
                  :aria-label="(isNavigationExpanded(item) ? '收起' : '展开') + item.label"
                  :aria-expanded="isNavigationExpanded(item)"
                  @click="toggleNavigationItem(item)"
                >
                  <span
                    class="nav-directory__chevron"
                    :class="{
                      'nav-directory__chevron--expanded':
                        isNavigationExpanded(item),
                    }"
                    aria-hidden="true"
                  >
                    ›
                  </span>
                </button>
              </div>
              <RouterLink
                v-else
                :key="item.key"
                :to="item.path || '/dashboard'"
                class="nav-item"
                :style="{ '--nav-depth': item.depth }"
                @click="closeMobileMenu"
              >
                <span>{{ item.label }}</span>
                <em v-if="item.badge">{{ item.badge }}</em>
              </RouterLink>
            </template>
          </nav>

          <section
            class="sidebar-project-card"
            aria-label="当前项目版本和环境信息"
          >
            <strong>{{ projectVersion }}</strong>
            <small>{{ projectEnv }}</small>
          </section>

          <section class="mobile-user-card">
            <span class="avatar">{{ userInitials }}</span>
            <div>
              <strong>{{ userDisplayName }}</strong>
              <small>{{ userRole }}</small>
            </div>
            <NButton secondary size="small" @click="logout">退出</NButton>
          </section>
        </div>
      </NDrawerContent>
    </NDrawer>
  </div>
</template>
