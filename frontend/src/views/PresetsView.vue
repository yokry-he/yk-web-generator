<script setup lang="ts">
import ProjectTypeSwitch from "../components/ProjectTypeSwitch.vue";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import { PERSONAL_PRESETS } from "../features/builder/packages/personal-site/catalog/presets";

const {
  catalog,
  form,
  lc,
  route,
  router,
  statusLabel,
  t,
  toggleManagedPreset,
} = useWorkspaceContext();

function personalPresetHeadline(content: Record<string, unknown>): string {
  const profile = content.profile
  if (typeof profile !== 'object' || profile === null || Array.isArray(profile)) return ''
  const headline = (profile as Record<string, unknown>).headline
  return typeof headline === 'string' ? headline : ''
}
</script>

<template>

<div class="management-view"><header class="studio-page-head"><div><h1>{{ t('studio.presets') }}</h1><p>{{ t('studio.presetsHint') }}</p></div></header>
  <ProjectTypeSwitch />
  <section v-show="route.query.type !== 'source'" class="panel management-panel personal-site-preset-catalog" aria-labelledby="personal-site-presets-title">
    <div class="panel-heading">
      <div>
        <p class="eyebrow">Personal Site</p>
        <h2 id="personal-site-presets-title">个人主页身份预设</h2>
      </div>
      <span>{{ PERSONAL_PRESETS.length }} 个预设</span>
    </div>
    <div class="asset-grid" role="list">
      <article
        v-for="preset in PERSONAL_PRESETS"
        :key="preset.id"
        class="asset-card personal-site-preset-card"
        role="listitem"
        :data-personal-preset="preset.id"
      >
        <h3>{{ preset.name }}</h3>
        <p>{{ personalPresetHeadline(preset.content) }}</p>
        <button type="button" class="secondary-action" @click="router.push({name:'templates',query:{preset:preset.id}})">{{ t('studio.usePreset') }}</button>
      </article>
    </div>
  </section>

  <section
    class="panel management-panel"
    v-show="route.query.type === 'source'" aria-labelledby="presets-title"
  >
    <div class="panel-heading">
      <div>
        <p class="eyebrow">{{ t("presetGovernance") }}</p>
        <h2 id="presets-title">{{ t("presetLibrary") }}</h2>
      </div>
      <button class="primary-action" type="button" @click="router.push({name:'generator'})">{{ t('studio.toGenerator') }}</button>
    </div>

    <div class="asset-grid">
      <article
        v-for="preset in catalog?.presets ?? []"
        :key="preset.id"
        class="asset-card"
        :class="{ selected: form.presets.includes(preset.id) }"
      >
        <header class="asset-card-header">
          <div>
            <p class="eyebrow">{{ preset.id }}</p>
            <h3>
              {{ lc(`preset.${preset.id}.label`, preset.label) }}
            </h3>
          </div>
          <span class="status-badge" :data-status="preset.status">{{
            statusLabel(preset.status)
          }}</span>
        </header>
        <p>{{ lc(`preset.${preset.id}.preview`, preset.preview) }}</p>
        <div class="preset-preview" :data-preset="preset.id">
          <span />
          <span />
          <span />
        </div>
        <div class="chip-row">
          <span
            v-for="tag in preset.tags"
            :key="tag"
            class="soft-chip"
            >{{ tag }}</span
          >
        </div>
        <button
          class="secondary-action"
          type="button"
          @click="toggleManagedPreset(preset.id)"
        >
          {{
            form.presets.includes(preset.id)
              ? t("disablePreset")
              : t("enablePreset")
          }}
        </button>
      </article>
    </div>
  </section>
</div>
</template>
