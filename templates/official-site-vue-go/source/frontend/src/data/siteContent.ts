import { publicLink, values } from '../settings'
import templateGovernanceImage from '../assets/template-governance.svg'
import themePresetsImage from '../assets/theme-presets.svg'
import variableSafetyImage from '../assets/variable-safety.svg'

export interface NavItem {
  href: string
  label: string
}

export interface Metric {
  value: string
  label: string
}

export interface HeroSlide {
  eyebrow: string
  visualEyebrow: string
  title: string
  body: string
  primaryCta: string
  primaryHref: string
  secondaryCta: string
  secondaryHref: string
  stat: string
  visualTitle: string
  visualBody: string
  metrics: Metric[]
  tone: 'blue' | 'green' | 'rose'
}

export interface ImageCard {
  title: string
  body: string
  image: string
  alt: string
}

export interface WorkflowStep {
  label: string
  description: string
  visual: 'template' | 'tokens' | 'audit' | 'export'
}

export interface IconLabel {
  label: string
  icon: string
}

export interface FaqItem {
  question: string
  answer: string
}

export interface FooterStat {
  value: string
  label: string
  icon: string
}

export const pageNavItems: NavItem[] = [
  { href: '/', label: '官网首页' },
  { href: '/solutions', label: '解决方案' },
  { href: '/cases', label: '项目案例' },
  { href: '/docs', label: '文档' },
]

export const sectionNavItems: NavItem[] = [
  { href: '#capabilities', label: '能力' },
  { href: '#workflow', label: '流程' },
  { href: '#templates', label: '模板' },
  { href: '#proof', label: '案例' },
]

export const heroSlides: HeroSlide[] = [
  {
    eyebrow: '模板优先 · 生成可落地项目',
    visualEyebrow: 'Blueprint',
    title: values['brand.headline'],
    body: values['brand.tagline'],
    primaryCta: values['brand.primaryCta'],
    primaryHref: publicLink(values['brand.primaryHref'], '#workflow'),
    secondaryCta: values['brand.secondaryCta'],
    secondaryHref: '#templates',
    stat: 'Vue + Go',
    visualTitle: '模板蓝图',
    visualBody: '从官网类型进入，选择 Vue + Go 模板包并立即看到路由、变量和文件计划。',
    metrics: [
      { value: '5+', label: '项目类型' },
      { value: 'ZIP', label: '源码交付' },
      { value: 'AA', label: '可访问性目标' },
    ],
    tone: 'blue',
  },
  {
    eyebrow: '主题系统 · 生成即应用',
    visualEyebrow: 'Theme',
    title: '选择主题后直接生成品牌化项目',
    body: '内置浅色单色主题，并为后续自定义主题、主题预览和模板主题约束预留清晰扩展点。',
    primaryCta: '配置主题方案',
    primaryHref: '#templates',
    secondaryCta: '了解预设能力',
    secondaryHref: '#templates',
    stat: '5 themes',
    visualTitle: '主题装配',
    visualBody: '选择主题 token 后，生成项目自动应用品牌色、控件状态和页面节奏。',
    metrics: [
      { value: 'Token', label: '主题变量' },
      { value: 'Live', label: '即时预览' },
      { value: 'Multi', label: '多主题输出' },
    ],
    tone: 'green',
  },
  {
    eyebrow: '质量门禁 · 面向商用版本',
    visualEyebrow: 'Quality',
    title: '生成前完成变量、文件和体验校验',
    body: '围绕模板变量覆盖率、生成文件清单、可访问性目标和输出路径约束建立默认质量基线。',
    primaryCta: '查看质量基线',
    primaryHref: '#proof',
    secondaryCta: '进入案例',
    secondaryHref: '#proof',
    stat: 'AA ready',
    visualTitle: '质量门禁',
    visualBody: '生成前检查变量覆盖率、模板状态、文件清单和可访问性约束。',
    metrics: [
      { value: 'Audit', label: '变量审计' },
      { value: 'Trace', label: '文件追踪' },
      { value: 'Safe', label: '路径约束' },
    ],
    tone: 'rose',
  },
]

export const capabilities: ImageCard[] = [
  {
    title: '模板资产治理',
    body: '模板包带版本、负责人、变量、预设、主题和质量检查，适合团队长期维护。',
    image: templateGovernanceImage,
    alt: '模板资产治理可视化面板',
  },
  {
    title: '变量安全替换',
    body: '统一使用 $M 宏（namespace.key 形式），避开 Vue、React 和 JavaScript 原生语法冲突。',
    image: variableSafetyImage,
    alt: '变量安全替换扫描面板',
  },
  {
    title: '主题与预设组合',
    body: '项目生成前即可选择主题、语言切换、响应式导航和数据展示等预设能力。',
    image: themePresetsImage,
    alt: '主题和预设组合面板',
  },
]

export const steps: WorkflowStep[] = [
  {
    label: '选择项目类型和模板包',
    description: '从官网、后台、工具站等类型中选择起点，关联对应模板压缩包。',
    visual: 'template',
  },
  {
    label: '配置品牌变量、主题和预设',
    description: '填写模板变量，选择主题、语言切换、导航和展示预设。',
    visual: 'tokens',
  },
  {
    label: '预览蓝图并执行质量检查',
    description: '生成前预览页面蓝图，并检查变量覆盖率、文件清单和可访问性。',
    visual: 'audit',
  },
  {
    label: '下载压缩包或写入本地目录',
    description: '通过安装包下载，或直接写入指定项目目录，生成可运行源码。',
    visual: 'export',
  },
]

export const templateTypes: IconLabel[] = [
  { label: '官网', icon: '⌂' },
  { label: '个人主页', icon: '◐' },
  { label: '后台管理系统', icon: '▦' },
  { label: '工具网站', icon: '⚙' },
  { label: '趣味网站', icon: '✦' },
]

export const proofPoints: IconLabel[] = [
  { label: '模板变量覆盖率可审计', icon: '✦' },
  { label: '生成文件清单可追踪', icon: '⇄' },
  { label: '输出路径默认限制在工作区', icon: '⌖' },
  { label: '浅色主题 token 可复用', icon: '◈' },
]

export const faqs: FaqItem[] = [
  {
    question: '这个官网项目后续如何抽成模板？',
    answer: '先稳定页面结构和代码质量，再把品牌文案、CTA、联系方式、主题 token 等替换为模板变量。',
  },
  {
    question: '为什么先做真实项目？',
    answer: '真实项目更容易暴露响应式、可访问性、内容层级和构建问题，抽成模板后质量更可靠。',
  },
]

export const footerStats: FooterStat[] = [
  { value: '$M 宏', label: '模板变量协议', icon: '⌬' },
  { value: 'ZIP', label: '模板包导入', icon: '⇩' },
  { value: 'Local', label: '本地目录生成', icon: '⌘' },
]

export const footerTags = ['主题维护', '变量扫描', '模板版本', '预设预览', '质量报告']
