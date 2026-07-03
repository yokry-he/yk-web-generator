import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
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
