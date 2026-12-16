// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import { createMemoryHistory, type Router } from "vue-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createAppRouter } from "../../router";
import { useAuthSession } from "../auth/session";
import type { PublicSession } from "../auth/types";
import expectedExports from "./useWorkspace.exports.json";
import { useWorkspace } from "./useWorkspace";
import type { WorkspaceContext } from "./workspaceContext";

interface FetchCall {
  url: string;
  init?: RequestInit;
}

const stubSession: PublicSession = {
  user: { id: "user-1", displayName: "Test Admin", status: "active" },
  role: { id: "role-1", name: "admin" },
  permissions: [
    { code: "users.manage" },
    { code: "roles.manage" },
    { code: "audit.read" },
  ],
  expiresAt: "2099-01-01T00:00:00.000Z",
};

const emptyCatalog = {
  frontends: [],
  backends: [],
  features: [],
  templateFamilies: [],
  industryPacks: [],
  templates: [],
  presets: [],
  themes: [],
  variables: [],
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

let calls: FetchCall[] = [];
let wrapper: VueWrapper | undefined;

function installFetchMock(options: { failWrites?: number; failedProjectRead?: number } = {}) {
  calls = [];
  let writeAttempts = 0;
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === "/api/stacks") return jsonResponse(emptyCatalog);
    if (url === "/api/private-deployment/schema") return jsonResponse({});
    if (url === "/api/auth/session") {
      return jsonResponse({ ...stubSession, csrfToken: "csrf-token" });
    }
    if (url === "/api/projects") {
      if (countUrl(url) === options.failedProjectRead) {
        return jsonResponse({ message: "项目列表暂不可用" }, 503);
      }
      return jsonResponse([]);
    }
    if (url === "/api/generations") return jsonResponse([]);
    if (url === "/api/deploy-targets") return jsonResponse([]);
    if (url === "/api/deployment-runs") return jsonResponse([]);
    if (url === "/api/users") return jsonResponse([]);
    if (url === "/api/roles") return jsonResponse([]);
    if (url === "/api/audit-events") return jsonResponse([]);
    if (url === "/api/projects/write") {
      writeAttempts += 1;
      if (writeAttempts <= (options.failWrites ?? 1)) {
        return jsonResponse(
          {
            error: "quality_gate",
            message: "Quality checks failed.",
            checks: [{ id: "lint", severity: "error", message: "lint failed" }],
          },
          409
        );
      }
      return jsonResponse({ path: "/tmp/generated/ops-portal" });
    }
    return jsonResponse({ message: "not found" }, 404);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function mountWorkspace(initialPath = "/generator") {
  const source = {
    state: {
      value: {
        status: "authenticated" as const,
        session: stubSession,
        csrfToken: "csrf-token",
        reason: null,
      },
    },
    restore: vi.fn(async () => stubSession),
  };
  const history = createMemoryHistory();
  history.push(initialPath);
  const router = createAppRouter(history, source);
  let workspace: WorkspaceContext | undefined;
  const Harness = defineComponent({
    setup() {
      workspace = useWorkspace();
      return () => h("div");
    },
  });
  wrapper = mount(Harness, { global: { plugins: [router] } });
  return { router: router as Router, workspace: workspace! };
}

function urls() {
  return calls.map((call) => call.url);
}

function countUrl(url: string) {
  return calls.filter((call) => call.url === url).length;
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.unstubAllGlobals();
});

describe("useWorkspace lazy view loading", () => {
  it("loads only the catalog when the generator view is activated", async () => {
    installFetchMock();
    mountWorkspace();
    await flushPromises();

    expect(urls()).toContain("/api/stacks");
    expect(urls()).toContain("/api/private-deployment/schema");
    expect(urls()).not.toContain("/api/projects");
    expect(urls()).not.toContain("/api/generations");
    expect(urls()).not.toContain("/api/deploy-targets");
    expect(urls()).not.toContain("/api/deployment-runs");
    expect(urls()).not.toContain("/api/users");
  });

  it("dedupes concurrent catalog loads and skips reloading after success", async () => {
    installFetchMock();
    const { workspace } = mountWorkspace();
    await flushPromises();
    expect(countUrl("/api/stacks")).toBe(1);

    await Promise.all([
      workspace.ensureCatalogLoaded(),
      workspace.ensureCatalogLoaded(),
    ]);
    await workspace.ensureCatalogLoaded();

    expect(countUrl("/api/stacks")).toBe(1);
  });

  it("loads project records on first activation of the projects view only once", async () => {
    installFetchMock();
    const { router } = mountWorkspace();
    await flushPromises();
    expect(urls()).not.toContain("/api/projects");

    await router.push("/projects?type=source");
    await flushPromises();
    expect(countUrl("/api/projects")).toBe(1);

    await router.push("/");
    await router.push("/projects?type=source");
    await flushPromises();
    expect(countUrl("/api/projects")).toBe(1);
  });

  it("源码项目首次加载失败后重访会重试，成功的空列表也会缓存", async () => {
    installFetchMock({ failedProjectRead: 1 });
    const { router, workspace } = mountWorkspace();
    await flushPromises();
    await router.push("/projects?type=source");
    await flushPromises();
    expect(workspace.error.value).toBe("项目列表暂不可用");
    expect(countUrl("/api/projects")).toBe(1);

    await router.push("/generator");
    await router.push("/projects?type=source");
    await flushPromises();
    expect(countUrl("/api/projects")).toBe(2);
    expect(workspace.error.value).toBe("");
    await workspace.ensureProjectsLoaded();
    expect(countUrl("/api/projects")).toBe(2);
  });

  it("手动刷新失败后不抛错，后续并发 ensure 只重试一次且不抹掉其他错误", async () => {
    installFetchMock({ failedProjectRead: 2 });
    const { workspace } = mountWorkspace();
    await flushPromises();
    await workspace.ensureProjectsLoaded();
    await expect(workspace.refreshProjects()).resolves.toBeUndefined();
    expect(workspace.error.value).toBe("项目列表暂不可用");
    workspace.error.value = "项目详情不可用";
    await Promise.all([workspace.ensureProjectsLoaded(), workspace.ensureProjectsLoaded()]);
    expect(countUrl("/api/projects")).toBe(3);
    expect(workspace.error.value).toBe("项目详情不可用");
  });

  it("显式刷新读取最新列表，不被在先的预加载响应覆盖", async () => {
    const fetchMock = installFetchMock();
    const { workspace } = mountWorkspace();
    await flushPromises();
    let finishOld!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
    fetchMock.mockResolvedValueOnce(jsonResponse([{ id: "new-project" }]));

    const old = workspace.ensureProjectsLoaded();
    const refreshed = workspace.refreshProjects();
    await flushPromises();
    finishOld(jsonResponse([]));
    await Promise.all([old, refreshed]);
    expect(workspace.projectRecords.value.map(project => project.id)).toEqual(["new-project"]);
    expect(workspace.selectedDeployProjectId.value).toBe("new-project");
  });

  it("loads generation records on first activation of the runs view only once", async () => {
    installFetchMock();
    const { router } = mountWorkspace();
    await flushPromises();
    expect(urls()).not.toContain("/api/generations");

    await router.push("/runs");
    await flushPromises();
    expect(countUrl("/api/generations")).toBe(1);

    await router.push("/");
    await router.push("/runs");
    await flushPromises();
    expect(countUrl("/api/generations")).toBe(1);
  });

  it("loads the deployment console domains on the deployment view", async () => {
    installFetchMock();
    const { router } = mountWorkspace();
    await flushPromises();

    await router.push("/deployment");
    await flushPromises();

    expect(countUrl("/api/stacks")).toBe(1);
    expect(countUrl("/api/projects")).toBe(1);
    expect(countUrl("/api/deploy-targets")).toBe(1);
    expect(countUrl("/api/deployment-runs")).toBe(1);
  });

  it("loads the platform console lazily on the settings view", async () => {
    installFetchMock();
    // The workspace reads the shared session singleton; restore() populates it
    // from the mocked /api/auth/session endpoint (its state is readonly).
    await useAuthSession().restore();
    const { router } = mountWorkspace();
    await flushPromises();
    expect(urls()).not.toContain("/api/users");

    await router.push("/settings");
    await flushPromises();

    expect(countUrl("/api/users")).toBe(1);
    expect(countUrl("/api/roles")).toBe(1);
    expect(countUrl("/api/audit-events")).toBe(1);
  });
});

describe("useWorkspace quality gate flow", () => {
  it("surfaces the 409 quality gate and retries with force after confirmation", async () => {
    installFetchMock();
    const { workspace } = mountWorkspace();
    await flushPromises();

    workspace.blueprint.value = { id: "bp-1", name: "demo" } as never;
    workspace.form.deliveryMode = "local";

    await workspace.exportProject();

    expect(workspace.pendingQualityGate.value?.operation).toBe("write");
    expect(workspace.pendingQualityGate.value?.checks).toEqual([
      { id: "lint", severity: "error", message: "lint failed" },
    ]);
    const firstWrite = calls.find((call) => call.url === "/api/projects/write");
    expect(JSON.parse(String(firstWrite?.init?.body))).not.toHaveProperty(
      "force"
    );

    await workspace.confirmQualityGateRetry();

    expect(workspace.pendingQualityGate.value).toBeNull();
    const writeCalls = calls.filter(
      (call) => call.url === "/api/projects/write"
    );
    expect(writeCalls).toHaveLength(2);
    expect(JSON.parse(String(writeCalls[1]?.init?.body))).toMatchObject({
      force: true,
    });
  });

  it("drops the pending quality gate when dismissed without a retry", async () => {
    installFetchMock();
    const { workspace } = mountWorkspace();
    await flushPromises();

    workspace.blueprint.value = { id: "bp-1", name: "demo" } as never;
    workspace.form.deliveryMode = "local";

    await workspace.exportProject();
    expect(workspace.pendingQualityGate.value).not.toBeNull();

    workspace.dismissQualityGate();

    expect(workspace.pendingQualityGate.value).toBeNull();
    expect(countUrl("/api/projects/write")).toBe(1);
  });
});

describe("useWorkspace view-facing surface", () => {
  it("preserves the historical flat export contract consumed by the views", () => {
    installFetchMock();
    const { workspace } = mountWorkspace();

    for (const key of expectedExports) {
      expect(workspace, `missing workspace export: ${key}`).toHaveProperty(key);
    }
  });
});
