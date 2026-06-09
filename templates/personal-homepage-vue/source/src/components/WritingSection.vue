<script setup lang="ts">
import type { Writing } from '../types'

defineProps<{
  writings: Writing[]
}>()
</script>

<template>
  <section id="writing" class="section split-section" aria-labelledby="writing-title">
    <div>
      <p class="section-kicker">Writing</p>
      <h2 id="writing-title">写作是我整理判断的方式。</h2>
      <p class="muted">
        主页不只展示结果，也展示思考路径。文章区域预留给技术长文、项目复盘和产品判断。
      </p>
    </div>

    <div class="writing-list">
      <article v-for="item in writings" :key="item.id" class="writing-item">
        <p>{{ item.meta }}</p>
        <h3>{{ item.title }}</h3>
        <span>{{ item.description }}</span>
      </article>
    </div>
  </section>
</template>
