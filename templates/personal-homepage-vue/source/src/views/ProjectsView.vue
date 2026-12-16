<script setup lang="ts">
import ContactSection from '../components/ContactSection.vue'
import { profile, projects } from '../data/profileContent'
</script>

<template>
  <section class="page-hero" aria-labelledby="projects-page-title">
    <p class="eyebrow">Projects</p>
    <h1 id="projects-page-title">项目与案例</h1>
    <p class="hero-intro">
      从最初的问题，到设计和工程决策，再到上线后的结果。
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
            <h3>遇到的问题</h3>
            <p>{{ project.challenge }}</p>
          </div>
          <div>
            <h3>交付结果</h3>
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
