import { createRouter, createWebHistory } from 'vue-router'

const HomeView = () => import('../views/HomeView.vue')
const SolutionsView = () => import('../views/SolutionsView.vue')
const DocsView = () => import('../views/DocsView.vue')

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior(to) {
    if (to.hash) return { el: to.hash, behavior: 'smooth' }
    return { top: 0 }
  },
  routes: [
    { path: '/', name: 'home', component: HomeView },
    { path: '/solutions', name: 'solutions', component: SolutionsView },
    { path: '/cases', name: 'case', component: () => import('../views/CaseView.vue') },
    { path: '/docs', name: 'docs', component: DocsView },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
