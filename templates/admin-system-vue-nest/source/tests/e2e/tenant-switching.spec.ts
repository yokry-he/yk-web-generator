import { expect, test } from "@playwright/test";

test.describe("tenant switching", () => {
  test("reloads menus and tenant scoped orders after switching tenants", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "移动端切换入口在抽屉内，独立视觉用例覆盖。");

    await page.goto("/login");
    await page.getByPlaceholder("请输入邮箱账号或手机号").fill("admin@example.com");
    await page.getByPlaceholder("请输入密码").fill("AdminBloom@2026");
    await page.getByRole("button", { name: "登录后台" }).click();

    await expect(page.getByRole("heading", { name: "运营概览" })).toBeVisible();
    await expect(page.locator(".topbar-tenant-switcher [data-testid='tenant-switcher-trigger']")).toContainText(
      "Admin Bloom",
    );

    await page.goto("/orders");
    await expect(page.getByText(/^#?AB-/).first()).toBeVisible();

    await page.route("**/api/auth/switch-tenant", async (route) => {
      const request = route.request();
      const payload = request.postDataJSON() as { tenantId?: string };
      if (payload.tenantId === "tenant-northwind") {
        await route.continue();
        return;
      }
      await route.abort();
    });

    await page.locator(".topbar-tenant-switcher [data-testid='tenant-switcher-trigger']").click();
    await page.getByTestId("tenant-option-tenant-northwind").click();
    await expect(page.locator(".topbar-tenant-switcher [data-testid='tenant-switcher-trigger']")).toContainText(
      "Northwind",
    );

    await page.goto("/orders");
    await expect(page.getByText(/^#?NW-/).first()).toBeVisible();
    await expect(page.getByText(/^#?AB-/).first()).toHaveCount(0);

    await page.reload();
    await expect(page.locator(".topbar-tenant-switcher [data-testid='tenant-switcher-trigger']")).toContainText(
      "Northwind",
    );

    await page.unroute("**/api/auth/switch-tenant");
    await page.route("**/api/auth/switch-tenant", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "network" } }),
      }),
    );

    await page.locator(".topbar-tenant-switcher [data-testid='tenant-switcher-trigger']").click();
    await page.getByTestId("tenant-option-tenant-admin-bloom").click();
    await expect(page.locator(".topbar-tenant-switcher [data-testid='tenant-switcher-trigger']")).toContainText(
      "Northwind",
    );
    await expect(page.getByText("network")).toBeVisible();
  });

  test("keeps tenant switch controls usable on desktop and mobile", async ({ page }) => {
    await page.goto("/login");
    await page.getByPlaceholder("请输入邮箱账号或手机号").fill("admin@example.com");
    await page.getByPlaceholder("请输入密码").fill("AdminBloom@2026");
    await page.getByRole("button", { name: "登录后台" }).click();
    await expect(page.getByRole("heading", { name: "运营概览" })).toBeVisible();

    const viewport = page.viewportSize();
    if (viewport && viewport.width <= 960) {
      await page.getByRole("button", { name: "菜单" }).click();
      await expect(
        page.getByRole("dialog").locator(".mobile-tenant-switcher [data-testid='tenant-switcher-trigger']"),
      ).toContainText("Admin Bloom");
    } else {
      await expect(page.locator(".topbar-tenant-switcher [data-testid='tenant-switcher-trigger']")).toContainText(
        "Admin Bloom",
      );
      await expect(page.locator("body")).not.toHaveCSS("overflow-x", "scroll");
    }
  });
});
