import { blankPage } from '../designer/pages'
import type { DesignDoc, NodeStyle } from '../designer/model'
import { animate, copy, enquiry, link, photo, section, site, title, widget } from './blocks'

export function brand(): DesignDoc {
  const [home, stay, contact] = ['山居', '客舍', '到访'].map(blankPage)
  const pine = '#16372f', paper = '#f6f6ef', gold = '#e6d5ac'
  const serif: NodeStyle = { fontFamily: 'serif', weight: 400 }
  const outline: NodeStyle = { background: paper, color: pine, padding: 8, fontSize: 14 }
  const action: NodeStyle = { background: pine, color: paper, padding: 14, paddingLeft: 24, paddingRight: 24 }
  const nav = section('栖屿 · 全站导航', [
    link('{{brand}}', home, { ...outline, ...serif, padding: 0, fontSize: 21 }),
    section('旅居指南', [
      link('客舍', stay, outline),
      link('到访咨询', contact, { ...outline, background: pine, color: paper, padding: 10 }),
    ], { direction: 'row', gap: 20 }, { gap: 6 }),
  ], {
    background: paper, direction: 'row', justify: 'space-between', align: 'center',
    padding: 14, paddingLeft: 48, paddingRight: 48,
  }, { padding: 10, paddingLeft: 16, paddingRight: 16 })

  home.nodes = [
    section('薄暮山居', [
      copy('浙江 · 莫干山     /     海拔 630 米', { fontSize: 14, weight: 500, color: gold }),
      animate(title('栖屿山居', 76, 44, serif), 'rise'),
      copy('十二间客舍，一条穿过竹林的石径。', { fontSize: 18, ...serif }),
      link('探访客舍    →', stay, { ...action, background: paper, color: pine }),
    ], {
      backgroundImage: 'hero', background: '#101d1a', gradientEnd: '#102425', gradientAngle: 90,
      minHeight: 520, padding: 68, justify: 'end', align: 'start', gap: 22,
    }, { minHeight: 412, padding: 24, gap: 18 }),
    section('一昼一夜', [
      animate(photo('cabin', '林间客舍落地窗前的木椅与茶几', 360, 220), 'fade', 60, 'scroll'),
      section('山中一日', [
        copy('01    /    居所', { fontSize: 14 }),
        title('把窗开向竹海', 38, 28, serif),
        copy('清早在窗边煮一壶白茶，午后沿溪散步。入夜后熄去廊灯，留一片安静的星空。', { maxWidth: 420, lineHeight: 2 }),
        link('查看到访路线', contact, action),
      ], { gap: 20, align: 'start', justify: 'center' }),
    ], { background: paper, color: pine, columns: 2, gap: 56, padding: 56 }, { columns: 1, padding: 24, gap: 24 }),
  ]
  stay.nodes = [
    section('客舍图录', [
      title('山间两种住法', 50, 32, serif),
      section('房型对照', [
        section('林间套房', [
          photo('cabin', '被树林环抱的原木起居室', 340, 210),
          title('林间套房', 30, 24, serif),
          copy('68 平方米   /   双人   /   含早 ¥1,680 起'),
          copy('南向露台、独立茶席，适合慢慢度过一个周末。'),
        ], { gap: 14 }),
        section('庭院别舍', [
          photo('museum', '白石庭院中央的独树', 340, 210),
          title('庭院别舍', 30, 24, serif),
          copy('112 平方米   /   四人   /   含早 ¥2,680 起'),
          copy('两间卧室围合一座内院，适合亲友小聚。'),
        ], { gap: 14 }),
      ], { columns: 2, gap: 30 }, { columns: 1 }),
      link('咨询空房与接送    →', contact, action),
    ], { padding: 48, gap: 32, background: paper, color: pine }, { padding: 20, gap: 24 }),
    widget('入住须知', { kind: 'accordion', items: [
      { label: '什么时候入住与退房？', value: '入住日 15:00 后抵达，退房日中午 12:00 前离店。可提前寄存行李。' },
      { label: '早餐如何安排？', value: '每日 07:30 至 10:00，在竹厅供应现煮小米粥、山笋和手工面点。' },
    ] }, { background: pine, color: paper, padding: 32 }),
  ]
  contact.nodes = [
    section('抵达山居', [
      section('路线与接驳', [
        copy('莫干山   /   西麓', { color: gold }),
        title('去山里小住', 46, 32, serif),
        copy('自德清站出发，沿山路约 45 分钟。自驾请停在山脚停车场，余下的路由管家接送。', { maxWidth: 400, lineHeight: 2 }),
        copy('接驳时间    09:00 至 19:00', { color: gold }),
        link('返回客舍图录', stay, outline),
      ], { align: 'start', gap: 24, justify: 'center' }),
      enquiry('到访咨询', '预计日期、房型与同行人数', '提交咨询', '感谢垂询，房态以管家回复为准。'),
    ], { background: pine, color: paper, columns: 2, padding: 56, gap: 40 }, { columns: 1, padding: 20, gap: 28 }),
    photo('hero', '暮色中亮起灯光的山居', 280, 190),
  ]
  return site('栖屿 QIYU', [home, stay, contact], nav, { 松烟: pine, 宣纸: paper, 淡金: gold })
}
