// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs'
import { extname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ts from 'typescript'

import BuilderDragProvider from '../dnd/BuilderDragProvider.vue'
import { capabilityFor, EDITOR_CAPABILITIES } from './capabilities'

const dndDependency = ['@dnd-kit', 'vue'].join('/')
const productionExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.vue'])
const testDirectories = new Set([
  '__tests__',
  '__specs__',
  'test',
  'tests',
  'spec',
  'specs',
])

function normalizedPath(path: string): string {
  return path.split(/[\\/]+/).join('/')
}

function filesystemPath(url: URL): string {
  if (url.protocol === 'file:') return fileURLToPath(url)

  const pathname = decodeURIComponent(url.pathname)
  if (pathname.startsWith('/@fs/')) return pathname.slice('/@fs'.length)
  return resolve(process.cwd(), pathname.replace(/^\/+/, ''))
}

function productionFiles(directory: string): string[] {
  const files: string[] = []
  const pending = [directory]
  while (pending.length > 0) {
    const current = pending.pop()!
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = resolve(current, entry.name)
      if (entry.isDirectory()) {
        if (!testDirectories.has(entry.name.toLowerCase())) pending.push(path)
      } else if (
        productionExtensions.has(extname(entry.name).toLowerCase()) &&
        !/\.(?:test|spec)\.[^.]+$/i.test(entry.name)
      ) {
        files.push(path)
      }
    }
  }
  return files
}

function scriptKind(fileName: string): ts.ScriptKind {
  const extension = extname(fileName).toLowerCase()
  if (extension === '.tsx') return ts.ScriptKind.TSX
  if (extension === '.jsx') return ts.ScriptKind.JSX
  if (extension === '.js') return ts.ScriptKind.JS
  return ts.ScriptKind.TS
}

function stringLiteralText(node: ts.Node | undefined): string | undefined {
  return node !== undefined && ts.isStringLiteralLike(node)
    ? node.text
    : undefined
}

function moduleSpecifiersFromSource(
  fileName: string,
  source: string,
): string[] {
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    false,
    scriptKind(fileName),
  )
  const specifiers: string[] = []
  const add = (node: ts.Node | undefined) => {
    const value = stringLiteralText(node)
    if (value !== undefined) specifiers.push(value)
  }

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      add(node.moduleSpecifier)
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      add(node.moduleReference.expression)
    } else if (ts.isImportTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.argument)) add(node.argument.literal)
    } else if (ts.isCallExpression(node)) {
      const isDynamicImport =
        node.expression.kind === ts.SyntaxKind.ImportKeyword
      const isCommonJsRequire =
        ts.isIdentifier(node.expression) && node.expression.text === 'require'
      if (isDynamicImport || isCommonJsRequire) add(node.arguments[0])
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return specifiers
}

function moduleSpecifiersFromFile(fileName: string, source: string): string[] {
  if (extname(fileName).toLowerCase() !== '.vue') {
    return moduleSpecifiersFromSource(fileName, source)
  }

  const specifiers: string[] = []
  const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi
  let match: RegExpExecArray | null
  let index = 0
  while ((match = scriptPattern.exec(source)) !== null) {
    const attributes = match[1] ?? ''
    const content = match[2] ?? ''
    const languageMatch =
      /\blang\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(attributes)
    const language = (
      languageMatch?.[1] ??
      languageMatch?.[2] ??
      languageMatch?.[3] ??
      'ts'
    ).toLowerCase()
    const extension = language === 'tsx' || language === 'jsx' ? language : 'ts'
    specifiers.push(
      ...moduleSpecifiersFromSource(
        `${fileName}.script-${index}.${extension}`,
        content,
      ),
    )
    index += 1
  }
  return specifiers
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
  it('parses only real TypeScript module specifiers', () => {
    const source = `
      import value from 'static-module'
      export { value } from 'exported-module'
      import type { Value } from 'type-only-module'
      type Imported = import('import-type-module').Value
      const lazy = import('dynamic-module')
      import equal = require('equals-module')
      const common = require('required-module')
      const ordinary = '${dndDependency}'
      // import ignored from '${dndDependency}'
      /* export { ignored } from '${dndDependency}' */
      const dynamicName = import(ordinary)
      require(ordinary)
    `

    expect(moduleSpecifiersFromSource('fixture.tsx', source)).toEqual([
      'static-module',
      'exported-module',
      'type-only-module',
      'import-type-module',
      'dynamic-module',
      'equals-module',
      'required-module',
    ])
  })

  it('parses every Vue script block but ignores template text', () => {
    const source = `
      <template><div>${dndDependency}</div></template>
      <!-- import ignored from '${dndDependency}' -->
      <script setup
        lang="tsx">
        import value from 'setup-module'
        const text = '${dndDependency}'
      </script>
      <script lang='ts'>
        export { value } from 'second-module'
      </script>
    `

    expect(moduleSpecifiersFromFile('fixture.vue', source)).toEqual([
      'setup-module',
      'second-module',
    ])
  })

  it('keeps the third-party import in the production provider only', () => {
    const sourceUrl = new URL('../../../', import.meta.url)
    const sourceRoot = filesystemPath(sourceUrl)
    const matches = productionFiles(sourceRoot)
      .filter((file) =>
        moduleSpecifiersFromFile(file, readFileSync(file, 'utf8')).includes(
          dndDependency,
        ),
      )
      .map((file) => normalizedPath(relative(sourceRoot, file)))
      .sort()

    expect(matches).toEqual([
      'features/builder/dnd/BuilderDragProvider.vue',
    ])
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
