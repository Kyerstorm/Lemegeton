import { expect, test } from "@playwright/test";

test("login requires Cap before starting Discord OAuth", async ({ page }) => {
  await page.route("**/api/security/cap", route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      enabled: true,
      apiEndpoint: "https://cap.example.com/0123456789/",
    }),
  }));
  await page.route("https://cdn.jsdelivr.net/npm/cap-widget@0.1.66", route => route.fulfill({
    status: 200,
    contentType: "application/javascript",
    body: 'customElements.define("cap-widget", class extends HTMLElement {});',
  }));
  await page.addInitScript(() => {
    const nonceScript = document.createElement("script");
    nonceScript.nonce = "e2e-cap-nonce";
    document.documentElement.appendChild(nonceScript);
  });

  await page.goto("/login");

  const heading = page.getByRole("heading", { name: /One place/ });
  await expect(heading).toBeVisible();
  await expect(heading).toContainText("Every server.");
  const continueButton = page.getByRole("button", { name: /Continue with Discord/ });
  await expect(continueButton).toBeVisible();
  await expect(continueButton).toBeEnabled();
  await expect(page.locator("form.login-v2-form cap-widget")).toBeAttached();
  await expect(page.locator("form.login-v2-form cap-widget")).toHaveAttribute(
    "data-cap-api-endpoint",
    "https://cap.example.com/0123456789/",
  );

  const form = page.locator("form.login-v2-form");
  await expect(form).toHaveAttribute("action", "/oauth/start");
  await expect(form).toHaveAttribute("method", "post");

  const agreement = page.getByRole("note", { name: "Sign-in agreement" });
  await expect(agreement.getByRole("link", { name: "Terms of Service" })).toHaveAttribute("href", "/terms-of-service");
  await expect(agreement.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy-policy");
  await expect(agreement.getByRole("link", { name: "Community Guidelines" })).toHaveAttribute("href", "/community-guidelines");
  await expect(page.getByRole("link", { name: "SYSTEM STATUS" })).toHaveAttribute("href", "/status");

  // OAuth is intentionally not submitted by this isolated browser test.
});


test("login blocks OAuth when Cap is unavailable", async ({ page }) => {
  await page.route("**/api/security/cap", route => route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({ enabled: false }),
  }));

  await page.goto("/login");

  await expect(page.getByRole("alert")).toContainText("Sign-in verification is unavailable");
  await expect(page.getByRole("button", { name: /Continue with Discord/ })).toBeDisabled();
});
