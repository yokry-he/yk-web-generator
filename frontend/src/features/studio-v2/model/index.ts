export { isPortfolio, isSafeLink } from './validation'
export { useHistory } from './history'

export type Theme = 'forest' | 'ink' | 'clay' | 'blue'

export type Portfolio = {
  schema: 1
  title: string
  theme: Theme
  blocks: Block[]
}

export type Work = {
  id: string
  title: string
  caption: string
  image: string
}

export type Block = {
  id: string
  kind: 'hero' | 'about' | 'works' | 'contact'
  title: string
  body: string
  image: string
  link: string
  items: Work[]
  align: 'left' | 'center'
}

const blockTitles = {
  hero: '首屏标题',
  about: '关于我们',
  works: '精选作品',
  contact: '联系我们',
}

function createId(prefix: string): string {
  // 字母前缀便于直接用作锚点；非 HTTPS 的本机预览也可用 getRandomValues。
  return `${prefix}-${crypto.getRandomValues(new Uint32Array(4)).join('-')}`
}

export function createWork(): Work {
  return { id: createId('work'), title: '新作品', caption: '', image: '' }
}

export function createBlock(kind: Block['kind']): Block {
  return {
    id: createId(kind),
    kind,
    title: blockTitles[kind],
    body: '',
    image: '',
    link: '',
    items: [],
    align: 'left',
  }
}

export function createPortfolio(): Portfolio {
  return {
    schema: 1,
    title: '山野工作室',
    theme: 'forest',
    blocks: [
      {
        ...createBlock('hero'),
        title: '山野建筑事务所',
        body: '自然与建筑之间，留一点呼吸。',
        image: 'hero',
      },
      {
        ...createBlock('works'),
        items: [
          { ...createWork(), title: '林间居所', caption: '浙江 · 安吉，2024', image: 'cabin' },
          { ...createWork(), title: '白石美术馆', caption: '福建 · 泉州，2025', image: 'museum' },
        ],
      },
      {
        ...createBlock('about'),
        body: '山野建筑事务所扎根杭州，专注于小型住宅与公共文化空间。我们从踏勘开始，沿着山势、水脉和日照寻找建筑的落点，与当地匠人一起，让木、石与光在日常生活里慢慢留下时间的痕迹。',
      },
      { ...createBlock('contact'), link: 'mailto:hello@example.com' },
    ],
  }
}
