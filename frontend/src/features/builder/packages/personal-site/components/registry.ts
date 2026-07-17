import type { EditorComponentDescriptor } from '../../types'
import {
  CORE_COMPONENT_IDS,
  personalCoreDescriptors,
} from './core/descriptors'
import {
  SHOWCASE_COMPONENT_IDS,
  personalShowcaseDescriptors,
} from './showcase/descriptors'

/** The exact public business-component catalog, excluding builder layout primitives. */
export const PERSONAL_SITE_BUSINESS_COMPONENT_IDS = Object.freeze([
  ...CORE_COMPONENT_IDS,
  ...SHOWCASE_COMPONENT_IDS,
] as const)

/** Returns independently owned editor descriptors in stable catalog order. */
export function personalSiteBusinessDescriptors(): EditorComponentDescriptor[] {
  return [
    ...personalCoreDescriptors(),
    ...personalShowcaseDescriptors(),
  ]
}
