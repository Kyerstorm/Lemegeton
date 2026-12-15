import assert from "node:assert/strict";
import test from "node:test";
import {
  cancelFirecrawlJob,
  configureFirecrawlBridgeForTests,
  mapWithFirecrawl,
  startBatchScrapeWithFirecrawl,
} from "../../helpers/integration/firecrawl-bridge.js";
import {
  crawlPublicSiteWithFirecrawl,
  fetchMany,
  fetchPublicPage,
  ScrapeBlockedError,
  ScrapeRequestError,
} from "../../helpers/integration/web-scraper.js";

function response(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("Firecrawl engine uses the authenticated local API and normalizes its metadata", async () => {
  let requestBody: Record<string, unknown> | undefined;
  let authorization = "";
  const rawHtml = '<html><head><title>Local page</title><meta name="description" content="A local scrape"></head><body><main><h1>Local heading</h1><p>Metadata only.</p></main></body></html>';
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    authorization = new Headers(init?.headers).get("authorization") ?? "";
    assert.equal(url.pathname, "/v2/scrape");
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return response({
      success: true,
      data: {
        html: '<html><body><main><h1>Local heading</h1><p>Metadata only.</p></main></body></html>',
        rawHtml,
        metadata: {
          url: "https://example.com/page",
          statusCode: 200,
          title: "Firecrawl title",
          description: "Firecrawl description",
          ogUrl: "https://example.com/canonical",
          ogImage: "/cover.jpg",
          ogSiteName: "Example Source",
          author: "A. Writer",
          publishedTime: "2026-11-18",
        },
      },
    });
  };

  configureFirecrawlBridgeForTests({
    baseUrl: "http://127.0.0.1:32123",
    token: "f".repeat(64),
    fetchImpl,
  });
  try {
    const page = await fetchPublicPage("https://example.com/page", {
      engine: "firecrawl",
      includeHtml: true,
      includeStructuredData: true,
      includeLinks: true,
    });
    assert.equal(page.engine, "firecrawl");
    assert.equal(page.title, "Firecrawl title");
    assert.equal(page.description, "Firecrawl description");
    assert.equal(page.canonicalUrl, "https://example.com/canonical");
    assert.equal(page.image, "https://example.com/cover.jpg");
    assert.equal(page.siteName, "Example Source");
    assert.equal(page.author, "A. Writer");
    assert.equal(page.publishedAt, "2026-11-18");
    assert.equal(page.statusCode, 200);
    assert.equal(page.html, rawHtml);
    assert.equal(page.text?.includes("Metadata only."), true);
    assert.equal(authorization, "Bearer " + "f".repeat(64));
    assert.deepEqual(requestBody?.formats, ["rawHtml"]);
    assert.equal(requestBody?.url, "https://example.com/page");
  } finally {
    configureFirecrawlBridgeForTests(null);
  }
});

test("Firecrawl blocked targets remain blocked in the shared scraper", async () => {
  const fetchImpl: typeof fetch = async () => response({
    success: false,
    code: "BLOCKED_TARGET",
    error: "The target resolves to a private address.",
  }, 403);

  configureFirecrawlBridgeForTests({
    baseUrl: "http://127.0.0.1:32124",
    token: "b".repeat(64),
    fetchImpl,
  });
  try {
    await assert.rejects(
      () => fetchPublicPage("https://example.com/page", { engine: "firecrawl" }),
      ScrapeBlockedError,
    );
  } finally {
    configureFirecrawlBridgeForTests(null);
  }
});

test("Firecrawl worker failures become bounded scraper request errors", async () => {
  const fetchImpl: typeof fetch = async () => response({
    success: false,
    code: "FETCH_FAILED",
    error: "The remote host did not respond.",
  }, 502);

  configureFirecrawlBridgeForTests({
    baseUrl: "http://127.0.0.1:32125",
    token: "w".repeat(64),
    fetchImpl,
  });
  try {
    await assert.rejects(
      () => fetchPublicPage("https://example.com/page", { engine: "firecrawl" }),
      ScrapeRequestError,
    );
  } finally {
    configureFirecrawlBridgeForTests(null);
  }
});

test("Firecrawl engine rejects private targets before contacting its worker", async () => {
  let requests = 0;
  configureFirecrawlBridgeForTests({
    baseUrl: "http://127.0.0.1:32126",
    token: "p".repeat(64),
    fetchImpl: async () => {
      requests += 1;
      return response({});
    },
  });
  try {
    await assert.rejects(
      () => fetchPublicPage("http://127.0.0.1/private", { engine: "firecrawl" }),
      /private or reserved/i,
    );
    assert.equal(requests, 0);
  } finally {
    configureFirecrawlBridgeForTests(null);
  }
});

test("Firecrawl engine refuses POST requests", async () => {
  let requests = 0;
  configureFirecrawlBridgeForTests({
    baseUrl: "http://127.0.0.1:32127",
    token: "g".repeat(64),
    fetchImpl: async () => {
      requests += 1;
      return response({});
    },
  });
  try {
    await assert.rejects(
      () => fetchPublicPage("https://example.com/form", {
        engine: "firecrawl",
        method: "POST",
        body: "payload",
      }),
      ScrapeRequestError,
    );
    assert.equal(requests, 0);
  } finally {
    configureFirecrawlBridgeForTests(null);
  }
});


const jobId = "550e8400-e29b-41d4-a716-446655440000";

test("Firecrawl map uses local sitemap/link discovery and bounded options", async () => {
  let requestBody: Record<string, unknown> | undefined;
  configureFirecrawlBridgeForTests({
    baseUrl: "http://127.0.0.1:32128",
    token: "m".repeat(64),
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, "/v2/map");
      assert.equal(init?.method, "POST");
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return response({
        success: true,
        links: [{ url: "https://example.com/series/a" }, { url: "https://example.com/series/b" }],
      });
    },
  });
  try {
    const links = await mapWithFirecrawl("https://example.com/series", { limit: 25 });
    assert.equal(links.length, 2);
    assert.equal(links[0]?.url, "https://example.com/series/a");
    assert.equal(requestBody?.limit, 25);
    assert.equal(requestBody?.includeSubdomains, true);
    assert.equal(requestBody?.sitemap, "include");
  } finally {
    configureFirecrawlBridgeForTests(null);
  }
});

test("shared fetchMany uses Firecrawl batch jobs and converts returned pages", async () => {
  const calls: string[] = [];
  const pageHtml = '<html><head><title>Batch title</title><meta name="description" content="Batch page"></head><body><main><h1>Batch result</h1></main></body></html>';
  configureFirecrawlBridgeForTests({
    baseUrl: "http://127.0.0.1:32129",
    token: "s".repeat(64),
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      calls.push(url.pathname + ":" + String(init?.method ?? "GET"));
      if (url.pathname === "/v2/batch/scrape" && init?.method === "POST") {
        return response({ success: true, id: jobId, url: "http://127.0.0.1/v2/batch/scrape/" + jobId });
      }
      if (url.pathname === "/v2/batch/scrape/" + jobId && init?.method === "GET") {
        return response({
          success: true,
          status: "completed",
          total: 1,
          completed: 1,
          data: [{
            html: pageHtml,
            metadata: {
              sourceURL: "https://example.com/batch",
              url: "https://example.com/batch",
              statusCode: 200,
              title: "Batch title",
              description: "Batch page",
            },
          }],
          errors: [],
        });
      }
      throw new Error("Unexpected Firecrawl route: " + url.pathname);
    },
  });
  try {
    const results = await fetchMany(["https://example.com/batch"], { engine: "firecrawl" });
    assert.equal(results.length, 1);
    assert.equal("result" in results[0]!, true);
    if ("result" in results[0]!) {
      assert.equal(results[0].result.engine, "firecrawl");
      assert.equal(results[0].result.title, "Batch title");
      assert.equal(results[0].result.text?.includes("Batch result"), true);
    }
    assert.deepEqual(calls, [
      "/v2/batch/scrape:POST",
      "/v2/batch/scrape/" + jobId + ":GET",
    ]);
  } finally {
    configureFirecrawlBridgeForTests(null);
  }
});

test("Firecrawl native crawl can be started, checked and cancelled", async () => {
  const calls: string[] = [];
  configureFirecrawlBridgeForTests({
    baseUrl: "http://127.0.0.1:32130",
    token: "c".repeat(64),
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      calls.push(url.pathname + ":" + String(init?.method ?? "GET"));
      if (url.pathname === "/v2/crawl" && init?.method === "POST") {
        return response({ success: true, id: jobId, url: "http://127.0.0.1/v2/crawl/" + jobId });
      }
      if (url.pathname === "/v2/crawl/" + jobId && init?.method === "GET") {
        return response({
          success: true,
          status: "completed",
          total: 0,
          completed: 0,
          data: [],
          errors: [],
        });
      }
      if (url.pathname === "/v2/crawl/" + jobId && init?.method === "DELETE") {
        return response({ success: true, status: "cancelled" });
      }
      throw new Error("Unexpected Firecrawl route: " + url.pathname);
    },
  });
  try {
    const job = await crawlPublicSiteWithFirecrawl("https://example.com/docs", {
      limit: 2,
      maxDiscoveryDepth: 1,
    });
    assert.equal(job.status, "completed");
    await cancelFirecrawlJob("crawl", jobId);
    assert.deepEqual(calls, [
      "/v2/crawl:POST",
      "/v2/crawl/" + jobId + ":GET",
      "/v2/crawl/" + jobId + ":DELETE",
    ]);
  } finally {
    configureFirecrawlBridgeForTests(null);
  }
});

test("Firecrawl batch jobs refuse shared credential headers", async () => {
  let requests = 0;
  configureFirecrawlBridgeForTests({
    baseUrl: "http://127.0.0.1:32131",
    token: "a".repeat(64),
    fetchImpl: async () => {
      requests += 1;
      return response({});
    },
  });
  try {
    await assert.rejects(
      () => startBatchScrapeWithFirecrawl(["https://example.com"], {
        headers: { Authorization: "Bearer source-secret" },
      }),
      /Credential headers are not supported/,
    );
    assert.equal(requests, 0);
  } finally {
    configureFirecrawlBridgeForTests(null);
  }
});
