<script setup lang="ts">
import { useWorkspaceContext } from "../features/workspace/workspaceContext";
import { ref } from "vue";
import { NButton } from "naive-ui";
import IconArrowUp from "@arco-design/web-vue/es/icon/icon-arrow-up";

const { liveMessage, t } = useWorkspaceContext();
const content = ref<HTMLElement | null>(null);
const showBackTop = ref(false);
function syncScroll() {
  showBackTop.value = (content.value?.scrollTop ?? 0) > 400;
}
function scrollToTop() {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  content.value?.focus({preventScroll:true});
  content.value?.scrollTo({top:0, behavior: reduced ? "auto" : "smooth"});
}
defineExpose({
  scrollPosition: () => content.value?.scrollTop ?? 0,
  restoreScroll: (position: number) => { if (content.value) content.value.scrollTop = position; },
});
</script>

<template>
  <main ref="content" id="main" class="workspace-content" tabindex="-1" @scroll.passive="syncScroll">
    <slot />
    <div class="sr-only" aria-live="polite">{{ liveMessage }}</div>
  </main>
  <NButton v-if="showBackTop" circle class="workspace-back-top" :aria-label="t('workbench.backTop')"
    :title="t('workbench.backTop')" @click="scrollToTop">
    <template #icon><IconArrowUp aria-hidden="true" /></template>
  </NButton>
</template>
