import {
  createRouter,
  createWebHistory,
  type RouterHistory,
  type RouteLocationNormalized,
  type RouteRecordRaw,
} from 'vue-router'
import { defineComponent, h } from 'vue'
import RoutedWorkspaceView from '../views/RoutedWorkspaceView.vue'
import ThemeComponentPreviewView from '../views/ThemeComponentPreviewView.vue'
import { appRouteMeta, routePathForView } from './routes'
import { authSession } from '../features/auth/session'
import {
  installAuthenticatedSessionLossRedirect,
  installDefaultProtectedGuard,
  type RouteAuthSource,
} from '../features/auth/routes'

const LoginPlaceholder = defineComponent({
  name: 'LoginPlaceholder',
  setup: () => () => h('main', {
    class: 'standalone-page auth-login-placeholder',
    'aria-live': 'polite',
  }, '登录页面正在加载…'),
})

const routes = [
  {
    path: '/login',
    name: 'login',
    component: LoginPlaceholder,
    meta: { standalone: true },
  },
  {
    path: '/themes/preview',
    name: 'theme-preview',
    component: ThemeComponentPreviewView,
    meta: {
      activeView: 'themes',
      labelKey: 'themeComponentPreviewPage',
      sectionKey: 'assetManagement',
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
