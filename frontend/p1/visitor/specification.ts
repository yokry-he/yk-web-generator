import { validateDesign } from '../designer/engine'
import { mediaReferences } from '../designer/media'
import type { DesignDoc, DesignNode, FormConfig } from '../designer/model'

export function specification(design: DesignDoc) {
  validateDesign(design)
  if (design.schemaVersion !== 2) throw new Error('请为旧版预约区释放一个图层并重新保存')
  if (!design.pages[0]?.nodes.length) throw new Error('首页为空，请先在设计器中添加内容')
  const refs = mediaReferences(design)
  const media = design.media?.filter((item) => refs.has(item.id))
  const builtins = [...refs.keys()].filter((id) => !id.startsWith('upload-')).sort()
  if (builtins.length + (media?.length ?? 0) !== refs.size) throw new Error('存在缺失的图片，请替换后再交付')
  const forms: (Pick<FormConfig, 'fields' | 'records'> & { id: string; title: string })[] = []
  let bookings = 0
  function collect(n: DesignNode) {
    if (n.kind === 'booking') bookings++
    if (n.form) {
      if (
        [n.id, ...n.form.fields.map((field) => field.id)].some((id) => id.length > 256 || /\p{Cc}/u.test(id)) ||
        n.form.fields.some((f) => /\p{Cc}/u.test(f.label))
      )
        throw new Error('请检查表单标识和字段名称，移除换行等控制字符')
      forms.push({
        id: n.id,
        title:
          (n.name || n.text)
            .replace(/\p{Cc}/gu, ' ')
            .trim()
            .slice(0, 240) || '访客表单',
        fields: n.form.fields,
        ...(n.form.records && { records: n.form.records }),
      })
    }
    n.children.forEach(collect)
  }
  design.pages.forEach((p) => p.nodes.forEach(collect))
  return { builtins, media, forms, bookings, services: { booking: bookings > 0, forms: forms.length > 0 } }
}
