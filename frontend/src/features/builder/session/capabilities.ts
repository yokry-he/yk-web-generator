import type { BreakpointId } from '../core/types'

/** Capabilities that schema-driven inspector fields may explicitly require. */
export type InspectorCapability = 'content' | 'layout'

const desktopCapabilities = Object.freeze({
  nestedMove: true,
  reorder: true,
  content: true,
  layout: true,
  theme: true,
  history: true,
  version: true,
} as const)

const tabletCapabilities = Object.freeze({
  nestedMove: false,
  reorder: true,
  content: true,
  layout: 'limited',
  theme: true,
  history: true,
  version: true,
} as const)

const mobileCapabilities = Object.freeze({
  nestedMove: false,
  reorder: false,
  content: true,
  layout: 'limited',
  theme: true,
  history: true,
  version: true,
} as const)

export const EDITOR_CAPABILITIES = Object.freeze({
  desktop: desktopCapabilities,
  tablet: tabletCapabilities,
  mobile: mobileCapabilities,
} as const)

export function capabilityFor(device: BreakpointId) {
  if (!Object.hasOwn(EDITOR_CAPABILITIES, device)) {
    throw new Error('builder_capability_forbidden')
  }

  return EDITOR_CAPABILITIES[device]
}
