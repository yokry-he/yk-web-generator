import { describe, expect, it } from 'vitest'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// @ts-expect-error The build gate remains executable plain ESM for npm lifecycle scripts.
import * as assetBuildGate from '../../../../../../scripts/sync-personal-site-assets.mjs'

const {
  parseCanonicalJSON,
  validateDefaultAssetReference,
  validateSvgText,
  verifyTarget,
} = assetBuildGate

const meta = { id: 'test', width: 100, height: 50 }

describe('personal-site asset build gate', () => {
  it('accepts only canonical package URLs or stable asset URNs in descriptor defaults', () => {
    const canonical = new Set(['/personal-site/v1/assets/profile-portrait.svg'])
    expect(() => validateDefaultAssetReference('/personal-site/v1/assets/profile-portrait.svg', canonical, 'fixture')).not.toThrow()
    expect(() => validateDefaultAssetReference('urn:yk-web-generator:personal-site-placeholder:avatar-01', canonical, 'fixture')).not.toThrow()
    for (const value of [
      '/personal-site/assets/profile-placeholder.svg',
      '/personal-site/v1/assets/unknown.svg',
      'urn:yk-web-generator:asset:User:avatar',
      'https://example.test/image.svg',
    ]) expect(() => validateDefaultAssetReference(value, canonical, 'fixture')).toThrow(/asset reference/i)
  })

  it('rejects duplicate JSON keys and non-canonical JSON', () => {
    expect(() => parseCanonicalJSON('{"assets":[],"assets":[]}\n', 'fixture')).toThrow(/duplicate/i)
    expect(() => parseCanonicalJSON('{"packageId":"personal-site", "assets":[]}\n', 'fixture')).toThrow(/canonical/i)
  })

  it('rejects hostile or malformed SVG XML after entity decoding', () => {
    const cases = [
      '<!DOCTYPE svg [<!ENTITY x "url(https://evil.test)">]><svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path fill="&x;" d="M0 0"/></svg>',
      '<?xml-stylesheet href="https://evil.test/a.css"?><svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"/>',
      '<svg xmlns="https://evil.test/svg" width="100" height="50" viewBox="0 0 100 50"/>',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><x:script/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><foreignObject/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><style/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><animate/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><set/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50" onload="bad()"/>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path href="#x" d="M0 0"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path fill="&#117;rl(https://evil.test)" d="M0 0"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path fill="data:image/svg+xml,bad" d="M0 0"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" width="100" height="50" viewBox="0 0 100 50"/>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path></svg>',
    ]
    for (const raw of cases) expect(() => validateSvgText(raw, meta)).toThrow()
  })

  it('accepts only the minimal safe SVG subset with locked dimensions', () => {
    const safe = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50" role="img" aria-labelledby="title desc"><title id="title">Safe</title><desc id="desc">Safe art</desc><rect width="100" height="50" fill="#fff"/></svg>'
    expect(() => validateSvgText(safe, meta)).not.toThrow()
    expect(() => validateSvgText(safe, { ...meta, width: 101 })).toThrow(/dimensions/i)
  })

  it('restricts fill and stroke to exact hexadecimal colors or none', () => {
    const wrap = (paint: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path fill="${paint}" stroke="#A1b2C3d4" d="M0 0"/></svg>`
    for (const paint of ['\\75rl(/evil.svg)', 'u\\72l(/evil.svg)', 'u/**/rl(/evil.svg)', 'currentColor', 'rgb(0,0,0)', ' #fff', '#fff ', '#12', '#123456789']) {
      expect(() => validateSvgText(wrap(paint), meta), paint).toThrow()
    }
    for (const paint of ['none', '#fff', '#A1b2C3', '#A1b2C3d4']) {
      expect(() => validateSvgText(wrap(paint), meta), paint).not.toThrow()
    }
  })

  it('rejects missing, extra, incorrectly-cased, and symlinked generated assets', async () => {
    const root = await mkdtemp(join(tmpdir(), 'personal-assets-'))
    const expected = [{ filename: 'safe.svg', bytes: Buffer.from('safe') }]
    try {
      await expect(verifyTarget(root, expected)).rejects.toThrow(/missing/i)
      await writeFile(join(root, 'Safe.svg'), 'safe')
      await expect(verifyTarget(root, expected)).rejects.toThrow(/missing|extra|case/i)
      await rm(join(root, 'Safe.svg'))
      await writeFile(join(root, 'safe.svg'), 'safe')
      await writeFile(join(root, 'extra.svg'), 'extra')
      await expect(verifyTarget(root, expected)).rejects.toThrow(/extra/i)
      await rm(join(root, 'extra.svg'))
      await rm(join(root, 'safe.svg'))
      await symlink(join(root, 'target.svg'), join(root, 'safe.svg'))
      await expect(verifyTarget(root, expected)).rejects.toThrow(/non-regular|nested/i)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
