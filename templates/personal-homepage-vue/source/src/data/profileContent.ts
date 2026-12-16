import { publicLink, values } from '../settings'
export interface SocialLink {
  label: string
  href: string
}

export interface Project {
  id: string
  title: string
  summary: string
  role: string
  impact: string
  stack: string[]
  href: string
  year: string
  status: string
  cover: string
  challenge: string
  outcome: string
  metrics: string[]
}

export interface Writing {
  id: string
  title: string
  description: string
  meta: string
  href: string
}

export interface TimelineItem {
  id: string
  year: string
  title: string
  description: string
}

export interface Experience {
  id: string
  period: string
  company: string
  title: string
  description: string
  highlights: string[]
}

export interface Education {
  id: string
  school: string
  program: string
  period: string
}

export interface GalleryItem {
  image: string
  id: string
  title: string
  location: string
  caption: string
  tone: string
  span: 'wide' | 'tall' | 'standard'
}

export const profile = {
  name: values['profile.name'],
  role: values['profile.title'],
  location: values['profile.location'],
  headline: values['profile.headline'],
  intro:
    values['profile.bio'],
  email: values['profile.email'],
  availability: values['profile.availability'],
  socials: [
    { label: 'GitHub', href: values['profile.social.github'] },
    { label: 'X / Twitter', href: values['profile.social.x'] },
    { label: 'LinkedIn', href: values['profile.social.linkedin'] },
  ].map(link => ({ ...link, href: publicLink(link.href) })).filter(link => link.href),
}

export const snapshot = {
  focus: 'AI-native product UI',
  shipping: 'Template Generator v0.2',
  reading: 'Designing Data-Intensive Applications',
  note: '今天在打磨一个把需求变成可运行项目的生成器。',
}

export const projects: Project[] = [
  {
    id: 'template-generator',
    title: 'Project Template Generator',
    summary: '把产品需求、技术栈、主题和预设组合成可下载的 Vue/Go 项目。',
    role: 'Product architecture, frontend system, template model',
    impact: '将重复建站流程压缩到数分钟，并保留可读源码结构。',
    stack: ['Vue 3', 'TypeScript', 'Go', 'Design Tokens'],
    href: '/projects#template-generator',
    year: '2026',
    status: 'Active build',
    cover: 'Template OS',
    challenge: '模板变量、Vue 语法、主题预设和生成文件之间很容易互相污染。',
    outcome: '建立了可扫描变量、可打包导入、可预览运行的模板生成链路。',
    metrics: ['8 min prototype setup', '5 theme presets', 'Vue + Go output'],
  },
  {
    id: 'design-system',
    title: 'Operational Design System',
    summary: '为后台、SaaS 和数据工具沉淀低噪音组件、主题变量和内容规范。',
    role: 'Design engineering, accessibility, component API',
    impact: '让产品团队在多个业务线里复用同一套交互语言。',
    stack: ['Vue', 'CSS Variables', 'A11y', 'Documentation'],
    href: '/projects#design-system',
    year: '2024',
    status: 'Shipped',
    cover: 'Ops UI',
    challenge: '后台产品页面密度高、状态多，团队在不同业务里反复造相似组件。',
    outcome: '用低噪音视觉系统、语义 token 和组件 API 统一了交付质量。',
    metrics: ['32 shared patterns', 'AA contrast baseline', '3 product lines'],
  },
  {
    id: 'writing-lab',
    title: 'Technical Writing Lab',
    summary: '围绕前端工程、AI 协作和产品判断的长期写作系统。',
    role: 'Writing, research, publication workflow',
    impact: '把零散经验沉淀成可搜索、可复用、可分享的知识资产。',
    stack: ['Markdown', 'Content Model', 'Automation'],
    href: '/projects#writing-lab',
    year: '2025',
    status: 'Ongoing',
    cover: 'Notes Lab',
    challenge: '技术写作常常散在多个工具里，项目复盘和方法论难以复用。',
    outcome: '建立了选题、素材、草稿、发布和回访的轻量内容系统。',
    metrics: ['24 notes indexed', '6 long essays', 'weekly review loop'],
  },
]

export const writings: Writing[] = [
  {
    id: 'complexity-budget',
    title: '给前端项目设一个复杂度预算',
    description: '组件数量、状态边界、依赖选择和动效成本，都应该在开工前被看见。',
    meta: 'Essay / 9 min read',
    href: '#contact',
  },
  {
    id: 'ai-workflow',
    title: 'AI 协作不是把判断外包出去',
    description: '好的 AI 工作流应该让人更清醒，而不是让系统变成一团自动化噪音。',
    meta: 'Note / 6 min read',
    href: '#contact',
  },
  {
    id: 'vue-template',
    title: '从真实项目抽取 Vue 模板的变量边界',
    description: '先做可运行项目，再抽变量、清理默认值、验证模板语法冲突。',
    meta: 'Guide / 11 min read',
    href: '#contact',
  },
]

export const stack = [
  'Vue 3',
  'TypeScript',
  'Vite',
  'Design Systems',
  'Accessibility',
  'Product Strategy',
  'AI Prototyping',
  'Technical Writing',
]

export const timeline: TimelineItem[] = [
  {
    id: '2026',
    year: '2026',
    title: '构建可模板化的产品生成工作流',
    description: '把真实项目、变量模型、主题系统和模板包导入流程串成闭环。',
  },
  {
    id: '2024',
    year: '2024',
    title: '主导多业务线前端体验治理',
    description: '统一复杂表单、数据看板、导航结构和设计 token，让团队交付节奏更稳。',
  },
  {
    id: '2021',
    year: '2021',
    title: '从页面开发转向产品工程',
    description: '开始同时负责信息架构、组件模型、性能预算和可维护性评审。',
  },
]

export const experiences: Experience[] = [
  {
    id: 'independent',
    period: '2025 - Now',
    company: 'Independent Studio',
    title: 'Product Engineer / Design Engineer',
    description: '为早期产品和内部工具搭建从需求、设计、前端架构到可运行原型的交付流程。',
    highlights: ['定义模板变量模型', '搭建 Vue 组件系统', '设计 AI 协作工作流'],
  },
  {
    id: 'platform',
    period: '2022 - 2025',
    company: 'SaaS Platform Team',
    title: 'Senior Frontend Engineer',
    description: '负责复杂工作台、数据看板、权限导航和设计系统治理。',
    highlights: ['统一跨产品导航结构', '推动可访问性基线', '减少重复组件实现'],
  },
  {
    id: 'agency',
    period: '2019 - 2022',
    company: 'Digital Product Agency',
    title: 'Frontend Developer',
    description: '参与品牌官网、活动页、内容平台和轻量应用的设计落地。',
    highlights: ['高保真还原设计稿', '搭建动效原型', '优化移动端性能'],
  },
]

export const education: Education[] = [
  {
    id: 'university',
    school: 'East China University of Science and Technology',
    program: 'Software Engineering',
    period: '2015 - 2019',
  },
]

export const resumeStats = [
  { label: 'Years shipping', value: '7+' },
  { label: 'Reusable patterns', value: '60+' },
  { label: 'Product teams served', value: '12' },
]

export const gallery: GalleryItem[] = [
  { id: 'desk', title: '编辑版式', location: '排版研究', caption: '用标题、留白和色块建立阅读顺序。', image: '/gallery/hero-editorial.svg', tone: 'sage', span: 'wide' },
  { id: 'workshop', title: '交互原型', location: '交互设计', caption: '界面草图和操作反馈的组合实验。', image: '/gallery/gallery-prototype.svg', tone: 'coral', span: 'tall' },
  { id: 'terminal', title: '信号面板', location: '数据展示', caption: '用不同密度的图形表达数据变化。', image: '/gallery/project-signal.svg', tone: 'ink', span: 'standard' },
  { id: 'walk', title: '系统地图', location: '信息架构', caption: '记录模块之间的关系和路径。', image: '/gallery/gallery-map.svg', tone: 'blue', span: 'standard' },
  { id: 'talk', title: '分栏构图', location: '视觉实验', caption: '并排对照图形和内容的比例。', image: '/gallery/hero-split.svg', tone: 'amber', span: 'wide' },
  { id: 'board', title: '项目图谱', location: '产品研究', caption: '把多条工作路径整理进同一张图。', image: '/gallery/project-atlas.svg', tone: 'violet', span: 'standard' },
]

export const templateNotes = [
  '所有个人信息集中在 profileContent.ts，通过 $M 模板变量注入。',
  '首屏、项目、文章、技术栈、时间线和联系区都已具备默认内容。',
  '样式使用 CSS 变量，适合继续扩展主题预设和暗色模式。',
]
