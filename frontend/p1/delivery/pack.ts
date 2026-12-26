import type { Project } from '../studio'
import { assetUrl } from '../designer/canvasStyle'
import { archive } from './archive'
import { planDelivery } from './manifest'
import { runtimeExample, type RuntimeOptions } from './runtimeOptions'

// 模板作为惰性模块随工作台版本发布，不读取本机环境文件，也不打包整个编辑器。
const template = import.meta.glob<string>(
  [
    '../../delivery/{index.html,main.ts,README.md,ignore.txt,tsconfig.json,vite.config.mjs,package.json,package-lock.json,release.mjs,release.test.mjs}',
    '../../delivery/server/{go.mod,*.go}',
    '../../delivery/ops/*.{mjs,css,html,js}',
    '../../delivery/server/business/*.{go,html,css,js}',
    '../../delivery/server/cms/*.{go,html,css,js,md}',
    '../../../backend/internal/studioproject/cms/model.go',
    '../../../docs/ia/{runtime,release,P8.6}.md',
  ],
  { query: '?raw', import: 'default', eager: true },
)
export const runtime = import.meta.glob<string>(
  [
    '../designer/{CanvasSurface,CanvasNode,InstanceView,WidgetBlock,BookingPreview,FormBlock,FormRecords,FlowNotice}.vue',
    '../designer/{canvas,appearance}.css',
    '../designer/appearanceStyle.ts',
    '../designer/presentation.ts',
    '../designer/{publicDataset,dataset,feedRows}.ts',
    './publicSnapshots.ts',
    '../designer/PresentedPage.vue',
    '../designer/gradientLayers.ts',
    '../designer/shape.ts',
    '../designer/{richText,textEditing,collections}.ts',
    '../designer/{responsive,containerLayout,borders}.ts',
    '../designer/{model,canvasStyle,booking,canvasDrop,canvasKeys,buttonStates,inspector,media,engine,bindings,variables,instances,widgets,useWidgetFocus,interaction,flowRuntime,visitor,motion,motionRuntime,appearance,designSystem}.ts',
    '../visitor/*.{ts,vue}',
    '!../visitor/*.test.ts',
  ],
  { query: '?raw', import: 'default', eager: true },
)
const json = (data: unknown) => JSON.stringify(data, null, 2) + '\n'

export async function pack(source: Project, assets: Record<string, string>, signal: AbortSignal, options?: RuntimeOptions) {
  const { site, bookings, forms, snapshots } = planDelivery(source)
  const files = new Map<string, string | Blob>()
  files.set('runtime.example', runtimeExample(snapshots, options))
  for (const [key, body] of Object.entries(template)) {
    if (key.endsWith('/cms/model.go')) {
      files.set('server/cms/model.go', body)
      continue
    }
    if (key.startsWith('../../../docs/ia/')) {
      const name = key.endsWith('/runtime.md')
        ? 'BUSINESS.md'
        : key.endsWith('/release.md')
          ? 'RELEASE.md'
          : 'OPERATIONS.md'
      files.set(name, body)
      continue
    }
    const path = key.slice('../../delivery/'.length)
    files.set(path === 'ignore.txt' ? '.gitignore' : path === 'main.ts' ? 'src/main.ts' : path, body)
  }
  for (const [key, body] of Object.entries(runtime)) files.set(
    key.startsWith('./') ? 'src/delivery/' + key.slice(2) : 'src/' + key.slice(3), body,
  )
  for (const key of [
    'src/main.ts',
    'package-lock.json',
    'release.mjs',
    'OPERATIONS.md',
    'ops/server.mjs',
    'ops/app.mjs',
    'ops/index.html',
    'ops/view.html',
    'ops/ops.css',
    'ops/monitor.mjs',
    'ops/github.mjs',
    'README.md',
    'server/main.go',
    'server/snapshots.go',
    'src/delivery/publicSnapshots.ts',
    'src/designer/CanvasSurface.vue',
  ]) {
    if (!files.has(key)) throw new Error('交付模板不完整')
  }
  for (const key of site.builtins) {
    const url = assetUrl(assets, key)
    if (!url || !/^[a-z]+$/.test(key)) throw new Error('图片还未就绪')
    const response = await fetch(url, { signal })
    const image = await response.blob()
    if (!response.ok || image.type !== 'image/webp' || !image.size) throw new Error('图片读取失败')
    files.set('public/media/' + key + '.webp', image)
  }
  files.set('src/site.json', json(site))
  files.set('server/collections.json', json(source.design?.collections ?? []))
  files.set('server/forms.json', json(forms))
  files.set('server/services.json', json({ booking: !!bookings, forms: !!forms.length }))
  // 蓝图与版本只留在接手工程内，不进入访客静态目录。
  const { goal, roles, rules, data } = source
  files.set('blueprint.json', json({ goal, roles, rules, data }))
  files.set(
    'delivery.json',
    json({
      projectId: source.id,
      schemaVersion: 1,
      generator: 'studio-1',
      revision: source.revision ?? source.updated,
    }),
  )
  signal.throwIfAborted()
  return archive(files)
}
