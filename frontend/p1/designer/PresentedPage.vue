<script setup lang="ts">
import { computed, provide, ref, useId, watch } from 'vue'
import { NButton, NConfigProvider, NDrawer, NDrawerContent, NDropdown, darkTheme, enUS, zhCN, zhTW } from 'naive-ui'
import { IconDown, IconHome, IconLanguage, IconMenu } from '@arco-design/web-vue/es/icon'
import CanvasSurface from './CanvasSurface.vue'
import type { DesignDoc, DesignNode, DesignPage, Device } from './model'
import { projectControls, projectSurface } from './designSystem'
import {
  defaults, languageNames, locales, motionOffKey, localizedTitle, menuItems, pageMotion, translatedPage,
  siteLocaleKey, type SiteLocale,
} from './presentation'

const props = defineProps<{
  doc: DesignDoc
  page: DesignPage
  device: Device
  assets: Record<string, string>
  sources?: ReadonlyMap<string, DesignNode>
  replay?: number
}>()
const emit = defineEmits<{ navigate: [id: string]; language: [lang: SiteLocale] }>()
const settings = computed(() => props.doc.presentation ?? defaults)
const layout = computed(() => settings.value.layout)
const locale = ref(settings.value.locale)
const menuId = useId()
const menu = ref(false)
const translations = { 'zh-CN': zhCN, 'zh-TW': zhTW, en: enUS }
const options = locales.map((key) => ({ key, label: languageNames[key] }))
const languageLabel = computed(() => ({ 'zh-CN': '切换语言', 'zh-TW': '切換語言', en: 'Language' })[locale.value])
const navLabel = computed(() => ({ 'zh-CN': '页面导航', 'zh-TW': '頁面導覽', en: 'Navigation' })[locale.value])
const brand = computed(() => settings.value.brandText || props.doc.variables?.find((v) => v.key === 'brand')?.value || props.doc.pages[0].name)
const active = computed(() => localizedTitle(props.page, locale.value, settings.value))
const home = computed(() => localizedTitle(props.doc.pages[0], locale.value, settings.value))
const items = computed(() => menuItems(props.doc.pages, settings.value, locale.value))
const pageContent = computed(() => translatedPage(props.page, props.doc.pages, settings.value, locale.value))
const surface = computed(() => projectSurface(props.sources))
const controls = computed(() => projectControls(surface.value))
const theme = computed(() => surface.value?.['--yk-theme-scheme'] === 'dark' ? darkTheme : null)
const shell = computed(() => layout.value !== 'original' || settings.value.languageSwitch)
const menuOnly = computed(() => layout.value === 'focus' || props.device === 'mobile')
const timed = computed(() => !['inherit', 'off'].includes(settings.value.motion))
const compact = computed(() => ['classic', 'floating', 'double'].includes(layout.value) && !menuOnly.value)
const showNavigation = computed(() => layout.value !== 'original' && !menuOnly.value)
const current = computed(() => ({
  page: pageContent.value, assets: props.assets, device: props.device, sources: props.sources,
  variables: props.doc.variables, stackAt: props.doc.breakpoints?.stackAt, selectedId: null, preview: true,
}))
provide(siteLocaleKey, locale)
provide(motionOffKey, computed(() => settings.value.motion === 'off'))
watch(() => [settings.value.locale, settings.value.languageSwitch] as const, ([value]) => { locale.value = value })
watch(locale, (value) => emit('language', value), { immediate: true })
watch([layout, () => props.device, () => props.page.id], () => { menu.value = false })
function go(id: string) {
  menu.value = false
  emit('navigate', id)
}
</script>

<template>
  <CanvasSurface v-if="!doc.presentation" v-bind="current" @navigate="go" />
  <div v-else class="site-frame" :lang="locale" :data-layout="layout" :data-timed="timed"
    :class="{ 'site-side': compact, 'site-mixed': layout === 'mixed' && !menuOnly }"
    :style="[surface, pageMotion(settings)]">
    <NConfigProvider abstract :theme="theme" :theme-overrides="controls" :locale="translations[locale]">
      <header v-if="shell" class="site-bar">
        <strong v-if="layout !== 'original'" class="site-brand" :title="brand">{{ brand }}</strong>
        <span v-if="layout === 'mixed' && !menuOnly" class="site-current">{{ active }}</span>
        <div class="site-actions">
          <NDropdown v-if="settings.languageSwitch" :options="options" :value="locale" trigger="click"
            @select="locale = $event">
            <NButton quaternary :aria-label="languageLabel" class="site-lang" :title="languageNames[locale]">
              <template #icon><IconLanguage /></template>{{ languageNames[locale] }} <IconDown />
            </NButton>
          </NDropdown>
          <NButton v-if="layout !== 'original'" class="site-open" :class="{ 'site-always': menuOnly }"
            quaternary :aria-label="navLabel" :aria-expanded="menu" :aria-controls="menuId" @click="menu = true">
            <template #icon><IconMenu /></template>
          </NButton>
        </div>
      </header>
      <div v-if="layout === 'double' && !menuOnly" class="site-rail">
        <NButton quaternary :aria-label="home" :title="home" @click="go(doc.pages[0].id)">
          <template #icon><IconHome /></template>
        </NButton>
        <span class="site-index">{{ doc.pages.findIndex((item) => item.id === page.id) + 1 }} / {{ doc.pages.length }}</span>
      </div>
      <nav v-if="showNavigation" class="site-links" :aria-label="navLabel">
        <template v-for="item in items" :key="item.key">
          <NDropdown v-if="item.children" trigger="click" :options="item.children" :value="page.id"
            :placement="layout === 'top' ? 'bottom-start' : 'right-start'" scrollable
            :style="{ maxWidth: 'min(280px, 86vw)', maxHeight: '60dvh' }" @select="go">
            <NButton class="site-link site-parent" quaternary :title="item.label" aria-haspopup="menu"
              :class="{ 'site-group-current': item.children.some((c) => c.key === page.id) }">
              <span class="site-label">{{ item.label }}</span><IconDown />
            </NButton>
          </NDropdown>
          <NButton v-else class="site-link" quaternary :title="item.label"
            :aria-current="item.key === page.id ? 'page' : undefined" @click="go(item.key)">
            <span class="site-label">{{ item.label }}</span>
          </NButton>
        </template>
      </nav>
      <NDrawer v-if="layout !== 'original'" v-model:show="menu" width="min(320px, 92vw)" placement="right">
        <NDrawerContent :title="navLabel" closable>
          <nav :id="menuId" class="site-list" :lang="locale" :style="surface" :aria-label="navLabel">
            <template v-for="item in items" :key="item.key">
              <strong v-if="item.children" class="site-group">{{ item.label }}</strong>
              <NButton v-for="link in item.children ?? [item]" :key="link.key" :title="link.label"
                :color="link.key === page.id ? surface?.['--yk-theme-primary'] ?? '#335cec' : undefined"
                :text-color="link.key === page.id ? surface?.['--yk-theme-on'] ?? '#fff' : undefined"
                :aria-current="link.key === page.id ? 'page' : undefined" @click="go(link.key)">
                <span class="site-label">{{ link.label }}</span>
              </NButton>
            </template>
          </nav>
        </NDrawerContent>
      </NDrawer>
    </NConfigProvider>
    <div :key="JSON.stringify([page.id, replay])" class="site-content">
      <CanvasSurface v-bind="current" @navigate="go" />
      <footer v-if="settings.footerText" class="site-footer">{{ settings.footerText }}</footer>
    </div>
  </div>
</template>

<style scoped>
.site-frame {
  font-family: var(--yk-theme-font, inherit);
  --surface-color: var(--yk-theme-surface, #fff);
  --rule: 1px solid var(--yk-theme-line, #dfe4ec);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  flex: 1 0 auto;
  width: 100%;
  min-width: 0;
  background-color: var(--yk-theme-bg, #fff);
  color: var(--yk-theme-text, #171e2d);
  color-scheme: var(--yk-theme-scheme, light);
  font: 14px/1.5 system-ui, sans-serif;
}
.site-frame :is(.site-bar, .site-links, .site-rail) { background: var(--surface-color); box-sizing: border-box; }
.site-bar, .site-actions, .site-links, .site-rail, .site-list { display: flex; align-items: center; gap: 6px; }
.site-bar { padding: 12px 16px; min-width: 0; border-bottom: var(--rule); }
.site-brand, .site-current { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.site-brand { font-size: 16px; }
.site-current { margin-left: 16px; color: var(--yk-theme-muted, #526176); }
.site-actions { margin-left: auto; flex-shrink: 0; }
.site-lang, .site-link, .site-open, .site-rail { color: inherit; }
.site-open { width: 40px; height: 40px; padding: 0; }
.site-open:not(.site-always) { display: none; }
.site-links, .site-list { padding: 12px; flex-direction: column; align-items: stretch; overflow: auto; }
.site-links { border-right: var(--rule); max-height: 90dvh; }
.site-link { justify-content: flex-start; }
.site-label { max-width: 172px; overflow: hidden; text-overflow: ellipsis; }
.site-group { padding: 12px 0 4px; overflow-wrap: anywhere; }
.site-frame .site-parent .site-label { max-width: 135px; margin-right: 6px; }
.site-footer {
  background: var(--surface-color);
  border-top: var(--rule);
  color: var(--yk-theme-muted, #526176);
  padding: 20px 24px;
  font-size: 14px;
  overflow-wrap: anywhere;
}
.site-link[aria-current], .site-link.site-group-current {
  background: var(--yk-theme-primary, #335cec);
  color: var(--yk-theme-on, white);
  border-radius: var(--yk-theme-radius, 6px);
}
.site-side { grid-template-columns: 226px minmax(0, 1fr); grid-template-rows: auto 1fr; }
.site-side .site-bar { border-right: var(--rule); flex-wrap: wrap; }
.site-side .site-actions { margin-left: 0; }
.site-side .site-links { grid-row: 2; }
.site-side .site-content { grid-area: 1 / -2 / 3 / -1; }
.site-side[data-layout='floating'] .site-links {
  margin: 12px;
  align-self: start;
  border: var(--rule);
  border-radius: 8px;
  box-shadow: 0 6px 18px rgb(18 32 64 / 9%);
}
.site-side[data-layout='floating'] .site-label { max-width: 142px; }
.site-side[data-layout='double'] { grid-template-columns: 54px 212px minmax(0, 1fr); }
.site-rail { flex-direction: column; grid-area: 1 / 1 / 3 / 2; border-right: var(--rule); padding-top: 12px; }
.site-index { font-size: 11px; font-variant-numeric: tabular-nums; }
.site-mixed { grid-template-columns: 220px minmax(0, 1fr); }
.site-mixed .site-bar { grid-column: 1 / -1; }
.site-frame[data-layout='top'] .site-links {
  flex-direction: row;
  border-bottom: var(--rule);
  border-right: 0;
  padding: 6px 16px;
}
.site-content { min-width: 0; }
@media (prefers-reduced-motion: no-preference) {
  :root:not([data-motion='reduce']) .site-frame[data-timed='true'] .site-content {
    animation: page-in var(--yk-page-duration) var(--yk-page-ease);
  }
}
@keyframes page-in {
  from { opacity: 0.65; translate: 0 var(--yk-page-travel); }
  to { opacity: 1; translate: 0 0; }
}
</style>
