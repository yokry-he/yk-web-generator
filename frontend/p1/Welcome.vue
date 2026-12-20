<script setup lang="ts">
import { NButton } from 'naive-ui'
import { IconArrowRight } from '@arco-design/web-vue/es/icon'
import { useRouter } from 'vue-router'
import { session, type Space } from './studio'
import Brand from './Brand.vue'
const router = useRouter()
function enter(key: Space) {
  session.value.space = key
  router.replace('/')
}
</script>
<template>
  <main class="welcome">
    <Brand />
    <h1>{{ $t('welcome') }}</h1>
    <NButton
      v-for="(name, key) in session.names"
      :key="key"
      size="large"
      block
      :type="key === 'demo' ? 'primary' : 'default'"
      @click="enter(key)"
    >
      {{ name }}　<IconArrowRight />
    </NButton>
    <span class="muted">{{ $t('local') }}</span>
  </main>
</template>
