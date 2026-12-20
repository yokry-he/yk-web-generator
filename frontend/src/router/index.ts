import {
  createRouter,
  createWebHistory,
  type RouterHistory,
  type RouteLocationNormalized,
  type RouteRecordRaw,
} from 'vue-router'
import RoutedWorkspaceView from '../views/RoutedWorkspaceView.vue'
import { appRouteMeta, routePathForView } from './routes'
import { authSession } from '../features/auth/session'
import {
  installAuthenticatedSessionLossRedirect,
  installDefaultProtectedGuard,
  type RouteAuthSource,
} from '../features/auth/routes'

const routes = [
  { path: '/', redirect: { name: 'projects' } },
  {
    // 登录完成后必须切换到独立 HTML，避免旧工作台全局样式进入设计器。
    path: '/studio/',
    name: 'studio-entry',
    beforeEnter: (to: RouteLocationNormalized) => {
      window.location.replace('/studio/' + to.hash)
      return false
    },
    component: RoutedWorkspaceView,
  },
  {
    path: '/studio-v2/:projectId([a-zA-Z0-9_-]{1,80})?',
    name: 'studio-v2',
    component: () => import('../features/studio-v2/StudioView.vue'),
    meta: { standalone: true, studioWorkspace: true },
  },
  {
    path: '/login',
    name: 'login',
    component: () => import('../features/auth/views/LoginView.vue'),
    meta: { standalone: true },
  },
  {
    path: '/themes/preview',
    name: 'theme-preview',
    component: () => import('../views/ThemeComponentPreviewView.vue'),
    meta: {
      activeView: 'themes',
      labelKey: 'themeComponentPreviewPage',
      sectionKey: 'studio.resources',
      standalone: true,
    },
  },
  {
    path: '/themes/:id/edit',
    name: 'theme-editor',
    component: () => import('../views/ThemeEditorView.vue'),
    meta: {
      activeView: 'themes',
      labelKey: 'themeEditorPage',
      sectionKey: 'studio.resources',
      standalone: true,
    },
  },
  {
    path: '/builder/:documentId',
    name: 'builder-editor',
    component: () => import('../features/builder/views/BuilderEditorView.vue'),
    props: (route: RouteLocationNormalized) => ({ documentId: String(route.params.documentId) }),
    meta: { standalone: true, requiresBuilderDocument: true },
  },
  {
    path: '/manage/:documentId/products',
    name: 'product-management',
    component: () => import('../features/management/ProductManagementView.vue'),
    props: (route: RouteLocationNormalized) => ({ documentId: String(route.params.documentId) }),
    meta: { standalone: true, operatorWorkspace: true },
  },
  ...appRouteMeta.map((item) => ({
  path: routePathForView(item.id),
  name: item.id,
  component: RoutedWorkspaceView,
  meta: item,
  })),
] as unknown as RouteRecordRaw[]

export function createAppRouter(
  history: RouterHistory = createWebHistory(),
  source: RouteAuthSource = authSession,
) {
  const router = createRouter({ history, routes })
  installDefaultProtectedGuard(router, source)
  installAuthenticatedSessionLossRedirect(router, source)
  return router
}

export const router = createAppRouter()
