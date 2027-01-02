# Market command

`/market` is a read-only, guild-configurable Discord feature command for global exchange status, stock prices, company information, historical charts and economic data. Each guild can enable or disable it from Dashboard → Commands; the market data itself remains global. It is not a personal portfolio system.

## Command interface

Calling `/market` without options opens the global exchange overview.

| Option | Use |
|:--|:--|
| `action` | Overview, quote, chart, fundamentals, financials, news, filings, economy, compare or symbol list |
| `symbol` | Stock or index ticker (for example `AAPL` or `NESN.SW`) |
| `compare_with` | Up to three additional symbols for a two-to-four-symbol comparison |
| `symbols` | Up to ten comma-separated symbols for a quote list |
| `range` | `1D`, `5D`, `1M`, `3M`, `6M`, `YTD`, `1Y`, `5Y` or `MAX` |
| `source` | Automatic fallback, Finnhub, Twelve Data, FMP, Yahoo Finance2, yfinance or OpenBB |
| `chart_renderer` | Chart.js, ECharts, uPlot or TradingView Lightweight Charts |

Examples:

```text
/market
/market action:quote symbol:AAPL
/market action:chart symbol:MSFT range:1Y chart_renderer:tradingview
/market action:compare symbol:AAPL compare_with:MSFT,GOOGL,NVDA range:1Y
/market action:financials symbol:MSFT
/market action:filings symbol:MSFT
/market action:economy
```

The default overview groups exchanges into **open** and **closed** sections with green/red status markers, local exchange time, trading-session information and available index snapshots. Region and status selectors preserve each other's filters. Exchange browsing is paginated. An exchange source that only provides US status is labelled as partial coverage; it is not presented as a complete global list.

## Provider map

| Data | Provider and endpoint family | Notes |
|:--|:--|:--|
| Global exchange status | Twelve Data `/market_state` and `/exchanges` | Primary global session feed and exchange metadata |
| Global exchange status fallback | Financial Modeling Prep `/stable/all-exchange-market-hours` | One-request global fallback |
| Exchange status fallback | Finnhub `/stock/market-status` | US-market status only; marked partial |
| Quotes and candles | Finnhub, Twelve Data and FMP | Used in the configured provider order; response freshness remains source-defined |
| Quotes, history and index snapshots | Yahoo Finance2 | Unofficial Yahoo Finance wrapper, used as a fallback and for index snapshots |
| Historical fallback | yfinance and OpenBB CBOE | Isolated Python worker; historical data is labelled end-of-day |
| Company profile and ratios | FMP, with Finnhub profile fallback | Missing provider fields remain blank |
| Company news | Finnhub, then FMP | Headline, publication time and source link |
| SEC statements and filings | SEC EDGAR company facts and submissions | Requires `SEC_CONTACT_EMAIL` for EDGAR requests |
| Economic series | FRED, ECB Data API and World Bank | FRED requires `FRED_API_KEY`; ECB and World Bank public endpoints do not require a key |

Provider access, response volume and data rights depend on the configured provider accounts and their current terms. The yfinance project describes the upstream Yahoo Finance API as intended for personal use; using the package in a public Discord bot does not itself grant a redistribution licence. Confirm separate provider permission before enabling external display. A free API key or an unofficial wrapper is not itself a redistribution licence. Do not remove provider attribution or freshness labels.

## Data quality and caching

Every quote carries its provider, currency, timestamp when supplied, and a freshness classification:

- `real-time`, `delayed`, or `end-of-day` only when the adapter has evidence for that classification.
- `unknown` when the provider does not supply enough information to make the distinction.

Exchange state is cached briefly; historical candles, company metadata, filings and economic series use longer cache lifetimes through the shared provider cache. Cache keys omit known credential parameters. The market index snapshot is shared by the command instance and refreshed once per minute.

Comparisons use percentage change from each symbol's first available candle. They do not compare raw share prices, calculate a winning company, or predict future returns. Technical indicators are descriptive calculations, not trade signals. The command does not place orders, connect brokerages or store personal portfolios.

## Charts and graphics

- Chart.js plus `chartjs-chart-financial` renders candlesticks and OHLC.
- `@napi-rs/canvas` provides the fast Node canvas surface.
- Apache ECharts renders server-side SVG charts and comparison plots.
- uPlot and TradingView Lightweight Charts are rendered through the existing Playwright Chromium runtime. The TradingView output includes visible in-image attribution and a source link in the Discord embed. If Chromium is unavailable, the renderer falls back to Chart.js and the response identifies the fallback.
- Sharp converts, optimizes and composes PNG assets.
- gifenc produces the animated historical-price GIF from bounded chart frames.

Chart requests attach both a static PNG and an animated GIF. Animation is generated only for a chart request, not for the main overview.

## Indicators

The analytics layer uses `technicalindicators` and `trading-signals` for SMA, EMA, RSI, MACD, Bollinger Bands, ATR and ADX. `decimal.js` is used for price-derived arithmetic; `simple-statistics` supplies regression, volatility and correlation calculations; `mathjs` supplies logarithmic and square-root operations.

## Python market-data worker

The worker is separate from the Discord process:

- `workers/market_data.py` exposes a small authenticated HTTP interface for historical candles.
- `workers/config.py` remains the shared worker configuration module and retains the existing Botasaurus settings.
- `workers/requirements-market.txt` installs yfinance, OpenBB Core, and the OpenBB CBOE and Nasdaq provider packages.
- `workers/market-data.Dockerfile` builds the isolated runtime.
- `helpers/integration/market/python-bridge.ts` starts a loopback worker in local mode or calls the private Docker/HTTPS endpoint in remote mode.

The worker accepts only bounded symbol, provider and period values; requests are authenticated with a 32-byte minimum token; responses are size- and schema-checked by the TypeScript bridge. It is not exposed as a public host port in Docker Compose.

## Configuration

All credentials are optional in a local setup. Add the keys for the providers you intend to use to `.env`:

| Variable | Required for |
|:--|:--|
| `FINNHUB_API_KEY` | Finnhub quotes, profile, news and US market status |
| `TWELVE_DATA_API_KEY` | Global exchange status, quotes and historical candles |
| `FMP_API_KEY` | Global exchange-hours fallback, quotes, fundamentals, statements and news |
| `FRED_API_KEY` | FRED economic series |
| `SEC_CONTACT_EMAIL` | SEC EDGAR submissions and company facts |
| `MARKET_DATA_WORKER_MODE` | `auto` (default), `remote` or `disabled` |
| `MARKET_DATA_WORKER_URL` | Private worker URL in remote mode |
| `MARKET_DATA_WORKER_TOKEN` | 32+ byte secret shared with the worker |
| `MARKET_DATA_WORKER_TIMEOUT_MS` | Worker request timeout; defaults to 20 seconds |

Docker Compose configures the main bot to use the internal `market-data-worker:8766` service and requires `MARKET_DATA_WORKER_TOKEN` in `.env`. For a local non-Docker setup, leave the URL empty and `auto` starts `workers/market_data.py` on loopback when a worker-backed history request is needed.

## Verification

Run the root checks after installing the dependencies:

```bash
npm run typecheck
npm test
```

The tests cover command registration, worker/provider configuration validation and market-indicator calculations. Live API credentials, exchange coverage, current market state and provider rate limits still require deployment-time acceptance.
