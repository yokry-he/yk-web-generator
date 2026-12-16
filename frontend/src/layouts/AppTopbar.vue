<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { NButton, NDropdown } from "naive-ui";
import IconMenu from "@arco-design/web-vue/es/icon/icon-menu";
import IconSkin from "@arco-design/web-vue/es/icon/icon-skin";
import IconLanguage from "@arco-design/web-vue/es/icon/icon-language";
import { RouterLink } from "vue-router";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import { isLanguageId } from "../i18n";
import SectionNavigation from "./SectionNavigation.vue";
import WorkspaceAccountMenu from "./WorkspaceAccountMenu.vue";

defineProps<{ mobileNavOpen: boolean; appearanceOpen: boolean; topNavigation: boolean }>();
const emit = defineEmits<{ "toggle-mobile-nav": []; "open-appearance": [] }>();
const { activeLanguage, activeLanguageOption, breadcrumbItems, languages, selectLanguage, t } = useWorkspaceContext();
const languageOptions = computed(() => languages.map(item => ({label: item.nativeName, key: item.id})));
const languageOpen = ref(false);
const languageButton = ref<InstanceType<typeof NButton> | null>(null);
async function chooseLanguage(key: string) {
  if (!isLanguageId(key)) return;
  selectLanguage(key);
  await nextTick();
  languageButton.value?.$el.focus({ preventScroll: true });
}
</script>

<template>
  <header class="workspace-breadcrumb">
    <template v-if="topNavigation">
      <div class="top-brand"><span class="brand-mark" aria-hidden="true">YK</span><span>YK Studio</span></div>
      <SectionNavigation />
    </template>
    <div v-else class="breadcrumb-copy">
      <nav class="breadcrumb-trail" :aria-label="t('breadcrumbNav')">
        <span v-for="item in breadcrumbItems" :key="item.label" class="breadcrumb-item">
          <RouterLink v-if="!item.current" :to="item.to">{{ item.label }}</RouterLink>
          <span v-else aria-current="page">{{ item.label }}</span>
          <i v-if="!item.current" aria-hidden="true">/</i>
        </span>
      </nav>
      <strong class="compact-current-page">{{ breadcrumbItems.at(-1)?.label }}</strong>
    </div>
    <div class="toolbar-actions">
      <NDropdown v-model:show="languageOpen" trigger="click" :options="languageOptions" :value="activeLanguage" @select="chooseLanguage">
        <NButton ref="languageButton" class="language-launcher" quaternary :title="t('languagePicker')" :aria-label="t('languagePicker')" aria-haspopup="menu" :aria-expanded="languageOpen" @keydown.tab="languageOpen = false">
          <template #icon><IconLanguage aria-hidden="true" /></template>{{ activeLanguageOption.shortLabel }}
        </NButton>
      </NDropdown>
      <NButton class="appearance-launcher" quaternary circle :title="t('appearance.title')"
        :aria-label="t('appearance.title')" aria-haspopup="dialog" :aria-expanded="appearanceOpen" @click="emit('open-appearance')">
        <template #icon><IconSkin aria-hidden="true" /></template>
      </NButton>
      <WorkspaceAccountMenu />
      <NButton class="workbench-menu-launcher topbar-nav-button" quaternary circle
        :aria-label="mobileNavOpen ? t('closeNavigation') : t('openNavigation')" :aria-expanded="mobileNavOpen"
        aria-controls="app-sidebar" @click="emit('toggle-mobile-nav')">
        <template #icon><IconMenu aria-hidden="true" /></template>
      </NButton>
    </div>
  </header>
</template>
