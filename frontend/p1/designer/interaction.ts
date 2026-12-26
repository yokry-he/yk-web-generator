import type { InjectionKey } from 'vue'
import { isHref } from './engine'
import type { DesignNode, FlowStep, NodeStyle } from './model'

// 实例内部按作品外观渲染，但是否响应交互、提示出现在哪一页由最外层画布决定。
export const flowHostKey: InjectionKey<{
  active(): boolean
  focus(): void
  announce(messages: string[], destination?: string): void
}> = Symbol('flowHost')

// 每个画布持有自己的注册表，避免同一组件的不同实例误刷新。嵌套组件也能响应外层容器的刷新。
export type FeedScope = Map<string, Set<() => void>>
export const feedScopeKey: InjectionKey<FeedScope> = Symbol('feedScope')
export const feedParentsKey: InjectionKey<{ id: string; scope: FeedScope }[]> = Symbol('feedParents')
export function subscribeFeeds(parents: { id: string; scope: FeedScope }[], refresh: () => void) {
  for (const { scope, id } of parents) {
    const callbacks = scope.get(id) ?? new Set()
    callbacks.add(refresh)
    scope.set(id, callbacks)
  }
  return () => {
    for (const { scope, id } of parents) {
      const callbacks = scope.get(id)
      callbacks?.delete(refresh)
      if (!callbacks?.size) scope.delete(id)
    }
  }
}

// 从现有文档派生白名单动作；设计态不执行，预览也不运行任意脚本。
export type Interaction =
  | { trigger: 'click' | 'success'; action: 'flow'; steps: FlowStep[] }
  | { trigger: 'click'; action: 'toggle'; sectionId: string }
  | { trigger: 'click'; action: 'navigate'; pageId: string }
  | { trigger: 'click'; action: 'open'; href: string }
  | { trigger: 'hover'; action: 'effect'; effect: 'lift' | 'grow' | 'dim' }

export function interactions(node: DesignNode, style: NodeStyle): Interaction[] {
  const result: Interaction[] = []
  const effect = style.hover
  if (effect === 'lift' || effect === 'grow' || effect === 'dim')
    result.push({ trigger: 'hover', action: 'effect', effect })
  const href = node.href
  // 只有明确为空的流程才能回退；损坏的流程或冲突配置不能激活旧链接。
  if (node.steps !== undefined) {
    if (!Array.isArray(node.steps) || node.steps.length > 8) return result
    if (node.steps.length) {
      if (node.toggleTarget || (href && href !== '#')) return result
      if (node.kind === 'button' || node.kind === 'form') {
        result.push({ trigger: node.kind === 'button' ? 'click' : 'success', action: 'flow', steps: node.steps })
      }
      return result
    }
  }
  if (node.kind !== 'button') return result
  // 目标丢失时保持无操作，不能意外触发按钮之前绑定的外链。
  if (node.toggleTarget) result.push({ trigger: 'click', action: 'toggle', sectionId: node.toggleTarget })
  else if (href && href !== '#' && isHref(href)) {
    if (href.startsWith('#')) result.push({ trigger: 'click', action: 'navigate', pageId: href.slice(1) })
    else result.push({ trigger: 'click', action: 'open', href })
  }
  return result
}
