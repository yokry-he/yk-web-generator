<script setup lang="ts">
import ContactSection from '../components/ContactSection.vue'
import { education, experiences, profile, resumeStats, stack } from '../data/profileContent'
</script>

<template>
  <section class="page-hero compact" aria-labelledby="resume-title">
    <p class="eyebrow">Resume</p>
    <h1 id="resume-title">产品工程、前端架构和设计系统之间的实战履历。</h1>
    <p class="hero-intro">
      这页不是传统简历表格，而是把能力、项目环境和交付方式组织成可快速判断的职业档案。
    </p>
  </section>

  <section class="resume-stats" aria-label="简历关键数字">
    <article v-for="stat in resumeStats" :key="stat.label">
      <strong>{{ stat.value }}</strong>
      <span>{{ stat.label }}</span>
    </article>
  </section>

  <section class="section resume-layout" aria-labelledby="experience-title">
    <aside>
      <p class="section-kicker">Profile</p>
      <h2 id="experience-title">工作经历</h2>
      <p class="muted">适合模板化为个人职业档案、顾问主页或创作者履历页面。</p>
    </aside>

    <div class="experience-list">
      <article v-for="item in experiences" :key="item.id" class="experience-card">
        <div class="experience-meta">
          <span>{{ item.period }}</span>
          <strong>{{ item.company }}</strong>
        </div>
        <div>
          <h3>{{ item.title }}</h3>
          <p>{{ item.description }}</p>
          <ul class="check-list">
            <li v-for="highlight in item.highlights" :key="highlight">{{ highlight }}</li>
          </ul>
        </div>
      </article>
    </div>
  </section>

  <section class="section resume-layout" aria-labelledby="skills-title">
    <aside>
      <p class="section-kicker">Skills</p>
      <h2 id="skills-title">能力矩阵</h2>
    </aside>
    <div class="skill-board">
      <span v-for="item in stack" :key="item">{{ item }}</span>
    </div>
  </section>

  <section class="section resume-layout" aria-labelledby="education-title">
    <aside>
      <p class="section-kicker">Education</p>
      <h2 id="education-title">教育背景</h2>
    </aside>
    <article v-for="item in education" :key="item.id" class="education-card">
      <span>{{ item.period }}</span>
      <h3>{{ item.school }}</h3>
      <p>{{ item.program }}</p>
    </article>
  </section>

  <ContactSection :profile="profile" />
</template>
