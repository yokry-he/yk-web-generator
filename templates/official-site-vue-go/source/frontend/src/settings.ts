declare global {
  interface Window {
    siteSettings: { values: Record<string, string>; themes: { id: string; label: string }[] }
  }
}
export const { values, themes } = window.siteSettings

export function publicLink(value: string, fallback = ''): string {
  if (/^#[\w-]+$/.test(value) || /^\/(?![\/\\])/.test(value)) return value
  try {
    const url = new URL(value)
    if (['https:', 'http:', 'mailto:'].includes(url.protocol)) return url.href
  } catch { /* An optional link can be empty. */ }
  return fallback
}
