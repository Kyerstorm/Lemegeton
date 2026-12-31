import { randomBytes } from "node:crypto";
import { createServer, isIP } from "node:net";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { CookieJar } from "tough-cookie";
import { isPublicUnicastAddress } from "@/helpers/security/public-address.js";
import { recordSecurityEvent } from "@/helpers/runtime/security-audit.js";

function auditBlockedFirecrawlDestination(): void {
  void recordSecurityEvent({
    event_type: "network.ssrf.blocked", severity: "warning", actor_id: null, guild_id: null,
    resource_type: "firecrawl-target", resource_id: null, outcome: "denied",
    correlation_id: randomBytes(16).toString("hex"), attributes: { reason_code: "non-public-destination" },
  }).catch(() => undefined);
}

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const MAX_API_RESPONSE_BYTES = MAX_RESPONSE_BYTES * 2 + 256 * 1024;
const MAX_BATCH_URLS = 100;
const MAX_JOB_RESPONSE_BYTES = 32 * 1024 * 1024;
import { context, propagation } from "@opentelemetry/api";
import { withTelemetrySpan } from "@/helpers/runtime/telemetry.js";

export type FirecrawlFormat = "markdown" | "html" | "rawHtml" | "links" | "screenshot" | "screenshot@fullPage";
export type FirecrawlJobKind = "crawl" | "batch";

export interface FirecrawlBridgeOptions {
  timeoutMs?: number;
  maxResponseBytes?: number;
  headers?: Record<string, string>;
  cookieJar?: CookieJar;
  includeRawHtml?: boolean;
  formats?: FirecrawlFormat[];
  onlyMainContent?: boolean;
  waitForMs?: number;
}

export interface FirecrawlPageResult {
  url: string;
  sourceUrl?: string;
  markdown?: string;
  html?: string;
  rawHtml?: string;
  links?: unknown[];
  screenshot?: string;
  statusCode: number;
  title: string | null;
  description: string | null;
  canonicalUrl?: string | null;
  image?: string | null;
  siteName?: string | null;
  author?: string | null;
  publishedAt?: string | null;
  warning?: string;
}

export interface FirecrawlMapOptions {
  limit?: number;
  search?: string;
  includeSubdomains?: boolean;
  sitemap?: "include" | "skip" | "only";
}

export interface FirecrawlCrawlOptions {
  limit?: number;
  maxDiscoveryDepth?: number;
  includePaths?: string[];
  excludePaths?: string[];
  crawlEntireDomain?: boolean;
  allowSubdomains?: boolean;
  allowExternalLinks?: boolean;
  sitemap?: "include" | "skip" | "only";
  maxConcurrency?: number;
  delayMs?: number;
  timeoutMs?: number;
  formats?: FirecrawlFormat[];
  onlyMainContent?: boolean;
}

export interface FirecrawlBatchOptions {
  maxConcurrency?: number;
  timeoutMs?: number;
  formats?: FirecrawlFormat[];
  onlyMainContent?: boolean;
  headers?: Record<string, string>;
}

export interface FirecrawlJobStatus {
  success?: boolean;
  status: "scraping" | "completed" | "failed" | "cancelled" | string;
  total: number;
  completed: number;
  expiresInSeconds?: number;
  data: unknown[];
  errors: unknown[];
}

export type FirecrawlManyResult =
  | { url: string; result: FirecrawlPageResult }
  | { url: string; error: string; blocked: boolean };

export class FirecrawlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FirecrawlError";
  }
}

export class FirecrawlBlockedError extends FirecrawlError {
  constructor(message: string) {
    super(message);
    this.name = "FirecrawlBlockedError";
  }
}

export class FirecrawlUnavailableError extends FirecrawlError {
  constructor(message: string) {
    super(message);
    this.name = "FirecrawlUnavailableError";
  }
}

export class FirecrawlWorkerError extends FirecrawlError {
  constructor(message: string) {
    super(message);
    this.name = "FirecrawlWorkerError";
  }
}

interface WorkerConnection {
  baseUrl: string;
  token: string;
  fetchImpl: typeof fetch;
}

interface LocalWorker {
  process: ChildProcess;
  connection: WorkerConnection;
}

export interface FirecrawlBridgeTestConnection extends WorkerConnection {}

let localWorker: LocalWorker | undefined;
let localStartup: Promise<WorkerConnection> | undefined;
let testConnection: FirecrawlBridgeTestConnection | undefined;

export function configureFirecrawlBridgeForTests(
  connection: FirecrawlBridgeTestConnection | null,
): void {
  testConnection = connection ?? undefined;
}

function validatePublicUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError("A complete HTTP(S) URL is required.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new TypeError("Only HTTP(S) URLs can be scraped.");
  }
  if (url.username || url.password) {
    throw new TypeError("URLs containing embedded credentials are not supported.");
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    throw new TypeError("Only standard HTTP(S) ports are supported.");
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost")
    || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    auditBlockedFirecrawlDestination();
    throw new FirecrawlBlockedError("Local and internal destinations are not supported.");
  }
  if (isIP(hostname) && !isPublicUnicastAddress(hostname)) {
    auditBlockedFirecrawlDestination();
    throw new FirecrawlBlockedError("Private or reserved destinations are not supported.");
  }
  return url;
}

function boundedInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  return Math.max(min, Math.min(Number.isFinite(value) ? Math.floor(value!) : fallback, max));
}

function validateFormats(formats: FirecrawlFormat[] | undefined, includeRawHtml = false): FirecrawlFormat[] {
  const values: FirecrawlFormat[] = formats?.length ? [...new Set(formats)] : ["markdown", "html"];
  if (includeRawHtml && !values.includes("rawHtml")) values.push("rawHtml");
  if (values.length > 6 || values.some(value => !["markdown", "html", "rawHtml", "links", "screenshot", "screenshot@fullPage"].includes(value))) {
    throw new TypeError("Unsupported Firecrawl Local output format.");
  }
  return values;
}

function validatePathPatterns(values: string[] | undefined): string[] {
  if (!values) return [];
  if (values.length > 20 || values.some(value => !value || value.length > 200)) {
    throw new TypeError("Firecrawl crawl path filters are limited to 20 patterns of 200 characters each.");
  }
  return [...values];
}

function hasCredentialHeaders(headers: Record<string, string> | undefined): boolean {
  return Object.keys(headers ?? {}).some(name =>
    ["authorization", "cookie", "proxy-authorization"].includes(name.toLowerCase()),
  );
}

async function reservePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolvePromise();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new FirecrawlUnavailableError("Could not reserve a local Firecrawl port.");
  }
  const port = address.port;
  await new Promise<void>(resolvePromise => server.close(() => resolvePromise()));
  return port;
}

function requestSignal(timeoutMs: number): AbortSignal {
  return AbortSignal.timeout(Math.max(1000, Math.min(timeoutMs, 180000)));
}

async function waitForLocalWorker(
  connection: WorkerConnection,
  child: ChildProcess,
): Promise<void> {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new FirecrawlUnavailableError("The local Firecrawl worker exited during startup.");
    }
    try {
      const response = await connection.fetchImpl(connection.baseUrl + "/health", {
        headers: { Authorization: "Bearer " + connection.token },
        signal: requestSignal(1000),
      });
      if (response.ok) return;
    } catch {
       
    }
    await delay(250);
  }
  throw new FirecrawlUnavailableError("The local Firecrawl worker did not become ready.");
}

async function startLocalWorker(): Promise<WorkerConnection> {
  if (localWorker && localWorker.process.exitCode === null && localWorker.process.signalCode === null) {
    return localWorker.connection;
  }
  if (localStartup) return localStartup;

  localStartup = (async () => {
    const defaultBinary = resolve(
      process.cwd(),
      "target/release/lemegeton-firecrawl-worker" + (process.platform === "win32" ? ".exe" : ""),
    );
    const workerBinary = resolve(process.env.FIRECRAWL_WORKER_BINARY ?? defaultBinary);
    if (!existsSync(workerBinary)) {
      throw new FirecrawlUnavailableError(
        "The native Firecrawl worker is not built. Build the lemegeton-firecrawl-worker Cargo target from web/backend/Cargo.toml.",
      );
    }

    const port = await reservePort();
    const token = randomBytes(32).toString("hex");
    const baseUrl = "http://127.0.0.1:" + port;
    const fetchImpl = fetch;
    const workerEnvironment: NodeJS.ProcessEnv = {};
    for (const name of [
      "PATH",
      "HOME",
      "TMPDIR",
      "TEMP",
      "TMP",
      "SYSTEMROOT",
      "WINDIR",
      "LANG",
      "LC_ALL",
      "LD_LIBRARY_PATH",
      "XDG_CACHE_HOME",
      "FIRECRAWL_LOCAL_BROWSER",
      "FIRECRAWL_CHROME_PATH",
      "FIRECRAWL_LOCAL_USER_AGENT",
      "FIRECRAWL_LOCAL_SCROLL",
      "FIRECRAWL_LOCAL_TRACE",
    ]) {
      const value = process.env[name];
      if (value !== undefined) workerEnvironment[name] = value;
    }
    Object.assign(workerEnvironment, {
      LEMEGETON_FIRECRAWL_HOST: "127.0.0.1",
      LEMEGETON_FIRECRAWL_PORT: String(port),
      LEMEGETON_FIRECRAWL_TOKEN: token,
      FIRECRAWL_CLOUD: "off",
      FIRECRAWL_LOCAL_ALLOW_PRIVATE: "false",
    });

    const child = spawn(workerBinary, [], {
      cwd: process.cwd(),
      windowsHide: true,
      stdio: "ignore",
      env: workerEnvironment,
    });
    const connection = { baseUrl, token, fetchImpl };

    try {
      const startupError = new Promise<never>((_, reject) => {
        child.once("error", reject);
        child.once("exit", (code, signal) => {
          reject(new FirecrawlUnavailableError(
            "The local Firecrawl worker exited before becoming ready (" + String(code ?? signal) + ").",
          ));
        });
      });
      await Promise.race([waitForLocalWorker(connection, child), startupError]);
    } catch (error) {
      child.kill();
      throw new FirecrawlUnavailableError(
        "Could not start the local Firecrawl worker: " + (error instanceof Error ? error.message : String(error)),
      );
    }

    localWorker = { process: child, connection };
    child.once("exit", () => {
      if (localWorker?.process === child) localWorker = undefined;
    });
    return connection;
  })().finally(() => {
    localStartup = undefined;
  });
  return localStartup;
}

async function resolveWorker(): Promise<WorkerConnection> {
  if (testConnection) return testConnection;
  return startLocalWorker();
}

async function workerFetch(
  connection: WorkerConnection,
  path: string,
  init: RequestInit = {},
  timeoutMs = 5000,
): Promise<Response> {
  try {
    return await connection.fetchImpl(connection.baseUrl + path, {
      ...init,
      headers: (() => {
        const traceHeaders: Record<string, string> = {};
        propagation.inject(context.active(), traceHeaders);
        return {
          Accept: "application/json",
          Authorization: "Bearer " + connection.token,
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...init.headers,
          ...traceHeaders,
        };
      })(),
      signal: requestSignal(timeoutMs),
    });
  } catch (error) {
    throw new FirecrawlUnavailableError(
      "The local Firecrawl service could not be reached: " + (error instanceof Error ? error.message : String(error)),
    );
  }
}

async function readBoundedBody(response: Response, maxBytes: number): Promise<string> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new FirecrawlWorkerError("The Firecrawl response exceeded its configured size limit.");
  }
  if (!response.body) return "";

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new FirecrawlWorkerError("The Firecrawl response exceeded its configured size limit.");
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }

  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(output);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

async function readJson(response: Response, maxBytes = MAX_API_RESPONSE_BYTES): Promise<Record<string, unknown>> {
  const body = await readBoundedBody(response, maxBytes);
  try {
    return asRecord(JSON.parse(body) as unknown);
  } catch {
    throw new FirecrawlWorkerError("The local Firecrawl service returned invalid JSON.");
  }
}

function firecrawlError(
  payload: Record<string, unknown>,
  fallback: string,
  statusCode?: number,
): FirecrawlError {
  const code = typeof payload.code === "string" ? payload.code : "";
  const message = typeof payload.error === "string" ? payload.error : fallback;
  if (code === "BLOCKED_TARGET" || statusCode === 401 || statusCode === 403 || statusCode === 429) {
    return new FirecrawlBlockedError(message);
  }
  return new FirecrawlWorkerError(message);
}

async function requestJson(
  connection: WorkerConnection,
  path: string,
  method: "GET" | "POST" | "DELETE",
  body: Record<string, unknown> | undefined,
  timeoutMs: number,
  maxResponseBytes = MAX_API_RESPONSE_BYTES,
): Promise<Record<string, unknown>> {
  const response = await workerFetch(connection, path, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  }, timeoutMs);
  const payload = await readJson(response, maxResponseBytes);
  if (!response.ok || payload.success === false) {
    throw firecrawlError(payload, "The local Firecrawl request failed (HTTP " + response.status + ").", response.status);
  }
  return payload;
}

function safeMetadataUrl(value: unknown, baseUrl: string): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    return validatePublicUrl(new URL(value, baseUrl).toString()).toString();
  } catch {
    return null;
  }
}

export function normalizeFirecrawlDocument(
  value: unknown,
  fallbackUrl?: string,
  maxResponseBytes = MAX_RESPONSE_BYTES,
): FirecrawlPageResult {
  const data = asRecord(value);
  const metadata = asRecord(data.metadata);
  const sourceUrl = typeof metadata.sourceURL === "string" ? metadata.sourceURL : fallbackUrl;
  const finalUrl = typeof metadata.url === "string" ? metadata.url : sourceUrl;
  if (!finalUrl) throw new FirecrawlWorkerError("Firecrawl Local returned a document without a source URL.");

  const validatedUrl = validatePublicUrl(finalUrl).toString();
  const statusValue = metadata.statusCode;
  const statusCode = Number.isInteger(statusValue) ? statusValue as number : 200;
  if (statusCode === 401 || statusCode === 403 || statusCode === 429) {
    throw new FirecrawlBlockedError("Firecrawl Local could not access the target page (HTTP " + statusCode + ").");
  }
  if (statusCode < 200 || statusCode >= 300) {
    throw new FirecrawlWorkerError("Firecrawl Local returned an unsuccessful page status (" + statusCode + ").");
  }

  const markdown = typeof data.markdown === "string" ? data.markdown : undefined;
  const html = typeof data.html === "string" ? data.html : undefined;
  const rawHtml = typeof data.rawHtml === "string" ? data.rawHtml : undefined;
  const screenshot = typeof data.screenshot === "string" ? data.screenshot : undefined;
  const links = Array.isArray(data.links) ? data.links : undefined;
  const contentBytes = [markdown, html, rawHtml, screenshot]
    .reduce((total, part) => total + (part ? Buffer.byteLength(part, "utf8") : 0), 0);
  if (contentBytes > maxResponseBytes) {
    throw new FirecrawlWorkerError("The scraped page exceeded its configured size limit.");
  }
  if (!markdown && !html && !rawHtml && !screenshot && !links) {
    throw new FirecrawlWorkerError("The local Firecrawl service returned no supported page content.");
  }

  const source = typeof sourceUrl === "string" ? safeMetadataUrl(sourceUrl, validatedUrl) ?? validatedUrl : validatedUrl;
  return {
    url: validatedUrl,
    sourceUrl: source,
    ...(markdown !== undefined ? { markdown } : {}),
    ...(html !== undefined ? { html } : {}),
    ...(rawHtml !== undefined ? { rawHtml } : {}),
    ...(links !== undefined ? { links } : {}),
    ...(screenshot !== undefined ? { screenshot } : {}),
    statusCode,
    title: typeof metadata.title === "string"
      ? metadata.title
      : typeof metadata.ogTitle === "string" ? metadata.ogTitle : null,
    description: typeof metadata.description === "string"
      ? metadata.description
      : typeof metadata.ogDescription === "string" ? metadata.ogDescription : null,
    canonicalUrl: safeMetadataUrl(metadata.ogUrl, validatedUrl),
    image: safeMetadataUrl(metadata.ogImage, validatedUrl),
    siteName: typeof metadata.ogSiteName === "string" ? metadata.ogSiteName : null,
    author: typeof metadata.author === "string" ? metadata.author : null,
    publishedAt: typeof metadata.publishedTime === "string" ? metadata.publishedTime : null,
    ...(typeof data.warning === "string" ? { warning: data.warning } : {}),
  };
}

function scrapePayload(options: FirecrawlBridgeOptions): Record<string, unknown> {
  return {
    formats: validateFormats(options.formats, options.includeRawHtml),
    onlyMainContent: options.onlyMainContent ?? true,
    timeout: boundedInteger(options.timeoutMs, 20000, 1000, 60000),
    ...(options.waitForMs !== undefined
      ? { waitFor: boundedInteger(options.waitForMs, 0, 0, 30000) }
      : {}),
    ...(options.headers ? { headers: options.headers } : {}),
  };
}

export async function scrapeWithFirecrawl(
  inputUrl: string,
  options: FirecrawlBridgeOptions = {},
): Promise<FirecrawlPageResult> {
  return withTelemetrySpan("worker.firecrawl.scrape", {
    "worker.name": "firecrawl-local",
    "worker.operation": "scrape",
  }, async () => {
    const url = validatePublicUrl(inputUrl);
    const headers = { ...(options.headers ?? {}) };
    if (options.cookieJar && !Object.keys(headers).some(name => name.toLowerCase() === "cookie")) {
      const cookie = await options.cookieJar.getCookieString(url.toString());
      if (cookie) headers.Cookie = cookie;
    }

    const connection = await resolveWorker();
    const payload = await requestJson(
      connection,
      "/v2/scrape",
      "POST",
      { url: url.toString(), ...scrapePayload({ ...options, headers }) },
      boundedInteger(options.timeoutMs, 20000, 1000, 60000) + 10000,
    );
    return normalizeFirecrawlDocument(payload.data, url.toString(), options.maxResponseBytes ?? MAX_RESPONSE_BYTES);
  });
}

export async function mapWithFirecrawl(
  inputUrl: string,
  options: FirecrawlMapOptions = {},
): Promise<Array<{ url: string; title?: string; description?: string }>> {
  const url = validatePublicUrl(inputUrl);
  const connection = await resolveWorker();
  const payload = await requestJson(connection, "/v2/map", "POST", {
    url: url.toString(),
    limit: boundedInteger(options.limit, 1000, 1, 100000),
    includeSubdomains: options.includeSubdomains ?? true,
    sitemap: options.sitemap ?? "include",
    ...(options.search ? { search: options.search.slice(0, 200) } : {}),
  }, 60000);

  if (!Array.isArray(payload.links)) {
    throw new FirecrawlWorkerError("The local Firecrawl map response did not contain links.");
  }
  return payload.links.flatMap(value => {
    const item = asRecord(value);
    if (typeof item.url !== "string") return [];
    try {
      const safe = validatePublicUrl(item.url).toString();
      return [{
        url: safe,
        ...(typeof item.title === "string" ? { title: item.title } : {}),
        ...(typeof item.description === "string" ? { description: item.description } : {}),
      }];
    } catch {
      return [];
    }
  });
}

function createJob(payload: Record<string, unknown>, fallback: string): { id: string; url: string } {
  if (payload.success !== true || typeof payload.id !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.id)) {
    throw new FirecrawlWorkerError(fallback);
  }
  return {
    id: payload.id,
    url: typeof payload.url === "string" ? payload.url : "",
  };
}

export async function startCrawlWithFirecrawl(
  inputUrl: string,
  options: FirecrawlCrawlOptions = {},
): Promise<{ id: string; url: string }> {
  const url = validatePublicUrl(inputUrl);
  const connection = await resolveWorker();
  const payload = await requestJson(connection, "/v2/crawl", "POST", {
    url: url.toString(),
    limit: boundedInteger(options.limit, 50, 1, 500),
    maxDiscoveryDepth: boundedInteger(options.maxDiscoveryDepth, 8, 0, 20),
    includePaths: validatePathPatterns(options.includePaths),
    excludePaths: validatePathPatterns(options.excludePaths),
    crawlEntireDomain: options.crawlEntireDomain ?? false,
    allowSubdomains: options.allowSubdomains ?? false,
    allowExternalLinks: options.allowExternalLinks ?? false,
    sitemap: options.sitemap ?? "include",
    maxConcurrency: boundedInteger(options.maxConcurrency, 4, 1, 8),
    ...(options.delayMs !== undefined ? { delay: boundedInteger(options.delayMs, 0, 0, 30000) } : {}),
    scrapeOptions: scrapePayload({
      timeoutMs: options.timeoutMs,
      formats: options.formats,
      onlyMainContent: options.onlyMainContent,
    }),
  }, 15000);
  return createJob(payload, "The local Firecrawl crawl could not be started.");
}

export async function startBatchScrapeWithFirecrawl(
  inputUrls: string[],
  options: FirecrawlBatchOptions = {},
): Promise<{ id: string; url: string }> {
  if (!inputUrls.length || inputUrls.length > MAX_BATCH_URLS) {
    throw new TypeError("Firecrawl Local batch scrape accepts 1 to " + MAX_BATCH_URLS + " URLs.");
  }
  const urls = [...new Set(inputUrls.map(value => validatePublicUrl(value).toString()))];
  if (hasCredentialHeaders(options.headers)) {
    throw new FirecrawlBlockedError("Credential headers are not supported for batch scraping. Scrape authenticated requests individually with request-scoped credentials.");
  }

  const connection = await resolveWorker();
  const payload = await requestJson(connection, "/v2/batch/scrape", "POST", {
    urls,
    maxConcurrency: boundedInteger(options.maxConcurrency, 8, 1, 32),
    ...scrapePayload({
      timeoutMs: options.timeoutMs,
      formats: options.formats,
      onlyMainContent: options.onlyMainContent,
      headers: options.headers,
    }),
  }, 15000);
  return createJob(payload, "The local Firecrawl batch scrape could not be started.");
}

function jobPath(kind: FirecrawlJobKind, id: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    throw new TypeError("A valid Firecrawl Local job ID is required.");
  }
  return kind === "crawl" ? "/v2/crawl/" + id : "/v2/batch/scrape/" + id;
}

export async function getFirecrawlJob(
  kind: FirecrawlJobKind,
  id: string,
): Promise<FirecrawlJobStatus> {
  const connection = await resolveWorker();
  const payload = await requestJson(
    connection,
    jobPath(kind, id),
    "GET",
    undefined,
    15000,
    MAX_JOB_RESPONSE_BYTES,
  );
  if (typeof payload.status !== "string" || !Array.isArray(payload.data) || !Array.isArray(payload.errors)) {
    throw new FirecrawlWorkerError("The local Firecrawl job response was incomplete.");
  }
  return {
    status: payload.status,
    total: typeof payload.total === "number" ? payload.total : payload.data.length,
    completed: typeof payload.completed === "number" ? payload.completed : payload.data.length,
    ...(typeof payload.expiresInSeconds === "number" ? { expiresInSeconds: payload.expiresInSeconds } : {}),
    data: payload.data,
    errors: payload.errors,
  };
}

export async function cancelFirecrawlJob(
  kind: FirecrawlJobKind,
  id: string,
): Promise<void> {
  const connection = await resolveWorker();
  await requestJson(connection, jobPath(kind, id), "DELETE", undefined, 15000);
}

export async function waitForFirecrawlJob(
  kind: FirecrawlJobKind,
  id: string,
  options: { timeoutMs?: number; pollIntervalMs?: number } = {},
): Promise<FirecrawlJobStatus> {
  const timeoutMs = boundedInteger(options.timeoutMs, 120000, 1000, 300000);
  const pollIntervalMs = boundedInteger(options.pollIntervalMs, 750, 250, 5000);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await getFirecrawlJob(kind, id);
    if (["completed", "failed", "cancelled"].includes(status.status)) return status;
    if (status.status !== "scraping") {
      throw new FirecrawlWorkerError("Firecrawl Local returned an unknown job status.");
    }
    await delay(pollIntervalMs);
  }
  throw new FirecrawlWorkerError("The Firecrawl Local job exceeded its polling deadline.");
}

export async function scrapeManyWithFirecrawl(
  inputUrls: string[],
  options: FirecrawlBatchOptions = {},
): Promise<FirecrawlManyResult[]> {
  const urls = [...new Set(inputUrls.map(value => validatePublicUrl(value).toString()))];
  if (!urls.length) return [];

  const results = new Map<string, FirecrawlManyResult>();
  const batchSize = 2;
  for (let offset = 0; offset < urls.length; offset += batchSize) {
    const batch = urls.slice(offset, offset + batchSize);
    const job = await startBatchScrapeWithFirecrawl(batch, options);
    const status = await waitForFirecrawlJob("batch", job.id, {
      timeoutMs: Math.max(
        30000,
        Math.min(batch.length * boundedInteger(options.timeoutMs, 20000, 1000, 60000) * 2, 300000),
      ),
    });

    for (const item of status.data) {
      const record = asRecord(item);
      const metadata = asRecord(record.metadata);
      const key = typeof metadata.sourceURL === "string"
        ? metadata.sourceURL
        : typeof metadata.url === "string" ? metadata.url : "";
      if (!key) continue;

      try {
        const page = normalizeFirecrawlDocument(item, key, MAX_RESPONSE_BYTES);
        results.set(key, { url: key, result: page });
      } catch (error) {
        results.set(key, {
          url: key,
          error: error instanceof Error ? error.message : String(error),
          blocked: error instanceof FirecrawlBlockedError,
        });
      }
    }

    for (const item of status.errors) {
      const record = asRecord(item);
      const url = typeof record.url === "string" ? record.url : "";
      if (!url || results.has(url)) continue;
      results.set(url, {
        url,
        error: typeof record.error === "string" ? record.error : "The Firecrawl batch scrape failed.",
        blocked: record.code === "BLOCKED_TARGET" || record.code === "HTTP_403" || record.code === "HTTP_429",
      });
    }

    for (const url of batch) {
      if (!results.has(url)) {
        results.set(url, {
          url,
          error: status.status === "failed"
            ? "The Firecrawl batch scrape failed."
            : "Firecrawl Local returned no result for this URL.",
          blocked: false,
        });
      }
    }
  }

  return urls.map(url => results.get(url) ?? {
    url,
    error: "Firecrawl Local returned no result for this URL.",
    blocked: false,
  });
}

export async function stopFirecrawlWorker(): Promise<void> {
  await localStartup?.catch(() => undefined);
  const worker = localWorker;
  localWorker = undefined;
  if (!worker || worker.process.exitCode !== null || worker.process.signalCode !== null) return;

  const exited = new Promise<void>(resolvePromise => {
    worker.process.once("exit", () => resolvePromise());
  });
  worker.process.kill("SIGTERM");
  await Promise.race([exited, delay(5000)]);
  if (worker.process.exitCode === null && worker.process.signalCode === null) {
    worker.process.kill("SIGKILL");
  }
}
