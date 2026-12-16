<script lang="ts">
import type { BuilderApiClient as RuntimeBuilderApiClient } from '../api/types'
import type { TemplatePackageProvider as RuntimeTemplatePackageProvider } from '../packages/provider'
import type { RecoveryStorage } from '../session/recovery'
import type { Component, ShallowRef } from 'vue'
import type { BuilderRecoveryPayload } from '../session/recovery'

export interface BuilderEditorRuntime {
  createApiClient: () => RuntimeBuilderApiClient
  packageProvider: RuntimeTemplatePackageProvider
  storage?: RecoveryStorage
  featureEnabled?: boolean
  loadDragProvider?: () => Promise<Component>
  downloadRecovery?: (serialized: string, filename: string) => void | Promise<void>
}
</script>

<script setup lang="ts">
import { isManagementComponent } from '../core/managementPage'
import {
  computed,
  defineComponent,
  markRaw,
  nextTick,
  onBeforeUnmount,
  provide,
  ref,
  shallowRef,
  toRaw,
  watch,
} from 'vue'
import { NButton, NDrawer, NDrawerContent } from 'naive-ui'
import { isNavigationFailure, onBeforeRouteLeave } from 'vue-router'

import { createBuilderApiClient } from '../api/client'
import { BUILDER_EDIT_PERMISSION, BuilderApiError, type BuilderApiClient, type BuilderDocumentEnvelope } from '../api/types'
import { businessPreviewKey } from '../business/previewContext'
import { createBusinessPreview } from '../business/useBusinessPreview'
import { businessQueryIDs } from '../core/businessRepeat'
import DraftSitePreview from '../visitor/DraftSitePreview.vue'
import { createProjectInstance, PROJECT_INSTANCE } from '../core/projectComponents'
import type { PaletteDrop } from '../dnd/palette'
import { createComponentNode, createPaletteNode } from '../canvas/createComponentNode'
import BuilderCanvas from '../canvas/BuilderCanvas.vue'
import { cloneBuilderValue, findBuilderNode, type PublicBuilderCommand } from '../core/commands'
import type { BreakpointId, BuilderPage } from '../core/types'
import { planDrop } from '../dnd/planner'
import type { BuilderDropOperation } from '../dnd/types'
import BuilderInspector from '../inspector/BuilderInspector.vue'
import { createDefaultBuilderPackageProvider } from '../packages/defaultProvider'
import type { InspectorField, TemplatePackage } from '../packages/types'
import { inspectorValuesEqual } from '../inspector/value'
import { clearRecovery, exportRecovery, memoryRecoveryStorage, saveRecovery } from '../session/recovery'
import { capabilityFor, capabilityForViewport } from '../session/capabilities'
import { authorizeMoveNode } from '../session/moveAuthorization'
import { createBuilderSession, type BuilderSession } from '../session/session'
import { BuilderSessionTransportError } from '../session/types'
import { useWorkspaceContext } from '../../workspace/workspaceContext'
import { i18n } from '../../../i18n'
import { builderT } from '../builderI18n'
import BuilderMobileActions from './BuilderMobileActions.vue'
import BuilderResourcePanel, { type BuilderResourceKind } from './BuilderResourcePanel.vue'
import BuilderToolRail, { type BuilderRailAction } from './BuilderToolRail.vue'
import BuilderTopbar from './BuilderTopbar.vue'
import BuilderConflictDialog from './BuilderConflictDialog.vue'
import BuilderRecoveryDialog from './BuilderRecoveryDialog.vue'
import BuilderVersionDrawer, { type BuilderVersionSnapshot } from './BuilderVersionDrawer.vue'
import SavePersonalTemplateDialog from './SavePersonalTemplateDialog.vue'
import { useBuilderViewport } from './useBuilderViewport'
import '../styles/editor.css'

const BuilderDndPassthrough = defineComponent({
  name: 'BuilderDndPassthrough',
  emits: ['drop', 'insert'],
  setup(_props, { slots }) { return () => slots.default?.() },
})

const props = defineProps<{ documentId: string; runtime?: BuilderEditorRuntime }>()
const workspace = useWorkspaceContext()
const viewport = useBuilderViewport()
const repositoryIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const safeRequestIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const defaultPackageProvider = createDefaultBuilderPackageProvider({
  development: import.meta.env.DEV,
  acceptancePackageEnabled: import.meta.env.VITE_BUILDER_ACCEPTANCE_PACKAGE_ENABLED === 'true',
})
const MAX_CLONED_PAGE_NODES = 1000
const MAX_CLONED_PAGE_DEPTH = 64
const MAX_CLONED_PAGE_BYTES = 192 * 1024

type ViewState = 'redirecting' | 'loading' | 'ready' | 'read-only' | 'not-found' | 'unavailable'
const viewState = ref<ViewState>('loading')
const stateMessage = ref('')
const projectName = ref('')
const requestId = ref('')
const session = shallowRef<BuilderSession | null>(null)
const api = shallowRef<BuilderApiClient | null>(null)
const templatePackage = shallowRef<TemplatePackage | null>(null)
const selectedPageId = ref('')
const selectedNodeId = ref<string | null>(null)
const resourceKind = ref<BuilderResourceKind | null>('pages')
const inspectorExpanded = ref(false)
const resourceDrawerOpen = ref(false)
const inspectorDrawerOpen = ref(false)
const previewing = ref(false)
const previewBreakpoint = ref<BreakpointId>(viewport.mode.value)
const zoom = ref(100)
const transientNotice = ref('')
const versionDrawerOpen = ref(false)
const conflictDialogOpen = ref(false)
const conflictPending = ref(false)
const recoveryDialogOpen = ref(false)
const recoveryPayload = ref<BuilderRecoveryPayload | null>(null)
const saveTemplateDialogOpen = ref(false)
const dialogTrigger = ref<HTMLElement | undefined>(undefined)
const dragProvider: ShallowRef<Component | null> = shallowRef(null)
const dragProviderFailed = ref(false)
const resourceTrigger = ref<HTMLElement | null>(null)
const inspectorTrigger = ref<HTMLElement | null>(null)
let loadGeneration = 0
let dragProviderGeneration = 0

const sessionAvailable = computed(() => workspace.platformSession.value !== null)
const canEditVersions = computed(() => workspace.platformSession.value?.permissions?.some(permission => permission.code === BUILDER_EDIT_PERMISSION) === true)
const actorId = computed(() => workspace.platformSession.value?.user.id?.trim() ?? '')
const featureEnabled = computed(() =>
  props.runtime?.featureEnabled ?? import.meta.env.VITE_BUILDER_EDITOR_ENABLED !== 'false',
)

function defaultRecoveryStorage(): { storage: RecoveryStorage; persistent: boolean } {
  if (typeof window === 'undefined') return { storage: memoryRecoveryStorage(), persistent: false }
  try {
    return { storage: window.localStorage, persistent: true }
  } catch {
    return { storage: memoryRecoveryStorage(), persistent: false }
  }
}

const defaultRecovery = defaultRecoveryStorage()
const defaultRuntime = markRaw<BuilderEditorRuntime>({
  createApiClient: createBuilderApiClient,
  packageProvider: defaultPackageProvider,
  storage: defaultRecovery.storage,
})
const activeRuntime = computed<BuilderEditorRuntime>(() => props.runtime === undefined ? defaultRuntime : toRaw(props.runtime))
const sessionState = computed(() => session.value?.state.value)
const document = computed(() => sessionState.value?.optimistic)
provide(businessPreviewKey, createBusinessPreview(() => viewState.value === 'ready' ? document.value?.id : undefined))
const supportsVisitorSite = computed(() => document.value?.templatePackageId === 'personal-site'
  && document.value.templatePackageVersion === '1.0.0')
const selectedPage = computed(() =>
  document.value?.pages.find((page) => page.id === selectedPageId.value) ?? document.value?.pages[0],
)
const activeRailAction = computed<BuilderRailAction | null>(() => resourceKind.value)
const historyAvailable = computed(() => capabilityFor(viewport.mode.value).history)
const previewViewportWidth = computed(() => previewBreakpoint.value === 'mobile'
  ? '390px'
  : previewBreakpoint.value === 'tablet'
    ? '768px'
    : 'min(100%, 1200px)')

async function loadDragProvider(): Promise<void> {
  const generation = ++dragProviderGeneration
  if (viewState.value !== 'ready' || viewport.isMobile.value || previewing.value || dragProvider.value !== null) return
  dragProviderFailed.value = false
  const loader = activeRuntime.value.loadDragProvider
    ?? (async () => (await import('../dnd/BuilderDragProvider.vue')).default)
  try {
    const loaded = await loader()
    if (generation !== dragProviderGeneration || viewport.isMobile.value || previewing.value) return
    dragProvider.value = markRaw(loaded)
  } catch {
    if (generation !== dragProviderGeneration || viewport.isMobile.value || previewing.value) return
    dragProviderFailed.value = true
  }
}

function safeRequestId(value: string): string {
  return safeRequestIdPattern.test(value) ? value : ''
}

function mapOperationAuthorizationError(error: unknown): boolean {
  if (!(error instanceof BuilderApiError || error instanceof BuilderSessionTransportError)) return false
  const unauthorized = error.status === 401 || error.code === 'unauthorized' || error.code === 'token_expired'
  const forbidden = error.status === 403 || error.code === 'permission_denied' || error.code === 'forbidden'
  if (!unauthorized && !forbidden) return false
  viewState.value = 'read-only'
  stateMessage.value = builderT(unauthorized
    ? 'builder.editor.authExpiredRetained'
    : 'builder.editor.forbiddenRetained')
  requestId.value = safeRequestId(error.requestId)
  return true
}

function disposeSession(): void {
  session.value?.dispose()
  session.value = null
  api.value = null
  templatePackage.value = null
}

function closeWorkflows(): void {
  versionDrawerOpen.value = false
  conflictDialogOpen.value = false
  conflictPending.value = false
  recoveryDialogOpen.value = false
  recoveryPayload.value = null
  saveTemplateDialogOpen.value = false
}

async function redirectToTemplates(): Promise<void> {
  viewState.value = 'redirecting'
  await workspace.router.replace('/templates')
}

function sessionTransport(client: BuilderApiClient, initial: BuilderDocumentEnvelope, actor: string) {
  return {
    initial,
    actorId: actor,
    applyCommands: client.applyCommands.bind(client),
    getDocument: client.getDocument.bind(client),
  }
}

async function loadDocument(): Promise<void> {
  const generation = ++loadGeneration
  disposeSession()
  closeWorkflows()
  requestId.value = ''
  stateMessage.value = ''
  projectName.value = ''
  if (!featureEnabled.value) {
    await redirectToTemplates()
    return
  }
  if (!repositoryIdPattern.test(props.documentId)) {
    viewState.value = 'unavailable'
    stateMessage.value = builderT('builder.editor.invalidDocument')
    return
  }
  if (!sessionAvailable.value || actorId.value === '') {
    viewState.value = 'read-only'
    stateMessage.value = builderT('builder.editor.authUnavailable')
    return
  }
  viewState.value = 'loading'
  const runtime = activeRuntime.value
  const client = runtime.createApiClient()
  try {
    const envelope = await client.getDocument(props.documentId)
    if (generation !== loadGeneration) return
    const loadedPackage = markRaw(toRaw(runtime.packageProvider).require(
      envelope.document.templatePackageId,
      envelope.document.templatePackageVersion,
    ))
    const nextSession = createBuilderSession({
      api: sessionTransport(client, envelope, actorId.value),
      registry: loadedPackage.components,
      storage: runtime.storage ?? defaultRecovery.storage,
      onOperationError: (error) => {
        if (generation === loadGeneration) mapOperationAuthorizationError(error)
      },
    })
    if (generation !== loadGeneration) {
      nextSession.dispose()
      return
    }
    projectName.value = envelope.projectName ?? ''
    api.value = client
    templatePackage.value = loadedPackage
    session.value = nextSession
    selectedPageId.value = nextSession.state.value.selectedPageId
    selectedNodeId.value = nextSession.state.value.selectedNodeId
    viewState.value = 'ready'
    const recovered = nextSession.recovery()
    if (recovered !== null) {
      recoveryPayload.value = recovered
      recoveryDialogOpen.value = true
    }
    if ((props.runtime === undefined || runtime.storage === undefined) && !defaultRecovery.persistent) {
      transientNotice.value = builderT('builder.editor.storageUnavailable')
    }
  } catch (error) {
    if (generation !== loadGeneration) return
    if (error instanceof BuilderApiError && (error.status === 401 || error.code === 'unauthorized' || error.code === 'token_expired')) {
      viewState.value = 'read-only'
      stateMessage.value = builderT('builder.editor.authExpired')
      requestId.value = safeRequestId(error.requestId)
    } else if (error instanceof BuilderApiError && (error.status === 403 || error.code === 'permission_denied' || error.code === 'forbidden')) {
      viewState.value = 'read-only'
      stateMessage.value = builderT('builder.editor.forbidden')
      requestId.value = safeRequestId(error.requestId)
    } else if (error instanceof BuilderApiError && (error.status === 404 || error.code === 'document_not_found')) {
      viewState.value = 'not-found'
      stateMessage.value = builderT('builder.editor.notFound')
      requestId.value = safeRequestId(error.requestId)
    } else {
      viewState.value = 'unavailable'
      stateMessage.value = error instanceof Error && error.message.startsWith('Unsupported template package')
        ? builderT('builder.editor.packageUnavailable')
        : builderT('builder.editor.unavailable')
      requestId.value = error instanceof BuilderApiError ? safeRequestId(error.requestId) : ''
    }
  }
}

const authAvailable = computed(() => sessionAvailable.value && actorId.value !== '')

watch(() => sessionState.value?.conflict, (conflict) => {
  if (conflict !== null && conflict !== undefined && viewState.value === 'ready') {
    conflictDialogOpen.value = true
  }
})

watch(
  [() => props.documentId, actorId, authAvailable, featureEnabled, () => props.runtime],
  () => { void loadDocument() },
  { immediate: true },
)

watch(
  [viewport.isMobile, previewing, () => props.runtime, viewState],
  ([mobile, preview, , state], previous) => {
    const runtimeChanged = previous !== undefined && previous[2] !== props.runtime
    if (runtimeChanged) dragProvider.value = null
    if (mobile || preview || state !== 'ready') {
      dragProviderGeneration += 1
      return
    }
    void loadDragProvider()
  },
  { immediate: true },
)

watch(viewport.mode, async (mode, previous) => {
  previewBreakpoint.value = mode
  if (previous !== undefined) {
    const focusTarget = inspectorDrawerOpen.value ? inspectorTrigger.value : resourceDrawerOpen.value ? resourceTrigger.value : null
    resourceDrawerOpen.value = false
    inspectorDrawerOpen.value = false
    if (focusTarget !== null) await nextTick(() => focusTarget.focus())
  }
}, { immediate: true })

watch(document, (current) => {
  if (current === undefined || current.pages.length === 0) return
  if (!current.pages.some((page) => page.id === selectedPageId.value)) selectedPageId.value = current.pages[0]!.id
  if (selectedNodeId.value !== null && findBuilderNode(current, selectedNodeId.value) === undefined) selectedNodeId.value = null
})

function inspectorTargetAuthorized(command: PublicBuilderCommand): boolean {
  if (!['UpdateProps', 'BindDataSource', 'UpdateResponsiveValue', 'UpdateVisibility', 'UpdateEffects'].includes(command.type)) {
    return true
  }
  const currentDocument = document.value
  const pkg = templatePackage.value
  if (currentDocument === undefined || pkg === null || !('nodeId' in command)) return false
  const node = findBuilderNode(currentDocument, command.nodeId)
  const descriptor = node === undefined ? undefined : pkg.editorComponents.get(node.componentType)
  if (node === undefined || descriptor === undefined || descriptor.version !== node.componentVersion) return false
  if (command.type === 'UpdateProps') {
    if (isManagementComponent(node.componentType)) return !command.removeKeys?.length && Object.keys(command.patch).every(key => key === 'actionId')
    if (node.componentType === PROJECT_INSTANCE) return !command.removeKeys?.length && Object.keys(command.patch).every(key => key === 'values' || key === 'repeat')
    return Object.keys(command.patch).every((property) => descriptor.inspector.some((field) =>
      field.target.type === 'UpdateProps' && field.target.property === property))
  }
  if (command.type === 'BindDataSource') {
    return descriptor.inspector.some((field) =>
      field.target.type === 'BindDataSource' && field.target.property === command.property &&
      (command.binding === null || field.target.sourceId === command.binding.sourceId))
  }
  if (command.type === 'UpdateResponsiveValue') {
    return descriptor.inspector.some((field) =>
      field.target.type === 'UpdateResponsiveValue' && field.target.property === command.property)
  }
  if (command.type === 'UpdateVisibility') {
    return descriptor.inspector.some((field) => field.target.type === 'UpdateVisibility')
  }
  if (command.type !== 'UpdateEffects') return false
  if (new Set(command.effects.map((effect) => effect.id)).size !== command.effects.length) return false
  const before = new Map(node.effects.map((effect) => [effect.id, effect]))
  const after = new Map(command.effects.map((effect) => [effect.id, effect]))
  return [...new Set([...before.keys(), ...after.keys()])].every((effectId) => {
    const previous = before.get(effectId)
    const next = after.get(effectId)
    if (inspectorValuesEqual(previous, next)) return true
    const fields = descriptor.inspector.filter((field): field is InspectorField & {
      target: Extract<InspectorField['target'], { type: 'UpdateEffects' }>
    } => field.target.type === 'UpdateEffects' && field.target.effectId === effectId)
    if (fields.length === 0) return false
    if (previous === undefined || next === undefined) {
      if (!fields.some((field) => field.target.property === 'enabled')) return false
      return next === undefined || next.enabled === true && next.intensity === 'medium' && Object.keys(next.options).length === 0
    }
    if (previous.enabled !== next.enabled && !fields.some((field) => field.target.property === 'enabled')) return false
    if (previous.intensity !== next.intensity && !fields.some((field) => field.target.property === 'intensity')) return false
    const optionKeys = new Set([...Object.keys(previous.options), ...Object.keys(next.options)])
    return [...optionKeys].every((option) =>
      inspectorValuesEqual(previous.options[option], next.options[option]) || fields.some((field) =>
        field.target.property === 'option' && field.target.option === option))
  })
}

function dispatch(command: PublicBuilderCommand): void {
  if (viewState.value !== 'ready' || previewing.value) return
  try {
    const capability = capabilityForViewport(viewport.mode.value, viewport.width.value)
    const authorized = (() => {
      switch (command.type) {
        case 'UpdateProps':
        case 'BindDataSource':
        case 'UpdatePage':
          return capability.content === true
        case 'UpdateResponsiveValue':
          return capability.layout === true
            || capability.layout === 'limited' && command.breakpoint === viewport.mode.value
        case 'UpdateVisibility':
        case 'UpdateEffects':
          return capability.layout === true
        case 'ApplyTheme':
          return capability.theme === true
        case 'MovePage':
          return capability.reorder === true
        case 'SaveProjectComponent':
        case 'AddPage':
        case 'RemovePage':
          return capability.layout === true
        case 'MoveNode': {
          const current = document.value
          const pkg = templatePackage.value
          return current !== undefined && pkg !== null
            && authorizeMoveNode(current, pkg, command, capability)
        }
        case 'InsertNode':
        case 'RemoveNode':
        case 'DuplicateNode':
        case 'WrapNodes':
          return capability.nestedMove === true
      }
    })()
    if (!authorized || !inspectorTargetAuthorized(command)) throw new Error('builder_capability_forbidden')
    session.value?.dispatch(command)
    if (command.type === 'AddPage') selectPage(command.page.id)
    if (command.type === 'InsertNode') selectNode(command.node.id)
    transientNotice.value = ''
  } catch {
    transientNotice.value = builderT('builder.editor.actionError')
  }
}

function selectPage(pageId: string): void {
  if (viewState.value !== 'ready' || previewing.value) return
  if (!document.value?.pages.some((page) => page.id === pageId)) return
  selectedPageId.value = pageId
  selectedNodeId.value = null
}

function selectPageByRoute(route: string): void {
  if (typeof route !== 'string' || !route.startsWith('/') || route.startsWith('//')) return
  const page = document.value?.pages.find((candidate) => {
    if (candidate.routePath === route) return true
    const pattern = candidate.routePath.split('/')
    const actual = route.split('/')
    return pattern.length === actual.length && pattern.every((segment, index) =>
      segment.startsWith(':') ? actual[index] !== '' : segment === actual[index],
    )
  })
  if (page !== undefined) selectPage(page.id)
}

function selectNode(nodeId: string | null): void {
  if (viewState.value !== 'ready' || previewing.value) return
  if (nodeId !== null && document.value !== undefined && findBuilderNode(document.value, nodeId) === undefined) return
  selectedNodeId.value = nodeId
}

function inspectUsage(pageId: string, nodeId: string) {
  selectPage(pageId)
  resourceDrawerOpen.value = false
  inspectCanvasNode(nodeId)
}

function inspectCanvasNode(nodeId: string | null) {
  selectNode(nodeId)
  if (!nodeId || selectedNodeId.value !== nodeId || previewing.value) return
  if (viewport.isDesktop.value) inspectorExpanded.value = true
  else {
    inspectorTrigger.value = window.document.activeElement instanceof HTMLElement ? window.document.activeElement : null
    inspectorDrawerOpen.value = true
  }
}

function applyDocumentTheme(themeId: string): void {
  if (!templatePackage.value?.themeIds.includes(themeId)) return
  dispatch({ type: 'ApplyTheme', themeId })
}

function secureId(prefix: 'bpage' | 'bnode', used: Set<string>): string {
  if (typeof globalThis.crypto?.randomUUID !== 'function') throw new Error('secure_id_unavailable')
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const candidate = `${prefix}_${globalThis.crypto.randomUUID()}`
    if (!used.has(candidate)) {
      used.add(candidate)
      return candidate
    }
  }
  throw new Error('secure_id_collision')
}

function rejectPageClone(): never {
  transientNotice.value = builderT('builder.editor.pageCloneLarge')
  throw new Error('page_clone_budget_exceeded')
}

function assertPageCloneBudget(root: BuilderPage['root']): void {
  let nodeCount = 0
  const pending = [{ node: root, depth: 0 }]
  while (pending.length > 0) {
    const { node, depth } = pending.pop()!
    nodeCount += 1
    if (nodeCount > MAX_CLONED_PAGE_NODES || depth > MAX_CLONED_PAGE_DEPTH) rejectPageClone()
    for (const children of Object.values(node.children)) {
      for (const child of children) pending.push({ node: child, depth: depth + 1 })
    }
  }

  try {
    const serialized = JSON.stringify(root)
    if (new TextEncoder().encode(serialized).byteLength > MAX_CLONED_PAGE_BYTES) rejectPageClone()
  } catch (error) {
    if (error instanceof Error && error.message === 'page_clone_budget_exceeded') throw error
    rejectPageClone()
  }
}

function clonePageRoot(source: BuilderPage['root'], used: Set<string>): BuilderPage['root'] {
  const root = cloneBuilderValue(source)
  const pending = [root]
  while (pending.length > 0) {
    const node = pending.pop()!
    node.id = secureId('bnode', used)
    for (const children of Object.values(node.children)) pending.push(...children)
  }
  return root
}

function blankPageRoot(used: Set<string>): BuilderPage['root'] {
  function layout(type: string) {
    const descriptor = templatePackage.value?.editorComponents.get(type)
    if (!descriptor) throw new Error('blank_page_layout_unavailable')
    return createComponentNode(descriptor, secureId('bnode', used))
  }
  const root = layout('layout.page-root')
  const section = layout('layout.section')
  section.children.default.push(layout('layout.container'))
  root.children.default.push(section)
  return root
}

function createPage(sortOrder: number, mode: 'blank' | 'copy'): BuilderPage {
  const current = document.value
  const source = selectedPage.value ?? current?.pages[0]
  if (current === undefined || source === undefined) throw new Error('page_context_unavailable')
  if (mode === 'copy') assertPageCloneBudget(source.root)
  const used = new Set<string>()
  for (const page of current.pages) {
    used.add(page.id)
    const pending = [page.root]
    while (pending.length > 0) {
      const node = pending.pop()!
      used.add(node.id)
      for (const children of Object.values(node.children)) pending.push(...children)
    }
  }
  const root = mode === 'copy' ? clonePageRoot(source.root, used) : blankPageRoot(used)
  let suffix = sortOrder + 1
  while (current.pages.some((page) => page.routePath === `/page-${suffix}` || page.key === `page-${suffix}`)) suffix += 1
  return {
    id: secureId('bpage', used), key: `page-${suffix}`, title: builderT('builder.editor.newPage', { number: suffix }),
    routePath: `/page-${suffix}`, sortOrder,
    seo: { title: builderT('builder.editor.newPage', { number: suffix }), description: '' },
    root,
  }
}

function activateRail(action: BuilderRailAction, trigger: HTMLElement): void {
  if (action === 'inspector') {
    inspectorTrigger.value = trigger
    if (viewport.isDesktop.value) inspectorExpanded.value = !inspectorExpanded.value
    else inspectorDrawerOpen.value = true
    return
  }
  resourceTrigger.value = trigger
  if (viewport.isDesktop.value) resourceKind.value = resourceKind.value === action ? null : action
  else {
    resourceKind.value = action
    resourceDrawerOpen.value = true
  }
}

function restoreResourceFocus(): void { void nextTick(() => resourceTrigger.value?.focus()) }
function restoreInspectorFocus(): void { void nextTick(() => inspectorTrigger.value?.focus()) }

function insertFromPalette(drop: PaletteDrop): void {
  const page = selectedPage.value
  const pkg = templatePackage.value
  const current = document.value
  if (!page || !pkg || !current || !viewport.isDesktop.value || previewing.value || viewState.value !== 'ready') return
  const parent = findBuilderNode({ ...current, pages: [page] }, drop.parentId)
  const definitionId = drop.type.startsWith('project:') ? drop.type.slice(8) : undefined
  if (definitionId && !Object.hasOwn(current.projectComponents ?? {}, definitionId)) return
  const source = pkg.editorComponents.get(definitionId ? PROJECT_INSTANCE : drop.type)
  const children = parent?.children[drop.slot]
  if (!parent || parent.editor.locked || !children || !source) return
  try {
    const index = drop.beforeId === undefined ? children.length : children.findIndex(child => child.id === drop.beforeId)
    if (index < 0) throw new Error('drop_target_unavailable')
    const fresh = createPaletteNode(current, pkg, source)
    const node = definitionId ? createProjectInstance(definitionId, fresh.id) : fresh
    dispatch({ type: 'InsertNode', parentId: parent.id, slot: drop.slot, index, node })
    selectNode(node.id)
  } catch {
    transientNotice.value = builderT('builder.components.insertError')
  }
}

function handleDrop(operation: BuilderDropOperation): void {
  const current = document.value
  const pkg = templatePackage.value
  if (current === undefined || pkg === null || viewport.isMobile.value || previewing.value || viewState.value !== 'ready') return
  try {
    dispatch(planDrop(current, pkg.components, viewport.mode.value, operation) as PublicBuilderCommand)
  } catch {
    transientNotice.value = builderT('builder.editor.moveError')
  }
}

async function save(): Promise<void> {
  try { await session.value?.flush() } catch (error) {
    if (!mapOperationAuthorizationError(error)) transientNotice.value = builderT('builder.editor.saveError')
  }
}
async function saveBeforeLeaving(): Promise<boolean> {
  if (!session.value || viewState.value !== 'ready') return true
  try {
    await session.value.flush()
    if (session.value?.state.value.status === 'saved') return true
  } catch (error) {
    if (mapOperationAuthorizationError(error)) return true
    transientNotice.value = builderT('builder.editor.saveError')
  }
  return window.confirm(builderT('studio.leaveUnsaved'))
}
onBeforeRouteLeave(() => saveBeforeLeaving())
async function retry(): Promise<void> {
  try { await session.value?.retry() } catch (error) {
    if (!mapOperationAuthorizationError(error)) transientNotice.value = builderT('builder.editor.retryError')
  }
}
function snapshot(): BuilderVersionSnapshot {
  const current = session.value?.state.value
  if (current === undefined) return { revision: 0, etag: '', status: 'error' }
  return { revision: current.acknowledgedRevision, etag: current.etag, status: current.status }
}

function captureTrigger(trigger?: HTMLElement): void {
  dialogTrigger.value = trigger
}

function openVersions(trigger?: HTMLElement): void { captureTrigger(trigger); versionDrawerOpen.value = true }
function openSaveTemplate(trigger?: HTMLElement): void { captureTrigger(trigger); saveTemplateDialogOpen.value = true }
function openRecovery(trigger?: HTMLElement): void {
  captureTrigger(trigger)
  recoveryPayload.value = session.value?.recovery() ?? recoveryPayload.value
  recoveryDialogOpen.value = true
}

function downloadRecovery(serialized: string, filename: string): void | Promise<void> {
  const injected = activeRuntime.value.downloadRecovery
  if (injected !== undefined) return injected(serialized, filename)
  const blob = new Blob([serialized], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  try {
    const link = globalThis.document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function replayRecovery(payload: BuilderRecoveryPayload): Promise<void> {
  const storage = activeRuntime.value.storage ?? defaultRecovery.storage
  saveRecovery(storage, payload)
  await loadDocument()
}

async function discardRecovery(): Promise<void> {
  clearRecovery(activeRuntime.value.storage ?? defaultRecovery.storage, actorId.value, props.documentId)
  recoveryPayload.value = null
}

async function exportConflictRecovery(): Promise<void> {
  if (conflictPending.value) return
  const generation = loadGeneration
  const capturedSession = session.value
  const capturedConflict = capturedSession?.state.value.conflict
  const documentId = props.documentId
  const actor = actorId.value
  if (capturedSession === null || capturedConflict === null || capturedConflict === undefined) return
  const stale = () => generation !== loadGeneration
    || session.value !== capturedSession
    || capturedSession.state.value.conflict !== capturedConflict
    || props.documentId !== documentId
    || actorId.value !== actor
    || !conflictDialogOpen.value
  conflictPending.value = true
  try {
    const payload = capturedSession.recovery()
    if (payload === null) {
      if (!stale()) transientNotice.value = builderT('builder.editor.noRecovery')
      return
    }
    recoveryPayload.value = payload
    await downloadRecovery(exportRecovery(payload), `builder-recovery-${documentId}.json`)
  } catch (error) {
    if (!stale() && !mapOperationAuthorizationError(error)) {
      transientNotice.value = builderT('builder.editor.exportRecoveryError')
    }
  } finally {
    if (!stale()) conflictPending.value = false
  }
}

async function createServerVersion(): Promise<void> {
  if (conflictPending.value) return
  const generation = loadGeneration
  const capturedApi = api.value
  const documentId = props.documentId
  if (capturedApi === null) return
  const stale = () => generation !== loadGeneration || api.value !== capturedApi || props.documentId !== documentId
  conflictPending.value = true
  try {
    const freshServer = await capturedApi.getDocument(documentId)
    if (stale()) return
    await capturedApi.createVersion(documentId, { baseRevision: freshServer.revision }, freshServer.etag)
    if (stale()) return
    transientNotice.value = builderT('builder.editor.serverVersionCreated')
  } catch (error) {
    if (!stale() && !mapOperationAuthorizationError(error)) transientNotice.value = builderT('builder.editor.serverVersionError')
  } finally {
    if (!stale()) conflictPending.value = false
  }
}

async function navigatePersonalTemplates(): Promise<void> {
  const result = await workspace.router.push({ name: 'templates', query: { builderTab: 'personal' } })
  if (isNavigationFailure(result)) throw new Error('BUILDER_PERSONAL_TEMPLATE_NAVIGATION_FAILED')
}

function mobileContent(trigger: HTMLElement): void {
  inspectorTrigger.value = trigger
  inspectorDrawerOpen.value = true
}

function mobileTheme(trigger: HTMLElement): void {
  resourceTrigger.value = trigger
  resourceKind.value = 'themes'
  resourceDrawerOpen.value = true
}

onBeforeUnmount(() => {
  loadGeneration += 1
  disposeSession()
})
</script>

<template>
  <div v-if="viewState === 'redirecting'" class="builder-editor" aria-hidden="true" />
  <section v-else-if="viewState !== 'ready'" class="builder-editor__state" :data-builder-state="viewState" aria-live="polite">
    <h1 class="builder-editor__state-title">
      {{ builderT(viewState === 'loading' ? 'builder.editor.loading' : viewState === 'not-found' ? 'builder.editor.notFoundTitle' : viewState === 'read-only' ? 'builder.editor.readOnlyTitle' : 'builder.editor.unavailableTitle') }}
    </h1>
    <p class="builder-editor__state-message">{{ stateMessage }}</p>
    <p v-if="requestId" class="builder-editor__state-message">{{ builderT('builder.requestId', { id: requestId }) }}</p>
    <NButton v-if="viewState === 'read-only'" @click="loadDocument">{{ builderT('builder.reload') }}</NButton>
    <NButton v-else-if="viewState === 'not-found' || viewState === 'unavailable'" @click="workspace.router.push('/projects')">{{ builderT('studio.returnProjects') }}</NButton>
  </section>
  <section
    v-else-if="document && templatePackage && selectedPage"
    class="builder-editor"
    data-testid="builder-workspace"
    :aria-label="i18n.global.t('builder.title')"
    :data-editor-mode="viewport.mode.value"
    :data-previewing="previewing ? '' : undefined"
  >
    <BuilderTopbar
      :page-title="projectName ? projectName + ' / ' + selectedPage.title : selectedPage.title"
      :save-status="sessionState!.status"
      :can-undo="historyAvailable && session!.canUndo.value"
      :can-redo="historyAvailable && session!.canRedo.value"
      :breakpoint="previewBreakpoint"
      :zoom="zoom"
      :previewing="previewing"
      :compact="viewport.isMobile.value"
      @back="workspace.router.push('/projects')"
      @save="save"
      @retry="retry"
      @undo="session!.undo()"
      @redo="session!.redo()"
      @update:breakpoint="previewBreakpoint = $event"
      @update:zoom="zoom = $event"
      @update:previewing="previewing = $event"
      @version="openVersions"
      @template="openSaveTemplate"
      @recovery="openRecovery"
    />
    <p v-if="transientNotice" class="builder-editor__notice" role="alert">{{ transientNotice }}</p>
    <div v-if="dragProviderFailed && !previewing && !viewport.isMobile.value" class="builder-editor__notice builder-editor__dnd-notice" role="status">
      {{ builderT('builder.editor.dragUnavailable') }}
      <NButton size="small" @click="loadDragProvider">{{ builderT('builder.editor.retryDrag') }}</NButton>
    </div>

    <div v-if="previewing" class="builder-editor__body builder-editor__body--preview" data-preview-workspace>
      <div class="builder-editor__canvas">
        <div class="builder-editor__canvas-viewport" :data-preview-breakpoint="previewBreakpoint" :style="{ '--builder-preview-width': previewViewportWidth }">
          <div class="builder-editor__canvas-scale" :style="{ '--builder-zoom': String(zoom / 100) }">
            <DraftSitePreview v-if="document.templatePackageId === 'personal-site' && document.templatePackageVersion === '1.0.0'" :document="document" :page-id="selectedPage.id" />
            <BuilderCanvas :document-id="document.id" v-else :project-components="document.projectComponents" :data-sources="document.dataSources" :breakpoint="previewBreakpoint" :page="selectedPage" :template-package="templatePackage" :selected-node-id="null" :interactive="false" navigation-mode="host" :scale="zoom / 100" :theme-id="document.globalSettings.defaultThemeId" @select="inspectCanvasNode" @navigate="selectPageByRoute" @apply-theme="applyDocumentTheme" />
          </div>
        </div>
      </div>
    </div>

    <div v-else-if="!viewport.isMobile.value" class="builder-editor__dnd" data-builder-drag-provider>
    <component :is="dragProvider ?? BuilderDndPassthrough" :key="document.id" @insert="insertFromPalette" @drop="handleDrop">
      <div
        class="builder-editor__body"
        :data-compact-navigation="viewport.isDesktop.value ? undefined : ''"
        :class="{
          'builder-editor__body--resource-collapsed': resourceKind === null,
          'builder-editor__body--inspector-collapsed': !inspectorExpanded,
        }"
      >
        <BuilderToolRail
          :active-action="activeRailAction"
          :resource-expanded="viewport.isDesktop.value ? resourceKind !== null : resourceDrawerOpen"
          :inspector-expanded="viewport.isDesktop.value ? inspectorExpanded : inspectorDrawerOpen"
          :resource-controls="viewport.isDesktop.value || resourceDrawerOpen ? 'builder-resource-panel' : undefined"
          :inspector-controls="viewport.isDesktop.value ? 'builder-inspector-panel' : inspectorDrawerOpen ? 'builder-inspector-drawer-panel' : undefined"
          @activate="activateRail"
        />
        <BuilderResourcePanel
          v-if="viewport.isDesktop.value && resourceKind !== null"
          data-permanent-resource
          :kind="resourceKind"
          :document="document"
          :selected-page-id="selectedPageId"
          :selected-node-id="selectedNodeId"
          :template-package="templatePackage"
          :create-page="createPage"
          :breakpoint="viewport.mode.value"
          :can-undo="historyAvailable && session!.canUndo.value"
          :can-redo="historyAvailable && session!.canRedo.value"
          @dispatch="dispatch"
          @select-page="selectPage"
          @inspect="inspectUsage"
          @select-node="selectNode"
          @unavailable="transientNotice = $event"
          @undo="session!.undo()"
          @redo="session!.redo()"
        />
        <div class="builder-editor__canvas">
          <div class="builder-editor__canvas-viewport" :data-preview-breakpoint="previewBreakpoint" :style="{ '--builder-preview-width': previewViewportWidth }">
          <div class="builder-editor__canvas-scale" :style="{ '--builder-zoom': String(zoom / 100) }">
            <BuilderCanvas :document-id="document.id" :project-components="document.projectComponents" :data-sources="document.dataSources" :breakpoint="previewBreakpoint" :page="selectedPage" :template-package="templatePackage" :selected-node-id="selectedNodeId" navigation-mode="host" :scale="zoom / 100" :theme-id="document.globalSettings.defaultThemeId" @select="inspectCanvasNode" @navigate="selectPageByRoute" @apply-theme="applyDocumentTheme" />
          </div>
          </div>
        </div>
        <div v-if="viewport.isDesktop.value && inspectorExpanded" id="builder-inspector-panel" class="builder-editor__inspector" data-permanent-inspector>
          <BuilderInspector :document="document" :template-package="templatePackage" :selected-node-id="selectedNodeId ?? undefined" :breakpoint="viewport.mode.value" @dispatch="dispatch" />
        </div>
      </div>
    </component>
    </div>

    <div v-else class="builder-editor__body" data-compact-navigation>
      <div class="builder-editor__canvas">
        <div class="builder-editor__canvas-viewport" :data-preview-breakpoint="previewBreakpoint" :style="{ '--builder-preview-width': previewViewportWidth }">
        <div class="builder-editor__canvas-scale" :style="{ '--builder-zoom': String(zoom / 100) }">
          <BuilderCanvas :document-id="document.id" :project-components="document.projectComponents" :data-sources="document.dataSources" :breakpoint="previewBreakpoint" :page="selectedPage" :template-package="templatePackage" :selected-node-id="selectedNodeId" navigation-mode="host" :scale="zoom / 100" :theme-id="document.globalSettings.defaultThemeId" @select="inspectCanvasNode" @navigate="selectPageByRoute" @apply-theme="applyDocumentTheme" />
        </div>
        </div>
      </div>
    </div>

    <NDrawer
      v-if="!previewing && !viewport.isDesktop.value"
      :show="resourceDrawerOpen"
      placement="left"
      :width="viewport.isMobile.value ? 'min(92vw, 24rem)' : 'min(24rem, 80vw)'"
      @update:show="resourceDrawerOpen = $event"
      @after-leave="restoreResourceFocus"
    >
      <NDrawerContent :title="builderT('builder.editor.resources')" closable>
        <BuilderResourcePanel
          v-if="resourceKind !== null"
          :kind="resourceKind"
          :document="document"
          :selected-page-id="selectedPageId"
          :selected-node-id="selectedNodeId"
          :template-package="templatePackage"
          :create-page="createPage"
          :breakpoint="viewport.mode.value"
          :can-undo="historyAvailable && session!.canUndo.value"
          :can-redo="historyAvailable && session!.canRedo.value"
          @dispatch="dispatch"
          @select-page="selectPage"
          @inspect="inspectUsage"
          @select-node="selectNode"
          @unavailable="transientNotice = $event"
          @undo="session!.undo()"
          @redo="session!.redo()"
        />
      </NDrawerContent>
    </NDrawer>
    <NDrawer
      v-if="!previewing && !viewport.isDesktop.value"
      :show="inspectorDrawerOpen"
      placement="right"
      :width="viewport.isMobile.value ? 'min(92vw, 24rem)' : 'min(24rem, 80vw)'"
      @update:show="inspectorDrawerOpen = $event"
      @after-leave="restoreInspectorFocus"
    >
      <NDrawerContent :title="builderT('builder.panels.inspector')" closable>
        <div id="builder-inspector-drawer-panel">
        <BuilderInspector :document="document" :template-package="templatePackage" :selected-node-id="selectedNodeId ?? undefined" :breakpoint="viewport.mode.value" @dispatch="dispatch" />
        </div>
      </NDrawerContent>
    </NDrawer>

    <BuilderMobileActions
      v-if="viewport.isMobile.value && !previewing"
      :active="resourceDrawerOpen && resourceKind === 'themes' ? 'theme' : inspectorDrawerOpen ? 'content' : undefined"
      :save-status="sessionState!.status"
      :can-undo="historyAvailable && session!.canUndo.value"
      :can-redo="historyAvailable && session!.canRedo.value"
      @content="mobileContent"
      @theme="mobileTheme"
      @version="openVersions"
      @template="openSaveTemplate"
      @undo="session!.undo()"
      @redo="session!.redo()"
      @save="save"
      @retry="retry"
    />

    <BuilderVersionDrawer
      :has-business-lists="Boolean(document?.pages.some(page => businessQueryIDs(page).length))"
      v-if="api && session"
      v-model:show="versionDrawerOpen"
      :document-id="props.documentId"
      :identity="loadGeneration"
      :read-only="!canEditVersions"
      :return-focus="dialogTrigger"
      :publication-client="supportsVisitorSite ? api : undefined"
      :get-version="supportsVisitorSite ? (id, version) => api!.getVersion(id, version) : undefined"
      :list-versions="(documentId, page) => api!.listVersions(documentId, page)"
      :flush="() => session!.flush()"
      :snapshot="snapshot"
      :create-version="(documentId, payload, etag) => api!.createVersion(documentId, payload, etag)"
      :restore-version="(documentId, versionId, payload, etag) => api!.restoreVersion(documentId, versionId, payload, etag)"
      :reload="loadDocument"
      @authorization-error="mapOperationAuthorizationError"
    />
    <SavePersonalTemplateDialog
      v-if="api && session"
      v-model:show="saveTemplateDialogOpen"
      :document-id="props.documentId"
      :actor-id="actorId"
      :template-package-id="document.templatePackageId"
      :identity="loadGeneration"
      :return-focus="dialogTrigger"
      :flush="() => session!.flush()"
      :snapshot="snapshot"
      :list-versions="(documentId, page) => api!.listVersions(documentId, page)"
      :create-version="(documentId, payload, etag) => api!.createVersion(documentId, payload, etag)"
      :save-personal-template="(documentId, payload, etag) => api!.savePersonalTemplate(documentId, payload, etag)"
      :navigate="navigatePersonalTemplates"
      @authorization-error="mapOperationAuthorizationError"
    />
    <BuilderConflictDialog
      v-model:show="conflictDialogOpen"
      :conflict="sessionState!.conflict"
      :pending="conflictPending"
      :return-focus="dialogTrigger"
      @reload="loadDocument"
      @export-recovery="exportConflictRecovery"
      @version-server="createServerVersion"
    />
    <BuilderRecoveryDialog
      v-model:show="recoveryDialogOpen"
      :actor-id="actorId"
      :document-id="props.documentId"
      :recovery="recoveryPayload"
      :return-focus="dialogTrigger"
      :replay="replayRecovery"
      :discard="discardRecovery"
      :download="downloadRecovery"
      @authorization-error="mapOperationAuthorizationError"
    />
  </section>
</template>
