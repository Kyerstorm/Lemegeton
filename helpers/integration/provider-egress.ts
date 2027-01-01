import { ProxyAgent } from "undici";
import type { Dispatcher } from "undici";
import {
  cacheCooldownRateLimit,
  cacheReserveRateLimit,
  type CacheRateLimitReservation,
} from "@/src/utility/database/Redis/cache.js";
import { resolveApiProviderId } from "@/helpers/api/registry.js";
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
  retryableFailoverProviders?: readonly string[];
  rateLimitFailoverProviders?: readonly string[];
  requireDistributed?: boolean;
  reserve?: (
    namespace: string,
    key: string,
    intervalMs: number,
    burst: number,
    requireDistributed: boolean,
  ) => Promise<CacheRateLimitReservation | null>;
  cooldown?: (
    namespace: string,
    key: string,
    delayMs: number,
    requireDistributed: boolean,
  ) => Promise<number | null>;
}

export interface ProviderEgressFetchOptions {
  requestsPerMinute?: number;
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
  waiters: Array<{
    resolve(): void;
    reject(error: Error): void;
    signal?: AbortSignal;
    abort?: () => void;
  }>;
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

function normalizeProviderId(value: string): string {
  const key = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(key)) {
    throw new Error("Provider egress requires a valid provider identifier.");
  }
  return key;
}

function providerKey(input: RequestInfo | URL): string | null {
  const providerId = resolveApiProviderId(input);
  return providerId ? normalizeProviderId(providerId) : null;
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
  private readonly cooldownRate: NonNullable<ProviderEgressPoolOptions["cooldown"]>;
  private readonly requestsPerMinute: number;
  private readonly requireDistributed: boolean;
  private readonly retryableFailoverProviders: ReadonlySet<string>;
  private readonly rateLimitFailoverProviders: ReadonlySet<string>;
  private readonly routeCooldowns = new Map<string, number>();
  private closed = false;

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

    const definitions: readonly ProviderEgressRoute[] = routes.length ? routes : [{ id: "direct" }];
    if (new Set(definitions.map(route => route.id)).size !== definitions.length) {
      throw new Error("Provider egress route IDs must be unique.");
    }

    this.requireDistributed = options.requireDistributed ?? false;
    this.retryableFailoverProviders = new Set(
      (options.retryableFailoverProviders ?? []).map(normalizeProviderId),
    );
    this.rateLimitFailoverProviders = new Set(
      (options.rateLimitFailoverProviders ?? []).map(normalizeProviderId),
    );
    this.reserve = options.reserve ?? cacheReserveRateLimit;
    this.cooldownRate = options.cooldown ?? cacheCooldownRateLimit;
    this.routes = definitions.map(route => {
      if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(route.id)) {
        throw new Error("Provider egress route IDs must use lowercase letters, digits and hyphens.");
      }
      const proxyUrl = route.proxyUrl ? validateProxyUrl(route.proxyUrl) : undefined;
      return {
        id: route.id,
        ...(proxyUrl ? { proxyUrl, dispatcher: new ProxyAgent(proxyUrl) } : {}),
        activeRequests: 0,
        waiters: [],
      };
    });
  }

  get size(): number {
    return this.routes.length;
  }

  async acquire(
    provider: string,
    requestsPerMinute = this.requestsPerMinute,
    signal?: AbortSignal,
    attempt = 1,
    excludedRouteIds?: ReadonlySet<string>,
  ): Promise<ProviderEgressLease> {
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(provider)) {
      throw new Error("Provider egress requires a valid provider identifier.");
    }
    if (!Number.isInteger(requestsPerMinute) || requestsPerMinute < 1 || requestsPerMinute > 1_000) {
      throw new RangeError("Provider request limits must be between 1 and 1000 per minute.");
    }

    const state = this.providerState(provider, requestsPerMinute);
    const perExitRateLimit = this.rateLimitFailoverProviders.has(provider);
    if (this.closed) {
      throw new ProviderEgressUnavailableError("Provider egress is shutting down.", 503, 1_000);
    }
    if (signal?.aborted) {
      throw signal.reason instanceof Error
        ? signal.reason
        : new DOMException("The request was aborted.", "AbortError");
    }
    if (state.cooldownUntil > Date.now()) {
      throw new ProviderEgressUnavailableError(
        "The provider is cooling down after a provider-wide rate-limit response.",
        429,
        state.cooldownUntil - Date.now(),
      );
    }

    const failoverOffset = this.retryableFailoverProviders.has(provider) || perExitRateLimit
      ? Math.min(Math.max(0, Math.floor(attempt) - 1), this.routes.length - 1)
      : 0;
    const startIndex = this.routeIndex(provider, failoverOffset);
    const candidates = perExitRateLimit
      ? this.routes
        .map((_, offset) => this.routes[(startIndex + offset) % this.routes.length]!)
        .filter(route => !excludedRouteIds?.has(route.id))
      : [this.routes[startIndex]!];
    let shortestRetryAfter = Number.POSITIVE_INFINITY;

    for (const route of candidates) {
      if (this.closed) {
        throw new ProviderEgressUnavailableError("Provider egress is shutting down.", 503, 1_000);
      }
      if (signal?.aborted) {
        throw signal.reason instanceof Error
          ? signal.reason
          : new DOMException("The request was aborted.", "AbortError");
      }

      if (perExitRateLimit) {
        const routeCooldownUntil = this.routeCooldowns.get(provider + ":" + route.id) ?? 0;
        if (routeCooldownUntil > Date.now()) {
          shortestRetryAfter = Math.min(shortestRetryAfter, routeCooldownUntil - Date.now());
          continue;
        }
      }

      let acquiredRoute = false;
      try {
        if (route.proxyUrl && route.activeRequests > 0) {
          await this.waitForRoute(route, signal);
        } else {
          route.activeRequests += 1;
        }
        acquiredRoute = true;

        if (this.closed) {
          throw new ProviderEgressUnavailableError("Provider egress is shutting down.", 503, 1_000);
        }
        if (signal?.aborted) {
          throw signal.reason instanceof Error
            ? signal.reason
            : new DOMException("The request was aborted.", "AbortError");
        }

        const reservationKey = perExitRateLimit ? provider + ":" + route.id : provider;
        const reservation = await this.reserve(
          "provider-egress",
          reservationKey,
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
          const retryAfterMs = Math.max(1, reservation.wait_ms);
          if (perExitRateLimit) {
            shortestRetryAfter = Math.min(shortestRetryAfter, retryAfterMs);
            this.releaseRoute(route);
            acquiredRoute = false;
            continue;
          }
          throw new ProviderEgressUnavailableError(
            "The provider-wide request budget has been reached.",
            429,
            retryAfterMs,
          );
        }
        if (this.closed) {
          throw new ProviderEgressUnavailableError("Provider egress is shutting down.", 503, 1_000);
        }
        if (signal?.aborted) {
          throw signal.reason instanceof Error
            ? signal.reason
            : new DOMException("The request was aborted.", "AbortError");
        }

        let released = false;
        return {
          id: route.id,
          ...(route.dispatcher ? { dispatcher: route.dispatcher } : {}),
          release: () => {
            if (released) return;
            released = true;
            this.releaseRoute(route);
          },
        };
      } catch (error) {
        if (acquiredRoute) this.releaseRoute(route);
        throw error;
      }
    }

    if (perExitRateLimit && Number.isFinite(shortestRetryAfter)) {
      throw new ProviderEgressUnavailableError(
        "Every approved provider egress exit is cooling down or has exhausted its per-exit request budget.",
        429,
        Math.max(1, shortestRetryAfter),
      );
    }
    if (perExitRateLimit && excludedRouteIds?.size) {
      throw new ProviderEgressUnavailableError(
        "No unused approved provider egress exit remains for this request.",
        503,
        1_000,
      );
    }
    throw new ProviderEgressUnavailableError("No provider egress route is available.");
  }

  private waitForRoute(route: ProviderEgressRouteState, signal?: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const waiter: {
        resolve(): void;
        reject(error: Error): void;
        signal?: AbortSignal;
        abort?: () => void;
      } = { resolve, reject, ...(signal ? { signal } : {}) };
      if (signal) {
        waiter.abort = () => {
          const index = route.waiters.indexOf(waiter);
          if (index >= 0) route.waiters.splice(index, 1);
          reject(signal.reason instanceof Error
            ? signal.reason
            : new DOMException("The request was aborted.", "AbortError"));
        };
        signal.addEventListener("abort", waiter.abort, { once: true });
        if (signal.aborted) {
          waiter.abort();
          return;
        }
      }
      route.waiters.push(waiter);
    });
  }

  private releaseRoute(route: ProviderEgressRouteState): void {
    if (!route.proxyUrl) {
      route.activeRequests = Math.max(0, route.activeRequests - 1);
      return;
    }

    const waiter = route.waiters.shift();
    if (waiter) {
      if (waiter.signal && waiter.abort) {
        waiter.signal.removeEventListener("abort", waiter.abort);
      }
      waiter.resolve();
      return;
    }
    route.activeRequests = 0;
  }

  private routeIndex(provider: string, offset = 0): number {
    let hash = 2_166_136_261;
    for (let index = 0; index < provider.length; index += 1) {
      hash = Math.imul(hash ^ provider.charCodeAt(index), 16_777_619) >>> 0;
    }
    return (hash % this.routes.length + offset) % this.routes.length;
  }

  async recordResponse(
    provider: string,
    statusCode: number,
    headers: Headers,
    routeId?: string,
  ): Promise<void> {
    const normalizedProvider = normalizeProviderId(provider);
    const state = this.providerState(normalizedProvider, this.requestsPerMinute);
    let cooldownMs = 0;
    const remainingHeader = headers.get("x-ratelimit-remaining");
    const resetHeader = headers.get("x-ratelimit-reset");
    const remaining = remainingHeader === null ? null : Number(remainingHeader);
    const reset = resetHeader === null ? null : Number(resetHeader);
    if (remaining === 0 && reset !== null && Number.isFinite(reset) && reset > 0) {
      const resetAt = reset * 1_000 > Date.now()
        ? reset * 1_000
        : Date.now() + reset * 1_000;
      cooldownMs = Math.max(cooldownMs, resetAt - Date.now());
    }

    if (statusCode === 429) {
      cooldownMs = Math.max(cooldownMs, retryAfterMilliseconds(headers) ?? 60_000);
    }
    if (cooldownMs > 0) {
      if (this.rateLimitFailoverProviders.has(normalizedProvider) && routeId) {
        await this.cooldownRoute(normalizedProvider, routeId, cooldownMs);
      } else {
        await this.cooldown(normalizedProvider, cooldownMs);
      }
    }
  }

  isRateLimitFailoverProvider(provider: string): boolean {
    return this.rateLimitFailoverProviders.has(normalizeProviderId(provider));
  }

  private async cooldownRoute(provider: string, routeId: string, delayMs: number): Promise<void> {
    const boundedDelay = Math.max(1, Math.min(delayMs, 7 * 24 * 60 * 60_000));
    const key = provider + ":" + routeId;
    this.routeCooldowns.set(key, Math.max(this.routeCooldowns.get(key) ?? 0, Date.now() + boundedDelay));
    let sharedCooldown: number | null;
    try {
      sharedCooldown = await this.cooldownRate(
        "provider-egress",
        key,
        boundedDelay,
        this.requireDistributed,
      );
    } catch (error) {
      if (this.requireDistributed) {
        throw new ProviderEgressUnavailableError(
          error instanceof Error ? error.message : "The shared provider exit cooldown could not be persisted.",
        );
      }
      return;
    }
    if (this.requireDistributed && sharedCooldown === null) {
      throw new ProviderEgressUnavailableError(
        "The shared provider exit cooldown could not be persisted in Redis.",
      );
    }
  }

  async cooldown(provider: string, delayMs: number): Promise<void> {
    const boundedDelay = Math.max(1, Math.min(delayMs, 7 * 24 * 60 * 60_000));
    const state = this.providerState(provider, this.requestsPerMinute);
    state.cooldownUntil = Math.max(state.cooldownUntil, Date.now() + boundedDelay);
    let sharedCooldown: number | null;
    try {
      sharedCooldown = await this.cooldownRate(
        "provider-egress",
        provider,
        boundedDelay,
        this.requireDistributed,
      );
    } catch (error) {
      if (this.requireDistributed) {
        throw new ProviderEgressUnavailableError(
          error instanceof Error ? error.message : "The shared provider cooldown could not be persisted.",
        );
      }
      return;
    }
    if (this.requireDistributed && sharedCooldown === null) {
      throw new ProviderEgressUnavailableError(
        "The shared provider cooldown could not be persisted in Redis.",
      );
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const route of this.routes) {
      for (const waiter of route.waiters.splice(0)) {
        if (waiter.signal && waiter.abort) {
          waiter.signal.removeEventListener("abort", waiter.abort);
        }
        waiter.reject(new ProviderEgressUnavailableError("Provider egress is shutting down.", 503, 1_000));
      }
    }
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
  fetcher: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit = {},
  httpOptions: ProviderHttpRetryOptions = {},
  options: ProviderEgressFetchOptions = {},
): Promise<Response> {
  const provider = providerKey(input);
  const pool = activePool;
  if (!pool || !provider) {
    return fetchProviderResponse(fetcher, input, init, httpOptions);
  }

  const rateLimitFailover = pool.isRateLimitFailoverProvider(provider);
  const requestedAttempts = Number.isFinite(httpOptions.maxAttempts)
    ? Math.floor(httpOptions.maxAttempts!)
    : 3;
  const maxRateLimitAttempts = Math.max(1, Math.min(
    pool.size,
    Math.max(1, Math.min(3, requestedAttempts)),
  ));
  const attemptedRoutes = new Set<string>();

  return fetchProviderResponse(fetcher, input, init, {
    ...httpOptions,
    ...(rateLimitFailover ? { rateLimitFailover: true, maxRateLimitAttempts } : {}),
    acquireDispatcher: async attempt => {
      const currentPool = activePool;
      if (!currentPool) {
        return {
          release: () => undefined,
        };
      }
      const lease = await currentPool.acquire(
        provider,
        options.requestsPerMinute,
        init.signal ?? undefined,
        attempt,
        rateLimitFailover ? attemptedRoutes : undefined,
      );
      if (rateLimitFailover) attemptedRoutes.add(lease.id);
      return {
        dispatcher: lease.dispatcher,
        onResponse: response => currentPool.recordResponse(
          provider,
          response.status,
          response.headers,
          lease.id,
        ),
        release: lease.release,
      };
    },
  });
}

export async function cooldownProviderEgress(provider: string, delayMs: number): Promise<void> {
  await activePool?.cooldown(normalizeProviderId(provider), delayMs);
}

export async function closeProviderEgress(): Promise<void> {
  const pool = activePool;
  activePool = null;
  await pool?.close();
}
