import { test as base, expect } from "@playwright/test";
import { chromium as cdpAdapter } from "playwright";

export { expect };

export const test = base.extend({
  browser: [async ({}, use) => {
    const endpoint = process.env.BROWSER_WS_ENDPOINT;
    if (!endpoint) {
      throw new Error("BROWSER_WS_ENDPOINT must point to a compatible CDP browser service.");
    }

    const browser = await cdpAdapter.connectOverCDP(endpoint, { timeout: 30_000 });
    try {
      await use(browser);
    } finally {
      await browser.close();
    }
  }, { scope: "worker" }],
});
