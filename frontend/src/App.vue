<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { RouterView, useRoute } from 'vue-router'

import { isPublicRouteName } from './features/auth/routes'

const AuthenticatedWorkspace = defineAsyncComponent(() => import('./layouts/AuthenticatedWorkspace.vue'))
const route = useRoute()
const useDirectView = computed(() =>
  isPublicRouteName(route.name) || route.meta.operatorWorkspace === true || route.meta.studioWorkspace === true
)
</script>

<template>
  <RouterView v-if="useDirectView" />
  <AuthenticatedWorkspace v-else />
</template>
