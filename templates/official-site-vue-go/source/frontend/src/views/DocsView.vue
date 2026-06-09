<script setup lang="ts">
const docSections = [
  {
    title: '快速开始',
    body: '选择项目类型，关联模板压缩包，填写 $M{...} 变量后即可生成源码。',
    links: ['模板包结构', '变量命名规则', '生成配置'],
  },
  {
    title: '模板开发规范',
    body: '模板文件应避免与前端框架语法冲突，统一使用 $M{namespace.key} 作为替换协议。',
    links: ['变量扫描', '预设声明', '主题 token'],
  },
  {
    title: '部署与交付',
    body: '生成结果可下载为压缩包，也可写入本地目录，并输出文件清单和质量报告。',
    links: ['下载包', '本地写入', '质量检查'],
  },
]
</script>

<template>
  <section class="route-page route-hero" aria-labelledby="docs-title">
    <div class="route-copy">
      <p class="eyebrow">Docs</p>
      <h1 id="docs-title">文档中心</h1>
      <p>
        这里沉淀模板变量协议、主题维护方式、生成流程和质量检查规则，方便团队把模板当作长期资产维护。
      </p>
    </div>
    <div class="route-panel docs-index">
      <span>Docs Map</span>
      <strong>开始 · 规范 · 交付</strong>
    </div>
  </section>

  <section class="route-page docs-layout" aria-label="文档目录">
    <article v-for="section in docSections" :key="section.title" class="route-card">
      <h2>{{ section.title }}</h2>
      <p>{{ section.body }}</p>
      <div class="doc-links">
        <a v-for="link in section.links" :key="link" href="#">{{ link }}</a>
      </div>
    </article>
  </section>
</template>
