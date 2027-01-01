import { createCanvas } from "@napi-rs/canvas";
import { Chart, registerables } from "chart.js";
import {
  CandlestickController,
  CandlestickElement,
  OhlcController,
  OhlcElement,
} from "chartjs-chart-financial";
import "chartjs-adapter-date-fns";
import * as echarts from "echarts";
import { GIFEncoder, applyPalette, quantize } from "gifenc";
import sharp from "sharp";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { chromium } from "playwright";
import type {
  MarketCandle,
  MarketChartRenderer,
  RenderedMarketChart,
} from "@/helpers/integration/market/types.js";

Chart.register(...registerables, CandlestickController, CandlestickElement, OhlcController, OhlcElement);
const require = createRequire(import.meta.url);

const CHART_WIDTH = 1200;
const CHART_HEIGHT = 675;
const GREEN = "#86d9a8";
const RED = "#e87d7d";
const MUTED = "#858585";
const BACKGROUND = "#080808";
const GRID = "#252525";

export interface MarketChartRequest {
  symbol: string;
  range: string;
  candles: readonly MarketCandle[];
  renderer?: MarketChartRenderer;
}

export class MarketChartRendererService {
  async render(request: MarketChartRequest): Promise<RenderedMarketChart[]> {
    if (request.candles.length < 2) throw new Error("At least two historical price points are required to render a chart.");
    const renderer = request.renderer ?? "chartjs";
    let primary: Buffer;
    let fallback: string | undefined;
    let actualRenderer = renderer;
    try {
      if (renderer === "echarts") primary = await this.renderECharts(request.symbol, request.range, request.candles);
      else if (renderer === "uplot" || renderer === "tradingview") {
        primary = await this.renderBrowserChart(request.symbol, request.range, request.candles, renderer);
      } else {
        primary = await this.renderChartJs(request.symbol, request.range, request.candles);
      }
    } catch (error) {
      if (renderer === "uplot" || renderer === "tradingview") {
        primary = await this.renderChartJs(request.symbol, request.range, request.candles);
        actualRenderer = "chartjs";
        fallback = renderer + " browser renderer unavailable; used Chart.js instead.";
      } else {
        throw error;
      }
    }
    const gif = this.renderAnimation(request.symbol, request.range, request.candles);
    return [
      { buffer: primary, contentType: "image/png", filename: request.symbol.toLowerCase() + "-chart.png", renderer: actualRenderer, ...(fallback ? { fallback } : {}) },
      { buffer: gif, contentType: "image/gif", filename: request.symbol.toLowerCase() + "-movement.gif", renderer: "gifenc" },
    ];
  }

  private async renderChartJs(symbol: string, range: string, candles: readonly MarketCandle[]): Promise<Buffer> {
    const canvas = createCanvas(CHART_WIDTH, CHART_HEIGHT);
    const context = canvas.getContext("2d");
    const config = {
      type: "candlestick",
      data: {
        datasets: [{
          label: symbol,
          data: candles.map(candle => ({
            x: new Date(candle.time * 1000),
            o: candle.open,
            h: candle.high,
            l: candle.low,
            c: candle.close,
          })),
          color: { up: GREEN, down: RED, unchanged: MUTED },
          borderColor: { up: GREEN, down: RED, unchanged: MUTED },
          wickColor: { up: GREEN, down: RED, unchanged: MUTED },
        }],
      },
      options: {
        responsive: false,
        animation: false,
        maintainAspectRatio: false,
        backgroundColor: BACKGROUND,
        layout: { padding: { top: 28, right: 34, bottom: 20, left: 18 } },
        plugins: {
          legend: { display: false },
          title: {
            display: true,
            text: symbol + " · " + range,
            align: "start",
            color: "#f5f5f5",
            font: { size: 23, weight: "600" },
            padding: { bottom: 26 },
          },
          tooltip: { enabled: true },
        },
        scales: {
          x: {
            type: "time",
            grid: { color: GRID, drawTicks: false },
            border: { color: GRID },
            ticks: { color: MUTED, maxTicksLimit: 9, maxRotation: 0 },
          },
          y: {
            position: "right",
            grid: { color: GRID, drawTicks: false },
            border: { display: false },
            ticks: { color: MUTED, maxTicksLimit: 8 },
          },
        },
      },
      plugins: [{
        id: "market-background",
        beforeDraw(chart: { ctx: CanvasRenderingContext2D; width: number; height: number }) {
          const ctx = chart.ctx;
          ctx.save();
          ctx.fillStyle = BACKGROUND;
          ctx.fillRect(0, 0, chart.width, chart.height);
          ctx.restore();
        },
      }],
    };
    const chart = new Chart(context as never, config as never);
    try {
      return await sharp(await canvas.encode("png")).png({ compressionLevel: 8 }).toBuffer();
    } finally {
      chart.destroy();
    }
  }

  private async renderBrowserChart(
    symbol: string,
    range: string,
    candles: readonly MarketCandle[],
    renderer: "uplot" | "tradingview",
  ): Promise<Buffer> {
    const browser = await chromium.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--disable-background-networking"],
    });
    try {
      const page = await browser.newPage({ viewport: { width: CHART_WIDTH, height: CHART_HEIGHT }, deviceScaleFactor: 1 });
      await page.setContent('<!doctype html><html><head><style>'
        + 'html,body{margin:0;width:100%;height:100%;background:#080808;color:#f5f5f5;font-family:Arial,sans-serif}'
        + '#chart{position:relative;width:1200px;height:675px;padding:12px;box-sizing:border-box}'
        + '.tradingview-attribution{position:absolute;right:26px;bottom:18px;z-index:3;color:#b8b8b8;font:10px Arial,sans-serif;text-decoration:none}'
        + '</style></head><body><div id="chart"></div></body></html>');
      const payload = candles.map(item => ({
        time: item.time,
        open: item.open,
        high: item.high,
        low: item.low,
        close: item.close,
        volume: item.volume,
      }));
      if (renderer === "uplot") {
        const entry = require.resolve("uplot");
        await page.addScriptTag({ path: join(dirname(entry), "uPlot.iife.min.js") });
        await page.evaluate(({ symbol, range, data }) => {
          const target = document.getElementById("chart");
          if (!target || typeof (window as any).uPlot !== "function") throw new Error("uPlot did not load.");
          const rows = [data.map((item: any) => item.time), data.map((item: any) => item.close)];
          new (window as any).uPlot({
            width: 1160,
            height: 635,
            title: symbol + " · " + range,
            scales: { x: { time: true } },
            series: [
              {},
              { label: "Close", stroke: "#d4d4d4", width: 2, points: { show: false } },
            ],
            axes: [
              { stroke: "#888888", grid: { stroke: "#252525", width: 1 }, ticks: { stroke: "#252525" } },
              { stroke: "#888888", grid: { stroke: "#252525", width: 1 }, ticks: { stroke: "#252525" } },
            ],
            cursor: { drag: { setScale: false } },
            legend: { show: false },
          }, rows, target);
        }, { symbol, range, data: payload });
      } else {
        const entry = require.resolve("lightweight-charts");
        await page.addScriptTag({ path: join(dirname(entry), "lightweight-charts.standalone.production.js") });
        await page.evaluate(({ symbol, range, data }) => {
          const library = (window as any).LightweightCharts;
          const target = document.getElementById("chart");
          if (!target || !library?.createChart || !library?.CandlestickSeries) {
            throw new Error("TradingView Lightweight Charts did not load.");
          }
          const chart = library.createChart(target, {
            width: 1160,
            height: 635,
            layout: { background: { color: "#080808" }, textColor: "#c5c5c5", fontFamily: "Arial, sans-serif" },
            grid: { vertLines: { color: "#202020" }, horzLines: { color: "#202020" } },
            rightPriceScale: { borderColor: "#303030" },
            timeScale: { borderColor: "#303030", timeVisible: true, secondsVisible: false },
            crosshair: { mode: library.CrosshairMode?.Normal ?? 0 },
          });
          const series = chart.addSeries(library.CandlestickSeries, {
            upColor: "#86d9a8",
            downColor: "#e87d7d",
            borderUpColor: "#86d9a8",
            borderDownColor: "#e87d7d",
            wickUpColor: "#86d9a8",
            wickDownColor: "#e87d7d",
          });
          series.setData(data.map((item: any) => ({
            time: new Date(item.time * 1000).toISOString().slice(0, 10),
            open: item.open, high: item.high, low: item.low, close: item.close,
          })));
          chart.timeScale().fitContent();
          const title = document.createElement("div");
          title.textContent = symbol + " · " + range;
          title.style.cssText = "position:absolute;z-index:2;top:24px;left:34px;color:#f4f4f4;font:600 20px Arial";
          target.appendChild(title);
          const attribution = document.createElement("a");
          attribution.className = "tradingview-attribution";
          attribution.href = "https://www.tradingview.com/";
          attribution.target = "_blank";
          attribution.rel = "noopener noreferrer";
          attribution.textContent = "TradingView Lightweight Charts™ · TradingView";
          target.appendChild(attribution);
        }, { symbol, range, data: payload });
      }
      return Buffer.from(await page.locator("#chart").screenshot({ type: "png" }));
    } finally {
      await browser.close();
    }
  }

  private async renderECharts(symbol: string, range: string, candles: readonly MarketCandle[]): Promise<Buffer> {
    const chart = echarts.init(null, undefined, {
      renderer: "svg",
      ssr: true,
      width: CHART_WIDTH,
      height: CHART_HEIGHT,
    });
    try {
      chart.setOption({
        animation: false,
        backgroundColor: BACKGROUND,
        textStyle: { color: "#d0d0d0", fontFamily: "Arial, sans-serif" },
        title: {
          text: symbol + " · " + range,
          left: 24,
          top: 20,
          textStyle: { color: "#f5f5f5", fontSize: 23, fontWeight: 600 },
        },
        grid: { left: 55, right: 75, top: 78, bottom: 52 },
        tooltip: { trigger: "axis", axisPointer: { type: "cross" } },
        xAxis: {
          type: "category",
          data: candles.map(item => new Date(item.time * 1000).toISOString().slice(0, 10)),
          boundaryGap: true,
          axisLine: { lineStyle: { color: GRID } },
          axisLabel: { color: MUTED, hideOverlap: true, showMaxLabel: true },
          splitLine: { show: false },
        },
        yAxis: {
          scale: true,
          position: "right",
          axisLine: { show: false },
          axisLabel: { color: MUTED },
          splitLine: { lineStyle: { color: GRID } },
        },
        series: [{
          type: "candlestick",
          name: symbol,
          data: candles.map(item => [item.open, item.close, item.low, item.high]),
          itemStyle: {
            color: GREEN,
            color0: RED,
            borderColor: GREEN,
            borderColor0: RED,
          },
        }],
      });
      const svg = chart.renderToSVGString();
      return await sharp(Buffer.from(svg)).png({ compressionLevel: 8 }).toBuffer();
    } finally {
      chart.dispose();
    }
  }

  private renderAnimation(symbol: string, range: string, candles: readonly MarketCandle[]): Buffer {
    const width = 480;
    const height = 270;
    const frameCount = Math.min(8, Math.max(4, candles.length));
    const selected = candles.slice(-Math.max(frameCount * 8, 24));
    const minimum = Math.min(...selected.map(item => item.low));
    const maximum = Math.max(...selected.map(item => item.high));
    const spread = maximum - minimum || 1;
    const frames: Uint8ClampedArray[] = [];

    for (let frame = 0; frame < frameCount; frame += 1) {
      const canvas = createCanvas(width, height);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = BACKGROUND;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#f5f5f5";
      ctx.font = "600 17px Arial";
      ctx.fillText(symbol + " · " + range, 22, 30);
      ctx.fillStyle = MUTED;
      ctx.font = "11px Arial";
      ctx.fillText("Historical price movement · source data", 22, 49);

      const left = 24;
      const right = width - 18;
      const top = 72;
      const bottom = height - 31;
      ctx.strokeStyle = GRID;
      ctx.lineWidth = 1;
      for (let line = 0; line < 4; line += 1) {
        const y = top + (bottom - top) * line / 3;
        ctx.beginPath();
        ctx.moveTo(left, y);
        ctx.lineTo(right, y);
        ctx.stroke();
      }

      const visibleCount = Math.max(2, Math.floor(selected.length * (frame + 1) / frameCount));
      const visible = selected.slice(0, visibleCount);
      const step = (right - left) / Math.max(1, visible.length - 1);
      const yFor = (value: number) => bottom - ((value - minimum) / spread) * (bottom - top);
      const rising = visible.at(-1)!.close >= visible[0]!.close;
      ctx.strokeStyle = rising ? GREEN : RED;
      ctx.lineWidth = 2.4;
      ctx.lineJoin = "round";
      ctx.beginPath();
      visible.forEach((item, index) => {
        const x = left + index * step;
        const y = yFor(item.close);
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      const latest = visible.at(-1)!;
      const markerX = left + (visible.length - 1) * step;
      const markerY = yFor(latest.close);
      ctx.fillStyle = rising ? GREEN : RED;
      ctx.beginPath();
      ctx.arc(markerX, markerY, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#f5f5f5";
      ctx.font = "12px Arial";
      ctx.textAlign = "right";
      ctx.fillText(latest.close.toFixed(2), right, Math.max(top + 12, markerY - 12));
      ctx.textAlign = "left";
      ctx.fillStyle = MUTED;
      ctx.fillText(new Date(latest.time * 1000).toISOString().slice(0, 10), left, height - 12);
      frames.push(new Uint8ClampedArray(ctx.getImageData(0, 0, width, height).data));
    }

    const combined = new Uint8ClampedArray(frames.reduce((sum, item) => sum + item.length, 0));
    frames.forEach((frame, index) => combined.set(frame, index * frame.length));
    const palette = quantize(combined, 192);
    const gif = GIFEncoder();
    frames.forEach((frame, index) => {
      gif.writeFrame(applyPalette(frame, palette), width, height, {
        palette,
        delay: 160,
        ...(index === 0 ? { repeat: 0 } : {}),
      });
    });
    gif.finish();
    return Buffer.from(gif.bytes());
  }
}
