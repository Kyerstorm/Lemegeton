import { createHash } from "node:crypto";
import PQueue from "p-queue";
import type { Dispatcher } from "undici";
import { getProviderDispatcher } from "@/helpers/integration/provider-network.js";
export { resolveProviderAddresses } from "@/helpers/integration/provider-network.js";
import { cacheGet, cacheSet } from "@/src/utility/database/Redis/cache.js";
import { resolveApiProviderId } from "@/helpers/api/registry.js";
import { isTransientProviderStatus, providerHealth } from "@/helpers/api/provider-health.js";
import { withTelemetrySpan } from "@/helpers/runtime/telemetry.js";

export interface ProviderHttpCacheOptions { namespace: string; key: string; ttlSeconds: number; }
export interface ProviderHttpDispatcherLease {
  dispatcher?: Dispatcher;
  onResponse?(response: Response): void | Promise<void>;
  release(): void;
}
interface CachedProviderResponse { status: 200; contentType: string | null; body: string; }

export interface ProviderHttpRetryOptions {
  cache?: ProviderHttpCacheOptions;
  maxAttempts?: number;
  maxRetryDelayMs?: number;
  retryPost?: boolean;
  rateLimitFailover?: boolean;
  maxRateLimitAttempts?: number;
  maxResponseBytes?: number;
  cacheResponse?: (response: Response) => boolean | Promise<boolean>;
  sleep?: (milliseconds: number) => Promise<void>;
  dispatcher?: Dispatcher;
  acquireDispatcher?: (attempt: number) => Promise<ProviderHttpDispatcherLease>;
}

const RETRYABLE_STATUS = new Set([408, 425, 500, 502, 503, 504]);
const SECRET_QUERY_PARAMETERS = new Set([
  "key", "api_key", "apikey", "api-key", "x-api-key", "token", "access_token", "client_secret",
  "client_id", "clientid", "secret", "secret_key", "authorization", "auth",
]);
const MAX_CACHED_PROVIDER_BODY_BYTES = 512 * 1024;
const MAX_PROVIDER_RESPONSE_BYTES = 16 * 1024 * 1024;
const PROVIDER_REQUEST_CONCURRENCY = 4;
const providerQueues = new Map<string, PQueue>();

function getProviderQueue(providerId: string | null): PQueue | undefined {
  if (!providerId) return undefined;
  let queue = providerQueues.get(providerId);
  if (!queue) {
    queue = new PQueue({ concurrency: PROVIDER_REQUEST_CONCURRENCY });
    providerQueues.set(providerId, queue);
  }
  return queue;
}

function limitProviderResponse(response: Response, maximumBytes = MAX_PROVIDER_RESPONSE_BYTES): Response {
  if (!response.body) return response;
  const limit = Math.max(1, Math.min(MAX_PROVIDER_RESPONSE_BYTES, Math.floor(maximumBytes)));
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > limit) {
    void response.body.cancel();
    throw new Error("Provider response exceeded its configured response limit.");
  }

  const reader = response.body.getReader();
  let totalBytes = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        totalBytes += value.byteLength;
        if (totalBytes > limit) {
          await reader.cancel();
          controller.error(new Error("Provider response exceeded its configured response limit."));
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel(reason) {
      await reader.cancel(reason);
    },
  });
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

function providerRequestUrl(input: RequestInfo | URL): URL {
  const raw = input instanceof URL ? input.toString() : typeof input === "string" ? input : input.url;
  const url = new URL(raw);
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password
    || (url.port && url.port !== "443")) {
    throw new Error("Provider API requests must use HTTPS on the standard port without embedded credentials.");
  }
  return url;
}

async function safeProviderFetch(
  fetcher: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit,
  dispatcher?: Dispatcher,
): Promise<Response> {
  providerRequestUrl(input);
  if (fetcher !== globalThis.fetch) return fetcher(input, init);

  return fetcher(input, {
    ...init,
    dispatcher: dispatcher ?? getProviderDispatcher(),
  } as RequestInit & { dispatcher: Dispatcher });
}

function retryAfterMilliseconds(response: Response): number | null {
  const value = response.headers.get("retry-after");
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : null;
}

const delay = (milliseconds: number) => new Promise<void>(resolve => setTimeout(resolve, milliseconds));

 
export function providerCacheOptions(
  namespace: string,
  input: RequestInfo | URL,
  ttlSeconds: number,
  body?: string,
): ProviderHttpCacheOptions {
  const rawUrl = input instanceof URL ? input.toString() : typeof input === "string" ? input : input.url;
  const url = new URL(rawUrl);
  url.username = "";
  url.password = "";
  url.hash = "";
  for (const name of new Set(url.searchParams.keys())) {
    if (SECRET_QUERY_PARAMETERS.has(name.toLowerCase())) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  const key = createHash("sha256")
    .update(url.toString())
    .update("\n")
    .update(body ?? "")
    .digest("hex");
  return { namespace, key, ttlSeconds };
}

function cacheableResponse(response: Response): boolean {
  if (response.status !== 200 || response.headers.has("set-cookie") || response.headers.get("vary")?.trim()) {
    return false;
  }
  const policy = response.headers.get("cache-control")?.toLowerCase() ?? "";
  return !/\b(?:private|no-store|no-cache)\b/.test(policy);
}

function cacheTtlSeconds(response: Response, configuredTtlSeconds: number): number {
  let ttl = Math.max(0, Math.floor(configuredTtlSeconds));
  if (ttl === 0) return 0;

  const policy = response.headers.get("cache-control") ?? "";
  const sharedMaxAge = policy.match(/(?:^|,)\s*s-maxage\s*=\s*"?([0-9]+)"?/i);
  const maxAge = sharedMaxAge ?? policy.match(/(?:^|,)\s*max-age\s*=\s*"?([0-9]+)"?/i);
  if (maxAge) ttl = Math.min(ttl, Number(maxAge[1]));

  const age = Number(response.headers.get("age"));
  if (Number.isFinite(age) && age >= 0) ttl = Math.max(0, ttl - Math.floor(age));

  if (!maxAge) {
    const expiresAt = Date.parse(response.headers.get("expires") ?? "");
    if (Number.isFinite(expiresAt)) {
      const serverDate = Date.parse(response.headers.get("date") ?? "");
      const referenceTime = Number.isFinite(serverDate) ? serverDate : Date.now();
      ttl = Math.min(ttl, Math.max(0, Math.floor((expiresAt - referenceTime) / 1000)));
    }
  }
  return ttl;
}

async function readBoundedCacheBody(response: Response, maximumBytes: number): Promise<string | null> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) return null;

  const body = response.clone().body;
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maximumBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

 
export async function fetchProviderResponse(
  fetcher: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit = {},
  options: ProviderHttpRetryOptions = {},
): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const providerId = resolveApiProviderId(input);
  return withTelemetrySpan("provider.http.request", {
    "http.request.method": method,
    "provider.name": providerId ?? "unknown",
  }, async () => {
  const providerQueue = getProviderQueue(providerId);
  const retryableMethod = method === "GET" || method === "HEAD" || (method === "POST" && options.retryPost === true);
  const requestedAttempts = Number.isFinite(options.maxAttempts) ? Math.floor(options.maxAttempts!) : 3;
  const requestedDelay = Number.isFinite(options.maxRetryDelayMs) ? Math.floor(options.maxRetryDelayMs!) : 5_000;
  const maxAttempts = Math.max(1, Math.min(3, requestedAttempts));
  const requestedRateLimitAttempts = Number.isFinite(options.maxRateLimitAttempts)
    ? Math.floor(options.maxRateLimitAttempts!)
    : maxAttempts;
  const maxRateLimitAttempts = Math.max(1, Math.min(maxAttempts, requestedRateLimitAttempts));
  const maxRetryDelayMs = Math.max(0, Math.min(10_000, requestedDelay));
  const sleep = options.sleep ?? delay;
  const cache = method === "GET" ? options.cache : undefined;
  const requestInit: RequestInit = { ...init, redirect: "manual" };

  if (cache) {
    const cached = await cacheGet<CachedProviderResponse>(cache.namespace, cache.key);
    if (cached && cached.status === 200 && typeof cached.body === "string"
      && new TextEncoder().encode(cached.body).byteLength <= MAX_CACHED_PROVIDER_BODY_BYTES
      && (cached.contentType === null || typeof cached.contentType === "string")) {
      return new Response(cached.body, {
        status: 200,
        headers: cached.contentType ? { "content-type": cached.contentType } : undefined,
      });
    }
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let lease: ProviderHttpDispatcherLease | undefined;
    let response: Response | undefined;
    try {
      const request = () => providerHealth.run(
        providerId,
        async () => {
          lease = await options.acquireDispatcher?.(attempt);
          return safeProviderFetch(
            fetcher,
            input,
            requestInit,
            lease?.dispatcher ?? options.dispatcher,
          );
        },
        value => isTransientProviderStatus(value.status),
      );
      const received = providerQueue
        ? await providerQueue.add(request, { signal: requestInit.signal ?? undefined })
        : await request();
      response = limitProviderResponse(received, options.maxResponseBytes);
      await lease?.onResponse?.(response);
    } catch (error) {
      try {
        await response?.body?.cancel();
      } catch {
        // The request is already failing; response cleanup is best effort.
      }
      throw error;
    } finally {
      lease?.release();
    }

    if (!response) throw new Error("Provider request completed without a response.");
    if (cache && cacheableResponse(response)
      && (!options.cacheResponse || await options.cacheResponse(response.clone()))) {
      const ttlSeconds = cacheTtlSeconds(response, cache.ttlSeconds);
      const body = ttlSeconds > 0 ? await readBoundedCacheBody(response, MAX_CACHED_PROVIDER_BODY_BYTES) : null;
      if (body !== null) {
        await cacheSet(cache.namespace, cache.key, {
          status: 200,
          contentType: response.headers.get("content-type"),
          body,
        } satisfies CachedProviderResponse, ttlSeconds);
      }
    }
    const rateLimitRetry = response.status === 429
      && options.rateLimitFailover === true
      && attempt < maxRateLimitAttempts;
    if (!retryableMethod
      || (!RETRYABLE_STATUS.has(response.status) && !rateLimitRetry)
      || attempt === maxAttempts
      || (response.status === 429 && attempt >= maxRateLimitAttempts)) {
      return response;
    }

    const serverDelay = retryAfterMilliseconds(response);
    if (response.status !== 429 && serverDelay !== null && serverDelay > maxRetryDelayMs) return response;
    const backoff = Math.min(200 * 2 ** (attempt - 1), maxRetryDelayMs);
    try { await response.body?.cancel(); } catch {   }
    if (response.status !== 429) await sleep(serverDelay ?? backoff);
  }

  throw new Error("Provider request exhausted its retry attempts without a response.");
  });
}
