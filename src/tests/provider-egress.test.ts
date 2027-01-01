import assert from "node:assert/strict";
import test from "node:test";
import {
  closeProviderEgress,
  configureProviderEgress,
  fetchWithProviderEgress,
  ProviderEgressPool,
  ProviderEgressUnavailableError,
} from "@/helpers/integration/provider-egress.js";
import { resolveApiProviderId } from "@/helpers/api/registry.js";

const routes = [
  { id: "relay-one", proxyUrl: "http://127.0.0.1:18080" },
  { id: "relay-two", proxyUrl: "http://127.0.0.1:18081" },
];

test("provider egress keeps each provider on a stable configured exit", async () => {
  const keys: string[] = [];
  const pool = new ProviderEgressPool(routes, {
    reserve: async (_namespace, key) => {
      keys.push(key);
      return { allowed: true, wait_ms: 0, distributed: true };
    },
  });
  const first = await pool.acquire("anilist");
  const firstRoute = first.id;
  first.release();

  const second = await pool.acquire("anilist");
  assert.equal(second.id, firstRoute);
  second.release();

  const otherProvider = await pool.acquire("mangadex");
  assert.notEqual(otherProvider.id, firstRoute);
  otherProvider.release();
  assert.deepEqual(keys, ["anilist", "anilist", "mangadex"]);
  await pool.close();
});


test("retryable failover uses another exit only for explicitly approved providers", async () => {
  const keys: string[] = [];
  const pool = new ProviderEgressPool(routes, {
    retryableFailoverProviders: ["anilist"],
    reserve: async (_namespace, key) => {
      keys.push(key);
      return { allowed: true, wait_ms: 0, distributed: true };
    },
  });

  const anilistRoutes: string[] = [];
  for (const attempt of [1, 2, 3]) {
    const lease = await pool.acquire("anilist", 30, undefined, attempt);
    anilistRoutes.push(lease.id);
    lease.release();
  }
  assert.notEqual(anilistRoutes[0], anilistRoutes[1]);
  assert.equal(anilistRoutes[1], anilistRoutes[2]);

  const otherProviderRoutes: string[] = [];
  for (const attempt of [1, 2]) {
    const lease = await pool.acquire("mangadex", 30, undefined, attempt);
    otherProviderRoutes.push(lease.id);
    lease.release();
  }
  assert.equal(otherProviderRoutes[0], otherProviderRoutes[1]);
  assert.deepEqual(keys, ["anilist", "anilist", "anilist", "mangadex", "mangadex"]);
  await pool.close();
});

test("provider egress shares one rate-limit key across every exit", async () => {
  const keys: string[] = [];
  const pool = new ProviderEgressPool(routes, {
    reserve: async (_namespace, key) => {
      keys.push(key);
      return { allowed: true, wait_ms: 0, distributed: true };
    },
  });
  const first = await pool.acquire("anilist");
  first.release();
  const second = await pool.acquire("anilist");
  second.release();
  assert.deepEqual(keys, ["anilist", "anilist"]);
  await pool.close();
});

test("a provider 429 cools down the provider across all configured exits", async () => {
  const pool = new ProviderEgressPool(routes, {
    reserve: async () => ({ allowed: true, wait_ms: 0, distributed: true }),
  });
  await pool.recordResponse("anilist", 429, new Headers({ "retry-after": "30" }));
  await assert.rejects(
    () => pool.acquire("anilist"),
    (error: unknown) =>
      error instanceof ProviderEgressUnavailableError
      && error.statusCode === 429
      && error.retryAfterMs >= 29_000,
  );
  await pool.close();
});

test("a denied provider-wide reservation does not switch to another exit", async () => {
  let reservations = 0;
  const pool = new ProviderEgressPool(routes, {
    reserve: async () => {
      reservations += 1;
      return { allowed: false, wait_ms: 12_000, distributed: true };
    },
  });
  await assert.rejects(
    () => pool.acquire("anilist"),
    (error: unknown) =>
      error instanceof ProviderEgressUnavailableError
      && error.statusCode === 429
      && error.retryAfterMs === 12_000,
  );
  assert.equal(reservations, 1);
  await pool.close();
});


test("provider cooldown writes to the shared rate-limit key", async () => {
  const calls: Array<[string, string, number, boolean]> = [];
  const pool = new ProviderEgressPool(routes, {
    reserve: async () => ({ allowed: true, wait_ms: 0, distributed: true }),
    cooldown: async (namespace, key, delayMs, requireDistributed) => {
      calls.push([namespace, key, delayMs, requireDistributed]);
      return delayMs;
    },
    requireDistributed: true,
  });
  await pool.recordResponse("anilist", 429, new Headers({ "retry-after": "30" }));
  assert.deepEqual(calls, [["provider-egress", "anilist", 30_000, true]]);
  await assert.rejects(() => pool.acquire("anilist"), /cooling down/);
  await pool.close();
});

test("provider egress queues one provider behind its assigned exit", async () => {
  const pool = new ProviderEgressPool(routes, {
    reserve: async () => ({ allowed: true, wait_ms: 0, distributed: true }),
  });
  const first = await pool.acquire("anilist");
  let secondResolved = false;
  const secondPromise = pool.acquire("anilist").then(lease => {
    secondResolved = true;
    return lease;
  });
  await Promise.resolve();
  assert.equal(secondResolved, false);
  first.release();
  const second = await secondPromise;
  assert.equal(second.id, first.id);
  second.release();
  await pool.close();
});

test("aborted queued provider requests release no route reservation", async () => {
  const pool = new ProviderEgressPool(routes, {
    reserve: async () => ({ allowed: true, wait_ms: 0, distributed: true }),
  });
  const first = await pool.acquire("anilist");
  const controller = new AbortController();
  const waiting = pool.acquire("anilist", 30, controller.signal);
  controller.abort();
  await assert.rejects(waiting, /aborted/i);
  first.release();

  const next = await pool.acquire("anilist");
  assert.equal(next.id, first.id);
  next.release();
  await pool.close();
});

test("direct provider egress allows concurrent requests without proxy routes", async () => {
  const pool = new ProviderEgressPool([], {
    reserve: async () => ({ allowed: true, wait_ms: 0, distributed: false }),
  });
  const first = await pool.acquire("anilist");
  const second = await pool.acquire("steam");
  assert.equal(first.id, "direct");
  assert.equal(second.id, "direct");
  first.release();
  second.release();
  await pool.close();
});

test("provider aliases share one rate-limit identity", () => {
  assert.equal(resolveApiProviderId("https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/"), "steam");
  assert.equal(resolveApiProviderId("https://steamcommunity.com/actions/SearchApps/example"), "steam");
  assert.equal(resolveApiProviderId("https://secure.soundcloud.com/oauth/token"), "soundcloud");
  assert.equal(resolveApiProviderId("https://feeds.soundcloud.com/users/example/sounds.rss"), "soundcloud");
});

test("approved per-exit 429 failover cools only the responding exit", async () => {
  const reservations: string[] = [];
  const cooldowns: string[] = [];
  const pool = new ProviderEgressPool(routes, {
    rateLimitFailoverProviders: ["anilist"],
    requireDistributed: true,
    reserve: async (_namespace, key) => {
      reservations.push(key);
      return { allowed: true, wait_ms: 0, distributed: true };
    },
    cooldown: async (_namespace, key, delayMs) => {
      cooldowns.push(key);
      return delayMs;
    },
  });

  const first = await pool.acquire("anilist", 30, undefined, 1);
  await pool.recordResponse("anilist", 429, new Headers({ "retry-after": "30" }), first.id);
  first.release();
  assert.deepEqual(cooldowns, ["anilist:" + first.id]);

  const second = await pool.acquire("anilist", 30, undefined, 2);
  assert.notEqual(second.id, first.id);
  second.release();

  const available = await pool.acquire("anilist", 30, undefined, 1);
  assert.equal(available.id, second.id);
  await pool.recordResponse("anilist", 429, new Headers({ "retry-after": "30" }), available.id);
  available.release();

  assert.deepEqual(cooldowns, ["anilist:" + first.id, "anilist:" + second.id]);
  await assert.rejects(
    () => pool.acquire("anilist", 30, undefined, 1),
    (error: unknown) =>
      error instanceof ProviderEgressUnavailableError
      && error.statusCode === 429
      && error.retryAfterMs >= 29_000,
  );
  assert.equal(new Set(reservations).size, 2);
  await pool.close();
});

test("only allowlisted providers retry 429 through a different egress exit", async () => {
  const reservations: string[] = [];
  const cooldowns: string[] = [];
  configureProviderEgress(routes, {
    rateLimitFailoverProviders: ["anilist"],
    requireDistributed: true,
    reserve: async (_namespace, key) => {
      reservations.push(key);
      return { allowed: true, wait_ms: 0, distributed: true };
    },
    cooldown: async (_namespace, key, delayMs) => {
      cooldowns.push(key);
      return delayMs;
    },
  });

  try {
    let anilistRequests = 0;
    const anilistResponse = await fetchWithProviderEgress(
      async () => {
        anilistRequests += 1;
        return anilistRequests === 1
          ? new Response("rate limited", { status: 429, headers: { "retry-after": "3600" } })
          : new Response("ok", { status: 200 });
      },
      "https://graphql.anilist.co",
      { method: "POST", body: "{}" },
      {
        retryPost: true,
        maxAttempts: 3,
        maxRetryDelayMs: 100,
        sleep: async () => { throw new Error("Approved per-exit 429 failover must not wait on the previous exit."); },
      },
    );
    assert.equal(anilistResponse.status, 200);
    assert.equal(anilistRequests, 2);
    assert.notEqual(reservations[0], reservations[1]);
    assert.deepEqual(cooldowns, [reservations[0]]);

    let steamRequests = 0;
    const steamResponse = await fetchWithProviderEgress(
      async () => {
        steamRequests += 1;
        return new Response("rate limited", { status: 429, headers: { "retry-after": "30" } });
      },
      "https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/",
    );
    assert.equal(steamResponse.status, 429);
    assert.equal(steamRequests, 1);
    assert.equal(cooldowns.at(-1), "steam");
  } finally {
    await closeProviderEgress();
  }
});

test("unregistered destinations retain the validated direct HTTP dispatcher", async () => {
  let reservations = 0;
  let dispatcherPassed = false;
  configureProviderEgress(routes, {
    reserve: async () => {
      reservations += 1;
      return { allowed: true, wait_ms: 0, distributed: true };
    },
  });
  try {
    const response = await fetchWithProviderEgress(
      async (_input, init) => {
        dispatcherPassed = Boolean(init && "dispatcher" in init);
        return new Response("direct", { status: 200 });
      },
      "https://unregistered-provider.example/api",
      { method: "GET" },
    );
    assert.equal(await response.text(), "direct");
    assert.equal(reservations, 0);
    assert.equal(dispatcherPassed, false);
  } finally {
    await closeProviderEgress();
  }
});

test("provider identifiers and proxy URLs are validated", async () => {
  assert.throws(() => new ProviderEgressPool([
    { id: "relay-one", proxyUrl: "https://user:password@example.com" },
  ]), /without credentials/);
  const pool = new ProviderEgressPool(routes, {
    reserve: async () => ({ allowed: true, wait_ms: 0, distributed: false }),
    requireDistributed: true,
  });
  await assert.rejects(() => pool.acquire("bad/provider"), /valid provider identifier/);
  await assert.rejects(() => pool.acquire("anilist"), /shared Redis rate coordinator/);
  await pool.close();
});
