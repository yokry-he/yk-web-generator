import { expandBusinessPages, expandProjectPage } from '../core/projectComponents'
import { businessDocumentQueryIDs, type BusinessRows } from '../core/businessRepeat'
import { boundPage } from '../canvas/boundPage'
import { isManagementPage } from '../core/managementPage'
import type { BuilderDocument } from '../core/types'

type PreviewQuery = (documentId: string, queryId: string, publicOnly: boolean) => Promise<{ rows: Record<string, string>[] }>

async function exportPages(document: BuilderDocument, preview?: PreviewQuery) {
  const queryIds = businessDocumentQueryIDs(document)
  if (!queryIds.length) return document.pages.map(page => expandProjectPage(page, document.projectComponents).page)
  const read = preview ?? (await import('../business/api')).createBusinessApi().preview
  const rows: BusinessRows = Object.create(null)
  for (const id of queryIds) rows[id] = (await read(document.id, id, true)).rows
  const { personalSiteComponentRegistry } = await import('../packages/personal-site/components/registry')
  return expandBusinessPages(document, rows, personalSiteComponentRegistry())
}

export async function buildVisitorSite(document: BuilderDocument, initialPageId?: string, preview?: PreviewQuery): Promise<string> {
  if (document.templatePackageId !== 'personal-site' || document.templatePackageVersion !== '1.0.0' || !document.pages.length) {
    throw new Error('Unsupported site package')
  }
  const response = await fetch(import.meta.env.BASE_URL + 'site-visitor/personal-site-1.0.0.html')
  if (!response.ok) throw new Error('Could not load the visitor runtime')
  const html = await response.text()
  const marker = '>__SITE_DOCUMENT__</script>'
  if (!html.includes(marker)) throw new Error('Invalid visitor runtime')
  const publicPages = document.pages.filter(page => !isManagementPage(page))
  const publicDocument = { ...document, pages: publicPages }
  const publicPageId = publicPages.some(page => page.id === initialPageId) ? initialPageId : undefined
  const data = JSON.stringify({ initialPageId: publicPageId, pages: (await exportPages(publicDocument, preview)).map(page => boundPage(page, document.dataSources, true)), globalSettings: document.globalSettings }).replace(/</g, '\\u003c')
  return html.replace(marker, () => '>' + data + '</script>')
}

export function downloadSite(html: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
