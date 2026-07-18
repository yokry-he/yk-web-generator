import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, readFile, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptFile = fileURLToPath(import.meta.url)
const frontendRoot = resolve(dirname(scriptFile), '..')
const repositoryRoot = resolve(frontendRoot, '..')
const catalogRoot = join(repositoryRoot, 'backend/internal/personalsite/catalog')
const sourceRoot = join(catalogRoot, 'assets')
const publicRoot = join(frontendRoot, 'public/personal-site/v1/assets')
const distRoot = join(frontendRoot, 'dist/personal-site/v1/assets')
const generatedMetadataFile = join(
  frontendRoot,
  'src/features/builder/packages/personal-site/catalog/officialTemplates.generated.json',
)
const descriptorFiles = [
  join(frontendRoot, 'src/features/builder/packages/personal-site/components/core/descriptors.ts'),
  join(frontendRoot, 'src/features/builder/packages/personal-site/components/showcase/descriptors.ts'),
]
const ASSET_FIELDS = ['alt', 'byteSize', 'height', 'id', 'license', 'licenseSource', 'mimeType', 'path', 'performanceTier', 'sha256', 'storageKey', 'width']
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
const SVG_ELEMENTS = new Set(['svg', 'title', 'desc', 'rect', 'circle', 'path'])
const SVG_ATTRIBUTES = new Set(['xmlns', 'width', 'height', 'viewBox', 'role', 'aria-labelledby', 'id', 'x', 'y', 'rx', 'fill', 'stroke', 'stroke-width', 'cx', 'cy', 'r', 'd', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray'])
const UNSAFE_URL = /(?:https?:|data:|javascript:|\/\/|url\s*\()/i
const SAFE_PAINT = /^(?:none|#[0-9A-Fa-f]{3,8})$/
const ASSET_URN = /^urn:yk-web-generator:(?:asset|personal-site-placeholder):[a-z0-9]+(?:-[a-z0-9]+)*(?::[a-z0-9]+(?:-[a-z0-9]+)*)*$/

export function validateDefaultAssetReference(reference, canonicalPaths, context) {
  if (canonicalPaths.has(reference) || ASSET_URN.test(reference)) return
  throw new Error(`${context} has an invalid default asset reference ${reference}`)
}

async function verifyDescriptorDefaultAssets(assets) {
  const canonicalPaths = new Set(assets.map((asset) => asset.path))
  for (const file of descriptorFiles) {
    const source = await readFile(file, 'utf8')
    const references = source.matchAll(/['"](\/personal-site\/[^'"]+|urn:yk-web-generator:[^'"]+)['"]/g)
    for (const match of references) validateDefaultAssetReference(match[1], canonicalPaths, file)
  }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
  return value
}

function parseJSONWithDuplicateCheck(raw, context) {
  let offset = 0
  const whitespace = () => { while (/\s/u.test(raw[offset] ?? '')) offset += 1 }
  const string = () => {
    const start = offset
    if (raw[offset++] !== '"') throw new Error(`${context} expected JSON string`)
    let escaped = false
    while (offset < raw.length) {
      const character = raw[offset++]
      if (!escaped && character === '"') return JSON.parse(raw.slice(start, offset))
      if (!escaped && character === '\\') escaped = true
      else escaped = false
    }
    throw new Error(`${context} contains an unterminated JSON string`)
  }
  const value = () => {
    whitespace()
    if (raw[offset] === '{') {
      offset += 1
      const output = Object.create(null)
      const keys = new Set()
      whitespace()
      if (raw[offset] === '}') { offset += 1; return output }
      while (true) {
        whitespace()
        const key = string()
        if (keys.has(key)) throw new Error(`${context} contains duplicate JSON key ${key}`)
        keys.add(key)
        whitespace()
        if (raw[offset++] !== ':') throw new Error(`${context} expected JSON colon`)
        output[key] = value()
        whitespace()
        const delimiter = raw[offset++]
        if (delimiter === '}') return output
        if (delimiter !== ',') throw new Error(`${context} expected JSON object delimiter`)
      }
    }
    if (raw[offset] === '[') {
      offset += 1
      const output = []
      whitespace()
      if (raw[offset] === ']') { offset += 1; return output }
      while (true) {
        output.push(value())
        whitespace()
        const delimiter = raw[offset++]
        if (delimiter === ']') return output
        if (delimiter !== ',') throw new Error(`${context} expected JSON array delimiter`)
      }
    }
    if (raw[offset] === '"') return string()
    const match = raw.slice(offset).match(/^(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/)
    if (!match) throw new Error(`${context} contains invalid JSON at byte ${offset}`)
    offset += match[0].length
    return JSON.parse(match[0])
  }
  const output = value()
  whitespace()
  if (offset !== raw.length) throw new Error(`${context} contains trailing JSON content`)
  return output
}

export function parseCanonicalJSON(raw, context) {
  const parsed = parseJSONWithDuplicateCheck(raw, context)
  if (`${JSON.stringify(canonical(parsed), null, 2)}\n` !== raw) throw new Error(`${context} is not canonical JSON`)
  return parsed
}

function decodeEntities(value, context) {
  const decoded = value.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|(amp|lt|gt|quot|apos));/gi, (_match, hex, decimal, named) => {
    if (named) return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[named.toLowerCase()]
    const codePoint = Number.parseInt(hex ?? decimal, hex ? 16 : 10)
    if (!Number.isSafeInteger(codePoint) || codePoint < 1 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) throw new Error(`${context} contains an invalid XML entity`)
    return String.fromCodePoint(codePoint)
  })
  if (decoded.includes('&')) throw new Error(`${context} contains a prohibited XML entity`)
  return decoded
}

export function validateSvgText(raw, asset) {
  let offset = 0
  let rootCount = 0
  const stack = []
  const name = () => {
    const match = raw.slice(offset).match(/^[A-Za-z_][A-Za-z0-9_.:-]*/)
    if (!match) throw new Error(`asset ${asset.id} contains an invalid XML name`)
    offset += match[0].length
    if (match[0].includes(':')) throw new Error(`asset ${asset.id} contains a prefixed XML name`)
    return match[0]
  }
  const space = () => { const start = offset; while (/\s/u.test(raw[offset] ?? '')) offset += 1; return offset > start }
  while (offset < raw.length) {
    if (raw[offset] !== '<') {
      const end = raw.indexOf('<', offset)
      const text = decodeEntities(raw.slice(offset, end < 0 ? raw.length : end), `asset ${asset.id}`)
      if (text.trim() !== '' && !['title', 'desc'].includes(stack.at(-1))) throw new Error(`asset ${asset.id} contains text outside title or desc`)
      offset = end < 0 ? raw.length : end
      continue
    }
    if (raw.startsWith('<!', offset) || raw.startsWith('<?', offset)) throw new Error(`asset ${asset.id} contains a prohibited XML directive`)
    if (raw.startsWith('</', offset)) {
      offset += 2
      const element = name()
      space()
      if (raw[offset++] !== '>' || stack.pop() !== element) throw new Error(`asset ${asset.id} contains mismatched XML elements`)
      continue
    }
    offset += 1
    const element = name()
    if (!SVG_ELEMENTS.has(element)) throw new Error(`asset ${asset.id} contains prohibited SVG element ${element}`)
    const attributes = Object.create(null)
    while (true) {
      const separated = space()
      if (raw.startsWith('/>', offset) || raw[offset] === '>') break
      if (!separated) throw new Error(`asset ${asset.id} contains malformed SVG attributes`)
      const attribute = name()
      if (Object.hasOwn(attributes, attribute)) throw new Error(`asset ${asset.id} contains duplicate SVG attribute ${attribute}`)
      if (!SVG_ATTRIBUTES.has(attribute) || attribute.toLowerCase().startsWith('on') || attribute === 'href') throw new Error(`asset ${asset.id} contains prohibited SVG attribute ${attribute}`)
      space()
      if (raw[offset++] !== '=') throw new Error(`asset ${asset.id} contains malformed SVG attribute ${attribute}`)
      space()
      const quote = raw[offset++]
      if (quote !== '"' && quote !== "'") throw new Error(`asset ${asset.id} contains an unquoted SVG attribute`)
      const end = raw.indexOf(quote, offset)
      if (end < 0) throw new Error(`asset ${asset.id} contains an unterminated SVG attribute`)
      const encoded = raw.slice(offset, end)
      if (encoded.includes('<')) throw new Error(`asset ${asset.id} contains invalid XML attribute content`)
      const decoded = decodeEntities(encoded, `asset ${asset.id}.${attribute}`)
      if (attribute !== 'xmlns' && UNSAFE_URL.test(decoded)) throw new Error(`asset ${asset.id} contains prohibited SVG URL content`)
      if ((attribute === 'fill' || attribute === 'stroke') && !SAFE_PAINT.test(decoded)) throw new Error(`asset ${asset.id} contains unsupported SVG paint`)
      attributes[attribute] = decoded
      offset = end + 1
    }
    if (stack.length === 0) {
      rootCount += 1
      if (element !== 'svg' || attributes.xmlns !== SVG_NAMESPACE) throw new Error(`asset ${asset.id} has an invalid SVG root namespace`)
      const dimensions = [attributes.width, attributes.height, ...(attributes.viewBox ?? '').trim().split(/\s+/u)]
      const expected = [String(asset.width), String(asset.height), '0', '0', String(asset.width), String(asset.height)]
      if (dimensions.length !== expected.length || dimensions.some((item, index) => item !== expected[index])) throw new Error(`asset ${asset.id} SVG dimensions do not match manifest`)
    } else if (Object.hasOwn(attributes, 'xmlns')) {
      throw new Error(`asset ${asset.id} cannot redefine an XML namespace`)
    }
    if (raw.startsWith('/>', offset)) offset += 2
    else {
      offset += 1
      stack.push(element)
      if (stack.length > 32) throw new Error(`asset ${asset.id} exceeds SVG depth budget`)
    }
  }
  if (rootCount !== 1 || stack.length !== 0) throw new Error(`asset ${asset.id} must contain one complete SVG root`)
}

function exactKeys(value, expected, context) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${context} must be an object`)
  const keys = Object.keys(value).sort()
  if (keys.join('|') !== [...expected].sort().join('|')) throw new Error(`${context} has an invalid exact field set`)
}

async function readAssetCatalog() {
  const assetsRaw = await readFile(join(catalogRoot, 'assets.json'), 'utf8')
  const manifestRaw = await readFile(join(catalogRoot, 'manifest.json'), 'utf8')
  const manifest = parseCanonicalJSON(manifestRaw, 'personal-site manifest')
  const catalog = parseCanonicalJSON(assetsRaw, 'personal-site asset manifest')
  exactKeys(manifest, ['assetsFile', 'assetsSha256', 'packageId', 'packageVersion', 'templates'], 'personal-site manifest')
  exactKeys(catalog, ['assets', 'packageId', 'packageVersion'], 'asset manifest')
  if (catalog.packageId !== 'personal-site' || catalog.packageVersion !== manifest.packageVersion || manifest.assetsFile !== 'assets.json') throw new Error('asset manifest identity mismatch')
  const manifestHash = createHash('sha256').update(assetsRaw).digest('hex')
  if (manifest.assetsSha256 !== manifestHash) throw new Error('asset manifest SHA-256 mismatch')
  if (!Array.isArray(catalog.assets) || catalog.assets.length === 0) throw new Error('asset manifest must contain assets')
  const ids = new Set(), paths = new Set(), storageKeys = new Set(), hashes = new Set()
  for (const [index, asset] of catalog.assets.entries()) {
    exactKeys(asset, ASSET_FIELDS, `asset[${index}]`)
    const filename = `${asset.id}.svg`
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(asset.id) || asset.path !== `/personal-site/v1/assets/${filename}` || asset.storageKey !== `personal-site/v1/assets/${filename}` || asset.mimeType !== 'image/svg+xml' || !/^[a-f0-9]{64}$/.test(asset.sha256)) throw new Error(`asset ${asset.id} has invalid path, hash, or MIME metadata`)
    if (![asset.byteSize, asset.width, asset.height, asset.performanceTier].every(Number.isSafeInteger) || asset.byteSize < 1 || asset.byteSize > 24 * 1024 || asset.width < 1 || asset.width > 4096 || asset.height < 1 || asset.height > 4096 || asset.performanceTier < 1 || asset.performanceTier > 3) throw new Error(`asset ${asset.id} exceeds its numeric budget`)
    if (![asset.alt, asset.license, asset.licenseSource].every((value) => typeof value === 'string' && value.trim() === value && value !== '') || !asset.license.startsWith('Project-authored;') || !asset.licenseSource.includes('yk-web-generator') || !asset.licenseSource.includes('no third-party')) throw new Error(`asset ${asset.id} has incomplete authorship metadata`)
    for (const [set, value] of [[ids, asset.id], [paths, asset.path], [storageKeys, asset.storageKey], [hashes, asset.sha256]]) {
      if (set.has(value)) throw new Error(`asset ${asset.id} metadata must be unique`)
      set.add(value)
    }
  }
  return { assets: catalog.assets, assetsRaw }
}

function projectOfficialTemplate(template) {
  return {
    componentTypes: template.componentTypes,
    cover: { alt: template.cover.alt, componentType: template.cover.componentType },
    defaultPresetId: template.defaultPresetId,
    description: template.description,
    effects: template.effects,
    id: template.id,
    name: template.name,
    packageId: template.packageId,
    packageVersion: template.packageVersion,
    pages: template.document.pages.map((page) => ({
      key: page.key,
      route: page.routePath,
      title: page.title,
    })),
    recommendedThemeIds: template.recommendedThemeIds,
    slug: template.slug,
    templateVersion: template.templateVersion,
  }
}

/** Build gate: the browser-safe projection must be compiler output, never hand-authored metadata. */
export async function verifyGeneratedOfficialMetadata() {
  const manifestRaw = await readFile(join(catalogRoot, 'manifest.json'), 'utf8')
  const manifest = parseCanonicalJSON(manifestRaw, 'personal-site manifest')
  exactKeys(manifest, ['assetsFile', 'assetsSha256', 'packageId', 'packageVersion', 'templates'], 'personal-site manifest')
  if (!Array.isArray(manifest.templates) || manifest.templates.length !== 6) throw new Error('personal-site manifest must contain exactly six templates')
  const templates = []
  for (const [index, entry] of manifest.templates.entries()) {
    exactKeys(entry, ['file', 'id', 'sha256', 'slug'], `personal-site manifest.templates[${index}]`)
    if (entry.file !== `templates/${entry.slug}.json` || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw new Error(`personal-site manifest.templates[${index}] has an invalid path or hash`)
    const raw = await readFile(join(catalogRoot, entry.file), 'utf8')
    const template = parseCanonicalJSON(raw, `personal-site ${entry.slug}`)
    if (createHash('sha256').update(raw).digest('hex') !== entry.sha256 || template.id !== entry.id || template.slug !== entry.slug) throw new Error(`personal-site ${entry.slug} does not match its manifest entry`)
    templates.push(projectOfficialTemplate(template))
  }
  const { assets } = await readAssetCatalog()
  const expected = `${JSON.stringify(canonical({
    assets: assets.map(({ id, path }) => ({ id, path, kind: 'image' })),
    templates,
  }), null, 2)}\n`
  const generated = await readFile(generatedMetadataFile, 'utf8')
  parseCanonicalJSON(generated, 'generated personal-site browser metadata')
  if (generated !== expected) throw new Error('generated personal-site browser metadata differs from canonical manifests; rerun catalog/compile.mjs')
}

async function listExactFiles(root) {
  let entries
  try {
    const rootStat = await lstat(root)
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error(`${root} must be a real directory`)
    entries = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const files = []
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink()) throw new Error(`${root} contains a non-regular or nested entry ${entry.name}`)
    files.push(entry.name)
  }
  return files.sort()
}

async function verifiedSourceAssets() {
  const { assets } = await readAssetCatalog()
  const expected = assets.map((asset) => `${asset.id}.svg`).sort()
  const actual = await listExactFiles(sourceRoot)
  if (actual.join('|') !== expected.join('|')) throw new Error('canonical asset directory has missing, extra, or incorrectly-cased files')
  const verified = []
  for (const asset of assets) {
    const filename = `${asset.id}.svg`
    const file = join(sourceRoot, filename)
    const stat = await lstat(file)
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`canonical asset ${filename} must be a regular file`)
    const bytes = await readFile(file)
    if (bytes.byteLength !== asset.byteSize || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) throw new Error(`canonical asset ${asset.id} bytes do not match manifest`)
    validateSvgText(bytes.toString('utf8'), asset)
    verified.push({ asset, bytes, filename })
  }
  return verified
}

export async function verifyTarget(root, verified, allowMissing = false) {
  const expected = verified.map((item) => item.filename).sort()
  const actual = await listExactFiles(root)
  if (!allowMissing && actual.join('|') !== expected.join('|')) throw new Error(`${root} has missing, extra, or incorrectly-cased package assets`)
  for (const filename of actual) if (!expected.includes(filename)) throw new Error(`${root} contains undeclared package asset ${filename}`)
  for (const item of verified) {
    const file = join(root, item.filename)
    try {
      const stat = await lstat(file)
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`${file} must be a regular file`)
      const bytes = await readFile(file)
      if (!bytes.equals(item.bytes)) throw new Error(`${file} differs from canonical asset bytes`)
    } catch (error) {
      if (!(allowMissing && error?.code === 'ENOENT')) throw error
    }
  }
}

async function syncPublic() {
  const verified = await verifiedSourceAssets()
  await mkdir(publicRoot, { recursive: true })
  await verifyTarget(publicRoot, verified, true)
  for (const item of verified) await copyFile(join(sourceRoot, item.filename), join(publicRoot, item.filename))
  await verifyTarget(publicRoot, verified, false)
}

async function main() {
  const mode = process.argv[2]
  await verifyGeneratedOfficialMetadata()
  const { assets } = await readAssetCatalog()
  await verifyDescriptorDefaultAssets(assets)
  if (mode === '--sync-public') return syncPublic()
  if (mode === '--verify-public') return verifyTarget(publicRoot, await verifiedSourceAssets(), false)
  if (mode === '--verify-dist') return verifyTarget(distRoot, await verifiedSourceAssets(), false)
  throw new Error('expected --sync-public, --verify-public, or --verify-dist')
}

if (process.argv[1] && resolve(process.argv[1]) === scriptFile) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1 })
}
