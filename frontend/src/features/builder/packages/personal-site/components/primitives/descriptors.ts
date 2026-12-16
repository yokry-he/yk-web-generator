import { isManagementComponent } from '../../../../core/managementPage'
import type { ComponentDescriptor } from '../../../../core/registry'
import type { EditorComponentDescriptor } from '../../../types'
import rawContracts from '../../../../../../../../backend/internal/builder/personal_site_registry_primitives.json'
import { safeDeepFreezeCatalogValue } from '../../catalog/safeValue'
import { propertyField } from '../inspector'

// 共享契约由组件注册表校验，编辑器补充预览、控件标签和分类。
export const primitiveContracts: readonly ComponentDescriptor[] = safeDeepFreezeCatalogValue(rawContracts) as unknown as readonly ComponentDescriptor[]

const presentation: Record<string, Pick<EditorComponentDescriptor, 'category' | 'preview'>> = {
  'layout.card': { category: 'layout', preview: () => import('./CardLayout.vue').then(m => m.default) },
  'content.image': { category: 'media', preview: () => import('./CardImage.vue').then(m => m.default) },
  'content.heading': { category: 'content', preview: () => import('./CardHeading.vue').then(m => m.default) },
  'content.text': { category: 'content', preview: () => import('./CardText.vue').then(m => m.default) },
  'content.button': { category: 'interaction', preview: () => import('./CardButton.vue').then(m => m.default) },
  'business.table': { category: 'content', preview: () => import('./ProductTablePreview.vue').then(m => m.default) },
  'business.edit-form': { category: 'interaction', preview: () => import('./ProductFormPreview.vue').then(m => m.default) },
  'project.instance': { category: 'content', preview: () => import('./MissingInstance.vue').then(m => m.default) },
}

const fieldLabels: Record<string, string> = {
  tone: '卡片外观', spacing: '内边距', src: '图片资源', alt: '替代文字', aspectRatio: '图片比例', fit: '图片适配',
  level: '标题级别', label: '按钮文字', href: '链接地址',
}
const optionLabels: Record<string, string> = {
  surface: '底色', outline: '描边', accent: '强调色', compact: '紧凑', regular: '标准', spacious: '宽松',
  natural: '原图比例', cover: '裁切填充', contain: '完整显示',
}

export function primitiveEditorDescriptor(descriptor: ComponentDescriptor): EditorComponentDescriptor | undefined {
  const view = presentation[descriptor.type]
  if (!view) return undefined
  const inspector = (descriptor.type === 'project.instance' || isManagementComponent(descriptor.type)) ? [] : Object.entries(descriptor.propertySchemas).map(([key, schema]) => {
    const field = propertyField(key, schema, fieldLabels[key] ?? (descriptor.type === 'content.heading' ? '标题文字' : '正文内容'))
    if (field.kind === 'select') {
      field.options = field.options.map(option => ({ ...option, label: optionLabels[option.value] ?? option.value }))
    }
    return field
  })
  return { ...descriptor, ...view, displayName: descriptor.accessibility.label, inspector }
}
