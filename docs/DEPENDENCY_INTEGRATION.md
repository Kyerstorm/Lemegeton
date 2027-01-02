# Dependency integration and cross-service contracts

This guide records the dependencies that are used by the Lemegeton 3.0 implementation. A package is not considered integrated merely because it appears in a manifest: the owning module, trust boundary, operational configuration and tests are identified below.

## Runtime architecture

The Discord runtime remains Node.js 22+ and TypeScript. The optional dashboard is a static-exported Next.js application served by the Rust **Actix Web** backend. Actix owns Discord OAuth, encrypted sessions, CSRF/origin checks, guild authorization, rate limiting, the security audit ledger and private bridge access. The backend reuses the shared Hyper 1 + Rustls client for Discord and bot-bridge requests.

The dashboard server and middleware stack are Actix Web. Do not introduce a competing framework or middleware stack; use Actix-native middleware for request tracing and preserve the existing security middleware. The isolated Firecrawl worker remains its own local service and does not replace the dashboard framework.

## Rust transport and concurrency

The Actix backend's outbound client uses:

| Dependency | Responsibility |
|:--|:--|
| `bytes` | Bounded response buffering |
| `http` | Request, response, header and method types |
| `http-body` | The response-body trait used by the generic bounded collector |
| `http-body-util` | Full request bodies and frame extensions |
| `hyper` | HTTP/1 and HTTP/2 outbound transport |
| `hyper-util` | Tokio executor and legacy client connector |
| `hyper-rustls` | HTTPS connector |
| `rustls` | TLS provider and certificate verification |
| `url` | URL parsing, validation and form serialization before outbound connections |
| `percent-encoding` | Percent-encoding a query value before constructing a backend URL |
| `percent-encoding` | Safe query value encoding |
| `futures-util` | Actix request extractor futures |
| `tokio-util` | A shared cancellation token for in-flight HTTP operations during graceful shutdown |
| `arc-swap` | Lock-free publication of read-heavy status snapshots |

The bounded collector rejects a response before buffering it when the declared size is too large and also counts actual received body frames. The cancellation token is shared by cloned clients; shutdown cancels outstanding requests instead of leaving them detached. Status snapshots are immutable shared values published through `ArcSwapOption`, avoiding an async mutex on read-heavy status requests.

DashMap is not added: the cache already has Moka as its concurrent in-process tier, with Redis and redb behind the existing native cache boundary. A second concurrent map would duplicate that role. The standard library's `OnceLock` is used by the native addon, so an additional `once_cell` dependency is unnecessary.

## Rust / TypeScript contracts and validation

Rust-owned public dashboard DTOs use `ts-rs`. Generated TypeScript declarations are written to `web/frontend/src/Types/generated/` and imported by `web/frontend/src/Types/dashboard.ts`. OAuth sessions, access tokens, refresh tokens and CSRF secrets are deliberately excluded from generated browser types.

At runtime, Zod validates untrusted TypeScript/Node inputs and selected frontend payloads. Garde validates selected Rust request DTOs after deserialization. These checks are not authorization: Actix and the bot must still verify the authenticated actor, guild membership, permissions and record ownership.

The generated declaration check runs after Rust tests. If the Rust DTO definition changes without regenerating the checked-in TypeScript declaration, CI fails.

## Dashboard data and forms

- React Hook Form and `@hookform/resolvers` are used for the multi-field Archive settings form. Its Zod schema handles shape and format validation; the existing guild-aware validation remains in place for server-specific rules.
- TanStack Query is used for the public status resource because it polls, revalidates on focus and supports explicit refresh. It is not a blanket replacement for Server Component data fetching or the existing API transport.
- nuqs synchronizes Knowledge Atlas category and source filters with the URL. No credentials, permission claims, guild-private configuration or session data are placed in query parameters.
- Existing design-system, dirty-state, confirmation and inline error components remain authoritative. Sonner is intentionally not installed.

## Market command dependencies

`/market` is a read-only standalone command. Its adapters use the shared provider HTTP transport and cache; the Discord command does not own provider request logic.

| Dependency | Market responsibility |
|:--|:--|
| `yahoo-finance2` | Yahoo Finance quote and history adapter, with the shared provider fetch wrapper |
| `trading-signals` | Streaming SMA calculation |
| `technicalindicators` | EMA, RSI, MACD, Bollinger Bands, ATR and ADX |
| `decimal.js` | Decimal-safe price-derived arithmetic |
| `simple-statistics` | Regression, volatility and correlation |
| `mathjs` | Log-return and square-root calculations |
| `chart.js` + `chartjs-chart-financial` | Canvas candlestick and OHLC output |
| `@napi-rs/canvas` | Native Node canvas backend for Chart.js and GIF frames |
| `echarts` | Server-side SVG candlesticks and normalized comparison charts |
| `uplot` | Browser-rendered compact time-series charts |
| `lightweight-charts` | TradingView Lightweight Charts candlesticks |
| Isolated CDP browser worker | Moli/Obscura rendering for uPlot and Lightweight Charts; Chart.js fallback remains available |
| `sharp` | SVG/PNG conversion, image composition and optimization |
| `gifenc` | Bounded animated price-history GIF encoding |
| `chartjs-adapter-date-fns` + `date-fns` | Chart.js time-axis date adapter |

Market provider adapters live in `helpers/integration/market/providers/`. The SEC, FRED, ECB and World Bank adapters use the same provider HTTP boundary as the price providers. yfinance and OpenBB CBOE are not loaded into the Discord process: `helpers/integration/market/python-bridge.ts` speaks to the isolated `workers/market_data.py` service, which is configured through the existing `workers/config.py`. OpenBB v5 exposes provider-specific namespaces; the worker uses `obb.cboe.equity.historical` from `openbb-cboe`.

The Python market worker is an additional service in Docker Compose. Its history endpoint is private, requires a shared 32-byte token, bounds request and response sizes, limits concurrent work, and validates symbols, provider names and periods. Docker does not publish its port to the host. The Node bridge validates the worker response before using it.

See [Market command](MARKET_COMMAND.md) for provider order, environment variables, source freshness and operational behaviour.

## Distributed tracing

Tracing is opt-in. The application continues normally when no collector endpoint is configured or a telemetry exporter cannot initialize.

| Runtime | Configuration | Export |
|:--|:--|:--|
| Node.js bot | `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` (full OTLP/HTTP traces URL) or `OTEL_EXPORTER_OTLP_ENDPOINT` (base URL) | OTLP/HTTP |
| Actix dashboard | `LEMEGETON_DASHBOARD_OTEL_GRPC_ENDPOINT` | OTLP/gRPC |
| Static dashboard browser | `NEXT_PUBLIC_OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` (full OTLP/HTTP traces URL) | OTLP/HTTP |

The browser collector must be an intentionally public, CORS-restricted telemetry ingress. Do not expose a collector's administrative API or put credentials in the browser bundle. Do not use a public browser endpoint for private telemetry without appropriate quotas and data handling.

Manual spans cover Discord interactions, dashboard bridge requests, provider HTTP, browser API requests and local worker calls. TypeScript wrappers create explicit `napi.*` spans around libSQL, RocksDB and cache addon calls, so the native boundary is visible without adding a tracing dependency or serializing trace context through N-API payload arguments. W3C `traceparent` is forwarded through the Actix-to-bot bridge and to the isolated worker endpoints. No automatic request-body or header capture is enabled. Span attributes are bounded and omit authorization headers, cookies, tokens, request bodies, raw URLs, guild identifiers and private user data.

Rust exports through the OTLP gRPC/Tonic transport. If exporter initialization fails, the backend logs a sanitized diagnostic and continues with normal tracing output. This is a telemetry-only transport; the application continues to use its existing Hyper/Rustls client for Discord and bot-bridge HTTP calls. Trace export can be disabled by leaving the Rust OTLP endpoint unset.

OpenTelemetry provides telemetry generation and export, not storage or a dashboard. Operators must configure an OTLP-compatible collector or backend. The application does not silently start a local collector or claim that traces are stored when no exporter is configured.

## Test and accessibility dependencies

- `fast-check` exercises runtime validation invariants with generated inputs.
- `@testing-library/user-event` tests real user interactions in component tests.
- `@axe-core/playwright` runs automated WCAG 2.1 A/AA and WCAG 2.0 A/AA checks in the existing browser suite. Automated scans complement manual keyboard and screen-reader review.
- Existing Vitest, Testing Library and Playwright projects remain in place.

## Source quality and security tooling

The root development toolchain pins three focused checks:

| Tool | Purpose | Command |
|:--|:--|:--|
| Biome 2.6.12 | Format, lint and organise imports in the shared dashboard hooks and the two audit scripts. | `npm run quality:biome` |
| Madge 8.0.0 | Build separate TypeScript dependency graphs for the bot and dashboard and fail on circular imports. | `npm run audit:dependencies` |
| Recheck 4.6.2 | Analyse statically extractable JavaScript regular expressions in production TypeScript/JavaScript sources for ReDoS risks. | `npm run audit:regex` |

The Recheck pass covers regex literals and `RegExp` calls with static string patterns. Dynamic patterns assembled from runtime values cannot be proven safe by static extraction; they still require input bounds and review at the point where they are constructed. A Recheck `unknown` result is reported as inconclusive rather than described as safe. Confirmed vulnerable patterns fail the CI gate.

These tools are development-only. They do not enter the bot or dashboard runtime bundles.

## Deliberate non-additions

- **Sonner:** intentionally excluded at the user's request; existing inline, page-level and dialog feedback stays in place.
- **Tower / tower-http:** incompatible as a middleware layer for the Actix dashboard. Use Actix middleware rather than introducing an a competing HTTP framework/Tower stack.
- **DashMap:** omitted because Moka already provides the concurrent L1 cache.
- **once_cell:** omitted because the implementation uses standard-library `OnceLock`.
- **TanStack Virtual:** not introduced without a confirmed large-list rendering bottleneck.
- **Secrecy:** not introduced because a safe targeted wrapper migration has not been demonstrated; existing zeroization and encrypted persistence remain.
- **@vercel/otel:** not used for a server instrumentation entry point because the Next.js app is statically exported and served by Actix. The browser SDK is registered by the client provider instead.

## Verification

Run the repository checks relevant to the changed layer:

~~~bash
npm run typecheck
npm test
npm run typecheck --prefix web/frontend
npm run test:unit --prefix web/frontend
npm run build --prefix web/frontend
npm run test:e2e --prefix web/frontend
cargo fmt --all --manifest-path Cargo.toml -- --check
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo test --workspace --all-targets --all-features
cargo build --workspace --release
~~~

The test suites use isolated local storage where required. Live Discord credentials, a configured OTLP collector, browser-collector CORS, provider credentials and production deployment behavior require environment-specific acceptance.
