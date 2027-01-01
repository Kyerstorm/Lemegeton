import { fetchProviderResponse, providerCacheOptions } from "@/helpers/integration/provider-http.js";
import type { BotConfig } from "@/helpers/runtime/config.js";
import type { EconomicSeries } from "@/helpers/integration/market/types.js";

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function finite(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}
async function get(url: URL, provider: string, ttl: number, headers: HeadersInit = {}): Promise<Response> {
  return fetchProviderResponse(fetch, url, {
    headers: { accept: "application/json,text/csv;q=0.9", ...Object.fromEntries(new Headers(headers).entries()) },
    signal: AbortSignal.timeout(15_000),
  }, { cache: providerCacheOptions("market-" + provider, url, ttl), maxResponseBytes: 4 * 1024 * 1024, maxAttempts: 2 });
}
export class MarketMacroProviders {
  constructor(private readonly config: BotConfig) {}
  async fredSeries(seriesId: string, observationCount = 24): Promise<EconomicSeries | null> {
    if (!this.config.fredApiKey) return null;
    const url = new URL("https://api.stlouisfed.org/fred/series/observations");
    url.search = new URLSearchParams({
      series_id: seriesId, api_key: this.config.fredApiKey, file_type: "json",
      sort_order: "desc", limit: String(Math.max(1, Math.min(120, observationCount))),
    }).toString();
    const response = await get(url, "fred", 86_400);
    if (!response.ok) throw new Error("FRED returned HTTP " + response.status + ".");
    const raw = record(await response.json());
    const observations = Array.isArray(raw.observations) ? raw.observations : [];
    const values = observations.flatMap(item => {
      const row = record(item);
      const value = finite(row.value);
      return value === null || !row.date ? [] : [{ date: String(row.date), value }];
    }).reverse();
    return { id: seriesId, name: seriesId, unit: null, source: "FRED", observations: values };
  }
  async ecbExchangeRate(): Promise<EconomicSeries | null> {
    const url = new URL("https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A");
    url.searchParams.set("format", "csvdata");
    url.searchParams.set("lastNObservations", "30");
    const response = await get(url, "ecb", 86_400);
    if (!response.ok) throw new Error("ECB Data API returned HTTP " + response.status + ".");
    const csv = await response.text();
    const lines = csv.trim().split(/\r?\n/);
    const header = lines.shift()?.split(",") ?? [];
    const dateIndex = header.indexOf("TIME_PERIOD");
    const valueIndex = header.indexOf("OBS_VALUE");
    if (dateIndex < 0 || valueIndex < 0) return null;
    const observations = lines.flatMap(line => {
      const fields = line.split(",");
      const value = finite(fields[valueIndex]);
      return fields[dateIndex] && value !== null ? [{ date: fields[dateIndex]!, value }] : [];
    });
    return { id: "EXR.D.USD.EUR.SP00.A", name: "USD per EUR", unit: "USD", source: "European Central Bank", observations };
  }
  async worldBankIndicator(indicator: string, country = "WLD"): Promise<EconomicSeries | null> {
    const url = new URL("https://api.worldbank.org/v2/country/" + encodeURIComponent(country)
      + "/indicator/" + encodeURIComponent(indicator));
    url.searchParams.set("format", "json");
    url.searchParams.set("per_page", "20");
    const response = await get(url, "world-bank", 86_400);
    if (!response.ok) throw new Error("World Bank API returned HTTP " + response.status + ".");
    const raw: unknown = await response.json();
    if (!Array.isArray(raw) || !Array.isArray(raw[1])) return null;
    const observations = raw[1].flatMap(itemValue => {
      const item = record(itemValue);
      const value = finite(item.value);
      return value === null || !item.date ? [] : [{ date: String(item.date), value }];
    }).reverse();
    return { id: indicator, name: "GDP growth (annual %)", unit: "%", source: "World Bank", observations };
  }
  async overview(): Promise<EconomicSeries[]> {
    const requests: Array<Promise<EconomicSeries | null>> = [this.ecbExchangeRate(), this.worldBankIndicator("NY.GDP.MKTP.KD.ZG")];
    if (this.config.fredApiKey) {
      requests.push(this.fredSeries("DGS10", 12), this.fredSeries("CPIAUCSL", 12), this.fredSeries("UNRATE", 12));
    }
    const results = await Promise.allSettled(requests);
    return results.flatMap(result => result.status === "fulfilled" && result.value ? [result.value] : []);
  }
}
