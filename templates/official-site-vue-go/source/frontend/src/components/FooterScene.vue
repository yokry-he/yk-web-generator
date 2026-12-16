<script setup lang="ts">
import { publicLink, values } from '../settings'
import type { FooterStat } from '../data/siteContent.ts'

defineProps<{
  stats: FooterStat[]
  tags: string[]
}>()
</script>

<template>
  <section class="footer-scene snap-section" aria-labelledby="footer-title" data-effect="reveal">
    <div class="footer-copy" data-animate>
      <p class="eyebrow">联系团队</p>
      <h2 id="footer-title">讨论你的项目</h2>
      <p>
        请在邮件中说明项目目标、已有素材及期望上线时间。<br>
        <a :href="'mailto:' + values['brand.contactEmail']">{{ values['brand.contactEmail'] }}</a>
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
      <span>{{ values['brand.name'] }}</span>
      <a v-if="publicLink(values['brand.websiteUrl'])" :href="publicLink(values['brand.websiteUrl'])">{{ values['brand.websiteUrl'] }}</a>
    </div>
  </section>
</template>
