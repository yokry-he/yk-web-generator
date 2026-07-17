import { readFile } from 'node:fs/promises'

const manifestUrl = new URL('../dist/.vite/manifest.json', import.meta.url)
const manifest = JSON.parse(await readFile(manifestUrl, 'utf8'))
const effectSources = [
  'src/features/builder/packages/personal-site/effects/webgl/particleField.ts',
  'src/features/builder/packages/personal-site/effects/webgl/shaderGradient.ts',
  'src/features/builder/packages/personal-site/effects/webgl/imageDistortion.ts',
  'src/features/builder/packages/personal-site/effects/webgl/projectOrbit.ts',
]
const threeSource = 'node_modules/three/build/three.module.js'

function requiredEntry(source) {
  const entry = manifest[source]
  if (entry === undefined) throw new Error(`WebGL bundle manifest is missing ${source}`)
  return entry
}

const three = requiredEntry(threeSource)
if (three.isDynamicEntry !== true || typeof three.file !== 'string') {
  throw new Error('Three.js must remain an independent dynamic bundle entry')
}

for (const source of effectSources) {
  const entry = requiredEntry(source)
  if (entry.isDynamicEntry !== true || typeof entry.file !== 'string') {
    throw new Error(`${source} must remain an independent dynamic bundle entry`)
  }
  if (!entry.dynamicImports?.includes(threeSource)) {
    throw new Error(`${source} must load Three.js dynamically`)
  }
}

const mainSource = 'index.html'
const visited = new Set()
function assertStaticGraphExcludesThree(source) {
  if (source === threeSource) throw new Error('The non-WebGL main entry statically reaches Three.js')
  if (visited.has(source)) return
  visited.add(source)
  const entry = requiredEntry(source)
  for (const imported of entry.imports ?? []) assertStaticGraphExcludesThree(imported)
}
assertStaticGraphExcludesThree(mainSource)

console.log('Verified lazy WebGL effect and Three.js bundle boundaries.')
