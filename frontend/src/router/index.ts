import {
  createRouter,
  createWebHistory,
  type RouteLocationNormalized,
  type RouteRecordRaw,
} from 'vue-router'
import RoutedWorkspaceView from '../views/RoutedWorkspaceView.vue'
import ThemeComponentPreviewView from '../views/ThemeComponentPreviewView.vue'
import { appRouteMeta, routePathForView } from './routes'

const routes = [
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

export const router = createRouter({
  history: createWebHistory(),
  routes,
})
