<script setup lang="ts">
import { gallery } from '../data/profileContent'
</script>

<template>
  <section class="page-hero gallery-hero" aria-labelledby="gallery-title">
    <p class="eyebrow">Gallery</p>
    <h1 id="gallery-title">照片墙让个人主页多一点真实生活和记忆点。</h1>
    <p class="hero-intro">
      当前使用 CSS 生成的照片占位卡，后续模板化时可以替换为真实图片 URL、摄影作品或活动记录。
    </p>
  </section>

  <section class="gallery-wall" aria-label="照片墙">
    <article
      v-for="item in gallery"
      :key="item.id"
      class="gallery-card"
      :class="[`tone-${item.tone}`, `span-${item.span}`]"
    >
      <div class="photo-frame" aria-hidden="true">
        <span></span>
        <span></span>
        <span></span>
      </div>
      <div>
        <p>{{ item.location }}</p>
        <h2>{{ item.title }}</h2>
        <span>{{ item.caption }}</span>
      </div>
    </article>
  </section>
</template>
