// 浏览器直接生成 ustar。路径只来自工程模板和内部素材键，项目名及图层文字仅写入 JSON。
type Entry = string | Blob
const encoder = new TextEncoder()
const padding = new Uint8Array(1024)

function header(path: string, size: number) {
  const buffer = new Uint8Array(512)
  const name = 'studio-site/' + path
  if (name.length > 99 || !/^[\w./-]+$/.test(path) || path.split('/').some((p) => !p || p === '..' || p === '.'))
    throw new Error('交付包文件名不合法')
  function octal(at: number, width: number, value: number) {
    const digits = value.toString(8)
    if (digits.length >= width) throw new Error('交付文件过大')
    buffer.set(encoder.encode(digits.padStart(width - 1, '0')), at)
  }
  buffer.set(encoder.encode(name))
  octal(100, 8, 0o644)
  octal(108, 8, 0)
  octal(116, 8, 0)
  octal(124, 12, size)
  octal(136, 12, 0)
  buffer.fill(32, 148, 156)
  buffer[156] = 48
  buffer.set(encoder.encode('ustar\x0000'), 257)
  const checksum = buffer.reduce((a, b) => a + b, 0)
  buffer[154] = 0
  octal(148, 7, checksum)
  return buffer
}

export async function archive(files: ReadonlyMap<string, Entry>) {
  const parts: BlobPart[] = []
  for (const path of [...files.keys()].sort()) {
    const file = files.get(path)!
    const blob = typeof file === 'string' ? new Blob([file]) : file
    parts.push(header(path, blob.size), blob, padding.subarray(0, (512 - (blob.size % 512)) % 512))
  }
  const tar = new Blob([...parts, padding], { type: 'application/x-tar' })
  if (typeof CompressionStream === 'undefined') return { blob: tar, extension: 'tar' }
  const stream = tar.stream().pipeThrough(new CompressionStream('gzip'))
  return { blob: await new Response(stream).blob(), extension: 'tar.gz' }
}
