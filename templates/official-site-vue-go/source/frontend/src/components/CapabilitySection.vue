<script setup lang="ts">
import SectionHeading from './SectionHeading.vue'
import type { ImageCard } from '../data/siteContent.ts'

defineProps<{
  items: ImageCard[]
}>()
</script>

<template>
  <section id="capabilities" class="section-block snap-section" aria-labelledby="capabilities-title" data-effect="arc">
    <SectionHeading eyebrow="核心能力" title="模板不是文件夹，而是可维护资产" title-id="capabilities-title" />
    <div class="card-grid">
      <article v-for="item in items" :key="item.title" class="info-card glass-card" data-animate>
        <img class="card-visual" :src="item.image" :alt="item.alt" />
        <h3>{{ item.title }}</h3>
        <p>{{ item.body }}</p>
      </article>
    </div>
  </section>
</template>
