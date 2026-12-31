import { expect, test } from "@playwright/test";
import { dashboardFixture, installDashboardMocks } from "./dashboard-fixture";

test("authenticated dashboard sections fit a short landscape viewport", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await installDashboardMocks(page, { botModerator: true });
  await page.goto(`/${dashboardFixture.userId}/${dashboardFixture.guildId}/`);

  const sections = [
    "Overview",
    "Commands",
    "Archive",
    "Server settings",
    "Knowledge Atlas",
    "Global registry",
    "Audit history",
    "Diagnostics",
    "Persistence",
    "Runtime logs",
    "Integrations",
  ];

  for (const section of sections) {
    await page.getByRole("button", { name: "Open navigation" }).click();
    const navigation = page.getByRole("navigation", { name: "Dashboard navigation" });
    await navigation.getByRole("button", { name: new RegExp("^" + section.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).click();
    await expect(page.locator(".braille-band")).toBeVisible();
    await expect(page.locator(".page").first()).toBeVisible();

    const dimensions = await page.evaluate(() => ({
      width: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      height: window.innerHeight,
      documentHeight: document.documentElement.scrollHeight,
    }));
    expect(dimensions.documentWidth, section + " horizontal overflow").toBeLessThanOrEqual(dimensions.width);
  }
});
