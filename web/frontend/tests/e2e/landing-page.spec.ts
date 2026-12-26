import { expect, test } from "@playwright/test";

test("the public landing page introduces the bot and presents its two primary actions", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", {
    name: "Discover media and bring your Discord community together.",
  })).toBeVisible();
  await expect(page.locator(".landing-actions a")).toHaveCount(2);
  await expect(page.getByRole("link", { name: /Invite bot/ })).toHaveAttribute("href", "/invite");
  await expect(page.getByRole("link", { name: "Dashboard" })).toHaveAttribute("href", "/dashboard");
});
