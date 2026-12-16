import { describe, expect, it } from "vitest";
import { buildUserMutationPayload } from "./userFormPayload";

describe("buildUserMutationPayload", () => {
  it("keeps role ids for create payloads", () => {
    expect(
      buildUserMutationPayload({
        mode: "create",
        form: {
          name: " 林夏 ",
          email: " admin@example.com ",
          phone: " 13800000000 ",
          status: "active",
          password: " AdminBloom@2026 ",
          roleIds: ["owner"],
          employeeId: "employee-1",
        },
      })
    ).toEqual({
      name: "林夏",
      email: "admin@example.com",
      phone: "13800000000",
      status: "active",
      password: "AdminBloom@2026",
      roleIds: ["owner"],
      employeeId: "employee-1",
    });
  });

  it("keeps existing role ids for edit payloads without exposing role editing in the user form", () => {
    expect(
      buildUserMutationPayload({
        mode: "edit",
        form: {
          name: " 周澄 ",
          email: " readonly@example.com ",
          phone: " 13800000003 ",
          status: "active",
          password: " ShouldNotBeSent@2026 ",
          roleIds: ["readonly"],
          employeeId: "employee-2",
        },
      })
    ).toEqual({
      name: "周澄",
      email: "readonly@example.com",
      phone: "13800000003",
      status: "active",
      roleIds: ["readonly"],
      employeeId: "employee-2",
    });
  });
});
