import { createRequire } from "node:module";
import { resolve } from "node:path";
import { withTelemetrySpan } from "@/helpers/runtime/telemetry.js";

interface NativeCache {
  openCache(configJson: string): Promise<void>;
  cacheGet(namespace: string, key: string): Promise<string | null>;
  cacheSet(namespace: string, key: string, value: string, ttlSeconds?: number): Promise<boolean>;
  cacheDelete(namespace: string, key: string): Promise<void>;
  cacheInvalidateNamespace(namespace: string): Promise<void>;
  cacheAllowRateLimit(namespace: string, key: string, windowMs: number, limit: number): Promise<string>;
  cacheReserveRateLimit(namespace: string, key: string, intervalMs: number, burst: number, requireDistributed: boolean): Promise<string>;
  cacheCooldownRateLimit(namespace: string, key: string, delayMs: number, requireDistributed: boolean): Promise<number>;
  cacheStats(): Promise<string>;
  closeCache(): Promise<void>;
}

export interface CacheOpenOptions {
  redisUrl?: string | null;
  l3Path?: string | null;
  l1MaxBytes?: number;
  l3MaxEntries?: number;
  l3MaxBytes?: number;
  maxEntryBytes?: number;
  defaultTtlSeconds?: number;
  redisConnectTimeoutMs?: number;
}

export interface CacheStatistics {
  l1_hits: number;
  l2_hits: number;
  l3_hits: number;
  misses: number;
  redis_errors: number;
  l3_errors: number;
  evictions: number;
  rate_limit_checks: number;
  local_rate_limit_fallbacks: number;
}

export interface CacheRateLimitDecision {
  allowed: boolean;
  count: number;
  remaining: number;
  reset_after_ms: number;
}

export interface CacheRateLimitReservation {
  allowed: boolean;
  wait_ms: number;
  distributed: boolean;
}

const require = createRequire(resolve(process.cwd(), "package.json"));
const native = require(resolve(process.cwd(), "build/Release/lemegeton_cache.node")) as NativeCache;
let opened = false;

/** Opens the optional cache tiers. Redis connection failures do not prevent local cache startup. */
export async function openCache(options: CacheOpenOptions = {}): Promise<void> {
  await native.openCache(JSON.stringify({
    redis_url: options.redisUrl ?? null,
    l3_path: options.l3Path ?? null,
    l1_max_bytes: options.l1MaxBytes ?? 64 * 1024 * 1024,
    l3_max_entries: options.l3MaxEntries ?? 50_000,
    l3_max_bytes: options.l3MaxBytes ?? 512 * 1024 * 1024,
    max_entry_bytes: options.maxEntryBytes ?? 1024 * 1024,
    default_ttl_seconds: options.defaultTtlSeconds ?? 300,
    redis_connect_timeout_ms: options.redisConnectTimeoutMs ?? 1500,
  }));
  opened = true;
}

/** Returns parsed cached data, or null when the key is absent or a tier is unavailable. */
export async function cacheGet<T>(namespace: string, key: string): Promise<T | null> {
  if (!opened) return null;
  try {
    return await withTelemetrySpan("napi.cache.get", { "cache.system": "moka-redis-redb" }, async () => {
      const value = await native.cacheGet(namespace, key);
      return value === null ? null : JSON.parse(value) as T;
    });
  } catch {
    return null;
  }
}

/** Best-effort write-through into all available cache tiers. */
export async function cacheSet<T>(namespace: string, key: string, value: T, ttlSeconds?: number): Promise<void> {
  if (!opened) return;
  try {
    const encoded = JSON.stringify(value);
    if (encoded !== undefined) {
      await withTelemetrySpan("napi.cache.set", { "cache.system": "moka-redis-redb" }, () =>
        native.cacheSet(namespace, key, encoded, ttlSeconds),
      );
    }
  } catch {
    // Cache failures must not replace the authoritative operation.
  }
}

export async function cacheDelete(namespace: string, key: string): Promise<void> {
  if (!opened) return;
  try { await withTelemetrySpan("napi.cache.delete", { "cache.system": "moka-redis-redb" }, () => native.cacheDelete(namespace, key)); } catch { /* A TTL bounds stale derived data. */ }
}

export async function cacheInvalidateNamespace(namespace: string): Promise<void> {
  if (!opened) return;
  try { await native.cacheInvalidateNamespace(namespace); } catch { /* A TTL bounds stale derived data. */ }
}

export async function cacheAllowRateLimit(
  namespace: string,
  key: string,
  windowMs: number,
  limit: number,
): Promise<CacheRateLimitDecision | null> {
  if (!opened) return null;
  try {
    return JSON.parse(await native.cacheAllowRateLimit(namespace, key, windowMs, limit)) as CacheRateLimitDecision;
  } catch {
    return null;
  }
}

export async function cacheReserveRateLimit(
  namespace: string,
  key: string,
  intervalMs: number,
  burst = 1,
  requireDistributed = false,
): Promise<CacheRateLimitReservation | null> {
  if (!opened) return null;
  try {
    return JSON.parse(await native.cacheReserveRateLimit(
      namespace,
      key,
      intervalMs,
      burst,
      requireDistributed,
    )) as CacheRateLimitReservation;
  } catch {
    return null;
  }
}

export async function cacheCooldownRateLimit(
  namespace: string,
  key: string,
  delayMs: number,
  requireDistributed = false,
): Promise<number | null> {
  if (!opened) return null;
  try {
    return await native.cacheCooldownRateLimit(namespace, key, delayMs, requireDistributed);
  } catch {
    return null;
  }
}

export async function cacheStats(): Promise<CacheStatistics | null> {
  if (!opened) return null;
  try { return JSON.parse(await native.cacheStats()) as CacheStatistics; } catch { return null; }
}

export async function closeCache(): Promise<void> {
  if (!opened) return;
  opened = false;
  await native.closeCache();
}
