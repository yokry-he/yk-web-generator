<script setup lang="ts">
import type { FooterStat } from '../data/siteContent.ts'

defineProps<{
  stats: FooterStat[]
  tags: string[]
}>()
</script>

<template>
  <section class="footer-scene snap-section" aria-labelledby="footer-title" data-effect="reveal">
    <div class="footer-copy" data-animate>
      <p class="eyebrow">Template Launch</p>
      <h2 id="footer-title">下一站，把官网项目封装成可复用模板资产</h2>
      <p>
        这里可以继续承载模板市场、版本更新、生成记录和团队协作入口，让最后一屏不只是结束，而是进入模板体系的控制台。
      </p>
    </div>
    <div class="footer-console" data-animate>
      <div class="footer-scan" aria-hidden="true">
        <span></span>
        <span></span>
        <span></span>
      </div>
      <dl class="footer-stats" aria-label="模板化能力">
        <div v-for="item in stats" :key="item.label" class="glass-card">
          <i aria-hidden="true">{{ item.icon }}</i>
          <dt>{{ item.value }}</dt>
          <dd>{{ item.label }}</dd>
        </div>
      </dl>
      <div class="footer-tags" aria-label="后续能力标签">
        <span v-for="tag in tags" :key="tag">{{ tag }}</span>
      </div>
    </div>
    <div class="footer-bottom" data-animate>
      <span>Yokry Studio</span>
      <span>Template-first web generation</span>
    </div>
  </section>
</template>
