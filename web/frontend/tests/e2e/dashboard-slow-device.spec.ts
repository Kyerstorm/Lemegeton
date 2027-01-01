import { expect, test } from "@playwright/test";
import { dashboardFixture, installDashboardMocks } from "./dashboard-fixture";

test("dashboard loading remains usable on a throttled mobile viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installDashboardMocks(page);

  let releaseBootstrap!: () => void;
  const bootstrapGate = new Promise<void>(resolve => {
    releaseBootstrap = resolve;
  });
  await page.route("**/api/bootstrap", async route => {
    await bootstrapGate;
    await route.fallback();
  });

  const browserSession = await page.context().newCDPSession(page);
  await browserSession.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await browserSession.send("Network.enable");
  await browserSession.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 450,
    downloadThroughput: 400 * 1024 / 8,
    uploadThroughput: 100 * 1024 / 8,
    connectionType: "cellular3g",
  });

  await page.goto(`/${dashboardFixture.userId}/${dashboardFixture.guildId}/`);
  const initialSurface = await page.evaluate(() => ({
    htmlBackground: document.documentElement.style.backgroundColor,
    bodyBackground: document.body.style.backgroundColor,
    colorScheme: document.documentElement.style.colorScheme,
  }));
  expect(initialSurface.htmlBackground).toBe("rgb(9, 9, 9)");
  expect(initialSurface.bodyBackground).toBe("rgb(9, 9, 9)");
  expect(initialSurface.colorScheme).toBe("dark");
  await expect(page.getByRole("status", { name: "Preparing the Lemegeton dashboard" })).toBeVisible();

  releaseBootstrap();
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
  await page.getByRole("button", { name: "Open navigation" }).click();
  const navigation = page.getByRole("navigation", { name: "Dashboard navigation" });
  await navigation.getByRole("button", { name: "Commands" }).click();
  await expect(page.locator(".page-heading").first()).toBeVisible();
  const dimensions = await page.evaluate(() => ({
    width: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
  }));
  expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.width);
});
