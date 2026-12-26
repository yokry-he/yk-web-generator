import { makeProject, type Cover } from '../studio'
import { validateDesign } from '../designer/engine'
import type { DesignDoc } from '../designer/model'
import { brand } from './brand'
import { portfolio } from './portfolio'
import { dashboard } from './dashboard'
import { shop } from './shop'
import { appointment } from './appointment'
import { admin } from './admin'
import { blog } from './blog'

interface Showcase {
  label: string
  name: string
  cover: Cover
  pattern: number
  goal: string
  data: string[]
  rules: string
  design: () => DesignDoc
}

// 概览按 cover 推断模板来源，不能借用已有模板的封面键。
export const showcases: Showcase[] = [
  {
    label: '品牌官网', name: '栖屿山居', cover: 'custom', pattern: 2, design: brand,
    goal: '展示山居与客舍，帮助旅客比较房型、规划路线并咨询空房。',
    data: ['房型', '到访咨询'], rules: '提交咨询不锁定房间，房态由管家确认。',
  },
  {
    label: '动效作品集', name: '沈青摄影', cover: 'notes', pattern: 2, design: portfolio,
    goal: '展示建筑摄影系列、介绍工作方式并接收拍摄邀约。',
    data: ['作品', '拍摄邀约'], rules: '支持减少动态效果，委托须注明档期与用途。',
  },
  {
    label: '数据看板', name: '向量云订阅分析', cover: 'custom', pattern: 1, design: dashboard,
    goal: '核对月度订阅收入、套餐构成与续费风险。',
    data: ['订阅', '套餐', '续费记录'], rules: '报表只使用样例数据，情景测算不计入月结。',
  },
  {
    label: '商品展示', name: '柔造家居', cover: 'shop', pattern: 2, design: shop,
    goal: '查看单品、核对尺寸和养护建议，提交订购咨询。',
    data: ['商品', '订购意向'], rules: '选购清单仅在本页生效，咨询不扣款、不锁库存。',
  },
  {
    label: '移动预约', name: '白露咖啡手冲体验', cover: 'custom', pattern: 0, design: appointment,
    goal: '顾客在手机上了解手冲体验、查看路线、选择时段并预约或取消。',
    data: ['体验时段', '预约记录'], rules: '每次预约一位，名额已满时需换时段，取消后释放名额。',
  },
  {
    label: '后台管理', name: '光栈设备管理', cover: 'custom', pattern: 3, design: admin,
    goal: '检索设备台账，提交借用申请、查询审核结果，核对领还流程。',
    data: ['设备台账', '器材借用单'], rules: '台账为盘点快照。提交不锁定库存，管理员审核通过后现场领用。',
  },
  {
    label: '内容博客', name: '折页志', cover: 'notes', pattern: 4, design: blog,
    goal: '从图文目录进入建筑与生活随笔，展开作者手记并连续阅读。',
    data: ['文章', '作者手记'], rules: '文章与配图随静态站点交付，更新内容后需重新导出。',
  },
]

// 不复用资源库缩略图的树，避免重复创建时共享源组件、页面或字段 ID。
export function createShowcase(item: Showcase) {
  const design = item.design()
  validateDesign(design)
  return {
    ...makeProject(item.name, item.pattern, item.cover),
    goal: item.goal, data: [...item.data], rules: item.rules,
    pages: design.pages.map((page) => page.name), design,
  }
}
