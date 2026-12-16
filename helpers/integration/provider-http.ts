import { createHash } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import type { LookupFunction } from "node:net";
import { isIP } from "node:net";
import { Agent as UndiciAgent } from "undici";
import { isPublicUnicastAddress } from "../security/public-address.js";
import { cacheGet, cacheSet } from "../../src/utility/database/Redis/cache.js";
import { resolveApiProviderId } from "../api/registry.js";
import { isTransientProviderStatus, providerHealth } from "../api/provider-health.js";

export interface ProviderHttpCacheOptions { namespace: string; key: string; ttlSeconds: number; }
interface CachedProviderResponse { status: 200; contentType: string | null; body: string; }

export interface ProviderHttpRetryOptions {
  cache?: ProviderHttpCacheOptions;
  maxAttempts?: number;
  maxRetryDelayMs?: number;
  retryPost?: boolean;
  sleep?: (milliseconds: number) => Promise<void>;
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const SECRET_QUERY_PARAMETERS = new Set([
  "key", "api_key", "apikey", "api-key", "x-api-key", "token", "access_token", "client_secret",
  "client_id", "clientid", "secret", "secret_key", "authorization", "auth",
]);
const MAX_CACHED_PROVIDER_BODY_BYTES = 512 * 1024;
const MAX_PROVIDER_RESPONSE_BYTES = 16 * 1024 * 1024;

function limitProviderResponse(response: Response): Response {
  if (!response.body) return response;
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_PROVIDER_RESPONSE_BYTES) {
    void response.body.cancel();
    throw new Error("Provider response exceeded the 16 MiB response limit.");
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
        if (totalBytes > MAX_PROVIDER_RESPONSE_BYTES) {
          await reader.cancel();
          controller.error(new Error("Provider response exceeded the 16 MiB response limit."));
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

interface ProviderAddress { address: string; family: 4 | 6; }
type ProviderAddressLookup = (hostname: string) => Promise<ProviderAddress[]>;

async function systemProviderAddressLookup(hostname: string): Promise<ProviderAddress[]> {
  const addresses = await dnsLookup(hostname, { all: true, verbatim: true });
  return addresses.map(address => ({ address: address.address, family: address.family as 4 | 6 }));
}

export async function resolveProviderAddresses(
  hostname: string,
  lookupAll: ProviderAddressLookup = systemProviderAddressLookup,
): Promise<ProviderAddress[]> {
  const normalized = hostname.toLowerCase().replace(/^\[/, "").replace(/\]$/, "").replace(/\.$/, "");
  const family = isIP(normalized);
  if (family) {
    if (!isPublicUnicastAddress(normalized)) {
      throw new Error("The provider endpoint resolves to a private or reserved address.");
    }
    return [{ address: normalized, family: family as 4 | 6 }];
  }

  let addresses: ProviderAddress[];
  try {
    addresses = await lookupAll(normalized);
  } catch {
    throw new Error("The provider endpoint hostname could not be resolved safely.");
  }
  if (!addresses.length || addresses.some(address => !isPublicUnicastAddress(address.address))) {
    throw new Error("The provider endpoint hostname resolves to a private or reserved address.");
  }
  return [...new Map(addresses.map(address => [address.address + "/" + address.family, address])).values()];
}

function createPinnedProviderLookup(hostname: string, addresses: ProviderAddress[]): LookupFunction {
  const expectedHost = hostname.toLowerCase().replace(/^\[/, "").replace(/\]$/, "").replace(/\.$/, "");
  const lookup = (
    requestedHost: string,
    options: number | { family?: number; all?: boolean },
    callback: (...args: unknown[]) => void,
  ): void => {
    const normalizedHost = requestedHost.toLowerCase().replace(/^\[/, "").replace(/\]$/, "").replace(/\.$/, "");
    const family = typeof options === "number" ? options : options.family;
    const candidates = addresses.filter(address =>
      normalizedHost === expectedHost && (!family || family === 0 || address.family === family));
    if (!candidates.length) {
      callback(Object.assign(new Error("No validated address is available for this provider hostname."), { code: "ENOTFOUND" }), "", 0);
      return;
    }
    if (typeof options === "object" && options.all) callback(null, candidates);
    else callback(null, candidates[0]!.address, candidates[0]!.family);
  };
  return lookup as unknown as LookupFunction;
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
): Promise<Response> {
  const url = providerRequestUrl(input);
  if (fetcher !== globalThis.fetch) return fetcher(input, init);

  const hostname = url.hostname.replace(/^\[/, "").replace(/\]$/, "").replace(/\.$/, "");
  const addresses = await resolveProviderAddresses(hostname);
  const dispatcher = new UndiciAgent({
    connect: { lookup: createPinnedProviderLookup(hostname, addresses) },
  });

  let response: Response;
  try {
    response = await fetcher(input, {
      ...init,
      dispatcher,
    } as RequestInit & { dispatcher: UndiciAgent });
  } catch (error) {
    await dispatcher.close().catch(() => undefined);
    throw error;
  }

  if (!response.body) {
    await dispatcher.close();
    return response;
  }

  const reader = response.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          await dispatcher.close();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        controller.error(error);
        await dispatcher.close().catch(() => undefined);
      }
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason);
      } finally {
        await dispatcher.close();
      }
    },
  });
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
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
  const retryableMethod = method === "GET" || method === "HEAD" || (method === "POST" && options.retryPost === true);
  const requestedAttempts = Number.isFinite(options.maxAttempts) ? Math.floor(options.maxAttempts!) : 3;
  const requestedDelay = Number.isFinite(options.maxRetryDelayMs) ? Math.floor(options.maxRetryDelayMs!) : 5_000;
  const maxAttempts = Math.max(1, Math.min(3, requestedAttempts));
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
    const received = await providerHealth.run(
      resolveApiProviderId(input),
      () => safeProviderFetch(fetcher, input, requestInit),
      value => isTransientProviderStatus(value.status),
    );
    const response = limitProviderResponse(received);
    if (cache && cacheableResponse(response)) {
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
    if (!retryableMethod || !RETRYABLE_STATUS.has(response.status) || attempt === maxAttempts) return response;

    const serverDelay = retryAfterMilliseconds(response);
    if (serverDelay !== null && serverDelay > maxRetryDelayMs) return response;
    const backoff = Math.min(200 * 2 ** (attempt - 1), maxRetryDelayMs);
    try { await response.body?.cancel(); } catch {   }
    await sleep(serverDelay ?? backoff);
  }

  throw new Error("Provider request exhausted its retry attempts without a response.");
}
