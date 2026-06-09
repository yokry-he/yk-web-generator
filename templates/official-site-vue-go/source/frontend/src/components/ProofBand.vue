<script setup lang="ts">
import type { IconLabel } from '../data/siteContent.ts'

defineProps<{
  points: IconLabel[]
}>()
</script>

<template>
  <section id="proof" class="proof-band snap-section" aria-labelledby="proof-title" data-effect="accordion">
    <div data-animate>
      <p class="eyebrow">质量基线</p>
      <h2 id="proof-title">适合商用版本的默认约束</h2>
    </div>
    <ul>
      <li v-for="point in points" :key="point.label" data-animate>
        <i aria-hidden="true">{{ point.icon }}</i>
        {{ point.label }}
      </li>
    </ul>
  </section>
</template>
