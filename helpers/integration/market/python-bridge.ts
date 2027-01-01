import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import type { BotConfig } from "@/helpers/runtime/config.js";
import type { MarketCandle, MarketRange } from "@/helpers/integration/market/types.js";

export interface MarketHistoryRequest {
  symbol: string;
  provider: "yfinance" | "openbb-cboe";
  range: MarketRange;
}
export interface MarketHistoryResult {
  bars: MarketCandle[];
  currency: string | null;
  source: string;
}
export interface MarketDataBridge {
  history(request: MarketHistoryRequest): Promise<MarketHistoryResult>;
}
interface WorkerConnection {
  baseUrl: string;
  token: string;
}
const workerResultSchema = z.object({
  bars: z.array(z.object({
    time: z.number().int().positive(),
    open: z.number().finite(),
    high: z.number().finite(),
    low: z.number().finite(),
    close: z.number().finite(),
    volume: z.number().finite().nonnegative(),
  })).max(5000),
  currency: z.string().nullable().optional(),
  source: z.string().min(1).max(80),
});
const workerRequestSchema = z.object({
  symbol: z.string().trim().toUpperCase().regex(/^[A-Z0-9.^=_-]{1,24}$/),
  provider: z.enum(["yfinance", "openbb-cboe"]),
  range: z.enum(["1D", "5D", "1M", "3M", "6M", "YTD", "1Y", "5Y", "MAX"]),
});

export class MarketDataWorkerBridge implements MarketDataBridge {
  private localWorker: { process: ChildProcess; connection: WorkerConnection } | undefined;
  private startup: Promise<WorkerConnection> | undefined;

  constructor(private readonly config: BotConfig) {
    activeMarketDataBridges.add(this);
  }

  async history(request: MarketHistoryRequest): Promise<MarketHistoryResult> {
    const input = workerRequestSchema.parse(request);
    const connection = await this.connection();
    const response = await fetch(connection.baseUrl + "/history", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        authorization: "Bearer " + connection.token,
      },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(this.config.marketDataWorkerTimeoutMs),
      redirect: "error",
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { error?: unknown };
      const message = typeof body.error === "string" ? body.error.slice(0, 240) : "Market data worker returned HTTP " + response.status + ".";
      throw new Error(message);
    }
    const result = workerResultSchema.safeParse(await response.json());
    if (!result.success) throw new Error("Market data worker returned an invalid response.");
    return {
      bars: result.data.bars,
      currency: result.data.currency ?? null,
      source: result.data.source,
    };
  }

  async stop(): Promise<void> {
    const worker = this.localWorker;
    this.localWorker = undefined;
    if (!worker || worker.process.exitCode !== null || worker.process.signalCode !== null) return;
    worker.process.kill("SIGTERM");
    await Promise.race([
      new Promise<void>(resolveExit => worker.process.once("exit", () => resolveExit())),
      new Promise<void>(resolveTimeout => setTimeout(resolveTimeout, 1500)),
    ]);
    if (worker.process.exitCode === null && worker.process.signalCode === null) worker.process.kill("SIGKILL");
  }

  private async connection(): Promise<WorkerConnection> {
    if (this.config.marketDataWorkerMode === "disabled") {
      throw new Error("The yfinance and OpenBB worker is disabled.");
    }
    if (this.config.marketDataWorkerUrl) {
      if (!this.config.marketDataWorkerToken) throw new Error("MARKET_DATA_WORKER_TOKEN is required for the remote worker.");
      const baseUrl = this.normalizeWorkerUrl(this.config.marketDataWorkerUrl);
      return { baseUrl, token: this.config.marketDataWorkerToken };
    }
    if (this.config.marketDataWorkerMode === "remote") {
      throw new Error("MARKET_DATA_WORKER_URL is required in remote worker mode.");
    }
    if (this.localWorker?.process.exitCode === null && this.localWorker.process.signalCode === null) {
      return this.localWorker.connection;
    }
    if (this.startup) return this.startup;
    this.startup = this.startLocalWorker().finally(() => { this.startup = undefined; });
    return this.startup;
  }

  private normalizeWorkerUrl(value: string): string {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error("MARKET_DATA_WORKER_URL is invalid.");
    }
    const privateHttp = url.hostname === "localhost" || url.hostname === "127.0.0.1"
      || url.hostname === "::1" || url.hostname === "market-data-worker";
    if (!(url.protocol === "https:" || (url.protocol === "http:" && privateHttp))
      || url.username || url.password || url.search || url.hash
      || (url.pathname !== "/" && url.pathname !== "")) {
      throw new Error("The market data worker must use HTTPS or a known private HTTP endpoint.");
    }
    return url.origin;
  }

  private async startLocalWorker(): Promise<WorkerConnection> {
    const script = resolve("workers/market_data.py");
    if (!existsSync(script)) throw new Error("The optional workers/market_data.py file is not present.");
    const port = await this.reservePort();
    const token = randomBytes(32).toString("hex");
    const connection = { baseUrl: "http://127.0.0.1:" + port, token };
    const python = process.env.MARKET_DATA_PYTHON?.trim() || (process.platform === "win32" ? "python" : "python3");
    const child = spawn(python, [script, "serve"], {
      cwd: process.cwd(),
      windowsHide: true,
      stdio: "ignore",
      env: {
        ...process.env,
        MARKET_DATA_HOST: "127.0.0.1",
        MARKET_DATA_PORT: String(port),
        MARKET_DATA_WORKER_TOKEN: token,
      },
    });
    try {
      const failed = new Promise<never>((_, reject) => child.once("error", reject));
      await Promise.race([this.waitUntilReady(connection, child), failed]);
    } catch (error) {
      child.kill();
      throw new Error("Could not start the market data worker: " + (error instanceof Error ? error.message : "unknown error"));
    }
    this.localWorker = { process: child, connection };
    child.once("exit", () => {
      if (this.localWorker?.process === child) this.localWorker = undefined;
    });
    return connection;
  }

  private async waitUntilReady(connection: WorkerConnection, child: ChildProcess): Promise<void> {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error("The market data worker exited during startup.");
      try {
        const response = await fetch(connection.baseUrl + "/health", { signal: AbortSignal.timeout(800) });
        if (response.ok) return;
      } catch {
        // The worker is still binding its loopback listener.
      }
      await new Promise(resolveDelay => setTimeout(resolveDelay, 250));
    }
    throw new Error("The market data worker did not become ready.");
  }

  private async reservePort(): Promise<number> {
    const server = createServer();
    await new Promise<void>((resolveListen, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolveListen();
      });
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("Could not reserve a local market data worker port.");
    }
    const port = address.port;
    await new Promise<void>(resolveClose => server.close(() => resolveClose()));
    return port;
  }
}


const activeMarketDataBridges = new Set<MarketDataWorkerBridge>();

export async function stopMarketDataWorker(): Promise<void> {
  const bridges = [...activeMarketDataBridges];
  activeMarketDataBridges.clear();
  await Promise.all(bridges.map(bridge => bridge.stop()));
}
