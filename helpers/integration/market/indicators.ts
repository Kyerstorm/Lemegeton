import Decimal from "decimal.js";
import { SMA as StreamingSMA } from "trading-signals";
import { linearRegression, sampleCorrelation, standardDeviation } from "simple-statistics";
import { log, sqrt } from "mathjs";
import {
  ADX, ATR, BollingerBands, EMA, MACD, RSI, SMA,
} from "technicalindicators";
import type { MarketCandle, MarketIndicatorSummary } from "@/helpers/integration/market/types.js";

function last(values: Array<number | undefined>): number | null {
  const value = values.at(-1);
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function safeCorrelation(left: number[], right: number[]): number | null {
  const length = Math.min(left.length, right.length);
  if (length < 3) return null;
  try {
    const value = sampleCorrelation(left.slice(-length), right.slice(-length));
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export function summarizeIndicators(
  candles: readonly MarketCandle[],
  benchmarkCloses: readonly number[] = [],
): MarketIndicatorSummary {
  const closes = candles.map(candle => candle.close).filter(Number.isFinite);
  const highs = candles.map(candle => candle.high).filter(Number.isFinite);
  const lows = candles.map(candle => candle.low).filter(Number.isFinite);
  const minimum = (values: number[], count: number) => values.length >= count ? values.slice(-count) : [];
  const regression = closes.length >= 3
    ? linearRegression(closes.slice(-Math.min(closes.length, 60)).map((value, index) => [index, value] as [number, number])).m
    : null;
  const logReturns: number[] = [];
  for (let index = 1; index < closes.length; index += 1) {
    const previous = closes[index - 1]!;
    const current = closes[index]!;
    if (previous > 0 && current > 0) logReturns.push(log(new Decimal(current).div(previous).toNumber()));
  }
  const volatility = logReturns.length >= 3
    ? sqrt(standardDeviation(logReturns) ** 2 * 252) * 100
    : null;
  const start = closes.at(0);
  const end = closes.at(-1);
  const returnPercent = start && end
    ? new Decimal(end).minus(start).div(start).mul(100).toNumber()
    : null;
  const streaming = new StreamingSMA(20);
  for (const value of closes) streaming.add(value);
  const streamingSma20 = streaming.getResult();
  const macd = MACD.calculate({
    values: closes, fastPeriod: 12, slowPeriod: 26, signalPeriod: 9,
    SimpleMAOscillator: false, SimpleMASignal: false,
  });
  const latestMacd = macd.at(-1);
  const bands = BollingerBands.calculate({ values: closes, period: 20, stdDev: 2 }).at(-1);
  const atr = ATR.calculate({ high: highs, low: lows, close: closes, period: 14 }).at(-1);
  const adx = ADX.calculate({ high: highs, low: lows, close: closes, period: 14 }).at(-1);
  const benchmarkReturns: number[] = [];
  for (let index = 1; index < benchmarkCloses.length; index += 1) {
    const previous = benchmarkCloses[index - 1]!;
    const current = benchmarkCloses[index]!;
    if (previous > 0 && current > 0) benchmarkReturns.push(new Decimal(current).minus(previous).div(previous).toNumber());
  }
  const localReturns = logReturns.map(Math.expm1);
  return {
    sma20: streamingSma20,
    sma50: last(SMA.calculate({ values: closes, period: 50 })),
    ema20: last(EMA.calculate({ values: closes, period: 20 })),
    ema50: last(EMA.calculate({ values: closes, period: 50 })),
    rsi14: last(RSI.calculate({ values: closes, period: 14 })),
    macd: latestMacd?.MACD ?? null,
    macdSignal: latestMacd?.signal ?? null,
    macdHistogram: latestMacd?.histogram ?? null,
    bollingerUpper: bands?.upper ?? null,
    bollingerMiddle: bands?.middle ?? null,
    bollingerLower: bands?.lower ?? null,
    atr14: atr ?? null,
    adx14: adx?.adx ?? null,
    trendSlope: regression,
    annualizedVolatility: volatility !== null && Number.isFinite(volatility) ? volatility : null,
    returnPercent: returnPercent !== null && Number.isFinite(returnPercent) ? returnPercent : null,
    correlationToBenchmark: safeCorrelation(minimum(localReturns, localReturns.length), minimum(benchmarkReturns, benchmarkReturns.length)),
    streamingSma20,
  };
}

export function formatMarketNumber(value: number | null, digits = 2): string {
  return value === null || !Number.isFinite(value) ? "—" : new Intl.NumberFormat("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}
