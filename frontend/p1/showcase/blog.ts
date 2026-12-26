import type { DesignDoc, NodeStyle } from '../designer/model'
import { blankPage } from '../designer/pages'
import { copy, link, photo, section, site, title, widget } from './blocks'

export function blog(): DesignDoc {
  const [index, court, chair] = ['本期目录', '庭院里的钟', '窗边一米'].map(blankPage)
  const ink = '#222123', red = '#ae2c21', paper = '#fffefb'
  const serif: NodeStyle = { fontFamily: 'serif', weight: 500 }
  const plain: NodeStyle = { color: ink, background: paper, fontSize: 15, padding: 6 }
  const read: NodeStyle = { color: red, background: paper, padding: 0, textDecoration: 'underline' }
  const nav = section('刊头', [
    link('{{brand}}', index, { ...plain, ...serif, color: red, fontSize: 28, weight: 700, padding: 0 }),
    link('本期目录', index, plain),
  ], {
    background: paper, direction: 'row', align: 'center', justify: 'space-between',
    borderBottomWidth: 2, borderBottomColor: ink, padding: 18, paddingLeft: 48, paddingRight: 48,
  }, { padding: 10, paddingLeft: 18, paddingRight: 18 })

  const stories = [
    {
      page: court, asset: 'museum', alt: '浅色院墙围起的庭院与树影',
      meta: '01   /   建筑散记', byline: '何静   ·   6 月 21 日',
      intro: '美术馆里没有挂钟。等一棵树的影子走过地砖，我才知道自己在这里坐了多久。',
      paragraphs: [
        '第一次进这座院子，是为了躲开一场讲座。门里的人还在排队领耳机，门外只剩一条石凳。石凳一半晒得发白，另一半刚好容得下一个人。',
        '我把本子摊在膝上，沿着树影的边缘画了一条线。画到第三片叶子，第一片已经偏了。风停时再落笔，纸上的枝条竟比眼前的多出一层。',
        '散场的人群经过，有人问我几点了。我低头看表，又抬头看石凳。起初坐下的位置已经全在太阳里。我往左挪了两块砖，把阴凉的一端让给她。',
      ],
      draft: '最初的标题是《等人》。重读时才发现，全篇只有树影一直在走。',
      note: '把纸放在同一个位置，每隔十分钟换一支颜色描摹树影。不要移动纸，连同砖缝一起画下。',
    },
    {
      page: chair, asset: 'cabin', alt: '木质起居室里靠窗的座椅与茶几',
      meta: '02   /   日常器物', byline: '唐禾   ·   6 月 08 日',
      intro: '搬了三次椅子，才为一本书找到合适的位置。',
      paragraphs: [
        '房主把椅子摆在落地窗正中。他离开以后，我端着茶坐下。窗外的树很近，近到每翻一页书，我都得抬头看一次枝头。',
        '第二天清晨，我把椅子转过去，背对窗户。书上多了一道肩膀的影子，读到右页要侧身，读到左页又要坐直。茶杯搁在身后，凉透了也没想起喝。',
        '第三次只挪了一米。左手是窗，右手是小桌，椅背轻轻抵住墙。我终于读完一个章节。合上书，茶还温着。',
      ],
      draft: '整理行李时，我在书里找到一张纸条。上面画了三幅平面图，每幅都只有一把椅子和一扇窗。',
      note: '同一扇窗前，分别面向、背向和侧向光源读一页书。记下无需调整坐姿就能看清的那一次。',
    },
  ] as const

  index.nodes = [
    section('六月刊', [
      copy('第 06 期    /    空间与光', { color: red, weight: 600, fontSize: 14 }),
      ...stories.map(({ page, asset, alt, meta, intro, byline }, i) => section(page.name, [
        photo(asset, alt, i ? 290 : 420, 208),
        section('文章提要', [
          copy(meta, { color: red, weight: 600, fontSize: 14 }),
          title(page.name, i ? 36 : 52, 32, serif),
          copy(intro, { ...serif, fontSize: 18, lineHeight: 1.9, maxWidth: 410 }),
          copy(byline, { fontSize: 14 }),
          link('阅读全文：' + page.name, page, read),
        ], { gap: 18, justify: 'center', align: 'start' }, { gap: 10 }),
      ], {
        columns: 2, track1: i ? 2 : 3, track2: 2, gap: 36, paddingTop: 22,
        borderTopColor: ink, borderTopWidth: 1,
      }, { columns: 1, track1: 1, gap: 18, paddingTop: 16 })),
    ], { background: paper, color: ink, padding: 48, gap: 26, maxWidth: 1380, width: 100, self: 'center' },
    { padding: 18, gap: 18 }),
  ]

  stories.forEach(({ page, meta, byline, intro, asset, alt, paragraphs, draft, note }, i) => {
    const next = stories[i ? 0 : 1].page
    page.nodes = [
      section('阅读栏', [
        section(page.name, [
          copy(meta, { color: red, weight: 600, fontSize: 14 }),
          title(page.name, 48, 34, serif),
          copy(byline, { fontSize: 14 }),
          copy(intro, { ...serif, fontSize: 21, color: red, lineHeight: 1.8 }),
          photo(asset, alt, 380, 210),
          ...paragraphs.map((text) => copy(text, { fontFamily: 'serif', fontSize: 18, lineHeight: 2 })),
          widget('作者手记', { kind: 'accordion', items: [
            { label: '写作缘起', value: draft }, { label: '观察练习', value: note },
          ] }, { paddingTop: 18, borderTopWidth: 1, borderTopColor: ink, fontSize: 18 }),
          link('继续阅读：' + next.name, next, read),
        ], { width: 100, maxWidth: 720, gap: 24 }, { gap: 18 }),
      ], { align: 'center', background: paper, color: ink, padding: 56 }, { padding: 18 }),
    ]
  })
  return site('折页志', [index, court, chair], nav, { 墨黑: ink, 朱印: red, 纸白: paper })
}
