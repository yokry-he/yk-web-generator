<script setup lang="ts">
import { computed } from 'vue'
import { RouterView, useRoute } from 'vue-router'

import { isPublicRouteName } from './features/auth/routes'
import AuthenticatedWorkspace from './layouts/AuthenticatedWorkspace.vue'

const route = useRoute()
const isPublicRoute = computed(() =>
  isPublicRouteName(route.name)
)
</script>

<template>
  <RouterView v-if="isPublicRoute" />
  <AuthenticatedWorkspace v-else />
</template>
