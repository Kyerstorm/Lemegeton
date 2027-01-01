import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closeCache, openCache } from "@/src/utility/database/Redis/cache.js";
import { fetchProviderResponse, providerCacheOptions } from "@/helpers/integration/provider-http.js";

before(async () => {
  await openCache({ l3Path: null, l1MaxBytes: 2 * 1024 * 1024 });
});

after(async () => {
  await closeCache();
});

test("provider request queues cap local concurrency independently of distributed rate limits", async () => {
  let active = 0;
  let maximumActive = 0;
  const requests = Array.from({ length: 10 }, async () => {
    const response = await fetchProviderResponse(async () => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise(resolve => setTimeout(resolve, 10));
      active -= 1;
      return new Response("ok", { status: 200 });
    }, "https://graphql.anilist.co/graphql", {}, { maxAttempts: 1 });
    assert.equal(response.status, 200);
  });

  await Promise.all(requests);
  assert.equal(maximumActive, 4);
});

test("provider HTTP retries bounded transient responses then returns success", async () => {
  let calls = 0;
  const waits: number[] = [];
  const response = await fetchProviderResponse(async () => {
    calls += 1;
    return calls === 1 ? new Response("busy", { status: 503 }) : new Response("ok", { status: 200 });
  }, "https://provider.example/items", {}, { maxAttempts: 2, sleep: async ms => { waits.push(ms); } });
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(waits, [200]);
});


test("provider HTTP passes the bounded retry attempt to egress acquisition", async () => {
  let calls = 0;
  const attempts: number[] = [];
  const response = await fetchProviderResponse(
    async () => {
      calls += 1;
      return calls === 1
        ? new Response("temporarily unavailable", { status: 503 })
        : new Response("ok", { status: 200 });
    },
    "https://provider.example/retry-egress",
    {},
    {
      maxAttempts: 2,
      sleep: async () => undefined,
      acquireDispatcher: async attempt => {
        attempts.push(attempt);
        return { release: () => undefined };
      },
    },
  );

  assert.equal(response.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(attempts, [1, 2]);
});

test("provider HTTP returns rate-limit responses without retrying", async () => {
  let calls = 0;
  const waits: number[] = [];
  const response = await fetchProviderResponse(async () => {
    calls += 1;
    return new Response("rate limited", { status: 429, headers: { "Retry-After": "2" } });
  }, "https://provider.example/items", {}, { maxAttempts: 2, sleep: async ms => { waits.push(ms); } });
  assert.equal(response.status, 429);
  assert.equal(calls, 1);
  assert.deepEqual(waits, []);

  calls = 0;
  const delayed = await fetchProviderResponse(async () => {
    calls += 1;
    return new Response("rate limited", { status: 429, headers: { "Retry-After": "60" } });
  }, "https://provider.example/items", {}, { sleep: async ms => { waits.push(ms); } });
  assert.equal(delayed.status, 429);
  assert.equal(calls, 1);
});

test("provider HTTP preserves HTTP-date Retry-After values without retrying", async () => {
  const originalNow = Date.now;
  const fixedNow = 1_800_000_000_000;
  Date.now = () => fixedNow;
  try {
    let calls = 0;
    const waits: number[] = [];
    const retryDate = new Date(fixedNow + 2_000).toUTCString();
    const response = await fetchProviderResponse(async () => {
      calls += 1;
      return new Response("rate limited", { status: 429, headers: { "Retry-After": retryDate } });
    }, "https://provider.example/items", {}, {
      maxAttempts: 2,
      maxRetryDelayMs: 5_000,
      sleep: async milliseconds => { waits.push(milliseconds); },
    });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("retry-after"), retryDate);
    assert.equal(calls, 1);
    assert.deepEqual(waits, []);

    calls = 0;
    const tooLate = new Date(fixedNow + 60_000).toUTCString();
    const delayed = await fetchProviderResponse(async () => {
      calls += 1;
      return new Response("rate limited", { status: 429, headers: { "Retry-After": tooLate } });
    }, "https://provider.example/items", {}, {
      maxAttempts: 2,
      maxRetryDelayMs: 5_000,
      sleep: async milliseconds => { waits.push(milliseconds); },
    });
    assert.equal(delayed.status, 429);
    assert.equal(calls, 1);
    assert.deepEqual(waits, []);
  } finally {
    Date.now = originalNow;
  }
});

test("provider DNS policy accepts global unicast answers and deduplicates results", async () => {
  const { resolveProviderAddresses } = await import("@/helpers/integration/provider-http.js");
  const addresses = await resolveProviderAddresses("provider.example", async hostname => {
    assert.equal(hostname, "provider.example");
    return [
      { address: "8.8.8.8", family: 4 },
      { address: "2606:4700:4700::1111", family: 6 },
      { address: "8.8.8.8", family: 4 },
    ];
  });
  assert.deepEqual(addresses, [
    { address: "8.8.8.8", family: 4 },
    { address: "2606:4700:4700::1111", family: 6 },
  ]);
  assert.deepEqual(await resolveProviderAddresses("8.8.8.8"), [
    { address: "8.8.8.8", family: 4 },
  ]);
});

test("provider DNS policy rejects mixed public/private and invalid DNS answers", async () => {
  const { resolveProviderAddresses } = await import("@/helpers/integration/provider-http.js");
  await assert.rejects(
    () => resolveProviderAddresses("provider.example", async () => [
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]),
    /private or reserved/,
  );
  await assert.rejects(
    () => resolveProviderAddresses("provider.example", async () => []),
    /private or reserved/,
  );
  await assert.rejects(
    () => resolveProviderAddresses("127.0.0.1"),
    /private or reserved/,
  );
  await assert.rejects(
    () => resolveProviderAddresses("provider.example", async () => { throw new Error("DNS unavailable"); }),
    /could not be resolved safely/,
  );
});

test("provider API transport rejects non-HTTPS and non-standard ports", async () => {
  await assert.rejects(
    () => fetchProviderResponse(async () => new Response("unexpected"), "http://provider.example/items"),
    /HTTPS on the standard port/,
  );
  await assert.rejects(
    () => fetchProviderResponse(async () => new Response("unexpected"), "https://provider.example:8443/items"),
    /HTTPS on the standard port/,
  );
});



test("provider egress lease is acquired only after a provider cache miss", async () => {
  const cache = { namespace: "provider-http-test", key: randomUUID(), ttlSeconds: 60 };
  let requests = 0;
  let leases = 0;
  const fetcher = async () => {
    requests += 1;
    return new Response("cached", { status: 200 });
  };
  const options = {
    cache,
    acquireDispatcher: async () => {
      leases += 1;
      return { release: () => undefined };
    },
  };

  const first = await fetchProviderResponse(fetcher, "https://provider.example/cached", {}, options);
  assert.equal(await first.text(), "cached");
  assert.equal(leases, 1);

  const second = await fetchProviderResponse(fetcher, "https://provider.example/cached", {}, options);
  assert.equal(await second.text(), "cached");
  assert.equal(requests, 1);
  assert.equal(leases, 1);
});

test("provider egress leases release after failed network requests", async () => {
  let releases = 0;
  await assert.rejects(
    () => fetchProviderResponse(
      async () => { throw new Error("network unavailable"); },
      "https://provider.example/lease-failure",
      {},
      {
        maxAttempts: 1,
        acquireDispatcher: async () => ({
          release: () => { releases += 1; },
        }),
      },
    ),
    /network unavailable/,
  );
  assert.equal(releases, 1);
});

test("provider API requests never follow redirects automatically", async () => {
  let redirectMode: RequestRedirect | undefined;
  const response = await fetchProviderResponse(
    async (_input, init) => {
      redirectMode = init?.redirect;
      return new Response(null, {
        status: 302,
        headers: { location: "https://redirect-target.example/collect" },
      });
    },
    "https://provider.example/private",
    {
      method: "GET",
      headers: { Authorization: "Bearer provider-secret" },
      redirect: "follow",
    },
    { maxAttempts: 1 },
  );

  assert.equal(redirectMode, "manual");
  assert.equal(response.status, 302);
});

test("provider HTTP does not retry non-idempotent POST requests unless explicitly enabled", async () => {
  let calls = 0;
  const fetcher = async () => { calls += 1; return new Response("unavailable", { status: 503 }); };
  await fetchProviderResponse(fetcher, "https://provider.example/query", { method: "POST" }, { sleep: async () => undefined });
  assert.equal(calls, 1);
  await fetchProviderResponse(fetcher, "https://provider.example/query", { method: "POST" }, { retryPost: true, maxAttempts: 2, sleep: async () => undefined });
  assert.equal(calls, 3);
});

test("provider response size limit rejects oversized declared bodies before parsing", async () => {
  await assert.rejects(
    () => fetchProviderResponse(
      async () => new Response("too-large", {
        status: 200,
        headers: { "content-length": String(16 * 1024 * 1024 + 1) },
      }),
      "https://provider.example/items",
      {},
      { maxAttempts: 1 },
    ),
    /16 MiB response limit/,
  );
});

test("provider response size limit stops streamed bodies that exceed the cap", async () => {
  const response = new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(16 * 1024 * 1024));
      controller.enqueue(new Uint8Array(1));
      controller.close();
    },
  }), { status: 200 });
  const result = await fetchProviderResponse(async () => response, "https://provider.example/items", {}, { maxAttempts: 1 });
  await assert.rejects(() => result.arrayBuffer(), /16 MiB response limit/);
});

test("provider HTTP exposes network and timeout errors without retrying", async () => {
  let calls = 0;
  await assert.rejects(fetchProviderResponse(async () => {
    calls += 1;
    throw new Error("request timed out");
  }, "https://provider.example/items", {}, { sleep: async () => undefined }), /timed out/);
  assert.equal(calls, 1);
});


test("provider GET cache reuses only an explicitly keyed public response", async () => {
  let calls = 0;
  const cache = { namespace: "provider-http-test", key: randomUUID(), ttlSeconds: 60 };
  const fetcher = async () => {
    calls += 1;
    return new Response(JSON.stringify({ call: calls }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const first = await fetchProviderResponse(fetcher, "https://provider.example/catalogue", {}, { cache });
  const firstPayload = await first.json() as { call: number };
  const second = await fetchProviderResponse(fetcher, "https://provider.example/catalogue", {}, { cache });
  const secondPayload = await second.json() as { call: number };

  assert.deepEqual(firstPayload, { call: 1 });
  assert.deepEqual(secondPayload, { call: 1 });
  assert.equal(calls, 1);
});


test("provider-specific validation can reject an HTTP 200 API error before shared caching", async () => {
  let calls = 0;
  const cache = { namespace: "provider-http-test", key: randomUUID(), ttlSeconds: 60 };
  const fetcher = async () => {
    calls += 1;
    return new Response(JSON.stringify({ error: { code: "maxlag" } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const cacheResponse = async (response: Response) => {
    const payload = await response.json() as { error?: unknown };
    return payload.error === undefined;
  };

  await fetchProviderResponse(fetcher, "https://provider.example/api", {}, { cache, cacheResponse });
  await fetchProviderResponse(fetcher, "https://provider.example/api", {}, { cache, cacheResponse });
  assert.equal(calls, 2);
});

test("provider POST responses are never read from or written to the GET cache", async () => {
  let calls = 0;
  const cache = { namespace: "provider-http-test", key: randomUUID(), ttlSeconds: 60 };
  const fetcher = async () => new Response(String(++calls), { status: 200 });

  for (let index = 0; index < 2; index += 1) {
    const response = await fetchProviderResponse(fetcher, "https://provider.example/query", {
      method: "POST",
      body: "public catalogue query",
    }, { cache, retryPost: true });
    assert.equal(await response.text(), String(index + 1));
  }
  assert.equal(calls, 2);
});

test("provider cache keys ignore credentials but retain public query parameters", () => {
  const first = providerCacheOptions(
    "google-books",
    "https://www.googleapis.com/books/v1/volumes?q=tolkien&key=secret-one&country=GB",
    300,
  );
  const rotatedKey = providerCacheOptions(
    "google-books",
    "https://www.googleapis.com/books/v1/volumes?country=GB&key=secret-two&q=tolkien",
    300,
  );
  const differentRegion = providerCacheOptions(
    "google-books",
    "https://www.googleapis.com/books/v1/volumes?q=tolkien&key=secret-one&country=US",
    300,
  );

  assert.equal(first.key, rotatedKey.key);
  assert.notEqual(first.key, differentRegion.key);
  assert.equal(first.key.includes("secret"), false);
});

test("provider responses marked private or no-store are not cached", async () => {
  let calls = 0;
  const cache = { namespace: "provider-http-test", key: randomUUID(), ttlSeconds: 60 };
  const fetcher = async () => new Response(String(++calls), {
    status: 200,
    headers: { "cache-control": "private, no-store" },
  });

  await fetchProviderResponse(fetcher, "https://provider.example/private", {}, { cache });
  await fetchProviderResponse(fetcher, "https://provider.example/private", {}, { cache });
  assert.equal(calls, 2);
});

test("provider responses larger than the cache limit remain usable but are not stored", async () => {
  let calls = 0;
  const largePayload = "x".repeat(520 * 1024);
  const cache = { namespace: "provider-http-test", key: randomUUID(), ttlSeconds: 60 };
  const fetcher = async () => {
    calls += 1;
    return new Response(largePayload, { status: 200 });
  };

  for (let index = 0; index < 2; index += 1) {
    const response = await fetchProviderResponse(fetcher, "https://provider.example/large", {}, { cache });
    assert.equal((await response.text()).length, largePayload.length);
  }
  assert.equal(calls, 2);
});


test("provider responses with Vary or cookie headers are not shared through the cache", async () => {
  const headerCases: Record<string, string>[] = [
    { vary: "Authorization" },
    { "set-cookie": "session=private" },
    { "cache-control": "private=\"set-cookie\"" },
  ];
  for (const headers of headerCases) {
    let calls = 0;
    const cache = { namespace: "provider-http-test", key: randomUUID(), ttlSeconds: 60 };
    const fetcher = async () => new Response(String(++calls), { status: 200, headers });
    await fetchProviderResponse(fetcher, "https://provider.example/varied", {}, { cache });
    await fetchProviderResponse(fetcher, "https://provider.example/varied", {}, { cache });
    assert.equal(calls, 2);
  }
});


test("provider cache respects upstream max-age instead of extending it", async () => {
  let calls = 0;
  const cache = { namespace: "provider-http-test", key: randomUUID(), ttlSeconds: 60 };
  const fetcher = async () => new Response(String(++calls), {
    status: 200,
    headers: { "cache-control": "public, max-age=1" },
  });

  await fetchProviderResponse(fetcher, "https://provider.example/short-lived", {}, { cache });
  await new Promise(resolve => setTimeout(resolve, 1_100));
  const response = await fetchProviderResponse(fetcher, "https://provider.example/short-lived", {}, { cache });
  assert.equal(await response.text(), "2");
  assert.equal(calls, 2);
});

test("provider cache does not store responses with zero freshness", async () => {
  let calls = 0;
  const cache = { namespace: "provider-http-test", key: randomUUID(), ttlSeconds: 60 };
  const fetcher = async () => new Response(String(++calls), {
    status: 200,
    headers: { "cache-control": "public, max-age=0" },
  });

  await fetchProviderResponse(fetcher, "https://provider.example/no-freshness", {}, { cache });
  await fetchProviderResponse(fetcher, "https://provider.example/no-freshness", {}, { cache });
  assert.equal(calls, 2);
});
