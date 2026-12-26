import { createApp } from 'vue'
import { createRouter, createWebHashHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { watch } from 'vue'
import App from './App.vue'
import Library from './Library.vue'
import { look, sections, failedRoute, loading, bootstrap, openProject } from './studio'
import { accountMode } from './repository'
import zh from './zh.json'
import en from './en.json'
import ja from './ja.json'
import './studio.css'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    ...sections.map(({ path, key }) => ({ path, name: key, component: Library })),
    ...(accountMode ? [] : [{ path: '/welcome', name: 'welcome', component: () => import('./Welcome.vue') }]),
    { path: '/create', name: 'create', component: () => import('./Create.vue') },
    { path: '/project/:id', name: 'project', component: () => import('./Project.vue') },
    { path: '/design/:id', name: 'design', component: () => import('./designer/Designer.vue') },
    { path: '/preview/:id/:pageId?', name: 'preview', component: () => import('./designer/Preview.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior(to) {
    // 作品使用浏览器滚动，前进、后退也从页首开始；工作台仍管理自己的滚动容器。
    if (to.name === 'preview') return { top: 0, left: 0 }
  },
})
// 异步页面在网络慢时保留工作台，失败时也能从原路由继续。
let timer: number
function stopLoading() {
  window.clearTimeout(timer)
  loading.value = false
}
router.beforeEach(() => {
  stopLoading()
  failedRoute.value = ''
  timer = window.setTimeout(() => {
    loading.value = true
  }, 160)
})
router.afterEach(stopLoading)
if (accountMode) {
  const initial = bootstrap()
  router.beforeResolve(async (to) => {
    if (to.name !== 'project' && to.name !== 'design' && to.name !== 'preview') return
    await initial
    if (!(await openProject(String(to.params.id)))) return { name: 'home' }
  })
}
router.onError((_error, target) => {
  stopLoading()
  failedRoute.value = router.resolve(target).href
})
const i18n = createI18n({
  legacy: false,
  locale: look.value.lang,
  fallbackLocale: 'zh-CN',
  messages: { 'zh-CN': zh, en, ja },
})
watch(
  () => look.value.lang,
  (lang) => {
    i18n.global.locale.value = lang
  },
  { flush: 'sync' },
)
createApp(App).use(i18n).use(router).mount('#app')
