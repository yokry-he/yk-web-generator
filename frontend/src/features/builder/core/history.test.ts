import { describe, expect, it } from 'vitest'

import { createBuilderFixture } from './fixtures'
import { createFixtureRegistry } from './registry'
import { BuilderHistory } from './history'
import { findBuilderNode } from './commands'

function wrapper(id: string) {
  const value = structuredClone(findBuilderNode(createBuilderFixture(), 'hero-main')!)
  value.id = id
  value.kind = 'stack'
  value.componentType = 'layout.stack'
  value.props = {}
  value.children = { default: [] }
  return value
}

describe('BuilderHistory', () => {
  it('applies, undoes, and redoes stable command results', () => {
    const initial = createBuilderFixture()
    const history = new BuilderHistory(initial, createFixtureRegistry())

    const applied = history.apply({ type: 'ApplyTheme', themeId: 'mint' })
    expect(applied.globalSettings.defaultThemeId).toBe('mint')
    expect(history.canUndo).toBe(true)
    expect(history.canRedo).toBe(false)

    const undone = history.undo()
    expect(undone).toEqual(initial)
    expect(history.canRedo).toBe(true)

    const redone = history.redo()
    expect(redone).toEqual(applied)
    expect(history.canUndo).toBe(true)
  })

  it('undoes and redoes wrapping through a compact local inverse', () => {
    const initial = createBuilderFixture()
    const history = new BuilderHistory(initial, createFixtureRegistry())
    history.apply({
      type: 'WrapNodes', nodeIds: ['hero-main'],
      parentId: 'home-hero-container', slot: 'default', index: 0,
      wrapper: wrapper('single-wrapper'),
    })
    expect(findBuilderNode(history.document, 'single-wrapper')).toBeDefined()
    expect(history.undo()).toEqual(initial)
    expect(findBuilderNode(history.redo(), 'single-wrapper')).toBeDefined()
  })

  it('keeps 100 sequential wrap entries undoable without snapshot inverses', () => {
    const initial = createBuilderFixture()
    const source = findBuilderNode(initial, 'hero-main')!
    const siblings = findBuilderNode(initial, 'home-hero-container')!.children.default!
    for (let index = 1; index < 100; index += 1) {
      const copy = structuredClone(source)
      copy.id = `hero-${index}`
      siblings.push(copy)
    }
    const history = new BuilderHistory(initial, createFixtureRegistry())
    for (let index = 0; index < 100; index += 1) {
      history.apply({
        type: 'WrapNodes',
        nodeIds: [index === 0 ? 'hero-main' : `hero-${index}`],
        parentId: 'home-hero-container', slot: 'default', index,
        wrapper: wrapper(`wrapper-${index}`),
      })
    }
    for (let index = 0; index < 100; index += 1) history.undo()
    expect(history.canUndo).toBe(false)
    expect(history.document).toEqual(initial)
    for (let index = 0; index < 100; index += 1) history.redo()
    expect(findBuilderNode(history.document, 'wrapper-99')).toBeDefined()
  })

  it('clears redo when a new command follows undo', () => {
    const history = new BuilderHistory(createBuilderFixture(), createFixtureRegistry())
    history.apply({ type: 'ApplyTheme', themeId: 'mint' })
    history.undo()
    history.apply({ type: 'ApplyTheme', themeId: 'rose' })
    expect(history.canRedo).toBe(false)
    expect(history.redo()).toEqual(history.document)
  })

  it('does not pollute history when a command fails', () => {
    const history = new BuilderHistory(createBuilderFixture(), createFixtureRegistry())
    expect(() => history.apply({ type: 'RemoveNode', nodeId: 'missing' })).toThrow()
    expect(history.canUndo).toBe(false)
    expect(history.canRedo).toBe(false)
  })

  it('returns the current stable document when undo or redo is unavailable', () => {
    const history = new BuilderHistory(createBuilderFixture(), createFixtureRegistry())
    expect(history.undo()).toEqual(history.document)
    expect(history.redo()).toEqual(history.document)
  })

  it('owns constructor input, getter values, and operation results', () => {
    const input = createBuilderFixture()
    const history = new BuilderHistory(input, createFixtureRegistry())
    input.globalSettings.defaultThemeId = 'mutated-input'
    const getter = history.document
    getter.globalSettings.defaultThemeId = 'mutated-getter'
    const applied = history.apply({ type: 'ApplyTheme', themeId: 'mint' })
    applied.globalSettings.defaultThemeId = 'mutated-result'
    const undone = history.undo()
    undone.globalSettings.defaultThemeId = 'mutated-undo'
    const redone = history.redo()
    redone.globalSettings.defaultThemeId = 'mutated-redo'

    expect(history.document.globalSettings.defaultThemeId).toBe('mint')
  })

  it('keeps undo and redo entries atomic when execution fails', () => {
    const registry = createFixtureRegistry()
    const originalList = registry.list.bind(registry)
    let fail = false
    Object.defineProperty(registry, 'list', {
      value: () => {
        if (fail) throw new Error('registry unavailable')
        return originalList()
      },
    })
    const history = new BuilderHistory(createBuilderFixture(), registry)
    history.apply({ type: 'ApplyTheme', themeId: 'mint' })
    fail = true
    expect(() => history.undo()).toThrow('registry unavailable')
    expect(history.canUndo).toBe(true)
    expect(history.canRedo).toBe(false)
    expect(history.document.globalSettings.defaultThemeId).toBe('mint')
    fail = false
    history.undo()
    fail = true
    expect(() => history.redo()).toThrow('registry unavailable')
    expect(history.canUndo).toBe(false)
    expect(history.canRedo).toBe(true)
    fail = false
    expect(history.redo().globalSettings.defaultThemeId).toBe('mint')
  })

  it('applies, undoes, and redoes on a 6000-level tree', () => {
    const document = createBuilderFixture()
    const hero = findBuilderNode(document, 'hero-main')!
    let parent = findBuilderNode(document, 'home-hero-container')!
    for (let index = 0; index < 6000; index += 1) {
      const isStack = index % 2 === 0
      const child = {
        ...structuredClone(parent),
        id: `history-deep-${index}`,
        kind: isStack ? 'stack' as const : 'container' as const,
        componentType: isStack ? 'layout.stack' : 'layout.container',
        props: {},
        children: { default: [] },
      }
      parent.children.default = [child]
      parent = child
    }
    parent.children.default = [hero]
    const history = new BuilderHistory(document, createFixtureRegistry())
    history.apply({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'Deep update' } })
    expect(findBuilderNode(history.document, 'hero-main')!.props.heading).toBe('Deep update')
    history.undo()
    expect(findBuilderNode(history.document, 'hero-main')!.props.heading).toBe('Build a memorable personal presence')
    history.redo()
    expect(findBuilderNode(history.document, 'hero-main')!.props.heading).toBe('Deep update')
  }, 15_000)

  it('owns the redo command so caller mutation cannot change replay', () => {
    const history = new BuilderHistory(createBuilderFixture(), createFixtureRegistry())
    const command = { type: 'ApplyTheme', themeId: 'mint' } as const
    history.apply(command)
    history.undo()
    ;(command as { themeId: string }).themeId = 'externally-mutated'

    expect(history.redo().globalSettings.defaultThemeId).toBe('mint')
  })

  it('keeps only the newest 100 undo entries by default', () => {
    const history = new BuilderHistory(createBuilderFixture(), createFixtureRegistry())
    for (let index = 1; index <= 105; index += 1) {
      history.apply({ type: 'ApplyTheme', themeId: `theme-${index}` })
    }
    for (let index = 0; index < 100; index += 1) history.undo()
    expect(history.document.globalSettings.defaultThemeId).toBe('theme-5')
    expect(history.canUndo).toBe(false)
  })

  it('validates custom maximum history size', () => {
    expect(() => new BuilderHistory(createBuilderFixture(), createFixtureRegistry(), 0)).toThrow()
  })
})
