// Only the standalone visitor build embeds the trusted package image catalog.
declare const __VISITOR_IMAGES__: Record<string, string>
export function packageImage(source: string): string {
  if (typeof __VISITOR_IMAGES__ !== 'undefined' && Object.hasOwn(__VISITOR_IMAGES__, source)) {
    return __VISITOR_IMAGES__[source]
  }
  return source
}
