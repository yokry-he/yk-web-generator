import type { IdentityPresetDescriptor } from './types'
import { safeDeepCloneCatalogValue, safeDeepFreezeCatalogValue } from './safeValue'

const PERSONAL_PRESET_CATALOG = safeDeepFreezeCatalogValue([
  {
    id: 'technical-leader',
    name: '技术负责人',
    content: {
      profile: {
        role: '技术负责人',
        headline: '把复杂系统变成可持续的产品能力',
        summary: '专注系统架构、工程效能、团队领导与技术写作。',
      },
      emphasis: ['system-impact', 'leadership', 'architecture', 'writing'],
      homeOrder: ['profile', 'impact', 'projects', 'experience', 'notes', 'contact'],
    },
  },
  {
    id: 'indie-maker',
    name: '独立开发者',
    content: {
      profile: {
        role: '独立开发者',
        headline: '从真实问题出发，持续交付有价值的产品',
        summary: '展示产品作品、增长证据、构建日志与客户价值。',
      },
      emphasis: ['products', 'growth', 'build-logs', 'customer-value'],
      homeOrder: ['profile', 'products', 'metrics', 'build-log', 'notes', 'contact'],
    },
  },
  {
    id: 'design-engineer',
    name: '设计工程师',
    content: {
      profile: {
        role: '设计工程师',
        headline: '在设计精度与工程质量之间建立同一种语言',
        summary: '聚焦设计系统、交互原型、视觉工艺与创作过程。',
      },
      emphasis: ['design-systems', 'prototypes', 'interaction', 'visual-craft'],
      homeOrder: ['profile', 'selected-work', 'experiments', 'process', 'gallery', 'contact'],
    },
  },
] as const satisfies readonly IdentityPresetDescriptor[])

export const PERSONAL_PRESETS: typeof PERSONAL_PRESET_CATALOG = PERSONAL_PRESET_CATALOG

export function clonePersonalPresetContent(
  presetId: IdentityPresetDescriptor['id'],
): IdentityPresetDescriptor['content'] {
  const preset = PERSONAL_PRESET_CATALOG.find((entry) => entry.id === presetId)
  if (preset === undefined) throw new Error(`Unknown personal-site preset ${presetId}`)
  return safeDeepCloneCatalogValue(preset.content)
}
