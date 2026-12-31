import { expect, test } from "@playwright/test";
import { dashboardFixture, installDashboardMocks } from "./dashboard-fixture";

test("Web Vitals stay off by default, require opt-in, and stop after withdrawal", async ({ page }) => {
  await installDashboardMocks(page);
  const reports: Array<{ route_group: string; metrics: Array<{ name: string; value: number }> }> = [];

  await page.route("**/api/cookies", async route => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          saved: false,
          remember_server: false,
          share_performance_metrics: false,
          consent_version: "v1",
        }),
      });
      return;
    }
    const body = JSON.parse(route.request().postData() || "{}") as {
      remember_server?: boolean;
      share_performance_metrics?: boolean;
    };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        saved: true,
        remember_server: body.remember_server === true,
        share_performance_metrics: body.share_performance_metrics === true,
        consent_version: "v1",
      }),
    });
  });
  await page.route("**/api/performance/vitals", async route => {
    reports.push(JSON.parse(route.request().postData() || "{}") as typeof reports[number]);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ accepted: true }),
    });
  });

  await page.goto(`/${dashboardFixture.userId}/${dashboardFixture.guildId}/`);
  await expect(page.getByRole("complementary", { name: "Cookie and browser storage preferences" })).toBeVisible();

  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  expect(reports).toHaveLength(0);

  await page.getByRole("button", { name: "Configure" }).click();
  const performanceChoice = page.getByRole("checkbox", { name: /Share anonymous performance measurements/ });
  await performanceChoice.check();
  await page.getByRole("button", { name: "Save choices" }).click();
  await expect(page.getByRole("button", { name: "Cookie settings" })).toBeVisible();

  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect.poll(() => reports.length).toBe(1);
  expect(reports[0]?.route_group).toBe("dashboard");
  expect(reports[0]?.metrics.length).toBeGreaterThan(0);
  expect(reports[0]?.metrics.every(metric =>
    ["TTFB", "FCP", "LCP", "CLS"].includes(metric.name)
      && Number.isFinite(metric.value)
      && metric.value >= 0,
  )).toBe(true);
  expect(Object.keys(reports[0] ?? {}).sort()).toEqual(["metrics", "route_group"]);

  await page.getByRole("button", { name: "Cookie settings" }).click();
  await expect(performanceChoice).toBeChecked();
  await performanceChoice.uncheck();
  await page.getByRole("button", { name: "Save choices" }).click();

  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await page.waitForTimeout(100);
  expect(reports).toHaveLength(1);
});
