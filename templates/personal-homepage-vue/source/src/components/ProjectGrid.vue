<script setup lang="ts">
import type { Project } from '../types'

defineProps<{
  projects: Project[]
}>()
</script>

<template>
  <section id="projects" class="section" aria-labelledby="projects-title">
    <div class="section-heading">
      <p class="section-kicker">Selected work</p>
      <h2 id="projects-title">代表作品</h2>
    </div>
    <div class="project-grid">
      <article v-for="project in projects" :key="project.id" class="project-card">
        <div>
          <p class="project-role">{{ project.role }}</p>
          <h3>{{ project.title }}</h3>
          <p>{{ project.summary }}</p>
        </div>
        <p class="impact">{{ project.impact }}</p>
        <ul class="tag-list" :aria-label="`${project.title} 技术栈`">
          <li v-for="item in project.stack" :key="item">{{ item }}</li>
        </ul>
        <RouterLink :to="project.href" class="text-link">了解这个项目</RouterLink>
      </article>
    </div>
  </section>
</template>
