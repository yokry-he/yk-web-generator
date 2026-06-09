<script setup lang="ts">
import SectionHeading from './SectionHeading.vue'
import type { IconLabel } from '../data/siteContent.ts'

defineProps<{
  types: IconLabel[]
}>()
</script>

<template>
  <section id="templates" class="section-block snap-section" aria-labelledby="templates-title" data-effect="reveal">
    <SectionHeading eyebrow="模板类型" title="先从官网项目开始沉淀模板体系" title-id="templates-title" />

    <div class="template-lab" data-animate>
      <article class="template-brief">
        <p class="eyebrow">Official Site Kit</p>
        <h3>官网模板包作为第一条产品化流水线</h3>
        <p>
          它不仅输出一个页面，而是沉淀一套可复用的品牌变量、主题约束、页面区块和质量检查清单。
        </p>
        <dl class="template-metrics" aria-label="官网模板资产指标">
          <div>
            <dt>12</dt>
            <dd>核心变量</dd>
          </div>
          <div>
            <dt>5</dt>
            <dd>可选预设</dd>
          </div>
          <div>
            <dt>AA</dt>
            <dd>可访问目标</dd>
          </div>
        </dl>
      </article>

      <div class="template-blueprint" aria-label="官网模板包蓝图">
        <div class="blueprint-header">
          <span>official-site.zip</span>
          <strong>Vue + Go</strong>
        </div>
        <ol>
          <li><span>01</span> 扫描 $M{brand.*} 与页面区块变量</li>
          <li><span>02</span> 绑定浅色主题 token 和导航预设</li>
          <li><span>03</span> 生成前执行 manifest 与路径检查</li>
        </ol>
      </div>
    </div>

    <div class="template-switcher" data-animate>
      <p>后续模板池入口</p>
      <div class="template-list">
        <span v-for="type in types" :key="type.label" class="glass-chip">
          <i aria-hidden="true">{{ type.icon }}</i>
          {{ type.label }}
        </span>
      </div>
    </div>
  </section>
</template>
