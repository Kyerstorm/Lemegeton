import { Err, Ok, type Result } from "ts-results-es";
import type { ReadonlyDeep } from "type-fest";
import { ProviderCircuitOpenError, providerHealth } from "@/helpers/api/provider-health.js";
import {
  getApiFallbackRoute,
  isApiFallbackEligible,
  type ApiAccessMethod,
} from "@/helpers/api/registry.js";

export interface ApiFallbackAdapter<T> {
  providerId: string;
  run: () => Promise<T>;
  enabled?: boolean;
  accessMethod?: ApiAccessMethod;
  allowLicensed?: boolean;
}

export interface ApiProviderResult<T> {
  providerId: string;
  value: T;
}

export class ApiFallbackExhaustedError extends AggregateError {
  constructor(routeId: string, errors: readonly unknown[]) {
    super(errors, "Every configured provider failed for route " + routeId + ".");
    this.name = "ApiFallbackExhaustedError";
  }
}

function canFailOver(error: unknown): boolean {
  if (error instanceof ProviderCircuitOpenError) return true;
  if (error && typeof error === "object" && (error as { name?: unknown }).name === "ScrapeBlockedError") return false;
  const value = error && typeof error === "object" ? error as { status?: unknown; statusCode?: unknown; message?: unknown } : {};
  const direct = typeof value.statusCode === "number" ? value.statusCode
    : typeof value.status === "number" ? value.status : null;
  const match = direct === null && typeof value.message === "string"
    ? /HTTP\s+(\d{3})\b/i.exec(value.message) : null;
  const status = direct ?? (match ? Number(match[1]) : null);
  if (status !== null && [401, 403, 404, 410, 429, 451].includes(status)) return false;
  return true;
}

/** Run one primary first; only its failure releases the ordered alternatives concurrently. */
async function executeApiFallbackValue<T, TResult>(
  routeId: string,
  adapters: readonly ApiFallbackAdapter<T>[],
  merge: (results: readonly ApiProviderResult<T>[]) => TResult,
): Promise<TResult> {
  const route = getApiFallbackRoute(routeId);
  if (!route) throw new Error("Unknown API fallback route: " + routeId);

  const configured = adapters
    .filter(adapter => adapter.enabled !== false
      && route.includes(adapter.providerId)
      && isApiFallbackEligible(adapter.providerId, adapter.allowLicensed === true))
    .sort((left, right) => route.indexOf(left.providerId) - route.indexOf(right.providerId));
  const available = configured.filter(adapter => providerHealth.canRequest(adapter.providerId));
  const primary = available[0];
  if (!primary) {
    const providerId = configured[0]?.providerId ?? route[0];
    throw providerId ? new ProviderCircuitOpenError(providerId) : new Error("No permitted providers are configured for " + routeId + ".");
  }

  try {
    const value = await primary.run();
    return merge([{ providerId: primary.providerId, value }]);
  } catch (primaryError) {
    if (!canFailOver(primaryError)) throw primaryError;
    const fallbacks = available.slice(1);
    const settled = await Promise.allSettled(fallbacks.map(adapter => adapter.run()));
    const successes = settled.flatMap((result, index) => {
      const adapter = fallbacks[index];
      return result.status === "fulfilled" && adapter
        ? [{ providerId: adapter.providerId, value: result.value }]
        : [];
    });
    if (!successes.length) {
      const errors = [primaryError, ...settled.flatMap(result => result.status === "rejected" ? [result.reason] : [])];
      throw new ApiFallbackExhaustedError(routeId, errors);
    }
    return merge(successes);
  }
}

export async function executeApiFallbackResult<T, TResult>(
  routeId: string,
  adapters: readonly ApiFallbackAdapter<T>[],
  merge: (results: readonly ApiProviderResult<T>[]) => TResult,
): Promise<Result<TResult, unknown>> {
  try {
    return Ok(await executeApiFallbackValue(routeId, adapters, merge));
  } catch (error) {
    return Err(error);
  }
}

export async function executeApiFallback<T, TResult>(
  routeId: string,
  adapters: readonly ApiFallbackAdapter<T>[],
  merge: (results: readonly ApiProviderResult<T>[]) => TResult,
): Promise<TResult> {
  const result = await executeApiFallbackResult(routeId, adapters, merge);
  if (result.isErr()) throw result.error;
  return result.value;
}

export interface SourcedApiRecord {
  sourceId: string;
  sourceUrl: string;
  [key: string]: unknown;
}

export interface MergedApiRecord<T> {
  record: T;
  sources: Array<{ sourceId: string; sourceUrl: string }>;
  fieldSources: Record<string, string>;
}

/** Merge only records sharing a caller-supplied stable identity; higher-priority inputs win. */
export function mergeApiRecords<T extends SourcedApiRecord>(
  records: readonly T[],
  identity: (record: ReadonlyDeep<T>) => string | null,
): MergedApiRecord<T>[] {
  const merged = new Map<string, MergedApiRecord<T>>();
  for (const source of records) {
    const key = identity(source);
    if (!key) continue;
    const existing = merged.get(key);
    if (!existing) {
      const fieldSources = Object.fromEntries(
        Object.entries(source).filter(([, value]) => value !== null && value !== undefined && value !== "")
          .map(([field]) => [field, source.sourceId]),
      );
      merged.set(key, {
        record: { ...source },
        sources: [{ sourceId: source.sourceId, sourceUrl: source.sourceUrl }],
        fieldSources,
      });
      continue;
    }

    existing.sources.push({ sourceId: source.sourceId, sourceUrl: source.sourceUrl });
    for (const [field, value] of Object.entries(source)) {
      const current = existing.record[field];
      const currentMissing = current === null || current === undefined || current === ""
        || (Array.isArray(current) && current.length === 0);
      const incomingPresent = value !== null && value !== undefined && value !== ""
        && !(Array.isArray(value) && value.length === 0);
      if (currentMissing && incomingPresent) {
        (existing.record as Record<string, unknown>)[field] = value;
        existing.fieldSources[field] = source.sourceId;
      }
    }
  }
  return [...merged.values()];
}
