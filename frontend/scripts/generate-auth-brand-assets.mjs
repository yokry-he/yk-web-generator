import { createHash } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

import { matchesAssetConfig, readLoginThemeCatalog, inspectImage, replaceDirectoryAtomically, verifyAuthBrandCatalog } from './auth-brand-assets.mjs'

const frontendRoot = resolve(import.meta.dirname, '..')
const sourceRoot = resolve(frontendRoot, 'assets/auth-brand/v1/sources')
const outputRoot = resolve(frontendRoot, 'public/auth-brand/v1')
const widths = [128, 640, 1024, 1536]
const { themes: assets } = await readLoginThemeCatalog(frontendRoot)

// 日常启动只在源图或图片登记发生变化时编码，已有衍生图仍经过完整校验。
if (process.argv.includes('--if-needed')) {
  const raw = await readFile(resolve(outputRoot, 'manifest.json'), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  const prior = raw ? JSON.parse(raw).assets : []
  if (prior.length === assets.length && (await Promise.all(assets.map(async (asset, index) => {
    if (!matchesAssetConfig(prior[index], asset)) return false
    const bytes = await readFile(resolve(sourceRoot, asset.id + '.png'))
    return createHash('sha256').update(bytes).digest('hex') === prior[index].source.sha256
  }))).every(Boolean)) {
    await verifyAuthBrandCatalog({ frontendRoot })
    console.log(`已校验 ${assets.length} 套登录主题的图片资源。`)
    process.exit(0)
  }
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`${command} failed: ${String(result.stderr || result.stdout).trim()}`)
  return result.stdout.trim()
}

function version(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  return String(result.stdout || result.stderr).trim().split('\n')[0] || 'version unavailable'
}

async function describe(path, mime, publicPath) {
  const bytes = await readFile(path)
  const image = inspectImage(bytes, mime)
  return { path: publicPath, sha256: createHash('sha256').update(bytes).digest('hex'), mime, width: image.width, height: image.height, bytes: bytes.length }
}

await replaceDirectoryAtomically(outputRoot, async (staging) => {
  const manifestAssets = []
  for (const asset of assets) {
    const sourcePath = resolve(sourceRoot, `${asset.id}.png`)
    const sourceBytes = await readFile(sourcePath)
    const sourceImage = inspectImage(sourceBytes, 'image/png')
    if (sourceImage.width !== 1536 || sourceImage.height !== 1024) throw new Error(`${asset.id} source must remain 1536x1024`)
    const variants = []
    for (const width of widths) {
      const temporaryJPEG = resolve(staging, `.${asset.id}-${width}.jpg`)
      const jpegName = `${asset.id}-${width}.jpg`
      const webpName = `${asset.id}-${width}.webp`
      const jpeg = resolve(staging, jpegName)
      const webp = resolve(staging, webpName)
      run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '84', '--resampleWidth', String(width), sourcePath, '--out', temporaryJPEG])
      run('jpegtran', ['-copy', 'none', '-optimize', '-outfile', jpeg, temporaryJPEG])
      await rm(temporaryJPEG, { force: true })
      run('cwebp', ['-quiet', '-metadata', 'none', '-q', '82', jpeg, '-o', webp])
      variants.push(await describe(webp, 'image/webp', `/auth-brand/v1/${webpName}`))
      variants.push(await describe(jpeg, 'image/jpeg', `/auth-brand/v1/${jpegName}`))
    }
    manifestAssets.push({
      id: asset.id,
      source: {
        path: `assets/auth-brand/v1/sources/${asset.id}.png`,
        sha256: createHash('sha256').update(sourceBytes).digest('hex'),
        mime: 'image/png', width: sourceImage.width, height: sourceImage.height, bytes: sourceBytes.length,
        provenance: asset.source.provenance,
        useRights: asset.source.useRights,
        metadataPolicy: 'The approved caBX C2PA provenance chunk is intentionally preserved in the versioned PNG source; textual and EXIF metadata chunks are rejected.',
      },
      metadataPolicy: 'Responsive derivatives are fully re-encoded. JPEG APP1, APP2, APP13 and WebP EXIF, XMP, ICC metadata are rejected by verification.',
      focus: asset.focus,
      recommendedFormSide: asset.recommendedFormSide ?? 'right',
      variants,
    })
  }
  const manifest = {
    version: 1,
    generatedFormats: ['image/webp', 'image/jpeg'],
    generation: {
      environment: 'macOS maintainer tool; runtime and build verification are pure Node.js and cross-platform.',
      commands: ['sips --resampleWidth <width> -s format jpeg -s formatOptions 84', 'jpegtran -copy none -optimize', 'cwebp -metadata none -q 82'],
      encoders: { sips: version('sips', ['--version']), jpegtran: version('jpegtran', ['-version']), cwebp: version('cwebp', ['-version']) },
    },
    omittedFormats: [{ mime: 'image/avif', reason: 'The approved maintainer environment has no AVIF encoder; no production dependency was added solely for conversion.' }],
    assets: manifestAssets,
  }
  await writeFile(resolve(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  await verifyAuthBrandCatalog({ frontendRoot, manifestPath: resolve(staging, 'manifest.json'), variantRoot: staging })
})

console.log(`Generated auth brand assets in ${basename(outputRoot)} from versioned project sources.`)
