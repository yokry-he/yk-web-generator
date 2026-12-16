<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { NAlert, NButton, NRadio, NRadioGroup, NSwitch } from 'naive-ui'
import { useI18n } from 'vue-i18n'
import { loginThemeCopy, builtInLoginVisuals, defaultLoginVisual, type LoginVisualID } from '../brandAssets'
import { publishLoginAppearance, readLoginAppearance, type LoginAppearance } from '../appearancePublication'
import LoginAppearancePreview from './LoginAppearancePreview.vue'

const { t, locale } = useI18n()
const themes = new Map(builtInLoginVisuals.map(visual => [visual.id, visual]))
const selectedID = ref<LoginVisualID>(defaultLoginVisual)
const selected = computed(() => themes.get(selectedID.value)!)
const published = ref<LoginAppearance | null>(null)
const enabled = ref<LoginVisualID[]>([])
const defaultID = ref<LoginVisualID>(defaultLoginVisual)
const loading = ref(false)
const saving = ref(false)
const issue = ref<'' | 'loadError' | 'saveError' | 'conflict'>('')
const saved = ref(false)
const controller = new AbortController()

const orderedIDs = computed(() => [...enabled.value, ...builtInLoginVisuals.map(item => item.id).filter(id => !enabled.value.includes(id))])
const selectedIndex = computed(() => enabled.value.indexOf(selectedID.value))
const isDefault = computed(() => defaultID.value === selectedID.value)
const busy = computed(() => loading.value || saving.value)
const dirty = computed(() => published.value !== null && (defaultID.value !== published.value.defaultId ||
  enabled.value.join() !== published.value.enabledIds.join()))
const canApply = computed(() => dirty.value && !busy.value && issue.value !== 'conflict' && issue.value !== 'loadError')
const publishedOrder = computed(() => published.value?.enabledIds.map(id => loginThemeCopy(themes.get(id)!, locale.value).name).join(' → '))

function restoreDraft(value: LoginAppearance) {
  enabled.value = [...value.enabledIds]
  defaultID.value = value.defaultId
  saved.value = false
  if (issue.value === 'saveError') issue.value = ''
}

async function load() {
  if (busy.value) return
  loading.value = true
  try {
    const current = await readLoginAppearance(controller.signal)
    if (controller.signal.aborted) return
    // 冲突后的重载仅更新对照版本，管理员可以对照线上配置继续编辑原草稿。
    if (!dirty.value) restoreDraft(current)
    if (!published.value) selectedID.value = current.defaultId
    published.value = current
    issue.value = ''
    saved.value = false
  } catch {
    if (!controller.signal.aborted) issue.value = 'loadError'
  } finally {
    loading.value = false
  }
}

function toggleEnabled(value: boolean) {
  if (busy.value || isDefault.value || value === (selectedIndex.value >= 0)) return
  enabled.value = value ? [...enabled.value, selectedID.value] : enabled.value.filter(id => id !== selectedID.value)
  saved.value = false
}

function move(offset: number) {
  const from = selectedIndex.value
  const to = from + offset
  if (busy.value || from < 0 || to < 0 || to >= enabled.value.length) return
  const moved = [...enabled.value]
  moved.splice(from, 1)
  moved.splice(to, 0, selectedID.value)
  enabled.value = moved
  saved.value = false
}

function setDefault() {
  if (busy.value || selectedIndex.value < 0) return
  defaultID.value = selectedID.value
  saved.value = false
}

async function apply() {
  if (!canApply.value || !published.value) return
  saving.value = true
  saved.value = false
  try {
    const current = await publishLoginAppearance({ revision: published.value.revision, enabledIds: [...enabled.value], defaultId: defaultID.value })
    if (controller.signal.aborted) return
    published.value = current
    restoreDraft(current)
    issue.value = ''
    saved.value = true
  } catch (error) {
    if (controller.signal.aborted) return
    issue.value = error && typeof error === 'object' && 'status' in error && error.status === 409 ? 'conflict' : 'saveError'
  } finally {
    saving.value = false
  }
}

onMounted(load)
onBeforeUnmount(() => controller.abort())
</script>

<template>
  <section class="login-appearance" aria-labelledby="login-appearance-title">
    <header class="login-appearance__header">
      <div>
        <h2 id="login-appearance-title" class="login-appearance__title">{{ t('loginAppearance.title') }}</h2>
        <p class="login-appearance__note">{{ t('loginAppearance.intro') }}</p>
      </div>
      <NButton v-if="published" type="primary" :disabled="!canApply" :loading="saving" data-testid="appearance-apply" @click="apply">
        {{ t('loginAppearance.apply') }}
      </NButton>
    </header>
    <p v-if="loading" role="status" class="login-appearance__note">{{ t('loginAppearance.loading') }}</p>
    <NAlert v-if="issue" :type="issue === 'conflict' ? 'warning' : 'error'" :show-icon="false" role="alert">
      <div class="login-appearance__feedback">
        <span>{{ t(`loginAppearance.${issue}`) }}</span>
        <NButton size="small" :disabled="busy" @click="load">{{ t('loginAppearance.reload') }}</NButton>
      </div>
    </NAlert>
    <template v-if="published">
      <div class="login-appearance__publication">
        <details class="login-appearance__details">
          <summary class="login-appearance__summary">{{ t('loginAppearance.version', { revision: published.revision }) }}</summary>
          <p>{{ t('loginAppearance.publishedDefault', { name: loginThemeCopy(themes.get(published.defaultId)!, locale).name }) }}</p>
          <p>{{ publishedOrder }}</p>
        </details>
        <span class="login-appearance__status" role="status">{{ dirty ? t('loginAppearance.draft') : saved ? t('loginAppearance.saved') : '' }}</span>
        <NButton v-if="dirty" text :disabled="busy" @click="restoreDraft(published)">{{ t('loginAppearance.revert') }}</NButton>
      </div>
      <NRadioGroup v-model:value="selectedID" class="login-appearance__themes" role="radiogroup" name="appearance-theme"
        :aria-label="t('loginAppearance.chooseTheme')">
        <NRadio v-for="id in orderedIDs" :key="id" :value="id" class="login-appearance__choice"
          :class="{ 'login-appearance__choice--active': selectedID === id }">
          <img class="login-appearance__thumbnail" :src="`/auth-brand/v1/${id}-128.jpg`" alt="" width="128" height="80">
          <span class="login-appearance__name">{{ loginThemeCopy(themes.get(id)!, locale).name }}</span>
          <span class="login-appearance__meta">{{ id === defaultID ? t('loginAppearance.default') :
            enabled.includes(id) ? t('loginAppearance.enabled') : t('loginAppearance.disabled') }}</span>
        </NRadio>
      </NRadioGroup>
      <div class="login-appearance__controls">
        <strong>{{ loginThemeCopy(selected, locale).name }}</strong>
        <div class="login-appearance__switch">
          <NSwitch :value="selectedIndex >= 0" :disabled="busy || isDefault" :aria-disabled="busy || isDefault" :aria-label="t('loginAppearance.enable')"
            @update:value="toggleEnabled" /> {{ t('loginAppearance.enable') }}
        </div>
        <NButton size="small" :disabled="busy || selectedIndex < 0 || isDefault" @click="setDefault">{{ t('loginAppearance.setDefault') }}</NButton>
        <NButton size="small" :disabled="busy || selectedIndex <= 0" @click="move(-1)">{{ t('loginAppearance.earlier') }}</NButton>
        <NButton size="small" :disabled="busy || selectedIndex < 0 || selectedIndex >= enabled.length - 1" @click="move(1)">{{ t('loginAppearance.later') }}</NButton>
        <span v-if="isDefault" class="login-appearance__note">{{ t('loginAppearance.defaultHint') }}</span>
      </div>
      <LoginAppearancePreview :visual="selected" />
    </template>
  </section>
</template>

<style scoped>
.login-appearance { display: grid; min-width: 0; gap: 18px; container-type: inline-size; }
.login-appearance__header, .login-appearance__feedback, .login-appearance__publication, .login-appearance__controls {
  display: flex; flex-wrap: wrap; gap: 10px 16px; align-items: center;
}
.login-appearance__header, .login-appearance__feedback { justify-content: space-between; }
.login-appearance__title { margin: 0; font-size: 1.18rem; line-height: 1.45; }
.login-appearance__note, .login-appearance__meta { margin: 0; color: var(--muted); font-size: .82rem; line-height: 1.5; }
.login-appearance__publication { padding-block: 8px; border-block: 1px solid var(--line); font-size: .85rem; }
.login-appearance__summary { cursor: pointer; }
.login-appearance__status { color: var(--accent); }
.login-appearance__themes { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 8px; }
.login-appearance__choice {
  position: relative; display: flex; align-items: flex-start; min-width: 0; margin: 0; border: 1px solid var(--line);
  border-radius: var(--wb-radius, 6px); padding: 66px 6px 7px; background: var(--surface);
}
.login-appearance__thumbnail {
  position: absolute; inset: 3px 3px auto; width: calc(100% - 6px); height: 56px; object-fit: cover;
  border-radius: 4px;
}
.login-appearance__name, .login-appearance__meta { display: block; overflow-wrap: anywhere; }
.login-appearance__name { color: var(--ink); line-height: 1.3; font-weight: 600; }
.login-appearance__choice--active { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
.login-appearance__choice:focus-within, .login-appearance__summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.login-appearance__switch { display: inline-flex; align-items: center; gap: 8px; }
@container (max-width: 880px) { .login-appearance__themes { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
@container (max-width: 440px) { .login-appearance__themes { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
