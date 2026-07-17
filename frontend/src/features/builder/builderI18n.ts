import { i18n } from '../../i18n'

export function builderT(
  key: string,
  values?: Record<string, string | number>,
): string {
  return values === undefined
    ? i18n.global.t(key)
    : i18n.global.t(key, values)
}
