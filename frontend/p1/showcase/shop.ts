import { makeNode } from '../designer/engine'
import { blankPage } from '../designer/pages'
import type { DesignDoc, NodeStyle } from '../designer/model'
import { animate, copy, enquiry, link, photo, section, site, title, widget } from './blocks'

export function shop(): DesignDoc {
  const [product, details, order] = ['单品展示', '尺寸与养护', '订购咨询'].map(blankPage)
  const clay = '#a73418', olive = '#333b21', milk = '#fffaf2', blush = '#ffe0cb'
  const button: NodeStyle = { background: clay, color: milk, radius: 40, padding: 14, paddingLeft: 24, paddingRight: 24 }
  const navLink: NodeStyle = { background: milk, color: olive, padding: 8, fontSize: 14 }
  const nav = section('店铺导航', [
    link('{{brand}}', product, { ...navLink, weight: 700, fontSize: 22, color: clay }),
    section('商品服务', [
      link('尺寸养护', details, navLink), link('订购咨询', order, navLink),
    ], { direction: 'row', gap: 12 }, { gap: 0 }),
  ], {
    background: milk, direction: 'row', justify: 'space-between', align: 'center', padding: 18,
  }, { padding: 8 })

  const bag = section('本页选购清单', [
    copy('选购清单    /    1 件', { weight: 700 }),
    copy('团子休闲椅 · 苔绿    × 1     /     ¥2,680'),
    link('咨询这件商品', order, button),
  ], { padding: 20, gap: 12, background: blush, color: olive, radius: 8 })
  bag.hidden = true
  const add = makeNode('button')
  add.text = '加入选购清单'
  add.style = { ...button, minHeight: 48, hover: 'lift' }
  add.steps = [{ action: 'show', target: bag.id }, { action: 'scroll', target: bag.id }]
  const remove = makeNode('button')
  remove.text = '移除商品'
  remove.style = { background: blush, color: clay, textDecoration: 'underline', minHeight: 44 }
  remove.steps = [{ action: 'hide', target: bag.id }, { action: 'notice', target: '已清空本页选购清单' }]
  bag.children.push(remove)

  const chair = photo('form', '阳光下的苔绿色圈绒休闲椅，弧形靠背与短圆椅腿', 480, 188)
  chair.tablet = { minHeight: 384 }
  chair.style.maxWidth = 1120
  chair.style.self = 'center'
  product.nodes = [
    section('商品主图', [chair], { background: milk }),
    section('单品与价格', [
      section('商品介绍', [
        copy('柔软系列    /    01     ·     苔绿', { color: clay, weight: 600 }),
        title('团子休闲椅', 48, 32),
        copy('一整圈蓬松的靠背，从肩膀接到手肘。'),
      ], { gap: 10 }),
      section('选购操作', [
        title('¥2,680', 34, 28, { weight: 500 }),
        copy('含送装服务   ·   预计 14 天发货', { fontSize: 14 }),
        section('商品操作', [add, link('查看规格', details, navLink)], { direction: 'row', wrap: true, gap: 8 }),
        bag,
      ], { gap: 12, align: 'start' }),
    ], { columns: 2, padding: 44, gap: 28, background: milk, color: olive }, { columns: 1, padding: 20, gap: 18 }),
    widget('选材笔记', { kind: 'tabs', items: [
      { label: '面料', value: '细密的苔绿圈绒，在不同光线下呈现橄榄色和嫩芽色。' },
      { label: '坐感', value: '高回弹海绵托住腰背，前沿圆角让双腿自然垂落。' },
      { label: '结构', value: '实木内框搭配隐藏式防滑脚垫，适合木地板与短绒地毯。' },
    ] }, { padding: 26, background: olive, color: milk }),
  ]
  details.nodes = [
    section('商品档案', [
      title('留出一把椅子的位置', 40, 26),
      section('规格和养护', [
        widget('团子休闲椅 · 苔绿', { kind: 'table', items: [
          { label: '外径', value: '宽 86 × 深 78 × 高 72 厘米' },
          { label: '座面', value: '座高 41 厘米，座深 54 厘米' },
          { label: '净重', value: '21 千克' },
          { label: '包装', value: '90 × 82 × 76 厘米' },
        ] }),
        widget('到家之后', { kind: 'accordion', items: [
          { label: '圈绒如何打理？', value: '每周用软毛刷顺着绒面清洁。局部污渍用微湿白布轻压，避免刷洗。' },
          { label: '进门需要多宽？', value: '建议门洞净宽 85 厘米以上，订购前请同时测量过道与电梯。' },
          { label: '可以先看色样吗？', value: '可以。在订购咨询中注明需要苔绿布样，顾问会与你确认寄送方式。' },
        ] }),
      ], { columns: 2, gap: 36 }, { columns: 1 }),
      link('咨询送装    →', order, button),
    ], { padding: 42, gap: 28, background: milk, color: olive }, { padding: 20 }),
    animate(photo('cabin', '搭配灵感：落地窗边的阅读角', 310, 188), 'fade', 0, 'scroll'),
  ]
  order.nodes = [
    section('单品咨询', [
      section('咨询商品', [
        photo('form', '团子休闲椅苔绿款', 216, 156),
        title('团子休闲椅', 32, 26),
        copy('苔绿    /    ¥2,680    /    含送装'),
        copy('这是订购意向咨询，不会扣款或锁定库存。'),
        link('返回商品', product, button),
      ], { gap: 16, align: 'start' }),
      enquiry('订购咨询', '数量、送达城市或布样需求', '提交订购意向', '已收到咨询，交付日期以顾问确认为准。'),
    ], { columns: 2, background: blush, color: olive, padding: 40, gap: 32 }, { columns: 1, padding: 18 }),
  ]
  return site('柔造', [product, details, order], nav, { 陶橘: clay, 橄榄: olive, 奶白: milk, 杏粉: blush })
}
