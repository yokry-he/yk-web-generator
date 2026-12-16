import { describe, expect, it } from "vitest";
import {
  normalizeEmployeeInput,
  normalizeOrderInput,
  normalizeOrganizationInput,
  normalizeRoleInput,
  normalizeSettingsInput,
  normalizeUserPasswordInput,
} from "./admin-policy";

describe("admin policy validation", () => {
  it("normalizes a valid order and keeps the generated id", () => {
    const result = normalizeOrderInput(
      {
        customer: "星河科技",
        owner: "林夏",
        amount: "¥12,900",
        channel: "官网线索",
        status: "review",
        priority: "高",
      },
      "YK-3001",
    );

    expect(result.errors).toEqual([]);
    expect(result.value).toMatchObject({
      id: "YK-3001",
      customer: "星河科技",
      owner: "林夏",
      status: "review",
      priority: "高",
      createdAt: "刚刚",
    });
  });

  it("rejects unsupported order status and priority", () => {
    const result = normalizeOrderInput(
      {
        customer: "",
        owner: "林夏",
        amount: "¥12,900",
        channel: "官网线索",
        status: "done",
        priority: "最高",
      },
      "YK-3002",
    );

    expect(result.errors).toContain("customer 不能为空");
    expect(result.errors).toContain("status 必须是 completed、review 或 processing");
    expect(result.errors).toContain("priority 必须是 高、中 或 低");
  });

  it("deduplicates role permissions and validates member range", () => {
    const result = normalizeRoleInput(
      {
        name: "运营管理员",
        members: 12,
        scope: "业务数据",
        status: "active",
        permissions: ["订单", "客户", "订单"],
      },
      "role-1",
    );

    expect(result.errors).toEqual([]);
    expect(result.value?.permissions).toEqual(["订单", "客户"]);
  });

  it("validates settings before persisting", () => {
    const result = normalizeSettingsInput({
      pageSize: 2,
      auditRetention: 10,
      notifyEmail: "not-an-email",
      riskMode: "wild",
      autoSync: "yes",
      requireReview: true,
    });

    expect(result.errors).toEqual([
      "pageSize 必须是 5 到 500 的整数",
      "auditRetention 必须是 30 到 365 的整数",
      "notifyEmail 必须是合法邮箱",
      "riskMode 必须是 balanced、strict 或 relaxed",
      "autoSync 必须是布尔值",
    ]);
  });

  it("normalizes organization and employee master data", () => {
    const organization = normalizeOrganizationInput({
      name: "华北大区",
      code: "10103",
      description: "华北",
      status: "active",
    });
    const employee = normalizeEmployeeInput({
      name: "赵青",
      employeeNo: "e-3301",
      employee: {
        title: "区域运营",
        phone: "13900003301",
        email: "zhaoqing@example.com",
        status: "active",
      },
    });

    expect(organization.errors).toEqual([]);
    expect(organization.value).toMatchObject({
      name: "华北大区",
      code: "10103",
      shortName: "华北",
    });
    expect(employee.errors).toEqual([]);
    expect(employee.value).toMatchObject({
      name: "赵青",
      employeeNo: "E-3301",
      phone: "13900003301",
      status: "active",
    });
  });

  it("rejects invalid employee phone, email and status", () => {
    const result = normalizeEmployeeInput({
      name: "",
      employeeNo: "E-3301",
      employee: {
        phone: "123",
        email: "bad-email",
        status: "left",
      },
    });

    expect(result.errors).toEqual([
      "员工姓名 不能为空",
      "员工状态必须是 active、pending、disabled 或 inactive",
      "手机号必须是 11 位中国大陆手机号",
      "邮箱格式不合法",
    ]);
  });

  it("validates user password reset payload", () => {
    const valid = normalizeUserPasswordInput({
      password: "AdminBloom@2027",
      confirmPassword: "AdminBloom@2027",
    });
    const invalid = normalizeUserPasswordInput({
      password: "short",
      confirmPassword: "different",
    });

    expect(valid.errors).toEqual([]);
    expect(valid.value.password).toBe("AdminBloom@2027");
    expect(invalid.errors).toEqual(["密码长度至少 8 位", "两次输入的密码不一致"]);
  });
});
