import YahooFinance from "yahoo-finance2";
import { fetchProviderResponse, providerCacheOptions } from "@/helpers/integration/provider-http.js";
import type { BotConfig } from "@/helpers/runtime/config.js";
import type { MarketDataBridge } from "@/helpers/integration/market/python-bridge.js";
import type {
  MarketCandle, MarketFinancialStatement, MarketFundamentals, MarketNewsItem,
  MarketPriceSource, MarketProfile, MarketQuote, MarketRange,
} from "@/helpers/integration/market/types.js";

type JsonRecord = Record<string, unknown>;
const yahooFinance = new YahooFinance({
  suppressNotices: ["yahooSurvey", "ripHistorical"],
});

function record(value: unknown): JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonRecord : {};
}
function firstRecord(value: unknown): JsonRecord {
  return Array.isArray(value) ? record(value[0]) : record(value);
}
function finite(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
}
function percentage(value: unknown): number | null {
  if (typeof value === "string") {
    const normalized = value.trim().replace(/%$/, "").replaceAll(",", "");
    return normalized ? finite(normalized) : null;
  }
  return finite(value);
}
function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
function timestamp(value: unknown): string | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString();
  const number = finite(value);
  return number === null || number <= 0 ? null : new Date(number * 1000).toISOString();
}
function symbolValue(value: string): string {
  const symbol = value.trim().toUpperCase();
  if (!/^[A-Z0-9.^=_-]{1,24}$/.test(symbol)) throw new Error("Enter a valid ticker symbol.");
  return symbol;
}
function quoteBase(symbol: string, value: JsonRecord, source: string, freshness: MarketQuote["freshness"]): MarketQuote | null {
  const price = finite(value.price ?? value.c ?? value.close ?? value.regularMarketPrice);
  if (price === null || price <= 0) return null;
  return {
    symbol,
    name: text(value.name ?? value.companyName ?? value.shortName ?? value.longName),
    exchange: text(value.exchange ?? value.exchangeShortName ?? value.fullExchangeName),
    currency: text(value.currency ?? value.currencyCode),
    price,
    change: finite(value.change ?? value.d),
    changePercent: percentage(value.changesPercentage ?? value.changePercentage ?? value.percent_change ?? value.dp),
    open: finite(value.open ?? value.o ?? value.regularMarketOpen),
    high: finite(value.dayHigh ?? value.high ?? value.h ?? value.regularMarketDayHigh),
    low: finite(value.dayLow ?? value.low ?? value.l ?? value.regularMarketDayLow),
    previousClose: finite(value.previousClose ?? value.previous_close ?? value.pc ?? value.regularMarketPreviousClose),
    volume: finite(value.volume ?? value.v ?? value.regularMarketVolume),
    marketCap: finite(value.marketCap),
    pe: finite(value.pe ?? value.peRatio ?? value.trailingPE),
    eps: finite(value.eps ?? value.epsTTM ?? value.trailingEps),
    source,
    asOf: timestamp(value.t ?? value.timestamp ?? value.regularMarketTime) ?? text(value.lastUpdated),
    freshness,
  };
}
function asDate(value: unknown): string | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const number = finite(value);
  if (number !== null) return new Date(number * (number > 10_000_000_000 ? 1 : 1000)).toISOString().slice(0, 10);
  return null;
}
function asCandles(rows: unknown[]): MarketCandle[] {
  return rows.flatMap(rowValue => {
    const row = record(rowValue);
    const rawTime = row.time ?? row.date ?? row.datetime ?? row.timestamp;
    const numericTime = rawTime instanceof Date ? rawTime.getTime() / 1000
      : typeof rawTime === "string" && !/^\d+(?:\.\d+)?$/.test(rawTime)
        ? Date.parse(rawTime) / 1000
        : finite(rawTime);
    const open = finite(row.open), high = finite(row.high), low = finite(row.low), close = finite(row.close);
    if (numericTime === null || open === null || high === null || low === null || close === null) return [];
    const time = Math.floor(numericTime > 10_000_000_000 ? numericTime / 1000 : numericTime);
    if (time <= 0 || ![open, high, low, close].every(Number.isFinite)) return [];
    return [{ time, open, high, low, close, volume: finite(row.volume) ?? 0 }];
  }).sort((a, b) => a.time - b.time);
}
function rangeStart(range: MarketRange): Date {
  const now = new Date();
  const start = new Date(now);
  switch (range) {
    case "1D": start.setDate(start.getDate() - 1); break;
    case "5D": start.setDate(start.getDate() - 5); break;
    case "1M": start.setMonth(start.getMonth() - 1); break;
    case "3M": start.setMonth(start.getMonth() - 3); break;
    case "6M": start.setMonth(start.getMonth() - 6); break;
    case "YTD": start.setMonth(0, 1); break;
    case "1Y": start.setFullYear(start.getFullYear() - 1); break;
    case "5Y": start.setFullYear(start.getFullYear() - 5); break;
    case "MAX": start.setFullYear(start.getFullYear() - 20); break;
  }
  return start;
}
function intervals(range: MarketRange): { finnhub: string; twelve: string; yahoo: "5m" | "15m" | "1d" | "1wk" } {
  if (range === "1D") return { finnhub: "5", twelve: "5min", yahoo: "5m" };
  if (range === "5D") return { finnhub: "15", twelve: "15min", yahoo: "15m" };
  if (["1M", "3M", "6M"].includes(range)) return { finnhub: "D", twelve: "1day", yahoo: "1d" };
  return { finnhub: "W", twelve: "1week", yahoo: "1wk" };
}
async function requestJson(input: URL, provider: string, ttlSeconds: number): Promise<unknown> {
  const response = await fetchProviderResponse(fetch, input, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  }, {
    cache: providerCacheOptions("market-" + provider, input, ttlSeconds),
    maxResponseBytes: 4 * 1024 * 1024,
    maxAttempts: 2,
  });
  if (!response.ok) throw new Error(provider + " returned HTTP " + response.status + ".");
  return response.json();
}
function endpoint(base: string, params: Record<string, string>): URL {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}
const MAX_HISTORY_POINTS = 5000;

export class MarketPriceProviders {
  constructor(private readonly config: BotConfig, private readonly worker: MarketDataBridge) {}

  async quote(rawSymbol: string, source: MarketPriceSource = "auto"): Promise<MarketQuote> {
    const symbol = symbolValue(rawSymbol);
    const attempts: Array<() => Promise<MarketQuote | null>> = [];
    if ((source === "auto" || source === "finnhub") && this.config.finnhubApiKey) {
      attempts.push(async () => quoteBase(symbol, record(await requestJson(endpoint("https://finnhub.io/api/v1/quote", {
        symbol, token: this.config.finnhubApiKey!,
      }), "finnhub", 20)), "Finnhub", "real-time"));
    }
    if ((source === "auto" || source === "twelve-data") && this.config.twelveDataApiKey) {
      attempts.push(async () => quoteBase(symbol, record(await requestJson(endpoint("https://api.twelvedata.com/quote", {
        symbol, apikey: this.config.twelveDataApiKey!,
      }), "twelve-data", 30)), "Twelve Data", "delayed"));
    }
    if ((source === "auto" || source === "fmp") && this.config.fmpApiKey) {
      attempts.push(async () => quoteBase(symbol, firstRecord(await requestJson(endpoint("https://financialmodelingprep.com/stable/quote", {
        symbol, apikey: this.config.fmpApiKey!,
      }), "fmp", 30)), "Financial Modeling Prep", "delayed"));
    }
    if (source === "auto" || source === "yahoo") attempts.push(() => this.yahooQuote(symbol));
    if (source === "auto" || source === "yfinance") attempts.push(() => this.workerQuote(symbol, "yfinance"));
    if (source === "openbb") attempts.push(() => this.workerQuote(symbol, "openbb-cboe"));
    if (source !== "auto" && attempts.length === 0) throw new Error("The selected market data provider is not configured.");
    const failures: string[] = [];
    for (const attempt of attempts) {
      try {
        const quote = await attempt();
        if (quote) return quote;
      } catch (error) {
        failures.push(error instanceof Error ? error.message : "Provider request failed.");
      }
    }
    if (source === "auto") {
      for (const provider of ["yfinance", "openbb-cboe"] as const) {
        try {
          const quote = await this.workerQuote(symbol, provider);
          if (quote) return quote;
        } catch (error) {
          failures.push(error instanceof Error ? error.message : "Worker request failed.");
        }
      }
    }
    throw new Error(failures[0] ?? "No configured market data provider returned a quote for " + symbol + ".");
  }

  async history(rawSymbol: string, range: MarketRange, source: MarketPriceSource = "auto"): Promise<MarketCandle[]> {
    const symbol = symbolValue(rawSymbol);
    const start = rangeStart(range);
    const end = new Date();
    const interval = intervals(range);
    const attempts: Array<() => Promise<MarketCandle[]>> = [];
    if ((source === "auto" || source === "finnhub") && this.config.finnhubApiKey) {
      attempts.push(async () => {
        const raw = record(await requestJson(endpoint("https://finnhub.io/api/v1/stock/candle", {
          symbol, resolution: interval.finnhub, from: String(Math.floor(start.getTime() / 1000)),
          to: String(Math.floor(end.getTime() / 1000)), token: this.config.finnhubApiKey!,
        }), "finnhub", 60));
        if (raw.s !== "ok" || !Array.isArray(raw.t)) throw new Error("Finnhub has no candle history for this symbol.");
        const times = raw.t as number[];
        return times.flatMap((time, index) => {
          const open = finite((raw.o as unknown[] | undefined)?.[index]);
          const high = finite((raw.h as unknown[] | undefined)?.[index]);
          const low = finite((raw.l as unknown[] | undefined)?.[index]);
          const close = finite((raw.c as unknown[] | undefined)?.[index]);
          const volume = finite((raw.v as unknown[] | undefined)?.[index]) ?? 0;
          return open !== null && high !== null && low !== null && close !== null
            ? [{ time, open, high, low, close, volume }] : [];
        });
      });
    }
    if ((source === "auto" || source === "twelve-data") && this.config.twelveDataApiKey) {
      attempts.push(async () => {
        const raw = record(await requestJson(endpoint("https://api.twelvedata.com/time_series", {
          symbol, interval: interval.twelve, outputsize: "5000", order: "ASC",
          apikey: this.config.twelveDataApiKey!,
        }), "twelve-data", 90));
        if (!Array.isArray(raw.values)) throw new Error(text(raw.message) ?? "Twelve Data returned no history.");
        return asCandles(raw.values).slice(-MAX_HISTORY_POINTS);
      });
    }
    if ((source === "auto" || source === "fmp") && this.config.fmpApiKey) {
      attempts.push(async () => {
        const raw = await requestJson(endpoint("https://financialmodelingprep.com/stable/historical-price-eod/full", {
          symbol, from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10),
          apikey: this.config.fmpApiKey!,
        }), "fmp", 300);
        if (!Array.isArray(raw)) throw new Error("FMP returned no historical prices.");
        return asCandles(raw as unknown[]).slice(-MAX_HISTORY_POINTS);
      });
    }
    if (source === "auto" || source === "yahoo") attempts.push(() => this.yahooHistory(symbol, range));
    if (source === "auto" || source === "yfinance") attempts.push(() => this.workerHistory(symbol, "yfinance", range));
    if (source === "openbb") attempts.push(() => this.workerHistory(symbol, "openbb-cboe", range));
    const failures: string[] = [];
    for (const attempt of attempts) {
      try {
        const candles = await attempt();
        if (candles.length) return candles.slice(-MAX_HISTORY_POINTS);
      } catch (error) {
        failures.push(error instanceof Error ? error.message : "History provider failed.");
      }
    }
    if (source === "auto") {
      for (const provider of ["yfinance", "openbb-cboe"] as const) {
        try {
          const candles = await this.workerHistory(symbol, provider, range);
          if (candles.length) return candles.slice(-MAX_HISTORY_POINTS);
        } catch (error) {
          failures.push(error instanceof Error ? error.message : "Worker history failed.");
        }
      }
    }
    throw new Error(failures[0] ?? "No historical candles are available for " + symbol + ".");
  }

  async profile(symbol: string): Promise<MarketProfile | null> {
    const clean = symbolValue(symbol);
    if (this.config.fmpApiKey) {
      try {
        const item = firstRecord(await requestJson(endpoint("https://financialmodelingprep.com/stable/profile", {
          symbol: clean, apikey: this.config.fmpApiKey,
        }), "fmp", 21_600));
        if (Object.keys(item).length) return {
          symbol: clean, name: text(item.companyName), exchange: text(item.exchangeShortName ?? item.exchange),
          industry: text(item.industry), sector: text(item.sector), country: text(item.country),
          currency: text(item.currency), website: text(item.website), marketCap: finite(item.marketCap),
          sharesOutstanding: finite(item.sharesOutstanding), source: "Financial Modeling Prep",
        };
      } catch {
        // Finnhub is the independent profile source.
      }
    }
    if (this.config.finnhubApiKey) {
      const item = record(await requestJson(endpoint("https://finnhub.io/api/v1/stock/profile2", {
        symbol: clean, token: this.config.finnhubApiKey,
      }), "finnhub", 21_600));
      if (Object.keys(item).length) return {
        symbol: clean, name: text(item.name), exchange: text(item.exchange), industry: null,
        sector: null, country: text(item.country), currency: text(item.currency),
        website: text(item.weburl), marketCap: finite(item.marketCapitalization),
        sharesOutstanding: finite(item.shareOutstanding), source: "Finnhub",
      };
    }
    return null;
  }

  async fundamentals(symbol: string): Promise<MarketFundamentals | null> {
    if (!this.config.fmpApiKey) return null;
    const url = endpoint("https://financialmodelingprep.com/stable/key-metrics-ttm", {
      symbol: symbolValue(symbol), apikey: this.config.fmpApiKey,
    });
    const item = firstRecord(await requestJson(url, "fmp", 21_600));
    if (!Object.keys(item).length) return null;
    return {
      pe: finite(item.peRatioTTM), forwardPe: finite(item.forwardPE), priceToBook: finite(item.pbRatioTTM),
      priceToSales: finite(item.priceToSalesRatioTTM), eps: finite(item.netIncomePerShareTTM),
      dividendYield: finite(item.dividendYieldTTM), beta: finite(item.beta), bookValue: finite(item.bookValuePerShareTTM),
      revenuePerShare: finite(item.revenuePerShareTTM), source: "Financial Modeling Prep", asOf: null,
    };
  }

  async financials(symbol: string): Promise<MarketFinancialStatement[]> {
    if (!this.config.fmpApiKey) return [];
    const clean = symbolValue(symbol);
    const [income, balance, cash] = await Promise.all([
      requestJson(endpoint("https://financialmodelingprep.com/stable/income-statement", { symbol: clean, limit: "5", apikey: this.config.fmpApiKey }), "fmp", 21_600),
      requestJson(endpoint("https://financialmodelingprep.com/stable/balance-sheet-statement", { symbol: clean, limit: "5", apikey: this.config.fmpApiKey }), "fmp", 21_600),
      requestJson(endpoint("https://financialmodelingprep.com/stable/cash-flow-statement", { symbol: clean, limit: "5", apikey: this.config.fmpApiKey }), "fmp", 21_600),
    ]);
    const byDate = new Map<string, Partial<MarketFinancialStatement>>();
    const merge = (rows: unknown, fields: Record<string, keyof MarketFinancialStatement>) => {
      if (!Array.isArray(rows)) return;
      for (const value of rows) {
        const row = record(value);
        const date = asDate(row.date);
        if (!date) continue;
        const current = byDate.get(date) ?? { date, source: "Financial Modeling Prep" };
        for (const [key, target] of Object.entries(fields)) (current as JsonRecord)[target] = finite(row[key]);
        current.fiscalYear = text(row.calendarYear);
        current.period = text(row.period);
        byDate.set(date, current);
      }
    };
    merge(income, { revenue: "revenue", grossProfit: "grossProfit", operatingIncome: "operatingIncome", netIncome: "netIncome" });
    merge(balance, { totalAssets: "totalAssets", totalLiabilities: "totalLiabilities" });
    merge(cash, { operatingCashFlow: "operatingCashFlow", capitalExpenditure: "capitalExpenditure" });
    return [...byDate.values()].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")) as MarketFinancialStatement[];
  }

  async news(symbol: string): Promise<MarketNewsItem[]> {
    const clean = symbolValue(symbol);
    const output: MarketNewsItem[] = [];
    if (this.config.finnhubApiKey) {
      try {
        const from = rangeStart("5D").toISOString().slice(0, 10);
        const to = new Date().toISOString().slice(0, 10);
        const raw = await requestJson(endpoint("https://finnhub.io/api/v1/company-news", {
          symbol: clean, from, to, token: this.config.finnhubApiKey,
        }), "finnhub", 600);
        if (Array.isArray(raw)) for (const value of raw.slice(0, 10)) {
          const item = record(value);
          const url = text(item.url);
          const headline = text(item.headline);
          if (!url || !headline || !url.startsWith("https://")) continue;
          output.push({
            headline, summary: text(item.summary), source: text(item.source) ?? "Finnhub",
            url, publishedAt: timestamp(item.datetime), relatedSymbol: clean,
          });
        }
      } catch {
        // Use the independent FMP news endpoint when Finnhub is unavailable.
      }
    }
    if (!output.length && this.config.fmpApiKey) {
      try {
        const raw = await requestJson(endpoint("https://financialmodelingprep.com/stable/news/stock-latest", {
          symbols: clean, limit: "10", apikey: this.config.fmpApiKey,
        }), "fmp", 600);
        if (Array.isArray(raw)) for (const value of raw) {
          const item = record(value);
          const url = text(item.url);
          const headline = text(item.title);
          if (!url || !headline || !url.startsWith("https://")) continue;
          output.push({
            headline, summary: text(item.text), source: text(item.site) ?? "Financial Modeling Prep",
            url, publishedAt: text(item.publishedDate), relatedSymbol: clean,
          });
        }
      } catch {
        // The command can show an empty source list without masking a working quote.
      }
    }
    return output.slice(0, 10);
  }

  private async yahooQuote(symbol: string): Promise<MarketQuote | null> {
    const item = record(await yahooFinance.quote(symbol, {}, { fetchOptions: { signal: AbortSignal.timeout(12_000) } }));
    return quoteBase(symbol, {
      ...item, price: item.regularMarketPrice, change: item.regularMarketChange,
      changePercent: item.regularMarketChangePercent, timestamp: item.regularMarketTime,
    }, "Yahoo Finance2", "delayed");
  }

  private async yahooHistory(symbol: string, range: MarketRange): Promise<MarketCandle[]> {
    const result = await yahooFinance.chart(symbol, {
      period1: rangeStart(range),
      period2: new Date(),
      interval: intervals(range).yahoo,
    }, {
      fetchOptions: { signal: AbortSignal.timeout(15_000) },
    });
    const rows = Array.isArray(result.quotes) ? result.quotes : [];
    return asCandles(rows).slice(-MAX_HISTORY_POINTS);
  }

  private async workerHistory(
    symbol: string,
    provider: "yfinance" | "openbb-cboe",
    range: MarketRange,
  ): Promise<MarketCandle[]> {
    const result = await this.worker.history({ symbol, provider, range });
    return result.bars;
  }

  private async workerQuote(symbol: string, provider: "yfinance" | "openbb-cboe"): Promise<MarketQuote | null> {
    const result = await this.worker.history({ symbol, provider, range: "5D" });
    const last = result.bars.at(-1);
    if (!last) return null;
    const previous = result.bars.at(-2);
    const change = previous ? last.close - previous.close : null;
    return {
      symbol, name: null, exchange: null, currency: result.currency,
      price: last.close, change,
      changePercent: previous && previous.close !== 0 ? change! / previous.close * 100 : null,
      open: last.open, high: last.high, low: last.low,
      previousClose: previous?.close ?? null, volume: last.volume, marketCap: null, pe: null, eps: null,
      source: result.source,
      asOf: new Date(last.time * 1000).toISOString(), freshness: "end-of-day",
    };
  }
}
