const loopPathPrefixes = ['/login', '/oauth', '/auth/oauth', '/api/auth/oauth']

export function resolveSafeRedirect(
  candidate: unknown,
  applicationOrigin = typeof window === 'undefined' ? 'http://localhost' : window.location.origin,
): string {
  if (typeof candidate !== 'string' || !candidate.startsWith('/') || candidate.startsWith('//')) return '/'
  try {
    const target = new URL(candidate, applicationOrigin)
    if (target.origin !== applicationOrigin) return '/'
    const normalizedPath = decodeURIComponent(target.pathname).toLowerCase()
    if (normalizedPath.startsWith('//') || normalizedPath.startsWith('/\\')) return '/'
    if (loopPathPrefixes.some((prefix) =>
      normalizedPath === prefix || normalizedPath.startsWith(`${prefix}/`)
    )) return '/'
    return `${target.pathname}${target.search}${target.hash}`
  } catch {
    return '/'
  }
}
