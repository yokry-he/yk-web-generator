<script setup lang="ts">
defineProps<{
  stack: string[]
}>()
</script>

<template>
  <section class="section stack-section" aria-labelledby="stack-title">
    <div>
      <p class="section-kicker">Stack</p>
      <h2 id="stack-title">常用技术和工作方式</h2>
    </div>
    <ul class="stack-list">
      <li v-for="item in stack" :key="item">{{ item }}</li>
    </ul>
  </section>
</template>
