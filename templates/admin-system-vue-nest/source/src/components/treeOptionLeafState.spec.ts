import { describe, expect, it } from "vitest";
import { normalizeTreeOptionLeafState } from "./treeOptionLeafState";

describe("normalizeTreeOptionLeafState", () => {
  it("marks nodes without children as leaf nodes and removes empty children", () => {
    expect(
      normalizeTreeOptionLeafState({
        key: "users:create",
        label: "新增用户",
        children: [],
      })
    ).toEqual({
      key: "users:create",
      label: "新增用户",
      isLeaf: true,
      children: undefined,
    });
  });

  it("keeps real child nodes and marks the parent as expandable", () => {
    expect(
      normalizeTreeOptionLeafState({
        key: "system",
        label: "系统管理",
        children: [{ key: "system:users", label: "用户列表" }],
      })
    ).toEqual({
      key: "system",
      label: "系统管理",
      isLeaf: false,
      children: [{ key: "system:users", label: "用户列表" }],
    });
  });
});
