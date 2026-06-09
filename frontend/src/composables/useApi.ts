import type {
  Blueprint,
  AssetSchema,
  AuditEvent,
  DeploymentRun,
  DeployTarget,
  GenerationRecord,
  IndustryPack,
  LoginRequest,
  MigrationRunResponse,
  PlatformRole,
  PlatformSession,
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

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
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

async function requestText(url: string, init?: RequestInit): Promise<string> {
  const response = await fetch(url, init)
  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: 'Request failed.' }))
    throw new Error(error.message ?? 'Request failed.')
  }
  return response.text()
}

function authHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
  }
}

export function useApi() {
  return {
    login: (payload: LoginRequest) =>
      request<PlatformSession>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    getCurrentUser: (token: string) =>
      request<PlatformSession>('/api/auth/me', {
        headers: authHeaders(token),
      }),
    logout: (token: string) =>
      request<{ status: string }>('/api/auth/logout', {
        method: 'POST',
        headers: authHeaders(token),
      }),
    getUsers: (token: string) =>
      request<PlatformUser[]>('/api/users', {
        headers: authHeaders(token),
      }),
    getRoles: (token: string) =>
      request<PlatformRole[]>('/api/roles', {
        headers: authHeaders(token),
      }),
    getAuditEvents: (token: string) =>
      request<AuditEvent[]>('/api/audit-events', {
        headers: authHeaders(token),
      }),
    getStacks: () => request<StackCatalog>('/api/stacks'),
    getProjects: () => request<ProjectRecord[]>('/api/projects'),
    getProjectBlueprint: (projectId: string) => request<Blueprint>(`/api/projects/${projectId}/blueprint`),
    getProjectArtifacts: (projectId: string) => request<ProjectArtifactsResponse>(`/api/projects/${projectId}/artifacts`),
    startProjectPreview: (projectId: string) =>
      request<PreviewSession>(`/api/projects/${projectId}/preview`, {
        method: 'POST',
      }),
    stopPreview: (sessionId: string) =>
      request<PreviewSession>(`/api/preview-sessions/${sessionId}/stop`, {
        method: 'POST',
      }),
    getDeployTargets: () => request<DeployTarget[]>('/api/deploy-targets'),
    getDeploymentRuns: () => request<DeploymentRun[]>('/api/deployment-runs'),
    deployProject: (projectId: string, targetId: string) =>
      request<DeploymentRun>(`/api/projects/${projectId}/deployments`, {
        method: 'POST',
        body: JSON.stringify({ targetId }),
      }),
    stopDeployment: (runId: string) =>
      request<DeploymentRun>(`/api/deployment-runs/${runId}/stop`, {
        method: 'POST',
      }),
    getJobLogs: (jobId: string) => requestText(`/api/jobs/${jobId}/logs`),
    getTemplateFamilies: () => request<TemplateFamily[]>('/api/template-families'),
    getTemplates: () => request<TemplateOption[]>('/api/templates'),
    getIndustryPacks: () => request<IndustryPack[]>('/api/industry-packs'),
    getAssetSchema: () => request<AssetSchema>('/api/private-deployment/schema'),
    runPrivateMigration: () =>
      request<MigrationRunResponse>('/api/private-deployment/migrate', {
        method: 'POST',
      }),
    getGenerationRecords: () => request<GenerationRecord[]>('/api/generations'),
    scanTemplate: (content: string, templateId?: string) =>
      request<TemplateScanResponse>('/api/templates/scan', {
        method: 'POST',
        body: JSON.stringify({ content, templateId }),
      }),
    generateProject: (payload: ProjectRequest) =>
      request<Blueprint>('/api/projects/generate', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    packageProject: async (payload: ProjectRequest) => {
      const response = await fetch('/api/projects/package', {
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
      request<WriteProjectResponse>('/api/projects/write', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  }
}
