import type { ObjectDirective } from 'vue'

// NSlider 将透传属性留在外层。按语义角色关联接收方向键的滑块，不依赖内部样式类。
export const vSliderLabel: ObjectDirective<HTMLElement, string> = {
  mounted(root, { value }) {
    root.querySelector('[role="slider"]')?.setAttribute('aria-labelledby', value)
  },
}
