<script setup lang="ts">
import { values } from '../settings'
import type { IconLabel } from '../data/siteContent.ts'

defineProps<{
  points: IconLabel[]
}>()
</script>

<template>
  <section id="proof" class="proof-band snap-section" aria-labelledby="proof-title" data-effect="accordion">
    <div data-animate>
      <p class="eyebrow">项目案例</p>
      <h2 id="proof-title">{{ values['case.title'] }}</h2>
      <p>{{ values['case.summary'] }}</p>
      <RouterLink class="secondary-link" to="/cases">阅读完整案例</RouterLink>
    </div>
    <ul>
      <li v-for="point in points" :key="point.label" data-animate>
        <i aria-hidden="true">{{ point.icon }}</i>
        {{ point.label }}
      </li>
    </ul>
  </section>
</template>
