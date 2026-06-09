<script setup lang="ts">
import ContactSection from '../components/ContactSection.vue'
import { profile, projects } from '../data/profileContent'
</script>

<template>
  <section class="page-hero" aria-labelledby="projects-page-title">
    <p class="eyebrow">Projects</p>
    <h1 id="projects-page-title">不只展示卡片，也展示每个项目背后的问题和取舍。</h1>
    <p class="hero-intro">
      项目页适合放真实案例、开源项目、客户项目或产品实验。每个项目都预留挑战、结果、指标和技术栈。
    </p>
  </section>

  <section class="project-showcase" aria-label="项目详情">
    <article v-for="project in projects" :id="project.id" :key="project.id" class="case-study">
      <div class="case-cover" :aria-label="project.cover">
        <span>{{ project.year }}</span>
        <strong>{{ project.cover }}</strong>
      </div>
      <div class="case-body">
        <p class="section-kicker">{{ project.status }}</p>
        <h2>{{ project.title }}</h2>
        <p class="case-summary">{{ project.summary }}</p>
        <div class="case-columns">
          <div>
            <h3>Challenge</h3>
            <p>{{ project.challenge }}</p>
          </div>
          <div>
            <h3>Outcome</h3>
            <p>{{ project.outcome }}</p>
          </div>
        </div>
        <ul class="metric-list" :aria-label="`${project.title} 指标`">
          <li v-for="metric in project.metrics" :key="metric">{{ metric }}</li>
        </ul>
        <ul class="tag-list" :aria-label="`${project.title} 技术栈`">
          <li v-for="item in project.stack" :key="item">{{ item }}</li>
        </ul>
      </div>
    </article>
  </section>

  <ContactSection :profile="profile" />
</template>
