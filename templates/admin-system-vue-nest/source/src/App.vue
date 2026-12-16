<script setup lang="ts">
import { computed } from "vue";
import { dateZhCN, NConfigProvider, NDialogProvider, NMessageProvider, zhCN } from "naive-ui";
import { RouterView, useRoute } from "vue-router";
import AdminShell from "./layouts/AdminShell.vue";
import { naiveThemeOverrides } from "./app/theme";

const route = useRoute();
const isPublicPage = computed(() => route.matched.some((item) => item.meta.public));
</script>

<template>
  <NConfigProvider
    :theme-overrides="naiveThemeOverrides"
    :locale="zhCN"
    :date-locale="dateZhCN"
  >
    <NDialogProvider>
      <NMessageProvider>
        <RouterView v-if="isPublicPage" />
        <AdminShell v-else />
      </NMessageProvider>
    </NDialogProvider>
  </NConfigProvider>
</template>
