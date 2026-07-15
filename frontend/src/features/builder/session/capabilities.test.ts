// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import BuilderDragProvider from '../dnd/BuilderDragProvider.vue'
import { capabilityFor, EDITOR_CAPABILITIES } from './capabilities'

const dndDependency = ['@dnd-kit', 'vue'].join('/')

function productionFiles(directory: string): string[] {
  const files: string[] = []
  const pending = [directory]
  while (pending.length > 0) {
    const current = pending.pop()!
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = resolve(current, entry.name)
      if (entry.isDirectory()) {
        pending.push(path)
      } else if (
        (entry.name.endsWith('.ts') || entry.name.endsWith('.vue')) &&
        !entry.name.includes('.test.')
      ) {
        files.push(path)
      }
    }
  }
  return files
}

describe('builder editor capabilities', () => {
  it('disables nested moves outside desktop', () => {
    expect(capabilityFor('tablet').nestedMove).toBe(false)
    expect(capabilityFor('mobile').nestedMove).toBe(false)
  })

  it('exposes the stable policy for every breakpoint', () => {
    expect(EDITOR_CAPABILITIES).toEqual({
      desktop: {
        nestedMove: true,
        reorder: true,
        content: true,
        layout: true,
        theme: true,
        history: true,
        version: true,
      },
      tablet: {
        nestedMove: false,
        reorder: true,
        content: true,
        layout: 'limited',
        theme: true,
        history: true,
        version: true,
      },
      mobile: {
        nestedMove: false,
        reorder: false,
        content: true,
        layout: false,
        theme: true,
        history: false,
        version: true,
      },
    })
  })

  it('fails closed for unknown runtime device values', () => {
    expect(() => capabilityFor('wide' as never)).toThrow(
      'builder_capability_forbidden',
    )
  })

  it('cannot be mutated through returned or exported policies', () => {
    expect(Object.isFrozen(EDITOR_CAPABILITIES)).toBe(true)
    expect(Object.isFrozen(capabilityFor('desktop'))).toBe(true)
    expect(() => {
      ;(capabilityFor('desktop') as { nestedMove: boolean }).nestedMove = false
    }).toThrow(TypeError)
    expect(() => {
      ;(
        EDITOR_CAPABILITIES.tablet as { layout: boolean | 'limited' }
      ).layout = true
    }).toThrow(TypeError)
    expect(capabilityFor('desktop').nestedMove).toBe(true)
    expect(capabilityFor('tablet').layout).toBe('limited')
  })
})

describe('builder DnD dependency boundary', () => {
  it('keeps the third-party import in the production provider only', () => {
    const builderUrl = new URL('../', import.meta.url)
    const builderRoot =
      builderUrl.protocol === 'file:'
        ? fileURLToPath(builderUrl)
        : resolve(process.cwd(), builderUrl.pathname.replace(/^\/+/, ''))
    const matches = productionFiles(builderRoot)
      .filter((file) => readFileSync(file, 'utf8').includes(dndDependency))
      .map((file) => relative(builderRoot, file).split(sep).join('/'))
      .sort()

    expect(matches).toEqual(['dnd/BuilderDragProvider.vue'])
  })

  it('integrates the real provider without leaking events or outer attrs', async () => {
    const dependencyModule = await import(/* @vite-ignore */ dndDependency)
    const host = document.createElement('div')
    document.body.append(host)
    const wrapper = mount(BuilderDragProvider, {
      attachTo: host,
      attrs: {
        'data-boundary-probe': 'must-not-forward',
      },
      slots: { default: '<span data-testid="provider-slot">slot</span>' },
    })
    const provider = wrapper.getComponent(dependencyModule.DragDropProvider)

    expect(wrapper.get('[data-testid="provider-slot"]').text()).toBe('slot')
    expect(provider.attributes('data-boundary-probe')).toBeUndefined()

    const thirdPartyEvent = {
      canceled: false,
      operation: {
        source: { data: { builderDrag: { nodeId: 'hero-main' } } },
        target: {
          data: {
            builderDrop: {
              nodeId: 'home-hero-container',
              slot: 'default',
              placement: 'inside',
            },
          },
        },
      },
    }
    provider.vm.$emit('dragEnd', thirdPartyEvent)
    expect(wrapper.emitted('drop')).toEqual([
      [
        {
          activeNodeId: 'hero-main',
          targetNodeId: 'home-hero-container',
          targetSlot: 'default',
          placement: 'inside',
        },
      ],
    ])
    expect(wrapper.emitted('drop')![0]![0]).not.toBe(thirdPartyEvent)

    provider.vm.$emit('dragEnd', { ...thirdPartyEvent, canceled: true })
    provider.vm.$emit('dragEnd', {
      canceled: false,
      operation: { source: null, target: null },
    })
    expect(wrapper.emitted('drop')).toHaveLength(1)

    expect(() => wrapper.unmount()).not.toThrow()
    expect(host.textContent).toBe('')
    expect(host.querySelector('[data-testid="provider-slot"]')).toBeNull()
    host.remove()
  })
})
