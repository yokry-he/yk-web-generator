// @vitest-environment node
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { builtInLoginVisuals } from './brandAssets'

interface ManifestVariant {
  path: string
  sha256: string
  mime: string
  width: number
  height: number
  bytes: number
}

interface ManifestAsset {
  id: string
  source: ManifestVariant & { provenance: string; useRights: string; metadataPolicy: string }
  focus: { x: number; y: number }
  recommendedFormSide: 'left' | 'right'
  variants: ManifestVariant[]
}

describe('built-in login visual assets', () => {
  it('ships all three versioned ImageGen directions without design-time runtime paths', async () => {
    const publicRoot = resolve(process.cwd(), 'public')
    const manifestPath = resolve(publicRoot, 'auth-brand/v1/manifest.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
      version: 1
      generation: { commands: string[]; encoders: Record<string, string> }
      assets: ManifestAsset[]
    }

    expect(manifest.version).toBe(1)
    expect(manifest.generation.commands).toHaveLength(3)
    expect(Object.keys(manifest.generation.encoders)).toEqual(['sips', 'jpegtran', 'cwebp'])
    expect(Object.values(manifest.generation.encoders).every((value) => value.length > 2)).toBe(true)
    expect(manifest.assets.map((asset) => asset.id)).toEqual([
      'login-studio',
      'login-canvas',
      'login-botanical',
    ])
    expect(builtInLoginVisuals.map((asset) => asset.id)).toEqual(manifest.assets.map((asset) => asset.id))

    for (const asset of manifest.assets) {
      expect(asset.source.provenance).toContain('OpenAI ImageGen')
      expect(asset.source.useRights.length).toBeGreaterThan(10)
      expect(asset.source.metadataPolicy).toContain('caBX C2PA')
      expect(asset.source.path).toBe(`assets/auth-brand/v1/sources/${asset.id}.png`)
      expect(asset.source.mime).toBe('image/png')
      const sourceBytes = await readFile(resolve(process.cwd(), asset.source.path))
      expect(sourceBytes.byteLength).toBe(asset.source.bytes)
      expect(createHash('sha256').update(sourceBytes).digest('hex')).toBe(asset.source.sha256)
      expect(asset.source.width).toBe(1536)
      expect(asset.source.height).toBe(1024)
      expect(asset.focus.x).toBeGreaterThanOrEqual(0)
      expect(asset.focus.x).toBeLessThanOrEqual(1)
      expect(asset.focus.y).toBeGreaterThanOrEqual(0)
      expect(asset.focus.y).toBeLessThanOrEqual(1)
      expect(asset.variants.length).toBe(6)

      for (const variant of asset.variants) {
        expect(variant.path).toMatch(/^\/auth-brand\/v1\/[a-z0-9-]+\.(?:webp|jpg)$/)
        expect(variant.path).not.toContain('/tmp/')
        expect(variant.mime).toMatch(/^image\/(?:webp|jpeg)$/)
        expect([640, 1024, 1536]).toContain(variant.width)
        expect(Math.abs(variant.width / variant.height - 1.5)).toBeLessThan(0.01)
        const bytes = await readFile(resolve(publicRoot, variant.path.slice(1)))
        expect(bytes.byteLength).toBe(variant.bytes)
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(variant.sha256)
      }
    }
  })

  it('exposes responsive picture sources with reserved dimensions and a JPEG fallback', () => {
    for (const visual of builtInLoginVisuals) {
      expect(visual.width).toBe(1536)
      expect(visual.height).toBe(1024)
      expect(visual.sources.webp).toContain(' 640w')
      expect(visual.sources.webp).toContain(' 1536w')
      expect(visual.sources.jpeg).toContain(' 640w')
      expect(visual.fallback).toMatch(/-1536\.jpg$/)
    }
  })
})
