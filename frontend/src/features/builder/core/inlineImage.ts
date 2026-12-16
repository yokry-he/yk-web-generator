// User images are rasterized before entering the versioned document.
export const maxImageBytes = 48 * 1024
const jpegPrefix = 'data:image/jpeg;base64,'

export function isInlineImage(value: string): boolean {
  if (!value.startsWith(jpegPrefix) || value.length > jpegPrefix.length + 4 * Math.ceil(maxImageBytes / 3)) return false
  const data = value.slice(jpegPrefix.length)
  if (data.length % 4 !== 0 || !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(data)) return false
  try {
    const tail = atob(data.slice(-8))
    return tail.endsWith('\xff\xd9')
  } catch { return false }
}
