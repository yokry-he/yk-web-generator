<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import SiteThemeSelect from './SiteThemeSelect.vue'
import { publicLink, values } from '../settings'
import type { NavItem } from '../data/siteContent.ts'

defineProps<{ pageNavItems: NavItem[] }>()
const route = useRoute()
const open = ref(false)
const toggle = ref<HTMLButtonElement>()
const primary = publicLink(values['brand.primaryHref'], '/#workflow')
const href = primary.startsWith('#') ? '/' + primary : primary
watch(() => route.fullPath, () => { open.value = false })
function escape() {
  if (!open.value) return
  open.value = false
  void nextTick(() => toggle.value?.focus())
}
</script>

<template>
  <header class="site-header" @keydown.esc="escape">
    <div class="site-header-inner">
      <RouterLink class="brand" to="/" :aria-label="values['brand.name'] + ' 首页'">
        <span aria-hidden="true">{{ Array.from(values['brand.name']).slice(0, 2).join('') }}</span>
        <strong>{{ values['brand.name'] }}</strong>
      </RouterLink>
      <button ref="toggle" class="menu-toggle" type="button" aria-controls="site-menu" :aria-expanded="open" @click="open = !open">{{ open ? '关闭菜单' : '菜单' }}</button>
      <div id="site-menu" class="site-menu" :class="{ open }">
        <nav class="nav" aria-label="页面切换导航">
          <RouterLink v-for="item in pageNavItems" :key="item.href" :to="item.href" @click="open = false">{{ item.label }}</RouterLink>
        </nav>
        <SiteThemeSelect />
        <a class="header-cta" :href="href" @click="open = false">{{ values['brand.primaryCta'] }}</a>
      </div>
    </div>
  </header>
</template>

<style scoped>
.menu-toggle { display:none; font:inherit; padding:.6em .9em; color:var(--ink); background:var(--surface); border:1px solid var(--line); border-radius:var(--radius); }
.site-menu { display:flex; align-items:center; gap:1rem; }
.brand { min-width:0; }
.brand strong { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
@media (max-width: 900px) {
  .site-header { height: 4rem; }
  .site-header-inner { position:relative; flex-direction:row; align-items:center; flex-wrap:nowrap; }
  .menu-toggle { display:inline-block; flex:none; }
  .site-menu { display:none; position:absolute; top:100%; inset-inline:0; padding:1rem; background:var(--surface); box-shadow:var(--shadow); }
  .site-menu.open { display:grid; justify-items:stretch; }
  .site-menu .nav { display:grid; align-items:stretch; width:100%; }
  .site-menu .nav a { text-align:start; }
  .site-menu .header-cta { display:block; text-align:center; }
}
</style>
