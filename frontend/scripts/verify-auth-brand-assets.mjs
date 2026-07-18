import { resolve } from 'node:path'

import { verifyAuthBrandCatalog } from './auth-brand-assets.mjs'

const frontendRoot = resolve(import.meta.dirname, '..')
const manifest = await verifyAuthBrandCatalog({ frontendRoot })
console.log(`Verified ${manifest.assets.length} auth brand sources and ${manifest.assets.flatMap((asset) => asset.variants).length} metadata-free derivatives.`)
