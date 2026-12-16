import { describe, expect, it } from "vitest";
import { getRoleAuthorizationChanges } from "./roleAuthorizationChanges";

const roles = [
  { id: "owner", name: "系统所有者", scope: "全部空间" },
  { id: "operator", name: "运营管理员", scope: "业务数据" },
  { id: "auditor", name: "审计员", scope: "只读审计" },
  { id: "readonly", name: "只读观察员", scope: "经营看板" },
];

describe("getRoleAuthorizationChanges", () => {
  it("lists added and removed roles in the role list order", () => {
    expect(
      getRoleAuthorizationChanges({
        roles,
        originalRoleIds: ["operator", "auditor"],
        draftRoleIds: ["owner", "auditor", "readonly"],
      })
    ).toEqual({
      added: [
        { id: "owner", name: "系统所有者", scope: "全部空间" },
        { id: "readonly", name: "只读观察员", scope: "经营看板" },
      ],
      removed: [{ id: "operator", name: "运营管理员", scope: "业务数据" }],
    });
  });

  it("returns empty change lists when the assigned roles are unchanged", () => {
    expect(
      getRoleAuthorizationChanges({
        roles,
        originalRoleIds: ["auditor", "readonly"],
        draftRoleIds: ["readonly", "auditor"],
      })
    ).toEqual({ added: [], removed: [] });
  });
});
