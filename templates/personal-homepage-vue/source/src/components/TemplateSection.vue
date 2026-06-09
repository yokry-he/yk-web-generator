<script setup lang="ts">
defineProps<{
  notes: string[]
}>()
</script>

<template>
  <section class="section template-section" aria-labelledby="template-title">
    <div>
      <p class="section-kicker">Template ready</p>
      <h2 id="template-title">为后续抽模板预留的结构</h2>
    </div>
    <ul class="template-notes">
      <li v-for="note in notes" :key="note">{{ note }}</li>
    </ul>
  </section>
</template>
