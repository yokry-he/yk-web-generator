import { inject, type InjectionKey } from "vue";
import type { useWorkspace } from "./useWorkspace";

export type WorkspaceContext = ReturnType<typeof useWorkspace>;

export const workspaceContextKey: InjectionKey<WorkspaceContext> = Symbol("workspace");

export function useWorkspaceContext() {
  const context = inject(workspaceContextKey);
  if (!context) {
    throw new Error("Workspace context is not available.");
  }
  return context;
}
