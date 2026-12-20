<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useMediaQuery, usePreferredReducedMotion, onKeyStroke } from '@vueuse/core'
import {
  NAlert,
  NButton,
  NDrawer,
  NDrawerContent,
  NDropdown,
  NInput,
  NModal,
  NPopover,
  NEmpty,
  NBadge,
  NSpin,
} from 'naive-ui'
import {
  IconArrowUp,
  IconDown,
  IconMenuFold,
  IconMenuUnfold,
  IconMenu,
  IconSearch,
  IconSkin,
  IconNotification,
} from '@arco-design/web-vue/es/icon'
import {
  active,
  ago,
  look,
  pending,
  projectLink,
  sections,
  session,
  storageError,
  localConflict,
  templates,
  failedRoute,
  loading,
  account,
  saveError,
  canEdit,
} from './studio'
import { accountMode, signIn, signOut } from './repository'
import Tool from './Tool.vue'
import Navigation from './Navigation.vue'
import Brand from './Brand.vue'
import Spaces from './Spaces.vue'
import Mark from './Mark.vue'
import Appearance from './Appearance.vue'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
// 首次深链接在异步路由解析前没有名称，不能提前挂载工作台或拦截快捷键。
const showShell = computed(() => !!route.name && !['welcome', 'design', 'preview'].includes(String(route.name)))
const mobile = useMediaQuery('(max-width: 980px)')
const preference = usePreferredReducedMotion()
const shortcut = navigator.platform.includes('Mac') ? '⌘ K' : 'Ctrl K'
const layout = computed(() => (mobile.value ? 'mobile' : look.value.layout))
const top = computed(() => layout.value === 'top')
const rail = computed(() => layout.value === 'rail')
const drawer = ref(false)
const showTop = ref(false)
const content = ref<HTMLElement>()
const modal = ref<'search' | 'settings' | null>(null)
const search = ref('')
const name = ref('')
const input = ref<InstanceType<typeof NInput>>()
const activities = computed(() =>
  active.value
    .slice()
    .sort((a, b) => b.updated - a.updated)
    .slice(0, 4),
)
const news = ref(false)
const lastRead = ref(0)
function showNews(show: boolean) {
  news.value = show
  if (show) lastRead.value = Date.now()
}
const navOptions = sections.filter((s) => s.key !== 'resources').map((s) => ({ key: s.path, label: t(s.key) }))
const profile = ['settings', 'look', ...(accountMode ? ['legacy', 'logout'] : ['startDemo'])].map((key) => ({
  key,
  label: t(key),
}))
const displayName = computed(() => account.value?.user.displayName || (accountMode ? t('personal') : 'Yokry'))

function reloadRoute() {
  // 失败的动态 import 会被缓存，刷新文档后重新获取对应入口。
  history.replaceState(history.state, '', failedRoute.value)
  location.reload()
}

function open(key: string) {
  drawer.value = false
  if (key === 'look') pending.value = { ...session.value.look }
  if (key === 'settings') {
    name.value = session.value.names[session.value.space]
    modal.value = 'settings'
  }
  if (key === 'search') {
    search.value = ''
    modal.value = 'search'
  }
  if (key === 'startDemo') router.push('/welcome')
  if (key === 'legacy') location.assign('/projects')
  if (key === 'logout')
    void signOut().catch(() => {
      saveError.value = 'logoutFailed'
    })
}
function submitName() {
  if (!name.value.trim()) return
  session.value.names[session.value.space] = name.value.trim()
  modal.value = null
}
const matches = computed(() => {
  const q = search.value.trim().toLowerCase()
  return [
    ...active.value.map((p) => ({ name: p.name, cover: p.cover, type: p.kind, to: projectLink(p.id) })),
    ...(canEdit.value ? templates : []).map((p) => ({
      name: p.name,
      cover: p.cover,
      type: t('templates'),
      to: { name: 'create', query: { template: p.cover } },
    })),
  ].filter((item) => (item.name + item.type).toLowerCase().includes(q))
})
onKeyStroke(['k', 'K'], (e) => {
  if (
    showShell.value &&
    (e.ctrlKey || e.metaKey) &&
    !pending.value &&
    !document.querySelector('[role="dialog"]')
  ) {
    e.preventDefault()
    open('search')
  }
})
watch(mobile, () => {
  drawer.value = false
})
watch(
  () => route.fullPath,
  async () => {
    drawer.value = news.value = false
    modal.value = null
    if (route.name && route.name !== 'preview') document.title = t(String(route.name)) + ' · YK Studio'
    await nextTick()
    content.value?.scrollTo(0, 0)
    content.value?.focus({ preventScroll: true })
  },
  { immediate: true },
)
</script>

<template>
  <div v-if="loading" class="route-progress" role="status"><NSpin size="small" /> {{ $t('loading') }}</div>
  <NAlert v-if="failedRoute" type="error" class="route-progress" role="alert">
    {{ $t('loadFailed') }} <NButton size="small" @click="reloadRoute">{{ $t('retry') }}</NButton>
  </NAlert>
  <div v-if="showShell" class="shell" :class="'layout-' + layout">
    <aside v-if="!mobile && !top" class="side"><Navigation @settings="open('settings')" /></aside>
    <div class="workspace">
      <header class="toolbar">
        <Brand v-if="mobile || top" />
        <template v-if="top">
          <Spaces />
          <NDropdown trigger="click" :options="navOptions" :value="route.path" @select="router.push($event)">
            <NButton quaternary
              >{{ navOptions.find((n) => n.key === route.path)?.label ?? t('home') }} <IconDown class="tiny-icon"
            /></NButton>
          </NDropdown>
          <RouterLink class="top-nav" to="/resources">{{ $t('resources') }}</RouterLink>
        </template>
        <Tool
          v-if="!mobile && !top"
          :label="$t(rail ? 'expand' : 'collapse')"
          @click="session.look.layout = rail ? 'sidebar' : 'rail'"
        >
          <IconMenuUnfold v-if="rail" /><IconMenuFold v-else />
        </Tool>
        <span v-if="mobile || top" class="spacer" />
        <NButton quaternary class="search-trigger" :aria-label="$t('search')" @click="open('search')">
          <template #icon><IconSearch /></template>
          <span class="search-text">{{ $t('search') }}</span
          ><kbd class="search-key">{{ shortcut }}</kbd>
        </NButton>
        <span v-if="!mobile && !top" class="spacer" />
        <Tool :label="$t('look')" @click="open('look')"><IconSkin /></Tool>
        <NPopover v-if="!mobile" :show="news" trigger="click" placement="bottom-end" @update:show="showNews">
          <template #trigger>
            <NButton quaternary class="icon-tool" :aria-label="$t('notifications')">
              <NBadge :show="activities[0]?.updated > lastRead" dot color="var(--accent)"
                ><IconNotification
              /></NBadge>
            </NButton>
          </template>
          <div class="activity">
            <h3 class="activity-title">{{ $t('notifications') }}</h3>
            <NEmpty v-if="!activities.length" :description="$t('recentNone')" />
            <RouterLink
              class="result-link"
              v-for="p in activities"
              :key="p.id"
              :to="projectLink(p.id)"
              @click="news = false"
            >
              <Mark :cover="p.cover" /><span class="truncate">{{ p.name }}</span
              ><small class="result-meta">{{ ago(p.updated) }}</small>
            </RouterLink>
          </div>
        </NPopover>
        <span class="toolbar-divider" />
        <NDropdown trigger="click" :options="profile" @select="open">
          <NButton quaternary class="profile" :aria-label="$t('profile')">
            <span class="avatar">{{ Array.from(displayName)[0] }}</span
            ><span class="account truncate" :title="displayName">{{ displayName }}</span
            ><IconDown class="tiny-icon account" />
          </NButton>
        </NDropdown>
        <Tool
          v-if="mobile"
          :label="$t('menu')"
          :aria-expanded="drawer"
          aria-controls="app-navigation"
          @click="drawer = true"
          ><IconMenu
        /></Tool>
      </header>
      <main
        ref="content"
        class="workspace-content"
        tabindex="-1"
        @scroll="showTop = ($event.target as HTMLElement).scrollTop > 400"
      >
        <NAlert v-if="storageError" type="warning">{{ $t('localError') }}</NAlert>
        <NAlert v-else-if="localConflict" type="warning"
          >其他窗口已更新本机数据，本页暂停写入浏览器。请先保留输入，再刷新。</NAlert
        >
        <NAlert v-if="saveError" type="error" closable @close="saveError = ''"
          >{{ $t(saveError) }}
          <NButton v-if="saveError === 'expired' || saveError === 'logoutFailed'" @click="signIn">{{
            $t('login')
          }}</NButton>
        </NAlert>
        <div class="page">
          <NAlert v-if="!canEdit && route.name === 'create'" type="info">{{ $t('denied') }}</NAlert>
          <RouterView v-else />
        </div>
      </main>
      <NButton
        v-if="showTop"
        class="back-top"
        circle
        size="large"
        :aria-label="$t('backTop')"
        @click="
          content?.scrollTo({
            top: 0,
            behavior: preference === 'reduce' || look.motion === 'reduce' ? 'instant' : 'smooth',
          })
        "
      >
        <template #icon><IconArrowUp /></template>
      </NButton>
    </div>
    <NDrawer v-model:show="drawer" placement="right" width="min(300px, 90vw)">
      <NDrawerContent :native-scrollbar="false" :body-content-style="{ padding: '0', height: '100%' }">
        <Navigation id="app-navigation" mobile @close="drawer = false" @settings="open('settings')" />
      </NDrawerContent>
    </NDrawer>
    <Appearance />
    <NModal
      :show="!!modal"
      preset="card"
      class="dialog"
      :title="$t(modal || 'search')"
      @after-enter="input?.focus()"
      @update:show="modal = null"
    >
      <template v-if="modal === 'search'">
        <NInput
          ref="input"
          v-model:value="search"
          clearable
          :placeholder="$t('search')"
          :input-props="{ 'aria-label': $t('search') }"
          @keydown.enter="!$event.isComposing && matches.length && (router.push(matches[0].to), (modal = null))"
        >
          <template #prefix><IconSearch /></template>
        </NInput>
        <div class="results">
          <RouterLink
            v-for="item in matches"
            :key="JSON.stringify(item.to)"
            class="result-link"
            :to="item.to"
            @click="modal = null"
          >
            <Mark :cover="item.cover" /><span class="truncate">{{ item.name }}</span
            ><small class="result-meta">{{ item.type }}</small>
          </RouterLink>
          <NEmpty v-if="!matches.length" :description="$t('empty')" />
        </div>
      </template>
      <form v-else-if="modal === 'settings'" class="form-stack" @submit.prevent="submitName">
        <label>{{ $t('title') }}<NInput ref="input" v-model:value="name" maxlength="24" /></label>
        <NButton type="primary" attr-type="submit" :disabled="!name.trim()">{{ $t('save') }}</NButton>
      </form>
    </NModal>
  </div>
  <RouterView v-else :key="route.name === 'preview' ? String(route.params.id) : route.path" />
</template>
