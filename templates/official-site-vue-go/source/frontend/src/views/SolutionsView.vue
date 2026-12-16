<script setup lang="ts">
import { values } from '../settings'
const solutionCards = [
  {
    title: '模板资产治理',
    body: '把官网、后台、工具站等项目沉淀为可版本化模板包，统一维护变量、主题、预设和质量门禁。',
    points: ['模板包版本管理', '变量覆盖率审计', '负责人和适用范围'],
  },
  {
    title: '项目生成流水线',
    body: '从模板选择、品牌变量填写、预设预览到下载压缩包或写入本地目录，形成稳定交付流程。',
    points: ['生成前预览', 'manifest 输出', '本地目录写入'],
  },
  {
    title: '商业化质量基线',
    body: '围绕可访问性、文件清单、输出路径约束和主题 token 建立默认质量规则，降低模板复用风险。',
    points: ['AA 目标', '路径安全', '主题 token 复用'],
  },
]
</script>

<template>
  <section class="route-page route-hero" aria-labelledby="solutions-title">
    <div class="route-copy">
      <p class="eyebrow">Solutions</p>
      <h1 id="solutions-title">从一次性交付升级为模板化生产线</h1>
      <p>
        {{ values['brand.name'] }} 的解决方案面向需要持续生成 Web 项目的团队，把模板资产、生成流程和质量检查连接成可治理体系。
      </p>
    </div>
    <div class="route-panel">
      <span>Template OS</span>
      <strong>变量 · 主题 · 预设 · 质量</strong>
    </div>
  </section>

  <section class="route-page route-grid" aria-label="解决方案列表">
    <article v-for="item in solutionCards" :key="item.title" class="route-card">
      <h2>{{ item.title }}</h2>
      <p>{{ item.body }}</p>
      <ul>
        <li v-for="point in item.points" :key="point">{{ point }}</li>
      </ul>
    </article>
  </section>
  <nav class="route-page route-actions" aria-label="继续了解">
    <RouterLink class="primary-link" to="/cases">查看交付案例</RouterLink>
    <RouterLink to="/docs">阅读实施指南</RouterLink>
  </nav>
</template>
