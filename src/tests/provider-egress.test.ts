import assert from "node:assert/strict";
import test from "node:test";
import {
  ProviderEgressPool,
  ProviderEgressUnavailableError,
} from "@/helpers/integration/provider-egress.js";

const routes = [
  { id: "relay-one", proxyUrl: "http://127.0.0.1:18080" },
  { id: "relay-two", proxyUrl: "http://127.0.0.1:18081" },
];

test("provider egress distributes independent requests across configured exits", async () => {
  const keys: string[] = [];
  const pool = new ProviderEgressPool(routes, {
    reserve: async (_namespace, key) => {
      keys.push(key);
      return { allowed: true, wait_ms: 0, distributed: true };
    },
  });
  const first = await pool.acquire("anilist");
  const second = await pool.acquire("anilist");
  assert.notEqual(first.id, second.id);
  assert.deepEqual(keys, ["anilist", "anilist"]);
  first.release();
  second.release();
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
  pool.recordResponse("anilist", 429, new Headers({ "retry-after": "30" }));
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
