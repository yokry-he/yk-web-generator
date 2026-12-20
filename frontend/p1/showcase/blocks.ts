import { makeNode } from '../designer/engine'
import { makeInstance } from '../designer/instances'
import type { DesignDoc, DesignNode, DesignPage, NodeStyle, WidgetConfig } from '../designer/model'
import type { MotionClip, NodeMotion } from '../designer/motion'

export function section(text: string, children: DesignNode[], style: NodeStyle, mobile?: NodeStyle): DesignNode {
  const node = makeNode('section')
  if (mobile) node.mobile = mobile
  return { ...node, text, children, style }
}

export function copy(text: string, style: NodeStyle = {}): DesignNode {
  return { ...makeNode('text'), text, style }
}

export function title(text: string, size: number, small: number, style: NodeStyle = {}): DesignNode {
  return {
    ...makeNode('heading'), text,
    style: { fontSize: size, ...style },
    tablet: { fontSize: Math.round((size + small) / 2) },
    mobile: { fontSize: small },
  }
}

export function photo(asset: 'hero' | 'cabin' | 'museum' | 'form', text: string, height: number, small: number): DesignNode {
  return { ...makeNode('image'), text, asset, style: { minHeight: height }, mobile: { minHeight: small } }
}

export function link(text: string, page: DesignPage, style: NodeStyle): DesignNode {
  return {
    ...makeNode('button'), text, href: '#' + page.id,
    style: { minHeight: 44, radius: 0, hover: 'lift', ...style },
  }
}

export function widget(text: string, config: WidgetConfig, style: NodeStyle = {}): DesignNode {
  return { ...makeNode('widget'), text, widget: config, style }
}

export function enquiry(text: string, topic: string, submit: string, success: string): DesignNode {
  const node = makeNode('form')
  return {
    ...node, text, style: { background: '#ffffff', padding: 24, color: '#152037' }, mobile: { padding: 12 },
    form: {
      fields: [
        { id: crypto.randomUUID(), label: '称呼', kind: 'text', required: true },
        { id: crypto.randomUUID(), label: '联系邮箱', kind: 'email', required: true },
        { id: crypto.randomUUID(), label: topic, kind: 'textarea', required: true },
      ],
      submit, success,
    },
  }
}

export function animate(
  node: DesignNode, effect: MotionClip['effect'], delay = 0, trigger: NodeMotion['trigger'] = 'enter',
): DesignNode {
  node.motion = { trigger, clips: [{ effect, duration: 540, delay, easing: 'ease-out' }] }
  return node
}

// 首页保留可编辑的导航源；子页关联该源，品牌、链接和断点调整同步生效。
export function site(
  brand: string, pages: DesignPage[], header: DesignNode, colors: Record<string, string>,
): DesignDoc {
  header.reusable = true
  pages.forEach((page, index) => page.nodes.unshift(index ? makeInstance(header) : header))
  const styleTokens = Object.entries(colors).map(([name, value]) => ({
    id: crypto.randomUUID(), name, kind: 'color' as const, value,
  }))
  // 只绑定各站选定的调色板，保留节点本色作为解除绑定后的回退值。
  function bind(node: DesignNode) {
    for (const field of ['background', 'color', 'borderColor'] as const) {
      const token = styleTokens.find((item) => item.value === node.style[field])
      if (token) (node.tokenRefs ??= []).push({ field, tokenId: token.id })
    }
    node.children.forEach(bind)
  }
  pages.forEach((page) => page.nodes.forEach(bind))
  return { schemaVersion: 2, pages, styleTokens, variables: [{ key: 'brand', value: brand }] }
}
