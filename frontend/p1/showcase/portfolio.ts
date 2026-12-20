import { blankPage } from '../designer/pages'
import type { DesignDoc, NodeStyle } from '../designer/model'
import { animate, copy, enquiry, link, photo, section, site, title, widget } from './blocks'

export function portfolio(): DesignDoc {
  const [index, work, about] = ['作品索引', '光的边界', '关于与合作'].map(blankPage)
  const ink = '#131414', lime = '#c1fa42', white = '#fafafa'
  const mono: NodeStyle = { fontFamily: 'mono', fontSize: 14 }
  const label: NodeStyle = { background: ink, color: lime, padding: 8, ...mono }
  const button: NodeStyle = { background: lime, color: ink, padding: 14, hover: 'lift' }
  const nav = section('摄影师名片', [
    link('{{brand}}', index, { ...label, weight: 700, fontSize: 18 }),
    section('作品与委托', [
      link('专题 01', work, label), link('合作邀约', about, { ...label, color: white }),
    ], { direction: 'row', gap: 16 }, { gap: 4 }),
  ], { direction: 'row', justify: 'space-between', padding: 12, background: ink }, { padding: 8 })

  const hero = animate(photo('museum', '光穿过几何墙面，投在庭院的树下', 432, 236), 'zoom', 120)
  hero.style.grayscale = 100
  hero.style.contrast = 115
  const credit = animate(copy('建筑摄影师    /    杭州    +    上海', mono), 'fade', 200)
  const still = animate(photo('cabin', '透过檐下的木构看向树林', 262, 212), 'slide', 100, 'scroll')
  index.nodes = [
    section('个人签名', [
      section('姓名与专业', [
        animate(title('沈青\nSHEN Q.', 94, 56, { lineHeight: 1.08 }), 'rise'),
        credit,
        animate(link('进入专题    ↗', work, { ...button, background: ink, color: lime }), 'rise', 280),
      ], { justify: 'space-between', align: 'start', gap: 28, padding: 40 }, { padding: 24, gap: 20 }),
      hero,
    ], { columns: 2, color: ink, background: lime }, { columns: 1 }),
    section('作品索引', [
      section('年度选集', [
        title('拍摄选集', 32, 24), copy('2024   /   2026', { ...mono, color: lime }),
      ], { direction: 'row', align: 'center', justify: 'space-between' }),
      section('两组委托', [
        section('建筑', [
          animate(photo('hero', '蓝调时刻的林中别墅', 262, 212), 'rise', 0, 'scroll'),
          copy('01   /   光的边界     ·     建筑', mono),
          link('查看系列', work, label),
        ], { gap: 12 }),
        section('室内', [
          still, copy('02   /   木构日记     ·     室内', mono), link('委托同类拍摄', about, label),
        ], { gap: 12 }),
      ], { columns: 2, gap: 24 }, { columns: 1 }),
    ], { padding: 36, gap: 24, background: ink, color: white }, { padding: 20 }),
  ]
  work.nodes = [
    section('光的边界 · 摄影集', [
      animate(title('01 / 光的边界', 56, 32, { color: lime }), 'slide'),
      copy('同一束光从清晨移向傍晚。建筑不动，墙面和地板却有了时间刻度。', { maxWidth: 580 }),
      animate(widget('三次曝光', { kind: 'carousel', items: [
        { label: '08:40    晨庭', value: '石墙切出第一条斜线。', asset: 'museum' },
        { label: '15:10    林窗', value: '枝叶的影子落到起居室。', asset: 'cabin' },
        { label: '18:25    暮色', value: '窗内的灯光成为新的地平线。', asset: 'hero' },
      ] }), 'fade', 150),
      link('联系摄影师    ↗', about, button),
    ], { background: ink, color: white, padding: 48, gap: 24 }, { padding: 18 }),
  ]
  about.nodes = [
    section('工作方式与合作', [
      section('关于沈青', [
        animate(title('一起拍点什么？', 54, 36), 'rise'),
        copy('我是沈青。过去六年，我为建筑事务所、设计品牌和独立杂志拍摄建筑与室内空间。'),
        widget('合作方式', { kind: 'tabs', items: [
          { label: '拍摄', value: '实地勘景，确定光线与机位，按建筑朝向安排全天拍摄。' },
          { label: '交付', value: '拍摄后 7 个工作日内提供精修图和印刷用文件。' },
          { label: '授权', value: '按出版、展陈或商业传播范围分别约定。' },
        ] }),
      ], { gap: 24, justify: 'center' }),
      enquiry('新项目', '拍摄地点、档期及用途', '发送邀约', '谢谢你的邀请，期待一起工作。'),
    ], { columns: 2, background: lime, color: ink, padding: 48, gap: 40 }, { columns: 1, padding: 20, gap: 24 }),
  ]
  return site('沈青 / SQ', [index, work, about], nav, { 墨黑: ink, 荧光绿: lime, 底片白: white })
}
