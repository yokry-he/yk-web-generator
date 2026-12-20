import { makeNode } from './engine'
import type { DesignNode, WidgetConfig, WidgetKind } from './model'

export const widgetLabels: Record<WidgetKind, string> = {
  tabs: '选项卡',
  accordion: '折叠问答',
  carousel: '图片轮播',
  table: '表格',
  chart: '条形图',
}

const examples: Record<WidgetKind, { title: string; items: WidgetConfig['items'] }> = {
  tabs: {
    title: '参观指南',
    items: [
      { label: '开放时间', value: '周二至周日 10:00 至 18:00 开放，17:30 停止入场。' },
      { label: '交通路线', value: '从艺术中心站 2 号口出站，沿林荫道步行约 5 分钟。' },
      { label: '场馆服务', value: '一楼服务台提供行李寄存和语音导览。' },
    ],
  },
  accordion: {
    title: '常见问题',
    items: [
      { label: '参观需要预约吗？', value: '常设展可直接入场，特别展览请提前预约。' },
      { label: '可以拍照吗？', value: '除特别标注的展区外均可拍照，请关闭闪光灯。' },
      { label: '有无障碍通道吗？', value: '南门设有无障碍坡道，各楼层均可搭乘电梯抵达。' },
    ],
  },
  carousel: {
    title: '空间一览',
    items: [
      { label: '山间小屋', value: '沿步道走进林间的休憩空间。', asset: 'cabin' },
      { label: '艺术展馆', value: '在自然光中欣赏当季展览。', asset: 'museum' },
      { label: '森林步道', value: '从林下出发，沿途聆听自然。', asset: 'forest' },
    ],
  },
  table: {
    title: '活动安排',
    items: [
      { label: '10:30', value: '展厅导览' },
      { label: '14:00', value: '木作工作坊' },
      { label: '16:30', value: '艺术家对谈' },
    ],
  },
  chart: {
    title: '每月到访人数',
    items: [
      { label: '一月', value: '1280' },
      { label: '二月', value: '960' },
      { label: '三月', value: '1840' },
      { label: '四月', value: '1560' },
    ],
  },
}

export function makeWidget(kind: WidgetKind): DesignNode {
  const { title, items } = examples[kind]
  return { ...makeNode('widget'), text: title, widget: { kind, items: items.map((item) => ({ ...item })) } }
}
