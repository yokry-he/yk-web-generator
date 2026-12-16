export function builderValuesEqual(left: unknown, right: unknown): boolean {
  const work: Array<[unknown, unknown]> = [[left, right]]
  while (work.length > 0) {
    const [a, b] = work.pop()!
    if (Object.is(a, b)) continue
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
    if (Array.isArray(a) !== Array.isArray(b)) return false
    const aKeys = Object.keys(a)
    const bKeys = Object.keys(b)
    if (aKeys.length !== bKeys.length || aKeys.some((key) => !Object.hasOwn(b, key))) return false
    for (const key of aKeys) work.push([(a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]])
  }
  return true
}
