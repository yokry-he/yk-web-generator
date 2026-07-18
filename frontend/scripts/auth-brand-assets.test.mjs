// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { createHash } from 'node:crypto'
import { inspectImage, replaceDirectoryAtomically, verifyAuthBrandCatalog, verifyImageDescriptor } from './auth-brand-assets.mjs'

const frontendRoot = resolve(import.meta.dirname, '..')
const temporary = []
afterEach(async () => Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true }))))

describe('auth brand asset verification', () => {
  it.each([
    ['image/jpeg', 'public/auth-brand/v1/login-studio-640.jpg'],
    ['image/webp', 'public/auth-brand/v1/login-studio-640.webp'],
  ])('parses %s dimensions without platform image tools', async (mime, path) => {
    const inspected = inspectImage(await readFile(resolve(frontendRoot, path)), mime)
    expect(inspected).toMatchObject({ mime, width: 640, height: 426, metadata: [] })
  })

  it.each(['sha256', 'width', 'bytes'])('rejects corrupt manifest %s metadata', async (field) => {
    const root = await mkdtemp(resolve(tmpdir(), 'auth-brand-test-'))
    temporary.push(root)
    const manifest = JSON.parse(await readFile(resolve(frontendRoot, 'public/auth-brand/v1/manifest.json'), 'utf8'))
    manifest.assets[0].variants[0][field] = field === 'sha256' ? '0'.repeat(64) : manifest.assets[0].variants[0][field] + 1
    const path = resolve(root, 'manifest.json')
    await writeFile(path, JSON.stringify(manifest))
    await expect(verifyAuthBrandCatalog({ frontendRoot, manifestPath: path })).rejects.toThrow()
  })

  it.each([
    ['JPEG APP1', 'image/jpeg', () => Buffer.from([
      0xff, 0xd8, 0xff, 0xe1, 0x00, 0x02,
      0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
      0xff, 0xda, 0x00, 0x02,
    ])],
    ['WebP EXIF', 'image/webp', () => {
      const bytes = Buffer.alloc(38)
      bytes.write('RIFF', 0); bytes.writeUInt32LE(30, 4); bytes.write('WEBP', 8)
      bytes.write('VP8X', 12); bytes.writeUInt32LE(10, 16)
      bytes.write('EXIF', 30); bytes.writeUInt32LE(0, 34)
      return bytes
    }],
  ])('rejects embedded %s metadata even when hash and dimensions match', async (_name, mime, createBytes) => {
    const root = await mkdtemp(resolve(tmpdir(), 'auth-brand-metadata-'))
    temporary.push(root)
    const path = resolve(root, 'image.bin')
    const bytes = createBytes()
    await writeFile(path, bytes)
    const inspected = inspectImage(bytes, mime)
    await expect(verifyImageDescriptor(path, {
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
      width: inspected.width,
      height: inspected.height,
    }, mime)).rejects.toThrow(/embedded metadata/i)
  })

  it('rejects a truncated WebP RIFF container', async () => {
    const bytes = await readFile(resolve(frontendRoot, 'public/auth-brand/v1/login-studio-640.webp'))
    expect(() => inspectImage(bytes.subarray(0, bytes.length - 1), 'image/webp')).toThrow(/RIFF length/i)
  })

  it('lists approved source chunks including the preserved caBX C2PA provenance', async () => {
    const bytes = await readFile(resolve(frontendRoot, 'assets/auth-brand/v1/sources/login-studio.png'))
    expect(inspectImage(bytes, 'image/png').chunks).toEqual(['IHDR', 'caBX', 'IDAT', 'IEND'])
  })

  it.each(['eXIf', 'tEXt', 'iTXt', 'zTXt'])('rejects unapproved PNG %s metadata', async (chunkType) => {
    const bytes = await readFile(resolve(frontendRoot, 'assets/auth-brand/v1/sources/login-studio.png'))
    let idatOffset = 8
    while (bytes.toString('ascii', idatOffset + 4, idatOffset + 8) !== 'IDAT') {
      idatOffset += 12 + bytes.readUInt32BE(idatOffset)
    }
    const chunk = Buffer.alloc(12)
    chunk.write(chunkType, 4, 'ascii')
    const mutated = Buffer.concat([bytes.subarray(0, idatOffset), chunk, bytes.subarray(idatOffset)])
    expect(() => inspectImage(mutated, 'image/png')).toThrow(/not approved/i)
  })

  it.each([
    ['duplicate asset ID', (manifest) => { manifest.assets[1].id = manifest.assets[0].id }],
    ['duplicate variant', (manifest) => { manifest.assets[0].variants[1] = { ...manifest.assets[0].variants[0] } }],
    ['missing variant', (manifest) => { manifest.assets[0].variants.pop() }],
    ['extra variant', (manifest) => { manifest.assets[0].variants.push({ ...manifest.assets[0].variants[0] }) }],
    ['unexpected width', (manifest) => { manifest.assets[0].variants[0].width = 641 }],
    ['mismatched basename', (manifest) => { manifest.assets[0].variants[0].path = '/auth-brand/v1/login-canvas-640.webp' }],
    ['mismatched MIME', (manifest) => { manifest.assets[0].variants[0].mime = 'image/jpeg' }],
  ])('rejects a manifest with %s', async (_name, mutate) => {
    const root = await mkdtemp(resolve(tmpdir(), 'auth-brand-catalog-'))
    temporary.push(root)
    const manifest = JSON.parse(await readFile(resolve(frontendRoot, 'public/auth-brand/v1/manifest.json'), 'utf8'))
    mutate(manifest)
    const path = resolve(root, 'manifest.json')
    await writeFile(path, JSON.stringify(manifest))
    await expect(verifyAuthBrandCatalog({ frontendRoot, manifestPath: path })).rejects.toThrow()
  })

  it('preserves the published directory when staging fails', async () => {
    const root = await mkdtemp(resolve(tmpdir(), 'auth-brand-atomic-'))
    temporary.push(root)
    const target = resolve(root, 'v1')
    await replaceDirectoryAtomically(target, async (stage) => writeFile(resolve(stage, 'marker'), 'old'))
    await expect(replaceDirectoryAtomically(target, async (stage) => {
      await writeFile(resolve(stage, 'marker'), 'new')
      throw new Error('encoder failed')
    })).rejects.toThrow('encoder failed')
    expect(await readFile(resolve(target, 'marker'), 'utf8')).toBe('old')
  })
})
