import { expect, test } from "@playwright/test";
import { dashboardFixture, installDashboardMocks } from "@/../tests/e2e/dashboard-fixture";

test("a permitted, installed guild has a stable URL for each dashboard section", async ({ page }) => {
  const fixture = await installDashboardMocks(page);
  const route = (section: string) =>
    "/dashboard/" + dashboardFixture.userId + "/" + dashboardFixture.guildId + "/" + section;

  await page.goto(route("overview"));

  await expect.poll(() => fixture.settingsRequests.includes(dashboardFixture.guildId)).toBe(true);
  await expect(page).toHaveURL(url => new URL(url).pathname === route("overview"));
  expect(fixture.settingsRequests).not.toContain(dashboardFixture.inaccessibleGuildId);

  await page.locator(".main-nav .nav-item").filter({ hasText: "Commands" }).click();
  await expect(page).toHaveURL(url => new URL(url).pathname === route("commands"));
});
