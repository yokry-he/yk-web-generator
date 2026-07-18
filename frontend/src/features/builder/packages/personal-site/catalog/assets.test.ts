import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { resolve, sep } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  loadPackageAssets,
  validatePackageAssetManifest,
} from './assets'
import { findUnknownTemplateAssetReferences, loadOfficialTemplates } from './templates'
import { personalCoreDescriptors } from '../components/core/descriptors'
import { personalShowcaseDescriptors } from '../components/showcase/descriptors'

const PUBLIC_ROOT = realpathSync(resolve(process.cwd(), 'public'))

function publicAssetPath(path: string): string {
  const candidate = resolve(PUBLIC_ROOT, `.${path}`)
  expect(candidate.startsWith(`${PUBLIC_ROOT}${sep}`)).toBe(true)
  expect(lstatSync(candidate).isSymbolicLink()).toBe(false)
  expect(realpathSync(candidate).startsWith(`${PUBLIC_ROOT}${sep}`)).toBe(true)
  return candidate
}

describe('personal-site package asset catalog', () => {
  it('keeps every descriptor default asset on a canonical package URL or a stable asset URN', () => {
    const canonicalPaths = new Set(loadPackageAssets().map((asset) => asset.path))
    const assetUrn = /^urn:yk-web-generator:(?:asset|personal-site-placeholder):[a-z0-9]+(?:-[a-z0-9]+)*(?::[a-z0-9]+(?:-[a-z0-9]+)*)*$/
    const pending = [...personalCoreDescriptors(), ...personalShowcaseDescriptors()].flatMap((descriptor) =>
      Object.entries(descriptor.propertySchemas).map(([property, schema]) => ({
        context: `${descriptor.type}.${property}`,
        schema,
        value: descriptor.defaultProps[property],
      })),
    )
    while (pending.length > 0) {
      const { context, schema, value } = pending.pop()!
      if (schema.kind === 'asset') {
        expect(canonicalPaths.has(value as string) || assetUrn.test(value as string), context).toBe(true)
      } else if (schema.kind === 'object' && value !== null && typeof value === 'object') {
        for (const [field, childSchema] of Object.entries(schema.fields)) pending.push({
          context: `${context}.${field}`,
          schema: childSchema,
          value: (value as Record<string, unknown>)[field],
        })
      } else if (schema.kind === 'list' && Array.isArray(value)) {
        value.forEach((item, index) => pending.push({ context: `${context}[${index}]`, schema: schema.item, value: item }))
      }
    }
  })

  it('verifies exact bytes, metadata, safety, and template coverage', () => {
    const assets = loadPackageAssets()
    expect(assets.length).toBeGreaterThan(0)
    expect(new Set(assets.map((asset) => asset.id)).size).toBe(assets.length)
    expect(new Set(assets.map((asset) => asset.path)).size).toBe(assets.length)
    expect(new Set(assets.map((asset) => asset.storageKey)).size).toBe(assets.length)

    let totalBytes = 0
    for (const asset of assets) {
      const file = publicAssetPath(asset.path)
      const bytes = readFileSync(file)
      const svg = bytes.toString('utf8')
      totalBytes += bytes.byteLength
      expect(asset.path).toBe(`/personal-site/v1/assets/${asset.id}.svg`)
      expect(asset.storageKey).toBe(`personal-site/v1/assets/${asset.id}.svg`)
      expect(asset.mimeType).toBe('image/svg+xml')
      expect(asset.license).toContain('Project-authored')
      expect(asset.licenseSource).toContain('yk-web-generator')
      expect(asset.alt.trim()).not.toBe('')
      expect(asset.width).toBeGreaterThan(0)
      expect(asset.height).toBeGreaterThan(0)
      expect(asset.byteSize).toBe(bytes.byteLength)
      expect(asset.byteSize).toBeLessThanOrEqual(24 * 1024)
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(asset.sha256)
      expect(svg).toMatch(new RegExp(`<svg[^>]+width="${asset.width}"[^>]+height="${asset.height}"[^>]+viewBox="0 0 ${asset.width} ${asset.height}"`))
      expect(svg).not.toMatch(/<script|<foreignObject|\son[a-z]+\s*=|(?:href|xlink:href)\s*=|data:|url\s*\(|<style/i)
    }
    expect(totalBytes).toBeLessThanOrEqual(128 * 1024)

    const templates = loadOfficialTemplates()
    expect(findUnknownTemplateAssetReferences()).toEqual([])
    const referenced = new Set(templates.flatMap((template) => template.document.assetIds))
    expect([...referenced].sort()).toEqual(assets.map((asset) => asset.id).sort())
  })

  it('returns independently owned, deeply frozen descriptors', () => {
    const first = loadPackageAssets()
    expect(Object.isFrozen(first)).toBe(true)
    expect(Object.isFrozen(first[0])).toBe(true)
    expect(() => { (first[0] as { alt: string }).alt = 'mutated' }).toThrow()
    const second = loadPackageAssets()
    expect(second).not.toBe(first)
    expect(second[0]).not.toBe(first[0])
    expect(second[0]!.alt).toBe(first[0]!.alt)
  })

  it('rejects unknown fields, wrong case, duplicates, traversal, unsafe paths, and hostile objects', () => {
    const valid = structuredClone(loadPackageAssets())
    expect(() => validatePackageAssetManifest({
      packageId: 'personal-site', packageVersion: '1.0.0', assets: [{ ...valid[0], rogue: true }],
    })).toThrow(/unknown field rogue/i)
    expect(() => validatePackageAssetManifest({
      packageId: 'personal-site', packageVersion: '1.0.0', assets: [{ ...valid[0], Path: valid[0]!.path, path: undefined }],
    })).toThrow(/unknown field Path|path/i)

    for (const path of ['/personal-site/v1/assets/../escape.svg', '/personal-site/v1/assets/Profile-Portrait.svg', '//personal-site/v1/assets/x.svg']) {
      expect(() => validatePackageAssetManifest({
        packageId: 'personal-site', packageVersion: '1.0.0', assets: [{ ...valid[0], path }],
      })).toThrow(/path/i)
    }
    expect(() => validatePackageAssetManifest({
      packageId: 'personal-site', packageVersion: '1.0.0', assets: [valid[0], { ...valid[0] }],
    })).toThrow(/unique/i)

    let reads = 0
    const accessor = { ...valid[0] }
    Object.defineProperty(accessor, 'alt', { enumerable: true, get() { reads += 1; return 'trap' } })
    expect(() => validatePackageAssetManifest({ packageId: 'personal-site', packageVersion: '1.0.0', assets: [accessor] })).toThrow(/data property/i)
    expect(reads).toBe(0)

    const target = { packageId: 'personal-site', packageVersion: '1.0.0', assets: valid }
    let proxyReads = 0
    const proxy = new Proxy(target, { get() { proxyReads += 1; throw new Error('get trap') } })
    expect(() => validatePackageAssetManifest(proxy)).not.toThrow()
    expect(proxyReads).toBe(0)

    let arrayProxyReads = 0
    const assetArrayProxy = new Proxy(valid, { get() { arrayProxyReads += 1; throw new Error('array get trap') } })
    expect(() => validatePackageAssetManifest({ packageId: 'personal-site', packageVersion: '1.0.0', assets: assetArrayProxy })).not.toThrow()
    expect(arrayProxyReads).toBe(0)
  })
})
