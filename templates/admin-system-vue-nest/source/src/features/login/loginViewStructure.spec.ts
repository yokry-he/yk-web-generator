import { describe, expect, it } from "vitest";
import loginBackgroundSource from "../../components/LoginBitsBackground.vue?raw";
import loginCommandCenterSource from "../../components/LoginCommandCenter.vue?raw";
import globalStyleSource from "../../styles/global.css?raw";
import loginViewSource from "./LoginView.vue?raw";

describe("LoginView structure", () => {
  it("uses a logo image asset instead of composing the brand lockup from text nodes", () => {
    expect(loginViewSource).toContain("login-brand-logo");
    expect(loginViewSource).not.toContain("login-brand__copy");
  });

  it("keeps the hero clean by removing the descriptive block and insight cards", () => {
    expect(loginViewSource).not.toContain("login-copy");
    expect(loginViewSource).not.toContain("login-insight-grid");
  });

  it("renders the animated login background component", () => {
    expect(loginViewSource).toContain("<LoginBitsBackground");
  });

  it("renders a business command center on the left side of the login page", () => {
    expect(loginViewSource).toContain("<LoginCommandCenter");
    expect(loginCommandCenterSource).toContain("组织");
    expect(loginCommandCenterSource).toContain("角色");
    expect(loginCommandCenterSource).toContain("权限");
    expect(loginCommandCenterSource).toContain("设置");
  });

  it("does not show order or customer as command center modules", () => {
    expect(loginCommandCenterSource).not.toContain('label: "订单"');
    expect(loginCommandCenterSource).not.toContain('label: "客户"');
  });

  it("does not show audit as a command center module", () => {
    expect(loginCommandCenterSource).not.toContain("审计");
    expect(loginCommandCenterSource).not.toContain("audit");
  });

  it("keeps command center nodes away from the core area", () => {
    const nodePositions = Array.from(
      loginCommandCenterSource.matchAll(/x: (\d+), y: (\d+)/g),
      ([, x, y]) => ({ x: Number(x), y: Number(y) })
    );

    expect(nodePositions.length).toBeGreaterThanOrEqual(4);
    for (const position of nodePositions) {
      const xDistance = Math.abs(position.x - 50);
      const yDistance = Math.abs(position.y - 50);
      expect(Math.max(xDistance, yDistance)).toBeGreaterThanOrEqual(34);
    }
  });

  it("keeps the animated background bleeding outside the viewport without masked edges", () => {
    expect(loginBackgroundSource).toContain("inset: -");
    expect(loginBackgroundSource).not.toContain("mask-image");
    expect(loginBackgroundSource).not.toContain("scale(1.45)");
  });

  it("avoids heavy panel animation and blur that can trigger visual flicker", () => {
    expect(globalStyleSource).not.toContain("animation: login-panel-border-flow");
    expect(globalStyleSource).not.toContain("blur(24px)");
  });
});
