import type { PersonalEffectRegistry } from './types'

/** Production-reachable boundary; Three.js remains behind each WebGL effect loader. */
export async function loadPersonalEffectRegistry(): Promise<PersonalEffectRegistry> {
  const module = await import('./registry')
  return module.createPersonalEffectRegistry()
}
