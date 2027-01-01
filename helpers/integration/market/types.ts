export const MARKET_RANGES = ["1D", "5D", "1M", "3M", "6M", "YTD", "1Y", "5Y", "MAX"] as const;
export type MarketRange = typeof MARKET_RANGES[number];
export type MarketPriceSource = "auto" | "finnhub" | "twelve-data" | "fmp" | "yahoo" | "yfinance" | "openbb";
export type MarketChartRenderer = "chartjs" | "echarts" | "uplot" | "tradingview";
export type MarketRegion = "all" | "north-america" | "europe" | "asia-pacific" | "latin-america" | "africa-middle-east";
export type MarketOpenFilter = "all" | "open" | "closed";
export type QuoteFreshness = "real-time" | "delayed" | "end-of-day" | "unknown";

export interface MarketQuote {
  symbol: string;
  name: string | null;
  exchange: string | null;
  currency: string | null;
  price: number;
  change: number | null;
  changePercent: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  previousClose: number | null;
  volume: number | null;
  marketCap: number | null;
  pe: number | null;
  eps: number | null;
  source: string;
  asOf: string | null;
  freshness: QuoteFreshness;
}

export interface MarketCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketExchange {
  name: string;
  code: string;
  country: string;
  timezone: string | null;
  region: MarketRegion;
  isOpen: boolean;
  session: string | null;
  openTime: string | null;
  closeTime: string | null;
  timeAfterOpen: string | null;
  timeToOpen: string | null;
  timeToClose: string | null;
  holiday: string | null;
  source: "Twelve Data" | "Finnhub" | "Financial Modeling Prep";
}

export interface MarketOverview {
  exchanges: MarketExchange[];
  source: string;
  retrievedAt: string;
  partial: boolean;
}

export interface MarketProfile {
  symbol: string;
  name: string | null;
  exchange: string | null;
  industry: string | null;
  sector: string | null;
  country: string | null;
  currency: string | null;
  website: string | null;
  marketCap: number | null;
  sharesOutstanding: number | null;
  source: string;
}

export interface MarketFundamentals {
  pe: number | null;
  forwardPe: number | null;
  priceToBook: number | null;
  priceToSales: number | null;
  eps: number | null;
  dividendYield: number | null;
  beta: number | null;
  bookValue: number | null;
  revenuePerShare: number | null;
  source: string;
  asOf: string | null;
}

export interface MarketFinancialStatement {
  date: string;
  fiscalYear: string | null;
  period: string | null;
  revenue: number | null;
  grossProfit: number | null;
  operatingIncome: number | null;
  netIncome: number | null;
  totalAssets: number | null;
  totalLiabilities: number | null;
  operatingCashFlow: number | null;
  capitalExpenditure: number | null;
  source: string;
}

export interface MarketNewsItem {
  headline: string;
  summary: string | null;
  source: string;
  url: string;
  publishedAt: string | null;
  relatedSymbol: string | null;
}

export interface MarketFiling {
  form: string;
  filingDate: string;
  reportDate: string | null;
  accessionNumber: string;
  url: string;
}

export interface EconomicObservation {
  date: string;
  value: number;
}

export interface EconomicSeries {
  id: string;
  name: string;
  unit: string | null;
  source: string;
  observations: EconomicObservation[];
}

export interface MarketIndexQuote {
  symbol: string;
  label: string;
  quote: MarketQuote | null;
  error?: string;
}

export interface MarketIndicatorSummary {
  sma20: number | null;
  sma50: number | null;
  ema20: number | null;
  ema50: number | null;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  bollingerUpper: number | null;
  bollingerMiddle: number | null;
  bollingerLower: number | null;
  atr14: number | null;
  adx14: number | null;
  trendSlope: number | null;
  annualizedVolatility: number | null;
  returnPercent: number | null;
  correlationToBenchmark: number | null;
  streamingSma20: number | null;
}

export interface RenderedMarketChart {
  buffer: Buffer;
  contentType: "image/png" | "image/gif";
  filename: string;
  renderer: MarketChartRenderer | "gifenc";
  fallback?: string;
}
