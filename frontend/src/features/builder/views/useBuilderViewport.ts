import { computed, type ComputedRef } from 'vue'
import { useMediaQuery, useWindowSize } from '@vueuse/core'

import type { BreakpointId } from '../core/types'

export interface BuilderViewport {
  width: Readonly<ReturnType<typeof useWindowSize>['width']>
  mode: ComputedRef<BreakpointId>
  isDesktop: ComputedRef<boolean>
  isTablet: ComputedRef<boolean>
  isMobile: ComputedRef<boolean>
}

/** Uses the editor's product breakpoints and delegates listener cleanup to VueUse. */
export function useBuilderViewport(): BuilderViewport {
  const { width } = useWindowSize()
  const isDesktop = useMediaQuery('(min-width: 1200px)')
  const isTablet = useMediaQuery('(min-width: 768px) and (max-width: 1199px)')
  const isMobile = computed(() => !isDesktop.value && !isTablet.value)
  const mode = computed<BreakpointId>(() =>
    isDesktop.value ? 'desktop' : isTablet.value ? 'tablet' : 'mobile',
  )
  return { width, mode, isDesktop, isTablet, isMobile }
}
