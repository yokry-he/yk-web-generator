import { computed, createApp, defineComponent, h, markRaw, ref, watchEffect } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import VisitorPageNav from './VisitorPageNav.vue'
import BuilderCanvas from '../canvas/BuilderCanvas.vue'
import type { BuilderDocument } from '../core/types'
import { createPersonalSitePackage } from '../packages/personal-site'

type Site = Pick<BuilderDocument, 'pages' | 'globalSettings'> & { initialPageId?: string }
const site: Site = JSON.parse(document.getElementById('site-document')!.textContent!)
const pkg = markRaw(createPersonalSitePackage())
const router = createRouter({
  history: createMemoryHistory(),
  routes: site.pages.map(page => ({ path: page.routePath, name: page.id, component: BuilderCanvas })),
})
const width = ref(window.innerWidth)
window.addEventListener('resize', () => { width.value = window.innerWidth })
const breakpoints = [...site.globalSettings.breakpoints].sort((a, b) => b.minWidth - a.minWidth)
const breakpoint = computed(() => breakpoints.find(point => width.value >= point.minWidth)?.id ?? 'mobile')
const page = ref(site.pages.find(item => item.id === site.initialPageId) ?? site.pages[0])
function navigate(path: string, remember = true) {
  const match = router.resolve(path)
  const next = site.pages.find(item => item.id === match.name)
  if (!next) return
  page.value = next
  if (remember && window.parent === window && location.hash.slice(1) !== path) location.hash = path
  window.scrollTo(0, 0)
}

const App = defineComponent({
  setup() {
    watchEffect(() => {
      document.title = page.value.seo.title || page.value.title
      document.querySelector('meta[name="description"]')?.setAttribute('content',
        page.value.seo.description || site.globalSettings.seoDefaults.description)
    })
    return () => [
      h(VisitorPageNav, { pages: site.pages, current: page.value, onNavigate: navigate }),
      h(BuilderCanvas, {
        page: page.value, breakpoint: breakpoint.value, templatePackage: pkg, selectedNodeId: null, interactive: false,
        themeId: site.globalSettings.defaultThemeId, visitorThemeSwitcher: true,
        navigationMode: 'host', onNavigate: navigate,
      }),
    ]
  },
})
window.addEventListener('hashchange', () => navigate(location.hash.slice(1) || '/', false))
if (location.hash || !site.initialPageId) navigate(location.hash.slice(1) || '/', false)
createApp(App).use(router).mount('#site')
