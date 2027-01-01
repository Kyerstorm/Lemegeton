import { fetchProviderResponse, providerCacheOptions } from "@/helpers/integration/provider-http.js";
import type { BotConfig } from "@/helpers/runtime/config.js";
import type { MarketExchange, MarketOverview, MarketRegion } from "@/helpers/integration/market/types.js";

type Row = Record<string, unknown>;
interface ExchangeReference { name: string; code: string; country: string; timezone: string | null; }

function row(value: unknown): Row {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Row : {};
}
function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
function bool(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "true") return true;
  if (value === 0 || value === "false") return false;
  return null;
}
function list(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const wrapped = row(value);
  return Array.isArray(wrapped.data) ? wrapped.data : Array.isArray(wrapped.values) ? wrapped.values : [];
}
function regionFromTimezone(timezone: string | null, country: string): MarketRegion {
  const zone = (timezone ?? "").toLowerCase();
  if (zone.startsWith("america/")) {
    if (/sao_paulo|argentina|santiago|bogota|lima|mexico_city|montevideo|caracas|guayaquil|panama/i.test(zone)
      || /brazil|argentina|chile|colombia|mexico|peru|uruguay|venezuela|ecuador/i.test(country)) return "latin-america";
    return "north-america";
  }
  if (zone.startsWith("europe/")) return "europe";
  if (zone.startsWith("asia/") || zone.startsWith("australia/") || zone.startsWith("pacific/")) return "asia-pacific";
  if (zone.startsWith("africa/")) return "africa-middle-east";
  if (/brazil|argentina|chile|colombia|mexico|peru|uruguay|venezuela|ecuador/i.test(country)) return "latin-america";
  if (/south africa|nigeria|kenya|egypt|morocco|israel|saudi arabia|united arab emirates/i.test(country)) return "africa-middle-east";
  return "all";
}
function duration(value: unknown): string | null {
  const parsed = text(value);
  return parsed && /^\d{2}:\d{2}:\d{2}$/.test(parsed) ? parsed : null;
}
function normalizeExchange(value: unknown, source: MarketExchange["source"], reference?: ExchangeReference): MarketExchange | null {
  const item = row(value);
  const name = reference?.name ?? text(item.title ?? item.name ?? item.exchange) ?? null;
  const code = text(item.code ?? item.mic_code ?? item.exchange) ?? reference?.code ?? null;
  const country = text(item.country) ?? reference?.country ?? "Not supplied";
  const timezone = text(item.timezone) ?? reference?.timezone ?? null;
  const isOpen = bool(item.is_market_open ?? item.isMarketOpen ?? item.isOpen);
  if (!name || !code || !country || isOpen === null) return null;
  const session = text(item.session);
  return {
    name, code, country, timezone,
    region: regionFromTimezone(timezone, country),
    isOpen,
    session,
    openTime: text(item.openingHour ?? item.opening_hour),
    closeTime: text(item.closingHour ?? item.closing_hour),
    timeAfterOpen: duration(item.time_after_open),
    timeToOpen: duration(item.time_to_open),
    timeToClose: duration(item.time_to_close),
    holiday: text(item.holiday),
    source,
  };
}
async function requestJson(url: URL, provider: string, ttlSeconds: number): Promise<unknown> {
  const response = await fetchProviderResponse(fetch, url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  }, {
    cache: providerCacheOptions("market-" + provider, url, ttlSeconds),
    maxResponseBytes: 4 * 1024 * 1024,
    maxAttempts: 2,
  });
  if (!response.ok) throw new Error(provider + " returned HTTP " + response.status + ".");
  return response.json();
}
function providerUrl(base: string, params: Record<string, string>): URL {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}
function sortExchanges(exchanges: MarketExchange[]): MarketExchange[] {
  return [...exchanges].sort((a, b) => Number(b.isOpen) - Number(a.isOpen)
    || a.country.localeCompare(b.country) || a.name.localeCompare(b.name));
}

export class MarketStatusProviders {
  private cached: { value: MarketOverview; expiresAt: number } | null = null;
  constructor(private readonly config: BotConfig) {}

  async overview(forceRefresh = false): Promise<MarketOverview> {
    if (!forceRefresh && this.cached && this.cached.expiresAt > Date.now()) return this.cached.value;
    const failures: string[] = [];
    if (this.config.twelveDataApiKey) {
      try {
        const statesRaw = await requestJson(
          providerUrl("https://api.twelvedata.com/market_state", { apikey: this.config.twelveDataApiKey }),
          "twelve-data-market-state",
          45,
        );
        let referencesRaw: unknown = [];
        try {
          referencesRaw = await requestJson(providerUrl("https://api.twelvedata.com/exchanges", {
            apikey: this.config.twelveDataApiKey, type: "Common Stock", format: "JSON",
          }), "twelve-data-exchanges", 86_400);
        } catch {
          failures.push("Twelve Data exchange metadata is unavailable; using state records without reference enrichment.");
        }
        const references = new Map<string, ExchangeReference>();
        for (const value of list(referencesRaw)) {
          const item = row(value);
          const code = text(item.code ?? item.mic_code);
          const name = text(item.title ?? item.name ?? item.exchange);
          const country = text(item.country);
          if (code && name && country) references.set(code, { code, name, country, timezone: text(item.timezone) });
        }
        const exchanges = list(statesRaw).flatMap(value => {
          const item = row(value);
          const code = text(item.code);
          const parsed = normalizeExchange(value, "Twelve Data", code ? references.get(code) : undefined);
          return parsed ? [parsed] : [];
        });
        if (exchanges.length) return this.remember(exchanges, "Twelve Data");
        failures.push("Twelve Data returned no usable exchange states.");
      } catch (error) {
        failures.push(error instanceof Error ? error.message : "Twelve Data market status failed.");
      }
    }

    const fallback = await this.fallbackOverview(failures);
    if (!fallback.exchanges.length) {
      throw new Error(failures[0] ?? "No configured market-status provider returned exchange data.");
    }
    return this.remember(fallback.exchanges, fallback.source, fallback.partial);
  }

  private async fallbackOverview(failures: string[]): Promise<{ exchanges: MarketExchange[]; source: string; partial: boolean }> {
    if (this.config.fmpApiKey) {
      try {
        const raw = list(await requestJson(
          providerUrl("https://financialmodelingprep.com/stable/all-exchange-market-hours", {
            timestamp: String(Math.floor(Date.now() / 1000)),
            apikey: this.config.fmpApiKey,
          }),
          "fmp-global-market-hours",
          45,
        ));
        const exchanges = raw.flatMap(value => {
          const item = row(value);
          const normalized = normalizeExchange({
            ...item,
            code: item.code ?? item.exchange,
            country: item.country ?? "Not supplied",
          }, "Financial Modeling Prep");
          return normalized ? [normalized] : [];
        });
        if (exchanges.length) return { exchanges: sortExchanges(exchanges), source: "Financial Modeling Prep", partial: false };
        failures.push("Financial Modeling Prep returned no usable global exchange states.");
      } catch (error) {
        failures.push(error instanceof Error ? error.message : "Financial Modeling Prep market hours failed.");
      }
    }

    if (this.config.finnhubApiKey) {
      try {
        const raw = row(await requestJson(providerUrl("https://finnhub.io/api/v1/stock/market-status", {
          exchange: "US",
          token: this.config.finnhubApiKey,
        }), "finnhub-market-status", 45));
        const isOpen = bool(raw.isOpen);
        if (isOpen !== null) {
          const exchange = normalizeExchange({
            name: "United States stock markets",
            code: "US",
            country: "United States",
            timezone: text(raw.timezone) ?? "America/New_York",
            isOpen,
            session: raw.session,
            holiday: raw.holiday,
          }, "Finnhub");
          if (exchange) return { exchanges: [exchange], source: "Finnhub · US market status", partial: true };
        }
        failures.push("Finnhub did not return a usable US market state.");
      } catch (error) {
        failures.push(error instanceof Error ? error.message : "Finnhub market status failed.");
      }
    }

    return { exchanges: [], source: "Unavailable", partial: true };
  }

  private remember(exchanges: MarketExchange[], source: string, partial = false): MarketOverview {
    const value: MarketOverview = {
      exchanges: sortExchanges(exchanges),
      source,
      retrievedAt: new Date().toISOString(),
      partial,
    };
    this.cached = { value, expiresAt: Date.now() + 45_000 };
    return value;
  }
}
