import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { defineConfig, runnerImport } from 'vite'
import vue from '@vitejs/plugin-vue'

// 手动接管源码后仍按设计器规则校验，配置错误不能生成候选版本。
export default defineConfig(async () => {
  const {
    module: { specification },
  } = await runnerImport('./src/visitor/specification.ts')
  const site = JSON.parse(readFileSync('src/site.json', 'utf8'))
  const plan = specification(site.design)
  const forms = readFileSync('server/forms.json')
  if (
    !isDeepStrictEqual(plan.forms, JSON.parse(forms)) ||
    !isDeepStrictEqual(plan.services, JSON.parse(readFileSync('server/services.json', 'utf8')))
  )
    throw new Error('表单或服务配置与站点设计不一致，请同步更新 server 目录中的配置。')
  if (!isDeepStrictEqual(plan.builtins, site.builtins)) throw new Error('图片清单与站点设计不一致。')
  for (const key of plan.builtins) {
    if (!/^[a-z]+$/.test(key)) throw new Error('内置图片标识无效。')
    const image = readFileSync('public/media/' + key + '.webp')
    if (image.toString('ascii', 8, 12) !== 'WEBP') throw new Error('内置图片格式错误。')
  }
  const { module: { publicSnapshots, collectionFeeds } } = await runnerImport('./src/delivery/publicSnapshots.ts')
  const { module: { validateCollections } } = await runnerImport('./src/designer/collections.ts')
  const models = JSON.parse(readFileSync('server/collections.json','utf8'))
  validateCollections(models)
  const charts = collectionFeeds(site.design, models)
  const snapshots = publicSnapshots(site.design)
  for (const item of snapshots) {
    if (item.reason) console.warn('仅支持外部反代：' + item.feed + '（' + item.reason + '）')
  }
  const available = snapshots.filter(item => !item.reason)
  return {
    plugins: [vue(), {
      name: 'studio-public-snapshots',
      // 与页面同次生成，避免把整份站点配置或未启用的接口文件放进静态目录。
      writeBundle() {
        const data = Object.fromEntries(available.map(item => [item.feed, item.rows]))
        writeFileSync('server/public-datasets.json', JSON.stringify(data))
        writeFileSync('server/public-charts.json', JSON.stringify(charts))
      },
    }],
    define: {
      'import.meta.env.STUDIO_FORM_SCHEMA': JSON.stringify(createHash('sha256').update(forms).digest('hex')),
    },
    build: {
      outDir: 'server/dist',
      emptyOutDir: true,
      // 实时切换版本后，已打开的旧页面也能首次进入预约页。
      rollupOptions: { output: { inlineDynamicImports: plan.services.booking } },
    },
  }
})
