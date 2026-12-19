# Performance testing

Lemegeton v3 has two complementary performance suites. They separate deterministic local measurements from the dashboard's high-concurrency HTTP ramp.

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
## Interpreting results

Compare measurements only on comparable runner hardware, Node/Rust versions, build modes and dataset sizes. Warm-up operations are excluded from timings. The suite deliberately records observed numbers instead of inventing a baseline or imposing performance claims on provider/network calls that were not run.

Live Discord, AniList, Steam, IGDB, TMDB, books, music providers, Botasaurus and Firecrawl need their corresponding credentials, permissions and external availability. They are covered by their contract/integration tests; this local benchmark suite does not send uncontrolled requests to those services.
