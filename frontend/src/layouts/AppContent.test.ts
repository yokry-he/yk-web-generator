// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import AppContent from './AppContent.vue'

vi.mock('../features/workspace/workspaceContext', () => ({
  useWorkspaceContext: () => ({liveMessage:'', t: (key:string)=>key}),
}))
describe('工作区滚动', () => {
  it('只在滚动后提供回到顶部，并尊重减少动态效果偏好', async () => {
    vi.spyOn(window,'matchMedia').mockReturnValue({matches:true} as MediaQueryList)
    const w = mount(AppContent, {attachTo:document.body})
    const main = w.get('main').element
    main.scrollTo = vi.fn()
    expect(w.find('.workspace-back-top').exists()).toBe(false)
    main.scrollTop = 700
    await w.get('main').trigger('scroll')
    await w.get('.workspace-back-top').trigger('click')
    expect(main.scrollTo).toHaveBeenCalledWith({top:0, behavior:'auto'})
    expect(document.activeElement).toBe(main)
    w.unmount()
  })
})
