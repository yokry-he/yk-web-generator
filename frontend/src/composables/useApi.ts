import type {
  Blueprint,
  AssetSchema,
  AuditEvent,
  DeploymentRun,
  DeployTarget,
  GenerationRecord,
  IndustryPack,
  MigrationRunResponse,
  PlatformRole,
  PlatformUser,
  PreviewSession,
  ProjectArtifactsResponse,
  ProjectRecord,
  ProjectRequest,
  StackCatalog,
  TemplateScanResponse,
  TemplateFamily,
  TemplateOption,
  WriteProjectResponse,
} from '../types'
import { apiPathSegment, authSession } from '../features/auth/session'
import type { ApplicationRequestSource } from '../features/auth/session'

async function request<T>(source: ApplicationRequestSource, url: string, init?: RequestInit): Promise<T> {
  const response = await source.request(url, init === undefined ? undefined : {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  })

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: 'Request failed.' }))
    throw new Error(error.message ?? 'Request failed.')
  }

  return response.json() as Promise<T>
}

async function requestText(source: ApplicationRequestSource, url: string, init?: RequestInit): Promise<string> {
  const response = await source.request(url, init)
  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: 'Request failed.' }))
    throw new Error(error.message ?? 'Request failed.')
  }
  return response.text()
}

export function useApi(source: ApplicationRequestSource = authSession) {
  return {
    getUsers: () => request<PlatformUser[]>(source, '/api/users'),
    getRoles: () => request<PlatformRole[]>(source, '/api/roles'),
    getAuditEvents: () => request<AuditEvent[]>(source, '/api/audit-events'),
    getStacks: () => request<StackCatalog>(source, '/api/stacks'),
    getProjects: () => request<ProjectRecord[]>(source, '/api/projects'),
    getProjectBlueprint: (projectId: string) => request<Blueprint>(source, `/api/projects/${apiPathSegment(projectId)}/blueprint`),
    getProjectArtifacts: (projectId: string) => request<ProjectArtifactsResponse>(source, `/api/projects/${apiPathSegment(projectId)}/artifacts`),
    startProjectPreview: (projectId: string) =>
      request<PreviewSession>(source, `/api/projects/${apiPathSegment(projectId)}/preview`, {
        method: 'POST',
      }),
    stopPreview: (sessionId: string) =>
      request<PreviewSession>(source, `/api/preview-sessions/${apiPathSegment(sessionId)}/stop`, {
        method: 'POST',
      }),
    getDeployTargets: () => request<DeployTarget[]>(source, '/api/deploy-targets'),
    getDeploymentRuns: () => request<DeploymentRun[]>(source, '/api/deployment-runs'),
    deployProject: (projectId: string, targetId: string) =>
      request<DeploymentRun>(source, `/api/projects/${apiPathSegment(projectId)}/deployments`, {
        method: 'POST',
        body: JSON.stringify({ targetId }),
      }),
    stopDeployment: (runId: string) =>
      request<DeploymentRun>(source, `/api/deployment-runs/${apiPathSegment(runId)}/stop`, {
        method: 'POST',
      }),
    getJobLogs: (jobId: string) => requestText(source, `/api/jobs/${apiPathSegment(jobId)}/logs`),
    getTemplateFamilies: () => request<TemplateFamily[]>(source, '/api/template-families'),
    getTemplates: () => request<TemplateOption[]>(source, '/api/templates'),
    getIndustryPacks: () => request<IndustryPack[]>(source, '/api/industry-packs'),
    getAssetSchema: () => request<AssetSchema>(source, '/api/private-deployment/schema'),
    runPrivateMigration: () =>
      request<MigrationRunResponse>(source, '/api/private-deployment/migrate', {
        method: 'POST',
      }),
    getGenerationRecords: () => request<GenerationRecord[]>(source, '/api/generations'),
    scanTemplate: (content: string, templateId?: string) =>
      request<TemplateScanResponse>(source, '/api/templates/scan', {
        method: 'POST',
        body: JSON.stringify({ content, templateId }),
      }),
    generateProject: (payload: ProjectRequest) =>
      request<Blueprint>(source, '/api/projects/generate', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    packageProject: async (payload: ProjectRequest) => {
      const response = await source.request('/api/projects/package', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        const error = await response.json().catch(() => ({ message: 'Package failed.' }))
        throw new Error(error.message ?? 'Package failed.')
      }
      return response.blob()
    },
    writeProject: (payload: ProjectRequest) =>
      request<WriteProjectResponse>(source, '/api/projects/write', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  }
}
