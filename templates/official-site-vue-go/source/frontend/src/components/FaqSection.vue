<script setup lang="ts">
import SectionHeading from './SectionHeading.vue'
import type { FaqItem } from '../data/siteContent.ts'

defineProps<{
  faqs: FaqItem[]
}>()
</script>

<template>
  <section class="section-block faq snap-section" aria-labelledby="faq-title" data-effect="dock">
    <SectionHeading eyebrow="FAQ" title="后续模板化会怎么做" title-id="faq-title" />
    <details v-for="item in faqs" :key="item.question" data-animate>
      <summary>{{ item.question }}</summary>
      <p>{{ item.answer }}</p>
    </details>
  </section>
</template>
