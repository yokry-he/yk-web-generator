import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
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
  return {
    plugins: [vue()],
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
