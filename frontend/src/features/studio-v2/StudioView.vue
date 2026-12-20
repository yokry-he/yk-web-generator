<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { NConfigProvider, NMessageProvider } from 'naive-ui'
import { authSession } from '../auth/session'
import { useAppearance } from '../appearance/useAppearance'
import Workspace from './editor/Workspace.vue'
import './editor/workspace.css'

const route = useRoute()
const owner = computed(() => authSession.state.value.session?.user.id)
const id = computed(() => String(route.params.projectId || 'first'))
const { effective } = useAppearance()
const accent = computed(() => ({ paper: '#14654f', mint: '#09687a', precision: '#2454bb' })[effective.value.style])
const theme = computed(() => ({
  common: {
    primaryColor: accent.value, primaryColorHover: accent.value, primaryColorPressed: '#133e38',
    primaryColorSuppl: accent.value, borderRadius: '6px', textColor1: '#202926', textColor2: '#384440',
    borderColor: '#dbe1df', fontFamily: 'system-ui, "PingFang SC", sans-serif',
  },
}))
</script>

<template>
  <NConfigProvider :theme-overrides="theme">
    <NMessageProvider>
      <Workspace v-if="owner" :key="owner + ':' + id" :owner="owner" :id="id"
        :style="{ '--studio-accent': accent }" :data-density="effective.density" />
    </NMessageProvider>
  </NConfigProvider>
</template>
