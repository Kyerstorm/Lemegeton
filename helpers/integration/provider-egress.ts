import { ProxyAgent } from "undici";
import type { Dispatcher } from "undici";
import {
  cacheReserveRateLimit,
  type CacheRateLimitReservation,
} from "@/src/utility/database/Redis/cache.js";
import {
  fetchProviderResponse,
  type ProviderHttpRetryOptions,
} from "@/helpers/integration/provider-http.js";

export interface ProviderEgressRoute {
  id: string;
  proxyUrl?: string;
}

export interface ProviderEgressPoolOptions {
  requestsPerMinute?: number;
  requireDistributed?: boolean;
  reserve?: (
    namespace: string,
    key: string,
    intervalMs: number,
    burst: number,
    requireDistributed: boolean,
  ) => Promise<CacheRateLimitReservation | null>;
}

export interface ProviderEgressFetchOptions {
  requestsPerMinute?: number;
  retryReadOnly?: boolean;
}

export interface ProviderEgressFetchResult {
  response: Response;
  routeId: string | null;
}

export class ProviderEgressUnavailableError extends Error {
  constructor(
    message: string,
    readonly statusCode: 429 | 503 = 503,
    readonly retryAfterMs = 1_000,
  ) {
    super(message);
    this.name = "ProviderEgressUnavailableError";
  }
}

interface ProviderEgressRouteState {
  id: string;
  proxyUrl?: string;
  dispatcher?: ProxyAgent;
  activeRequests: number;
}

interface ProviderRateState {
  requestsPerMinute: number;
  cooldownUntil: number;
}

export interface ProviderEgressLease {
  id: string;
  dispatcher?: Dispatcher;
  release(): void;
}

function providerKey(value: string): string {
  const key = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(key)) {
    throw new Error("Provider egress requires a valid provider identifier.");
  }
  return key;
}

function validateProxyUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("Provider egress proxy URLs must be valid HTTP or HTTPS URLs.");
  }
  if (!["http:", "https:"].includes(parsed.protocol)
    || !parsed.hostname
    || parsed.username
    || parsed.password
    || parsed.pathname !== "/"
    || parsed.search
    || parsed.hash) {
    throw new Error("Provider egress proxy URLs must use HTTP or HTTPS without credentials, paths, queries or fragments.");
  }
  return parsed.toString();
}

function retryAfterMilliseconds(headers: Headers): number | null {
  const value = headers.get("retry-after");
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : null;
}

export class ProviderEgressPool {
  private readonly routes: ProviderEgressRouteState[];
  private readonly providers = new Map<string, ProviderRateState>();
  private readonly reserve: NonNullable<ProviderEgressPoolOptions["reserve"]>;
  private readonly requestsPerMinute: number;
  private readonly requireDistributed: boolean;
  private nextRouteIndex = 0;

  constructor(
    routes: readonly ProviderEgressRoute[],
    options: ProviderEgressPoolOptions = {},
  ) {
    this.requestsPerMinute = options.requestsPerMinute ?? 30;
    if (!Number.isInteger(this.requestsPerMinute)
      || this.requestsPerMinute < 1
      || this.requestsPerMinute > 1_000) {
      throw new RangeError("Provider egress requestsPerMinute must be between 1 and 1000.");
    }

    const definitions = routes.length ? routes : [{ id: "direct" }];
    if (new Set(definitions.map(route => route.id)).size !== definitions.length) {
      throw new Error("Provider egress route IDs must be unique.");
    }

    this.requireDistributed = options.requireDistributed ?? false;
    this.reserve = options.reserve ?? cacheReserveRateLimit;
    this.routes = definitions.map(route => {
      if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(route.id)) {
        throw new Error("Provider egress route IDs must use lowercase letters, digits and hyphens.");
      }
      const proxyUrl = route.proxyUrl ? validateProxyUrl(route.proxyUrl) : undefined;
      return {
        id: route.id,
        ...(proxyUrl ? { proxyUrl, dispatcher: new ProxyAgent(proxyUrl) } : {}),
        activeRequests: 0,
      };
    });
  }

  get size(): number {
    return this.routes.length;
  }

  async acquire(
    provider: string,
    requestsPerMinute = this.requestsPerMinute,
  ): Promise<ProviderEgressLease> {
    const key = providerKey(provider);
    if (!Number.isInteger(requestsPerMinute) || requestsPerMinute < 1 || requestsPerMinute > 1_000) {
      throw new RangeError("Provider request limits must be between 1 and 1000 per minute.");
    }

    const state = this.providerState(key, requestsPerMinute);
    const now = Date.now();
    if (state.cooldownUntil > now) {
      throw new ProviderEgressUnavailableError(
        "The provider is cooling down after a rate-limit response.",
        429,
        state.cooldownUntil - now,
      );
    }

    let route: ProviderEgressRouteState | undefined;
    for (let offset = 0; offset < this.routes.length; offset += 1) {
      const index = (this.nextRouteIndex + offset) % this.routes.length;
      const candidate = this.routes[index]!;
      if (candidate.activeRequests === 0) {
        route = candidate;
        this.nextRouteIndex = (index + 1) % this.routes.length;
        break;
      }
    }
    if (!route) {
      throw new ProviderEgressUnavailableError("All provider egress routes are busy.", 503, 250);
    }

    route.activeRequests += 1;
    try {
      const reservation = await this.reserve(
        "provider-egress",
        key,
        Math.ceil(60_000 / state.requestsPerMinute),
        1,
        this.requireDistributed,
      );
      if (!reservation) {
        throw new ProviderEgressUnavailableError(
          "The provider egress rate coordinator is unavailable.",
        );
      }
      if (this.requireDistributed && !reservation.distributed) {
        throw new ProviderEgressUnavailableError(
          "Provider egress requires a shared Redis rate coordinator.",
        );
      }
      if (!reservation.allowed) {
        throw new ProviderEgressUnavailableError(
          "The provider-wide request budget has been reached.",
          429,
          Math.max(1, reservation.wait_ms),
        );
      }

      let released = false;
      return {
        id: route.id,
        ...(route.dispatcher ? { dispatcher: route.dispatcher } : {}),
        release: () => {
          if (released) return;
          released = true;
          route!.activeRequests = Math.max(0, route!.activeRequests - 1);
        },
      };
    } catch (error) {
      route.activeRequests = Math.max(0, route.activeRequests - 1);
      throw error;
    }
  }

  async fetch(
    provider: string,
    fetcher: typeof fetch,
    input: RequestInfo | URL,
    init: RequestInit,
    options: ProviderEgressFetchOptions = {},
  ): Promise<ProviderEgressFetchResult> {
    const lease = await this.acquire(provider, options.requestsPerMinute);
    const route = this.routes.find(candidate => candidate.id === lease.id);
    if (!route) {
      lease.release();
      throw new ProviderEgressUnavailableError("The selected provider egress route no longer exists.");
    }

    try {
      const retryOptions: ProviderHttpRetryOptions = route.proxyUrl
        ? {
            maxAttempts: options.retryReadOnly ? 3 : 1,
            retryPost: options.retryReadOnly === true,
            ...(lease.dispatcher ? { dispatcher: lease.dispatcher } : {}),
          }
        : { retryPost: options.retryReadOnly === true };
      const response = await fetchProviderResponse(fetcher, input, init, retryOptions);
      this.recordResponse(provider, response.status, response.headers);
      return { response, routeId: route.id };
    } finally {
      lease.release();
    }
  }

  recordResponse(provider: string, statusCode: number, headers: Headers): void {
    const key = providerKey(provider);
    const state = this.providerState(key, this.requestsPerMinute);
    const advertisedLimitHeader = headers.get("x-ratelimit-limit");
    const advertisedLimit = advertisedLimitHeader === null ? null : Number(advertisedLimitHeader);
    if (advertisedLimit !== null && Number.isSafeInteger(advertisedLimit)
      && advertisedLimit >= 1 && advertisedLimit <= 1_000) {
      state.requestsPerMinute = advertisedLimit;
    }

    const remainingHeader = headers.get("x-ratelimit-remaining");
    const resetHeader = headers.get("x-ratelimit-reset");
    const remaining = remainingHeader === null ? null : Number(remainingHeader);
    const reset = resetHeader === null ? null : Number(resetHeader);
    if (remaining === 0 && reset !== null && Number.isFinite(reset) && reset > 0) {
      const resetAt = reset * 1_000 > Date.now()
        ? reset * 1_000
        : Date.now() + reset * 1_000;
      state.cooldownUntil = Math.max(state.cooldownUntil, resetAt);
    }

    if (statusCode === 429) {
      this.cooldown(provider, retryAfterMilliseconds(headers) ?? 60_000);
    }
  }

  cooldown(provider: string, delayMs: number): void {
    const state = this.providerState(providerKey(provider), this.requestsPerMinute);
    state.cooldownUntil = Math.max(
      state.cooldownUntil,
      Date.now() + Math.max(1, Math.min(delayMs, 15 * 60_000)),
    );
  }

  async close(): Promise<void> {
    await Promise.all(this.routes.flatMap(route =>
      route.dispatcher ? [route.dispatcher.close()] : [],
    ));
  }

  private providerState(provider: string, requestsPerMinute: number): ProviderRateState {
    let state = this.providers.get(provider);
    if (!state) {
      state = { requestsPerMinute, cooldownUntil: 0 };
      this.providers.set(provider, state);
    }
    return state;
  }
}

let activePool: ProviderEgressPool | null = null;

export function configureProviderEgress(
  routes: readonly ProviderEgressRoute[],
  options: ProviderEgressPoolOptions = {},
): void {
  if (activePool) throw new Error("Provider egress has already been configured.");
  activePool = new ProviderEgressPool(routes, options);
}

export function providerEgressRouteCount(): number {
  return activePool?.size ?? 0;
}

export async function fetchWithProviderEgress(
  provider: string,
  fetcher: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit,
  options: ProviderEgressFetchOptions = {},
): Promise<ProviderEgressFetchResult> {
  if (!activePool) {
    const response = await fetchProviderResponse(fetcher, input, init, {
      retryPost: options.retryReadOnly === true,
    });
    return { response, routeId: null };
  }
  return activePool.fetch(provider, fetcher, input, init, options);
}

export function cooldownProviderEgress(provider: string, _routeId: string | null, delayMs: number): void {
  activePool?.cooldown(provider, delayMs);
}

export async function closeProviderEgress(): Promise<void> {
  const pool = activePool;
  activePool = null;
  await pool?.close();
}
