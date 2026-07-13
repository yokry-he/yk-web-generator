import { describe, expect, it } from 'vitest'

import { createBuilderFixture } from './fixtures'
import { createFixtureRegistry } from './registry'
import { BuilderHistory } from './history'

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

  it('clears redo when a new command follows undo', () => {
    const history = new BuilderHistory(createBuilderFixture(), createFixtureRegistry())
    history.apply({ type: 'ApplyTheme', themeId: 'mint' })
    history.undo()
    history.apply({ type: 'ApplyTheme', themeId: 'rose' })
    expect(history.canRedo).toBe(false)
    expect(history.redo()).toBe(history.document)
  })

  it('does not pollute history when a command fails', () => {
    const history = new BuilderHistory(createBuilderFixture(), createFixtureRegistry())
    expect(() => history.apply({ type: 'RemoveNode', nodeId: 'missing' })).toThrow()
    expect(history.canUndo).toBe(false)
    expect(history.canRedo).toBe(false)
  })

  it('returns the current stable document when undo or redo is unavailable', () => {
    const history = new BuilderHistory(createBuilderFixture(), createFixtureRegistry())
    expect(history.undo()).toBe(history.document)
    expect(history.redo()).toBe(history.document)
  })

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
