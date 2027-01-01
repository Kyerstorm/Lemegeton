# Performance testing

Lemegeton 3.0 has two complementary performance suites. They separate deterministic local measurements from the dashboard's high-concurrency HTTP ramp.

## Local subsystem benchmarks

Run after the native addons and TypeScript output have been built:

```sh
npm run performance:bench
```

The suite measures real implementations, using disposable temporary stores:

- Runtime: owner/guild-scoped interaction-session lookup.
- Media processing: category-labelled clue normalization.
- libSQL: parameterized upserts, point reads and transactional read/write.
- Cache: Rust-backed Moka/L1 read-through with optional Redis RESP3 and redb L3 when configured.
- RocksDB: authenticated PQC-encrypted object writes and reads at 4 KiB, 64 KiB and 1 MiB.

It records at least **596,000 benchmark requests** per full run, including a stable interaction-session lookup fixture, media clue normalization, parameterized libSQL writes and reads, transactions, tiered cache writes/reads, and authenticated RocksDB object I/O. It reports per-suite throughput, attempted/successful/failed requests, p50/p95/p99 latency, CPU user/system time, RSS/heap deltas, process resource counters, event-loop delay, and cache-tier hit/error/eviction counters. The session map is created outside the timed loop so the lookup measurement does not include fixture construction. Each run records its Node version, OS, CPU model, logical CPU count, and host memory for comparable baselines.

The script validates returned values and fails the run when an operation fails or the request minimum is not reached. It writes JSON to `PERFORMANCE_REPORT_PATH` when supplied, otherwise to a temporary file. No production database or object store is touched.

L1 is updated first; optional Redis L2 and redb L3 replica writes then run concurrently, and each tier reports its own failure counter without changing the authoritative L1 result.

CI starts an isolated Redis 7.4 service and sets `REDIS_TEST_URL`; the benchmark closes and reopens the cache to verify an actual Redis L2 hit, then reopens without Redis to verify an actual redb L3 hit. For local runs, set `REDIS_TEST_URL` to an isolated Redis instance; without it, Redis L2 is not measured.

## Provider response caching

Provider response caching is shared through `helpers/integration/provider-http.ts` and the Moka / optional Redis / optional redb cache adapter. It is intentionally conservative: only GET requests are eligible; only HTTP 200 responses without `Set-Cookie` or `Vary` and without `private`, `no-store` or `no-cache` are stored. The cache respects `s-maxage`, `max-age`, `Age` and `Expires`, removes credential query parameters before hashing request keys, and stores at most 512 KiB per response. Cache failures never replace the source request result. Authorization decisions, guild permissions and private guild settings are not cached.

| Provider | Configured TTL |
|---|---:|
| AniList GraphQL | 600 seconds for search; 900 seconds default for other cached query calls |
| Steam profile and store endpoints | 300 seconds; vanity-name resolution 900 seconds |
| Google Books | 1,800–3,600 seconds |
| Open Library | 600 seconds |
| Crossref | 3,600 seconds |
| TMDB | 600 seconds |
| Kitsu | 300 seconds |
| MangaDex | 300 seconds |
| Royal Road | 300 seconds |
| MediaWiki | 900 seconds, with a source-response cache predicate |
| Wikidata | 3,600 seconds |

Provider TTLs are upper bounds: shorter upstream cache directives reduce the effective lifetime. AniList has its own query-response cache and in-flight request coalescing; the other listed GET integrations use the shared provider HTTP cache. The IGDB GraphQL POST path is not described as an HTTP GET cache.

## Dashboard 50-level load and recovery test

Start an isolated dashboard instance, then run:

```sh
DASHBOARD_STRESS_BASE_URL=http://127.0.0.1:18080 \
DASHBOARD_STRESS_REPORT_PATH=/tmp/lemegeton-dashboard-stress.json \
node scripts/performance/dashboard-stress.mjs
```

The progressive profile has 50 levels. Each level's full-scale workload increases by 2,160,000 HTTP operations, so Level 50 targets **108,000,000 operations at 600 concurrent workers**; the complete full-scale ramp represents **2,754,000,000 operations**. One HTTP request is counted as one operation. The test stops increasing load after the first failed level and performs ten readiness probes to verify recovery.

To keep the normal CI run bounded while still executing at least 596,000 real HTTP requests, the checked-in CI profile uses `DASHBOARD_STRESS_SCALE=0.00021641249092229484`; it retains all 50 concurrency levels and records both the full-scale operation target and the scaled request count. Local runs use the same bounded default. Set `DASHBOARD_STRESS_SCALE=1` to schedule the full 108-million-operation Level 50 workload. A full-scale run is intentionally resource intensive and may stop early when a level exceeds its time or latency budget.

Each level has a 30-second budget. The overall run has a 28-minute budget. A level passes only when every scheduled request completes, no request fails, p95 is at most 3 seconds, p99 is at most 5 seconds and the level remains within budget. The endpoints are readiness and the login page; this is a dashboard HTTP test, not a Discord-provider or authenticated guild-workload test.

The JSON report records the requested full-scale operations, scaled scheduled requests, actual attempted/successful/failed requests, latency percentiles and recovery probes. CI uploads the report as an Actions artifact. An early stop is a failed stress run, not a successful partial result.
## First-party browser Web Vitals

The dashboard and global admin page can collect TTFB, FCP, LCP and CLS only after a visitor explicitly enables **Share anonymous performance measurements** in Cookie settings. The choice is stored with the existing server-side cookie preference and is off by default. Collection is disabled on public pages and starts only after the authenticated dashboard or MFA-verified admin shell mounts.

The browser sends only the metric name/value pairs and one coarse `dashboard` or `admin` route group to the same-origin `/api/performance/vitals` endpoint. The endpoint requires the current authenticated session, origin/CSRF checks, the explicit consent record and a supported metric/value range. It never accepts a page URL, search query, Discord user/guild identifier, referrer or visitor-supplied route label.

The service stores a daily histogram keyed by UTC day, route group, metric and numeric bucket. Duration metrics are rounded to 50 ms; CLS is rounded to 0.001. No individual sample or per-visitor event is retained. The diagnostics surfaces return an approximate p75 and sample count for the last 30 days. Expired daily aggregates are purged by the dashboard maintenance task and during writes; only the most recent 90 daily buckets remain. Withdrawing consent stops future collection; existing non-attributable aggregates remain only until their scheduled expiry.

This is first-party, opt-in measurement, not advertising or third-party analytics. Infrastructure access logs are separate from the histogram store and must follow the deployment's own logging/retention policy.

## Interpreting results

Compare measurements only on comparable runner hardware, Node/Rust versions, build modes and dataset sizes. Warm-up operations are excluded from timings. The suite deliberately records observed numbers instead of inventing a baseline or imposing performance claims on provider/network calls that were not run.

Live Discord, AniList, Steam, IGDB, TMDB, books, music providers, Botasaurus and Firecrawl need their corresponding credentials, permissions and external availability. They are covered by their contract/integration tests; this local benchmark suite does not send uncontrolled requests to those services.
