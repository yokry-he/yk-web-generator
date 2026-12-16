<script setup lang="ts">
import { computed } from 'vue'
import { RouterView, useRoute } from 'vue-router'

import { isPublicRouteName } from './features/auth/routes'
import AuthenticatedWorkspace from './layouts/AuthenticatedWorkspace.vue'

const route = useRoute()
const useDirectView = computed(() =>
  isPublicRouteName(route.name) || route.meta.operatorWorkspace === true
)
</script>

<template>
  <RouterView v-if="useDirectView" />
  <AuthenticatedWorkspace v-else />
</template>
