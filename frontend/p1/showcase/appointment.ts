import { makeNode } from '../designer/engine'
import { makeInstance } from '../designer/instances'
import type { DesignDoc, DesignNode, DesignPage, NodeStyle, StyleToken, WidgetConfig } from '../designer/model'
import { blankPage } from '../designer/pages'

export function appointment(): DesignDoc {
  const home = blankPage('手冲体验')
  const visit = blankPage('到店指南')
  const reserve = blankPage('时段预约')

  const pine = '#215440'
  const cream = '#FFFBF1'
  const honey = '#FFDA77'
  const mint = '#E4F2E7'
  const ink = '#332A22'
  const caramel = '#91431D'
  const styleTokens: StyleToken[] = [
    { id: 'pine', name: '松针绿', kind: 'color', value: pine },
    { id: 'cream', name: '奶油白', kind: 'color', value: cream },
    { id: 'honey', name: '蜂蜜黄', kind: 'color', value: honey },
    { id: 'mint', name: '薄荷青', kind: 'color', value: mint },
    { id: 'ink', name: '浓缩咖啡', kind: 'color', value: ink },
    { id: 'caramel', name: '焦糖棕', kind: 'color', value: caramel },
    { id: 'panel', name: '内容圆角', kind: 'radius', value: 24 },
  ]

  // 保留本地初始值，解除令牌绑定后仍有可用的配色和圆角。
  function layer(kind: Exclude<DesignNode['kind'], 'instance'>, text: string, style: NodeStyle): DesignNode {
    const node = makeNode(kind)
    node.text = text
    node.style = style
    for (const field of ['background', 'color', 'radius'] as const) {
      const token = styleTokens.find((item) => item.value === style[field])
      if (token) (node.tokenRefs ??= []).push({ field, tokenId: token.id })
    }
    return node
  }

  function section(name: string, style: NodeStyle, children: DesignNode[]) {
    const node = layer('section', name, style)
    node.name = name
    node.children = children
    return node
  }

  function copy(text: string, style: NodeStyle = {}) {
    return layer('text', text, { color: ink, fontSize: 16, lineHeight: 1.75, ...style })
  }

  function label(text: string) {
    return copy(text, { color: caramel, fontSize: 13, weight: 700 })
  }

  function title(text: string) {
    const node = layer('heading', text, {
      fontFamily: 'serif', fontSize: 56, lineHeight: 1.2, weight: 700, color: pine,
    })
    node.tablet = { fontSize: 40 }
    node.mobile = { fontSize: 34 }
    return node
  }

  function link(text: string, page: DesignPage, primary = false) {
    const highlight = page === reserve && !primary
    const node = layer('button', text, {
      background: primary ? pine : highlight ? honey : cream, color: primary ? cream : pine,
      hoverBackground: primary ? '#153D2E' : highlight ? '#FFCA45' : mint, hover: 'lift',
      radius: 40, fontSize: primary ? 16 : 15, weight: 600,
      minHeight: primary ? 52 : 44, padding: primary ? 14 : 10,
      paddingLeft: primary ? 28 : 16, paddingRight: primary ? 28 : 16,
    })
    node.href = '#' + page.id
    node.mobile = primary ? { width: 100 } : { fontSize: 14, paddingLeft: 8, paddingRight: 8 }
    return node
  }

  function widget(text: string, config: WidgetConfig, background: string) {
    const node = layer('widget', text, {
      color: pine, background, padding: 30, radius: 24, fontSize: 23, fontFamily: 'serif', gap: 18,
    })
    node.widget = config
    node.tablet = { padding: 22 }
    node.mobile = { padding: 18, fontSize: 20, gap: 12 }
    return node
  }

  function pair(name: string, left: DesignNode, right: DesignNode) {
    const node = section(name, { columns: 2, gap: 32, align: 'stretch' }, [left, right])
    node.tablet = { gap: 20 }
    node.mobile = { columns: 1, gap: 18 }
    return node
  }

  const brand = layer('heading', '{{brand}}', {
    fontFamily: 'serif', fontSize: 25, weight: 700, color: pine,
  })
  brand.mobile = { fontSize: 19 }
  brand.name = '白露字标'
  brand.reusable = true

  function compose(page: DesignPage, content: DesignNode[]) {
    const destinations = [home, visit, reserve].filter((item) => item !== page)
    const nav = section(
      '页面导航',
      { direction: 'row', gap: 4, align: 'center' },
      destinations.map((item) => link(item.name, item)),
    )
    const header = section('店名与导航', {
      direction: 'row', align: 'center', justify: 'space-between', wrap: true, gap: 8,
    }, [page === home ? brand : makeInstance(brand), nav])
    const frame = section(page.name, { width: 100, maxWidth: 1120, gap: 36 }, [header, ...content])
    frame.tablet = { gap: 26 }
    frame.mobile = { gap: 20 }
    const paper = section('奶油色页面', {
      background: cream, align: 'center', padding: 48, paddingTop: 24, paddingBottom: 60,
    }, [frame])
    paper.tablet = { padding: 28, paddingTop: 18, paddingBottom: 40 }
    paper.mobile = { padding: 16, paddingTop: 12, paddingBottom: 32 }
    page.nodes = [paper]
  }

  const photo = layer('image', '午后阳光落在木桌和一杯叶形拉花咖啡上', {
    width: 100, minHeight: 420, radius: 24, radiusTopRight: 150,
  })
  photo.asset = 'cafe'
  photo.tablet = { minHeight: 350, radiusTopRight: 100 }
  photo.mobile = { minHeight: 192, radiusTopRight: 80 }

  const terms = copy('{{duration}}  ·  {{price}}  ·  到店付款', {
    fontSize: 15, weight: 600, color: pine,
  })
  terms.name = '体验时长与费用'
  terms.reusable = true
  const intro = section('手冲邀请', { justify: 'center', gap: 20, padding: 20 }, [
    label('小河直街  /  手冲体验'),
    title('亲手冲一杯'),
    copy('坐到吧台里侧，闻一闻刚磨好的豆子。咖啡师陪你从第一次注水，慢慢冲到最后一滴。', { maxWidth: 400 }),
    terms,
    link('预约明日时段  →', reserve, true),
  ])
  intro.tablet = { padding: 6, gap: 16 }
  intro.mobile = { padding: 4, gap: 12 }

  const flavors = widget('你喜欢哪一种香气？', {
    kind: 'tabs',
    items: [
      { label: '花香', value: '耶加雪菲 · 水洗。热的时候像茉莉花茶，放凉一点，能尝到柠檬糖的清甜。' },
      { label: '果甜', value: '云南保山 · 日晒。磨开时有熟莓果的香气，喝到最后，杯底还留着一丝蜜甜。' },
      { label: '坚果', value: '巴西喜拉多 · 半日晒。像刚出炉的烤榛子，尾韵带着牛奶巧克力的柔和甜味。' },
    ],
  }, mint)
  const lesson = section('吧台体验流程', { gap: 12, justify: 'center', padding: 16 }, [
    label('一杯咖啡的 {{duration}}'),
    copy('01　闻香选豆，试着调一次研磨度。'),
    copy('02　跟着咖啡师绕圈注水，观察粉层。'),
    copy('03　趁热尝一口，把喜欢的配方带回家。'),
  ])
  lesson.mobile = { padding: 4, gap: 8 }

  const store = section('门店信息', { background: honey, radius: 24, padding: 30, gap: 8 }, [
    layer('heading', '{{brand}} · 小河店', { color: pine, fontFamily: 'serif', fontSize: 23 }),
    copy('{{address}}'),
    copy('每日营业　{{hours}}', { fontSize: 15, weight: 600 }),
  ])
  store.mobile = { padding: 20 }
  store.reusable = true
  const directions = link('看看怎么走  →', visit)
  directions.style.self = 'start'
  compose(home, [
    pair('窗边与吧台', photo, intro),
    pair('体验内容', flavors, lesson),
    section('来店路线', { gap: 8 }, [store, directions]),
  ])

  const routes = widget('怎么到店？', {
    kind: 'tabs',
    items: [
      { label: '步行', value: '从小河直街南口沿河向北走，过第一座石桥后往左看。门前有一张黄色长凳。' },
      { label: '骑行', value: '请在街区南口的自行车停放区锁好车，再沿河步行约 5 分钟到店。' },
      { label: '打车', value: '目的地选小河直街南入口。老街内是步行区，下车后沿河走到第一座石桥。' },
    ],
  }, mint)
  const arrival = section('到店须知', { gap: 16, justify: 'center' }, [
    label('到店前留出 10 分钟'),
    copy('进门后直接到吧台报预约姓名。围裙、手冲壶和咖啡豆都已备好，空手来就行。'),
    makeInstance(terms),
    link('选个时间来手冲  →', reserve, true),
  ])
  compose(visit, [
    title('沿着河，来喝咖啡'),
    makeInstance(store),
    pair('交通与签到', routes, arrival),
  ])

  // 到店地址直接展示在预约页，避免访客为了确认地点切页丢失试填内容。
  const summary = section('预约摘要', { justify: 'center', gap: 18 }, [
    label('小河店  /  单人手冲体验'),
    title('明天，吧台见'),
    makeInstance(terms),
    copy('{{address}}', { fontSize: 15 }),
  ])
  summary.mobile = { gap: 8 }
  const booking = makeNode('booking')
  booking.name = '明日手冲时段与姓名'
  const slots = pair('手冲预约', summary, booking)
  slots.tablet = { columns: 1, gap: 20 }
  const faq = widget('预约小问答', {
    kind: 'accordion',
    items: [
      { label: '第一次手冲，能跟上吗？', value: '当然。咖啡师会先示范握壶和注水，再陪你冲完自己的第一杯。' },
      { label: '可以带朋友一起吗？', value: '每次预约只保留一位的器具和座位。朋友也想动手的话，请各自预约同一时段。' },
      { label: '想换时间怎么办？', value: '在预约成功提示里取消原来的预约，再选择有空位的时段，重新填写姓名并提交。' },
    ],
  }, mint)
  compose(reserve, [slots, faq])

  return {
    schemaVersion: 2,
    pages: [home, visit, reserve],
    variables: [
      { key: 'brand', value: '白露咖啡' },
      { key: 'duration', value: '45 分钟' },
      { key: 'price', value: '¥98 / 人' },
      { key: 'address', value: '杭州市拱墅区小河直街 26 号' },
      { key: 'hours', value: '09:00 – 18:00' },
    ],
    styleTokens,
  }
}
