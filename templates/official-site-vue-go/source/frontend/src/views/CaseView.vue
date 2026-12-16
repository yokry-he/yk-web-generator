<script setup lang="ts">
import preview from '../assets/product-preview.svg'
import { values } from '../settings'
</script>

<template>
  <article class="case-study">
    <header>
      <RouterLink to="/">← {{ values['brand.name'] }}</RouterLink>
      <h1>{{ values['case.title'] }}</h1>
      <p>{{ values['case.summary'] }}</p>
    </header>
    <figure>
      <img :src="preview" alt="项目工作台示意图，左侧选择模板，右侧核对主题、配置和生成结果" width="1200" height="760">
      <figcaption>项目配置与交付流程示意</figcaption>
    </figure>
    <dl>
      <div><dt>需求</dt><dd>{{ values['case.challenge'] }}</dd></div>
      <div><dt>实现</dt><dd>{{ values['case.approach'] }}</dd></div>
      <div><dt>交付</dt><dd>{{ values['case.result'] }}</dd></div>
    </dl>
    <a class="primary-link" :href="'mailto:' + values['brand.contactEmail']">讨论类似项目</a>
  </article>
</template>

<style scoped>
.case-study { max-width: 64rem; margin: auto; padding: clamp(2rem, 7vw, 6rem) 1.25rem; }
.case-study h1 { max-width: 16em; margin-block: 1.5rem 1rem; font-size: clamp(2rem, 5vw, 4rem); }
.case-study header p, .case-study dd { max-width: 44rem; color: var(--muted); line-height: 1.8; }
.case-study figure { margin: 2rem 0; }
.case-study img { display:block; width: 100%; height: auto; border: 1px solid var(--line); border-radius: var(--radius-lg); }
.case-study figcaption { margin-top: .5rem; color: var(--muted); font-size: .85rem; }
.case-study dl div { display:grid; grid-template-columns:minmax(3em, 1fr) 5fr; padding: 1.25rem 0; border-top:1px solid var(--line); }
.case-study dt { font-weight:700; }
.case-study dd { margin:0; }
</style>
