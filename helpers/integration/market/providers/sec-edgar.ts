import { fetchProviderResponse, providerCacheOptions } from "@/helpers/integration/provider-http.js";
import type { BotConfig } from "@/helpers/runtime/config.js";
import type { MarketFiling, MarketFinancialStatement } from "@/helpers/integration/market/types.js";

type Row = Record<string, unknown>;
function record(value: unknown): Row {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Row : {};
}
function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
function finite(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}
const tickerMap = new Map<string, { cik: string; title: string }>();
let tickerMapExpiry = 0;
async function getJson(url: URL, cache: string, ttl: number, headers: HeadersInit): Promise<unknown> {
  const response = await fetchProviderResponse(fetch, url, {
    headers: { accept: "application/json", ...Object.fromEntries(new Headers(headers).entries()) },
    signal: AbortSignal.timeout(15_000),
  }, { cache: providerCacheOptions("market-sec-edgar", url, ttl), maxResponseBytes: 16 * 1024 * 1024, maxAttempts: 2 });
  if (!response.ok) throw new Error("SEC EDGAR returned HTTP " + response.status + ".");
  return response.json();
}
export class SecEdgarProvider {
  private readonly contactEmail: string | null;
  private readonly headers: HeadersInit;
  constructor(config: BotConfig) {
    this.contactEmail = config.secContactEmail ?? null;
    this.headers = this.contactEmail
      ? { "User-Agent": "Lemegeton/3.0 (" + this.contactEmail + ")" }
      : { "User-Agent": "Lemegeton/3.0" };
  }
  private requireContactEmail(): void {
    if (!this.contactEmail) {
      throw new Error("Set SEC_CONTACT_EMAIL to a monitored contact address before using SEC EDGAR.");
    }
  }
  async filings(symbol: string): Promise<MarketFiling[]> {
    this.requireContactEmail();
    const cik = await this.cikFor(symbol);
    const raw = record(await getJson(new URL("https://data.sec.gov/submissions/CIK" + cik + ".json"), "submissions", 21_600, this.headers));
    const recent = record(record(raw.filings).recent);
    const forms = Array.isArray(recent.form) ? recent.form : [];
    const dates = Array.isArray(recent.filingDate) ? recent.filingDate : [];
    const reportDates = Array.isArray(recent.reportDate) ? recent.reportDate : [];
    const accessions = Array.isArray(recent.accessionNumber) ? recent.accessionNumber : [];
    const documents = Array.isArray(recent.primaryDocument) ? recent.primaryDocument : [];
    return forms.flatMap((form, index) => {
      const formText = asText(form);
      const filingDate = asText(dates[index]);
      const accessionNumber = asText(accessions[index]);
      const primary = asText(documents[index]);
      if (!formText || !filingDate || !accessionNumber || !primary || !["10-K", "10-Q", "8-K", "20-F", "6-K"].includes(formText)) return [];
      const accessionPath = accessionNumber.replaceAll("-", "");
      const numericCik = String(Number(cik));
      return [{
        form: formText, filingDate, reportDate: asText(reportDates[index]), accessionNumber,
        url: "https://www.sec.gov/Archives/edgar/data/" + numericCik + "/" + accessionPath + "/" + encodeURIComponent(primary),
      }];
    }).slice(0, 12);
  }
  async financials(symbol: string): Promise<MarketFinancialStatement[]> {
    this.requireContactEmail();
    const cik = await this.cikFor(symbol);
    const facts = record(await getJson(new URL("https://data.sec.gov/api/xbrl/companyfacts/CIK" + cik + ".json"), "companyfacts", 86_400, this.headers));
    const usGaap = record(record(facts.facts).us-gaap);
    const tags: Record<string, string[]> = {
      revenue: ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet"],
      grossProfit: ["GrossProfit"],
      operatingIncome: ["OperatingIncomeLoss"],
      netIncome: ["NetIncomeLoss"],
      totalAssets: ["Assets"],
      totalLiabilities: ["Liabilities"],
      operatingCashFlow: ["NetCashProvidedByUsedInOperatingActivities"],
      capitalExpenditure: ["PaymentsToAcquirePropertyPlantAndEquipment"],
    };
    const byDate = new Map<string, Partial<MarketFinancialStatement>>();
    for (const [field, candidates] of Object.entries(tags)) {
      for (const tag of candidates) {
        const units = record(record(usGaap[tag]).units);
        const values = Array.isArray(units.USD) ? units.USD : [];
        for (const itemValue of values) {
          const item = record(itemValue);
          const date = asText(item.end);
          const value = finite(item.val);
          if (!date || value === null || !["10-K", "10-Q"].includes(String(item.form))) continue;
          const row = byDate.get(date) ?? { date, source: "SEC EDGAR", fiscalYear: asText(item.fy), period: asText(item.fp) };
          if ((row as Row)[field] === undefined) (row as Row)[field] = value;
          byDate.set(date, row);
        }
        if (values.length) break;
      }
    }
    return [...byDate.values()].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")).slice(0, 12) as MarketFinancialStatement[];
  }
  private async cikFor(symbol: string): Promise<string> {
    const clean = symbol.trim().toUpperCase();
    if (!/^[A-Z0-9.^=_-]{1,24}$/.test(clean)) throw new Error("Enter a valid ticker symbol.");
    if (Date.now() > tickerMapExpiry || !tickerMap.size) {
      const raw = await getJson(new URL("https://www.sec.gov/files/company_tickers.json"), "company-tickers", 86_400, this.headers);
      tickerMap.clear();
      for (const item of Object.values(record(raw))) {
        const row = record(item);
        const ticker = asText(row.ticker)?.toUpperCase();
        const cik = finite(row.cik_str);
        const title = asText(row.title) ?? clean;
        if (ticker && cik !== null) tickerMap.set(ticker, { cik: String(Math.floor(cik)).padStart(10, "0"), title });
      }
      tickerMapExpiry = Date.now() + 86_400_000;
    }
    const match = tickerMap.get(clean);
    if (!match) throw new Error("SEC EDGAR does not list a matching ticker for " + clean + ".");
    return match.cik;
  }
}
