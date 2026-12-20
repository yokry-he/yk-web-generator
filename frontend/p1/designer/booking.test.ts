import { describe, expect, it } from 'vitest'
import { nameLimit, useSampleBooking } from './booking'

describe('预约样例', () => {
  it('拒绝不存在和已满的时段，提交时要求有效选择', () => {
    const demo = useSampleBooking()
    demo.selectTime('08:00')
    demo.selectTime('11:00')
    expect(demo.time.value).toBe('')
    demo.submit()
    expect(demo.feedback.value.kind).toBe('time')
    demo.selectTime('10:00')
    expect(demo.feedback.value.kind).toBe('idle')
  })

  it('空白和超长姓名不占用名额，合法姓名去掉首尾空格', () => {
    const demo = useSampleBooking()
    demo.selectTime('13:00')
    for (const invalid of [' 　', '林'.repeat(nameLimit + 1)]) {
      demo.updateName(invalid)
      demo.submit()
      expect(demo.feedback.value.kind).toBe('name')
      expect(demo.time.value).toBe('13:00')
    }
    const valid = '林'.repeat(nameLimit)
    demo.updateName(' ' + valid + ' ')
    demo.submit()
    expect(demo.name.value).toBe(valid)
    expect(demo.feedback.value).toMatchObject({ kind: 'confirmed', time: '13:00' })
  })

  it('最后一席仅在有效提交时被占用；冲突后保留姓名，可改选并重试', () => {
    const demo = useSampleBooking()
    const last = demo.slots.value.find((s) => s.availability === 'last')!
    demo.selectTime(last.time)
    demo.submit()
    expect(last.availability).toBe('last')
    demo.updateName('小林')
    demo.submit()
    expect(last.availability).toBe('full')
    expect(demo.name.value).toBe('小林')
    expect(demo.feedback.value.message).toContain(last.time)
    demo.selectTime(last.time)
    expect(demo.time.value).toBe('')
    demo.selectTime('15:00')
    demo.submit()
    expect(demo.confirmed.value).toBe(true)
    demo.cancel()
    expect(last.availability).toBe('full')
  })

  it('已确认的预约不受重复操作影响，取消后清空姓名并允许重约', () => {
    const demo = useSampleBooking()
    demo.updateName('小林')
    demo.selectTime('10:00')
    demo.submit()
    demo.updateName('其他人')
    demo.selectTime('16:00')
    demo.submit()
    expect(demo.name.value).toBe('小林')
    expect(demo.feedback.value).toMatchObject({ kind: 'confirmed', time: '10:00' })
    demo.cancel()
    demo.cancel()
    expect(demo.confirmed.value).toBe(false)
    expect(demo.feedback.value.kind).toBe('cancelled')
    expect(demo.name.value).toBe('')
    expect(demo.time.value).toBe('')
    demo.selectTime('10:00')
    demo.updateName('阿青')
    demo.submit()
    expect(demo.confirmed.value).toBe(true)
  })

  it('并排预览或重新打开时不共享名额、姓名和状态', () => {
    const a = useSampleBooking()
    const b = useSampleBooking()
    a.selectTime('14:00')
    a.updateName('小林')
    a.submit()
    expect(b.slots.value.find((s) => s.time === '14:00')?.availability).toBe('last')
    expect(b.name.value).toBe('')
    expect(b.feedback.value.kind).toBe('idle')
  })
})
