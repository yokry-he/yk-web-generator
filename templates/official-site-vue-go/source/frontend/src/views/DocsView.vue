<script setup lang="ts">
const docSections = [
  {
    title: '快速开始',
    body: '选择项目类型，关联模板压缩包，填写模板变量后即可生成源码。',
    topics: ['模板包结构', '变量命名规则', '生成配置'],
  },
  {
    title: '模板开发规范',
    body: '模板文件应避免与前端框架语法冲突，统一使用 $M 宏（namespace.key 形式）作为替换协议。',
    topics: ['变量扫描', '预设声明', '主题 token'],
  },
  {
    title: '部署与交付',
    body: '生成结果可下载为压缩包，也可写入本地目录，并输出文件清单和质量报告。',
    topics: ['下载包', '本地写入', '质量检查'],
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
      <nav aria-label="文档目录"><a v-for="(section, index) in docSections" :key="section.title" :href="'#doc-' + index">{{ section.title }}</a></nav>
    </div>
  </section>

  <section class="route-page docs-layout" aria-label="文档目录">
    <article v-for="(section, index) in docSections" :id="'doc-' + index" :key="section.title" class="route-card">
      <h2>{{ section.title }}</h2>
      <p>{{ section.body }}</p>
      <div class="doc-links">
        <span v-for="topic in section.topics" :key="topic">{{ topic }}</span>
      </div>
    </article>
  </section>
</template>

<style scoped>
.docs-index nav { display:grid; gap:.75rem; }
.docs-index a { color:inherit; text-underline-offset:.2em; }
.docs-layout article { scroll-margin-top:6rem; }
</style>
