<script setup lang="ts">
import type { TimelineItem } from '../types'

defineProps<{
  timeline: TimelineItem[]
}>()
</script>

<template>
  <section id="timeline" class="section split-section" aria-labelledby="timeline-title">
    <div>
      <p class="section-kicker">Timeline</p>
      <h2 id="timeline-title">关键节点</h2>
    </div>
    <ol class="timeline-list">
      <li v-for="item in timeline" :key="item.id">
        <span>{{ item.year }}</span>
        <div>
          <h3>{{ item.title }}</h3>
          <p>{{ item.description }}</p>
        </div>
      </li>
    </ol>
  </section>
</template>
