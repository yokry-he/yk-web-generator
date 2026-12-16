import { isInlineImage } from '../../../../core/inlineImage'
import { packageImage } from '../../runtime/image'

export function safeRoute(value: string): string | undefined {
  const route = value.trim()
  if (!route.startsWith('/') || route.startsWith('//') || /[\\\u0000-\u001f\u007f]/u.test(route)) return undefined
  return route
}

export function safeProjectRoute(slug: string): string | undefined {
  const projectSlug = slug.trim()
  if (projectSlug === '') return undefined
  try {
    return safeRoute(`/projects/${encodeURIComponent(projectSlug)}`)
  } catch {
    // encodeURIComponent rejects malformed UTF-16 such as isolated surrogates.
    return undefined
  }
}

export function safeImageSource(value: string): string | undefined {
  const source = value.trim()
  if (isInlineImage(source)) return source
  if (safeRoute(source) !== undefined) return packageImage(source)
  try {
    const parsed = new URL(source)
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.username === '' && parsed.password === '') {
      return parsed.href
    }
  } catch {
    // Invalid user-authored assets are omitted while the surrounding content remains readable.
  }
  return undefined
}

export function safeAccessibleImageSource(value: string, alternativeText: string): string | undefined {
  if (alternativeText.trim() === '') return undefined
  return safeImageSource(value)
}
