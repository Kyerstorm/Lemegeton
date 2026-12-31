import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  cacheAllowRateLimit,
  cacheCooldownRateLimit,
  cacheReserveRateLimit,
  cacheDelete,
  cacheGet,
  cacheInvalidateNamespace,
  cacheSet,
  cacheStats,
  closeCache,
  openCache,
} from "@/src/utility/database/Redis/cache.js";

const namespace = "cache-test-" + randomUUID();

before(async () => {
  await openCache({ l3Path: null, l1MaxBytes: 1024 * 1024, defaultTtlSeconds: 30 });
});

after(async () => {
  await closeCache();
});

test("stores and retrieves serialized values", async () => {
  const value = { guildId: "12345678901234567", enabled: true };
  await cacheSet(namespace, "setting", value, 30);
  assert.deepEqual(await cacheGet(namespace, "setting"), value);
});

test("deletes a key from the active cache tiers", async () => {
  await cacheSet(namespace, "delete-me", { value: 1 }, 30);
  await cacheDelete(namespace, "delete-me");
  assert.equal(await cacheGet(namespace, "delete-me"), null);
});

test("invalidates one namespace without changing another", async () => {
  await cacheSet(namespace, "one", "first", 30);
  await cacheSet(namespace + "-other", "two", "second", 30);
  await cacheInvalidateNamespace(namespace);
  assert.equal(await cacheGet(namespace, "one"), null);
  assert.equal(await cacheGet(namespace + "-other", "two"), "second");
});

test("expires entries at their configured TTL", async () => {
  await cacheSet(namespace, "short-lived", "value", 1);
  assert.equal(await cacheGet(namespace, "short-lived"), "value");
  await new Promise(resolve => setTimeout(resolve, 1100));
  assert.equal(await cacheGet(namespace, "short-lived"), null);
});

test("shares provider cooldowns through the GCRA rate-limit key", async () => {
  const key = randomUUID();
  const cooldown = await cacheCooldownRateLimit(namespace, key, 2_000);
  assert.ok(cooldown !== null && cooldown > 0);
  const reservation = await cacheReserveRateLimit(namespace, key, 1_000, 1);
  assert.equal(reservation?.allowed, false);
  assert.ok((reservation?.wait_ms ?? 0) > 0);
});

test("uses the atomic rate-limit API with a local fallback", async () => {
  const key = randomUUID();
  const first = await cacheAllowRateLimit(namespace, key, 60_000, 1);
  const second = await cacheAllowRateLimit(namespace, key, 60_000, 1);
  assert.equal(first?.allowed, true);
  assert.equal(second?.allowed, false);
});

test("exposes cache tier counters without exposing cache contents", async () => {
  const stats = await cacheStats();
  assert.ok(stats);
  assert.ok(stats.l1_hits + stats.misses >= 1);
  assert.equal("keys" in stats, false);
  assert.equal("values" in stats, false);
});
