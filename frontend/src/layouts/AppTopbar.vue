<script setup lang="ts">
import { RouterLink } from "vue-router";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";

const {
  activeLanguage,
  activeLanguageOption,
  activeTheme,
  activeThemeName,
  breadcrumbItems,
  closePopoverAfterFocusLeaves,
  languages,
  lc,
  openPopover,
  selectLanguage,
  selectTheme,
  showPopover,
  t,
  themes,
  togglePopover,
} = useWorkspaceContext();

defineProps<{ mobileNavOpen?: boolean }>();
const emit = defineEmits<{ "toggle-mobile-nav": [] }>();
</script>

<template>
  <header class="workspace-breadcrumb">
    <button
      class="icon-trigger topbar-nav-button"
      type="button"
      :aria-label="mobileNavOpen ? t('closeNavigation') : t('openNavigation')"
      :aria-expanded="mobileNavOpen === true"
      aria-controls="app-sidebar"
      @click="emit('toggle-mobile-nav')"
    >
      <span class="menu-glyph" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
    </button>
    <div class="breadcrumb-copy">
      <nav class="breadcrumb-trail" :aria-label="t('breadcrumbNav')">
        <span
          v-for="(item, index) in breadcrumbItems"
          :key="item.label"
          class="breadcrumb-item"
        >
          <RouterLink v-if="!item.current" :to="item.to">{{
            item.label
          }}</RouterLink>
          <span v-else aria-current="page">{{ item.label }}</span>
          <i v-if="index < breadcrumbItems.length - 1" aria-hidden="true">/</i>
        </span>
      </nav>
      <h2>{{ breadcrumbItems[breadcrumbItems.length - 1]?.label }}</h2>
    </div>

    <div class="toolbar-actions">
      <div
        class="language-menu"
        :class="{ 'is-open': openPopover === 'language' }"
        @mouseenter="showPopover('language')"
        @mouseleave="openPopover = null"
        @focusin="showPopover('language')"
        @focusout="closePopoverAfterFocusLeaves"
      >
        <button
          class="icon-trigger language-trigger"
          type="button"
          :aria-label="t('languagePicker')"
          :aria-expanded="openPopover === 'language'"
          aria-haspopup="true"
          @click.stop="togglePopover('language')"
        >
          <span aria-hidden="true">{{ activeLanguageOption.shortLabel }}</span>
        </button>
        <div
          v-show="openPopover === 'language'"
          class="language-popover"
          role="radiogroup"
          :aria-label="t('languageRegion')"
        >
          <div class="popover-heading">
            <strong>{{ t("language") }}</strong>
            <span>{{ activeLanguageOption.nativeName }}</span>
          </div>
          <button
            v-for="language in languages"
            :key="language.id"
            class="language-option"
            type="button"
            role="radio"
            :aria-checked="activeLanguage === language.id"
            :class="{ selected: activeLanguage === language.id }"
            @click="selectLanguage(language.id)"
          >
            <strong>{{ language.nativeName }}</strong>
            <small>{{ lc(`language.${language.id}.label`, language.label) }}</small>
          </button>
        </div>
      </div>

      <div
        class="theme-menu"
        :class="{ 'is-open': openPopover === 'theme' }"
        @mouseenter="showPopover('theme')"
        @mouseleave="openPopover = null"
        @focusin="showPopover('theme')"
        @focusout="closePopoverAfterFocusLeaves"
      >
        <button
          class="icon-trigger theme-trigger"
          type="button"
          :aria-label="t('selectTheme')"
          :aria-expanded="openPopover === 'theme'"
          aria-haspopup="true"
          @click.stop="togglePopover('theme')"
        >
          <span class="theme-trigger-icon" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </button>
        <div
          v-show="openPopover === 'theme'"
          class="theme-popover"
          role="radiogroup"
          :aria-label="t('themePicker')"
        >
          <div class="popover-heading">
            <strong>{{ t("theme") }}</strong>
            <span>{{ activeThemeName }}</span>
          </div>
          <button
            v-for="theme in themes"
            :key="theme.id"
            class="theme-option"
            type="button"
            role="radio"
            :aria-checked="activeTheme === theme.id"
            :class="{ selected: activeTheme === theme.id }"
            @click="selectTheme(theme.id)"
          >
            <span
              class="theme-swatch"
              :style="{ background: theme.swatch }"
              aria-hidden="true"
            />
            <span>
              <strong>{{ lc(`theme.${theme.id}.name`, theme.name) }}</strong>
              <small>{{ lc(`theme.${theme.id}.tone`, theme.tone) }}</small>
            </span>
          </button>
        </div>
      </div>
    </div>
  </header>
</template>
