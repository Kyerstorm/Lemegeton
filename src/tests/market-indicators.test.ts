import test from "node:test";
import assert from "node:assert/strict";
import { summarizeIndicators } from "@/helpers/integration/market/indicators.js";
import type { MarketCandle } from "@/helpers/integration/market/types.js";

function candles(count: number): MarketCandle[] {
  return Array.from({ length: count }, (_, index) => {
    const close = 100 + index;
    return {
      time: 1_700_000_000 + index * 86_400,
      open: close - 0.5,
      high: close + 1,
      low: close - 1,
      close,
      volume: 1_000 + index,
    };
  });
}

test("calculates moving averages, momentum and normalized period return", () => {
  const history = candles(60);
  const result = summarizeIndicators(history, history.map(item => item.close));

  assert.equal(result.sma20, 149.5);
  assert.equal(result.sma50, 134.5);
  assert.equal(result.streamingSma20, 149.5);
  assert.equal(result.rsi14, 100);
  assert.equal(result.returnPercent, 59);
  assert.ok(result.ema20 !== null && result.ema20 > result.ema50!);
  assert.ok(result.annualizedVolatility !== null && Number.isFinite(result.annualizedVolatility));
  assert.ok(result.correlationToBenchmark !== null);
});

test("leaves indicators unavailable when the history is shorter than their warm-up", () => {
  const result = summarizeIndicators(candles(10));
  assert.equal(result.sma20, null);
  assert.equal(result.sma50, null);
  assert.equal(result.rsi14, null);
  assert.equal(result.macd, null);
  assert.equal(result.streamingSma20, null);
});
