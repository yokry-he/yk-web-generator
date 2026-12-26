import { expect, it } from 'vitest'
import { goalLimit, newDraft, readBrief } from './draft'

it('工作台预填与新建表单的草稿独立，均从第一步开始', () => {
  const first = newDraft('describe', '课程预约', '课程预约\n核销')
  first.step = 2
  expect(newDraft()).toEqual({
    method: 'describe',
    title: '',
    goal: '',
    kind: 0,
    template: 0,
    step: 1,
    plan: null,
  })
  expect(newDraft('useTemplate', '知识库', '', 2)).toMatchObject({ method: 'useTemplate', template: 2 })
})

it('读取带 BOM 的 UTF-8 需求，允许恰好到字数上限', async () => {
  const text = '课'.repeat(goalLimit)
  expect(await readBrief(new File(['\uFEFF ', text, '\n'], '课程.MD'))).toBe(text)
})

it.each([
  new File([' '], '空白.txt'),
  new File(['a'.repeat(goalLimit + 1)], '超长.md'),
  new File(['a'.repeat(3000)], '过大.md'),
  new File(['x'], '格式错误.png'),
  new File(['a\0b'], '二进制.txt'),
  new File([new Uint8Array([0xff])], '非法编码.markdown'),
])('拒绝无效输入 $name', async (file) => {
  await expect(readBrief(file)).rejects.toThrow()
})
