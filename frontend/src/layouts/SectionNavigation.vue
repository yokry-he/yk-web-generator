<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from "vue";
import { RouterLink } from "vue-router";
import { NButton, NPopover } from "naive-ui";
import IconDown from "@arco-design/web-vue/es/icon/icon-down";
import IconCheck from "@arco-design/web-vue/es/icon/icon-check";
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import type { MessageKey } from "../i18n";

const { activeView, navigationSections, route, routePathForView, t } = useWorkspaceContext();
const currentSection = computed(() => navigationSections.value.find(group => group.items.some(item => item.id === activeView.value))?.sectionKey);
const openSection = ref<string | null>(null);
const id = useId();

function setOpen(key: string, open: boolean) {
  if (open) openSection.value = key;
  else if (openSection.value === key) openSection.value = null;
}

function onFocusOut(event: FocusEvent, key: string) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) setOpen(key, false);
}

function choosePage(event: MouseEvent, key: string) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (event.detail === 0) {
    (event.currentTarget as HTMLElement).closest(".section-nav-group")
      ?.querySelector<HTMLButtonElement>(".section-nav-link")?.focus();
  }
  setOpen(key, false);
}

async function onKeydown(event: KeyboardEvent, key: string) {
  const root = event.currentTarget as HTMLElement;
  if (event.key === "Escape" && openSection.value === key) {
    event.preventDefault();
    event.stopPropagation();
    root.querySelector<HTMLButtonElement>(".section-nav-link")?.focus();
    setOpen(key, false);
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    setOpen(key, true);
    await nextTick();
    const links = [...root.querySelectorAll<HTMLAnchorElement>(".section-page-link")];
    const index = links.indexOf(document.activeElement as HTMLAnchorElement);
    const next = event.key === "ArrowDown" ? index + 1 : (index < 0 ? -1 : index - 1);
    links.at(next % links.length)?.focus();
  }
}

watch(() => route.fullPath, () => { openSection.value = null; });
</script>

<template>
  <nav class="section-nav" :aria-label="t('globalNavigation')">
    <div v-for="(group, index) in navigationSections" :key="group.sectionKey" class="section-nav-group"
      @focusout="onFocusOut($event, group.sectionKey)" @keydown="onKeydown($event, group.sectionKey)">
      <NPopover
        trigger="click" placement="bottom-start" :show-arrow="false" :animated="false" :to="false"
        :show="openSection === group.sectionKey" :theme-overrides="{ padding: '4px' }"
        @update:show="setOpen(group.sectionKey, $event)"
      >
        <template #trigger>
          <NButton quaternary class="section-nav-link" :id="`${id}-trigger-${index}`"
            :class="{ 'is-current': currentSection === group.sectionKey }"
            :aria-current="currentSection === group.sectionKey ? 'location' : undefined"
            :aria-expanded="openSection === group.sectionKey"
            :aria-controls="openSection === group.sectionKey ? `${id}-pages-${index}` : undefined">
            {{ t(group.sectionKey as MessageKey) }}
            <IconDown class="section-nav-chevron" aria-hidden="true" />
          </NButton>
        </template>
        <ul class="section-page-list" :id="`${id}-pages-${index}`" :aria-labelledby="`${id}-trigger-${index}`">
          <li v-for="item in group.items" :key="item.id">
            <RouterLink :to="routePathForView(item.id)" class="section-page-link"
              :class="{ 'is-current': activeView === item.id }" @click="choosePage($event, group.sectionKey)">
              {{ t(item.labelKey as MessageKey) }}
              <IconCheck v-if="activeView === item.id" class="section-page-check" aria-hidden="true" />
            </RouterLink>
          </li>
        </ul>
      </NPopover>
    </div>
  </nav>
</template>
