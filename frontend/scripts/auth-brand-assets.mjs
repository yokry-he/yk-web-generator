import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { basename, dirname, resolve, sep } from 'node:path'

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

export function inspectPNG(bytes) {
  assert(bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'Invalid PNG signature')
  const allowedChunks = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'tRNS', 'caBX'])
  const chunks = []
  let offset = 8
  while (offset < bytes.length) {
    assert(offset + 12 <= bytes.length, 'Truncated PNG chunk')
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('ascii', offset + 4, offset + 8)
    assert(/^[A-Za-z]{4}$/.test(type), 'Invalid PNG chunk type')
    assert(offset + 12 + length <= bytes.length, `Invalid PNG ${type} chunk length`)
    assert(allowedChunks.has(type), `PNG chunk ${type} is not approved for auth brand sources`)
    chunks.push(type)
    offset += 12 + length
    if (type === 'IEND') break
  }
  assert(offset === bytes.length, 'PNG contains data after IEND')
  assert(chunks[0] === 'IHDR' && chunks.at(-1) === 'IEND', 'PNG requires IHDR first and IEND last')
  assert(chunks.filter((chunk) => chunk === 'IHDR').length === 1, 'PNG must contain one IHDR chunk')
  assert(chunks.filter((chunk) => chunk === 'IEND').length === 1, 'PNG must contain one IEND chunk')
  assert(chunks.includes('IDAT'), 'PNG is missing IDAT image data')
  assert(chunks.filter((chunk) => chunk === 'caBX').length <= 1, 'PNG may contain at most one caBX provenance chunk')
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  assert(width > 0 && height > 0, 'PNG has invalid dimensions')
  return { mime: 'image/png', width, height, metadata: [], chunks }
}

export function inspectJPEG(bytes) {
  assert(bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8, 'Invalid JPEG signature')
  const metadata = []
  let dimensions
  let offset = 2
  const sof = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])
  while (offset < bytes.length) {
    assert(bytes[offset] === 0xff, 'Malformed JPEG marker')
    while (bytes[offset] === 0xff) offset += 1
    const marker = bytes[offset++]
    if (marker === 0xd9) break
    if (marker === 0xda) {
      assert(dimensions, 'JPEG scan appeared before a SOF marker')
      return { mime: 'image/jpeg', ...dimensions, metadata }
    }
    if (marker >= 0xd0 && marker <= 0xd7) continue
    assert(offset + 2 <= bytes.length, 'Truncated JPEG segment')
    const length = bytes.readUInt16BE(offset)
    assert(length >= 2 && offset + length <= bytes.length, 'Invalid JPEG segment length')
    if ([0xe1, 0xe2, 0xed].includes(marker)) metadata.push(`APP${marker - 0xe0}`)
    if (sof.has(marker)) {
      assert(length >= 7, 'Invalid JPEG SOF segment')
      const next = { height: bytes.readUInt16BE(offset + 3), width: bytes.readUInt16BE(offset + 5) }
      assert(next.width > 0 && next.height > 0, 'JPEG has invalid dimensions')
      assert(!dimensions || dimensions.width === next.width && dimensions.height === next.height, 'Conflicting JPEG dimensions')
      dimensions = next
    }
    offset += length
  }
  assert(dimensions, 'JPEG is missing a SOF marker')
  return { mime: 'image/jpeg', ...dimensions, metadata }
}

function uint24LE(bytes, offset) {
  return bytes[offset] | bytes[offset + 1] << 8 | bytes[offset + 2] << 16
}

export function inspectWebP(bytes) {
  assert(bytes.length >= 20 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP', 'Invalid WebP signature')
  assert(bytes.readUInt32LE(4) + 8 === bytes.length, 'Invalid WebP RIFF length')
  const metadata = []
  let dimensions
  let offset = 12
  while (offset < bytes.length) {
    assert(offset + 8 <= bytes.length, 'Truncated WebP chunk')
    const type = bytes.toString('ascii', offset, offset + 4)
    const size = bytes.readUInt32LE(offset + 4)
    const start = offset + 8
    assert(start + size <= bytes.length, 'Invalid WebP chunk length')
    if (['EXIF', 'XMP ', 'ICCP'].includes(type)) metadata.push(type.trim())
    let next
    if (type === 'VP8X') {
      assert(size >= 10, 'Invalid VP8X chunk')
      next = { width: uint24LE(bytes, start + 4) + 1, height: uint24LE(bytes, start + 7) + 1 }
    } else if (type === 'VP8L') {
      assert(size >= 5 && bytes[start] === 0x2f, 'Invalid VP8L chunk')
      const bits = bytes.readUInt32LE(start + 1)
      next = { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
    } else if (type === 'VP8 ') {
      assert(size >= 10 && bytes[start + 3] === 0x9d && bytes[start + 4] === 0x01 && bytes[start + 5] === 0x2a, 'Invalid VP8 frame header')
      next = { width: bytes.readUInt16LE(start + 6) & 0x3fff, height: bytes.readUInt16LE(start + 8) & 0x3fff }
    }
    if (next) {
      assert(next.width > 0 && next.height > 0, 'WebP has invalid dimensions')
      if (dimensions) assert(dimensions.width === next.width && dimensions.height === next.height, 'Conflicting WebP dimensions')
      dimensions = next
    }
    offset = start + size + (size % 2)
  }
  assert(offset === bytes.length && dimensions, 'WebP is missing image dimensions')
  return { mime: 'image/webp', ...dimensions, metadata }
}

export function inspectImage(bytes, expectedMime) {
  const result = expectedMime === 'image/png' ? inspectPNG(bytes)
    : expectedMime === 'image/jpeg' ? inspectJPEG(bytes)
      : expectedMime === 'image/webp' ? inspectWebP(bytes) : null
  assert(result, `Unsupported image MIME ${expectedMime}`)
  assert(result.mime === expectedMime, `Image MIME mismatch: expected ${expectedMime}, got ${result.mime}`)
  return result
}

function confined(root, relativePath) {
  const path = resolve(root, relativePath)
  assert(path === root || path.startsWith(`${root}${sep}`), `Path escapes asset root: ${relativePath}`)
  return path
}

export async function verifyImageDescriptor(path, descriptor, expectedMime) {
  const bytes = await readFile(path)
  const inspected = inspectImage(bytes, expectedMime)
  assert(inspected.metadata.length === 0, `Embedded metadata found in ${basename(path)}: ${inspected.metadata.join(', ')}`)
  assert(bytes.length === descriptor.bytes, `Byte count mismatch for ${basename(path)}`)
  assert(createHash('sha256').update(bytes).digest('hex') === descriptor.sha256, `Hash mismatch for ${basename(path)}`)
  assert(inspected.width === descriptor.width && inspected.height === descriptor.height, `Dimension mismatch for ${basename(path)}`)
}

// 生成器、前端和 Go 服务均直接读取项目主题目录；manifest 仅描述派生图片。
export async function readLoginThemeCatalog(frontendRoot) {
  const path = resolve(frontendRoot, '../backend/internal/authn/login-themes.json')
  const catalog = JSON.parse(await readFile(path, 'utf8'))
  const ids = new Set()
  const validCoordinate = value => Number.isFinite(value) && value >= 0 && value <= 1
  const hasText = value => typeof value === 'string' && value.trim().length > 0
  for (const entry of catalog.themes) {
    const { id, mode, focus, tokens, copy, source } = entry
    assert(typeof id === 'string' && /^login-[a-z0-9]+(-[a-z0-9]+)*$/.test(id) && id.length <= 64 && !ids.has(id), `无效或重复的登录主题 ID: ${id}`)
    ids.add(id)
    assert(['light', 'dark'].includes(mode), `${id}: mode 应为 light 或 dark`)
    assert(validCoordinate(focus?.x) && validCoordinate(focus?.y), `${id}: 图片焦点须在 0 至 1 之间`)
    assert(['left', 'right'].includes(entry.recommendedFormSide ?? 'right'), `${id}: 表单位置无效`)
    assert(copy?.['zh-CN'] && Object.values(copy).every(item => hasText(item?.name) && hasText(item?.description)), `${id}: 缺少主题名称或说明`)
    assert(hasText(source?.provenance) && hasText(source?.useRights), `${id}: 请填写图片来源和使用授权`)
    assert(hasText(tokens?.accent) && hasText(tokens?.accentHover), `${id}: 缺少主题强调色`)
    const defaults = catalog.defaults[mode]
    for (const [key, value] of Object.entries(tokens)) {
      const base = ['accent', 'accentHover', 'focus'].includes(key) ? '' : defaults[key]
      assert(Object.hasOwn(defaults, key) || ['accent', 'accentHover', 'focus'].includes(key), `${id}: 未知 token ${key}`)
      assert(typeof base === 'number' ? Number.isFinite(value) && value >= 0 : hasText(value), `${id}: 无效 token ${key}`)
    }
    assert((tokens.glassTransparency ?? defaults.glassTransparency) <= 100, `${id}: 透明度超过 100%`)
  }
  assert(ids.has(catalog.defaultId), '默认主题必须在目录中')
  return catalog
}

export function matchesAssetConfig(asset, entry) {
  return asset?.id === entry.id && asset.focus?.x === entry.focus.x && asset.focus?.y === entry.focus.y &&
    asset.recommendedFormSide === (entry.recommendedFormSide ?? 'right') &&
    asset.source?.provenance === entry.source.provenance && asset.source?.useRights === entry.source.useRights
}

export async function verifyAuthBrandCatalog({ frontendRoot, manifestPath = resolve(frontendRoot, 'public/auth-brand/v1/manifest.json'), variantRoot = resolve(frontendRoot, 'public') }) {
  const catalog = await readLoginThemeCatalog(frontendRoot)
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  assert(manifest.version === 1 && manifest.assets?.length === catalog.themes.length, 'Invalid auth brand manifest catalog')
  for (const [index, asset] of manifest.assets.entries()) {
    assert(matchesAssetConfig(asset, catalog.themes[index]), `主题资源与配置不一致: ${asset.id}`)
    assert(asset.source?.path === `assets/auth-brand/v1/sources/${asset.id}.png`, `Invalid source path for ${asset.id}`)
    assert(typeof asset.source.metadataPolicy === 'string' && asset.source.metadataPolicy.includes('caBX') && asset.source.metadataPolicy.includes('C2PA'), `Missing caBX provenance policy for ${asset.id}`)
    await verifyImageDescriptor(confined(frontendRoot, asset.source.path), asset.source, 'image/png')
    assert(Array.isArray(asset.variants) && asset.variants.length === 8, `${asset.id} must have eight derivatives`)
    const expectedVariants = new Map([
      [128, 85], [640, 426], [1024, 682], [1536, 1024],
    ].flatMap(([width, height]) => [
      [`${width}:image/webp`, { width, height, extension: 'webp' }],
      [`${width}:image/jpeg`, { width, height, extension: 'jpg' }],
    ]))
    const seenVariants = new Set()
    for (const variant of asset.variants) {
      const key = `${variant.width}:${variant.mime}`
      const expected = expectedVariants.get(key)
      assert(expected, `Unexpected derivative matrix entry ${key} for ${asset.id}`)
      assert(!seenVariants.has(key), `Duplicate derivative matrix entry ${key} for ${asset.id}`)
      seenVariants.add(key)
      assert(variant.height === expected.height, `Unexpected derivative dimensions for ${asset.id} at ${variant.width}`)
      assert(variant.path === `/auth-brand/v1/${asset.id}-${variant.width}.${expected.extension}`, `Invalid public path ${variant.path}`)
      const relativeVariant = variantRoot === resolve(frontendRoot, 'public') ? variant.path.slice(1) : basename(variant.path)
      await verifyImageDescriptor(confined(variantRoot, relativeVariant), variant, variant.mime)
    }
    assert(seenVariants.size === expectedVariants.size, `Incomplete derivative matrix for ${asset.id}`)
  }
  return manifest
}

export async function replaceDirectoryAtomically(target, produce) {
  const parent = dirname(target)
  await mkdir(parent, { recursive: true })
  const staging = await mkdtemp(resolve(parent, `.${basename(target)}-staging-`))
  const backup = resolve(parent, `.${basename(target)}-backup-${process.pid}-${Date.now()}`)
  let movedOld = false
  try {
    await produce(staging)
    try {
      await rename(target, backup)
      movedOld = true
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    await rename(staging, target)
    if (movedOld) await rm(backup, { recursive: true, force: true })
  } catch (error) {
    await rm(staging, { recursive: true, force: true })
    if (movedOld) {
      await rm(target, { recursive: true, force: true })
      await rename(backup, target)
    }
    throw error
  }
}
