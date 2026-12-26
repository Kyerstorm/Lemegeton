import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { arch, cpus, availableParallelism, platform, release, tmpdir, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const temporary = await mkdtemp(join(tmpdir(), "lemegeton-performance-"));
const previousPqc = {
  keys: process.env.DATABASE_PQC_KEM_KEYS,
  active: process.env.DATABASE_PQC_ACTIVE_KEY_ID,
};
const delay = monitorEventLoopDelay({ resolution: 10 });
const results = [];
const startedAt = new Date().toISOString();

async function load(path) {
  return import(pathToFileURL(join(root, path)).href);
}
function percentile(values, ratio) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))] ?? 0;
}
const benchmarkTotals = { attemptedRequests: 0, successfulRequests: 0, failedRequests: 0 };
const runCpuStarted = process.cpuUsage();

async function measure(name, iterations, operation, requestsPerIteration = 1) {
  for (let index = 0; index < Math.min(10, iterations); index += 1) await operation(index, true);
  const samples = [];
  const failureSamples = [];
  const memoryBefore = process.memoryUsage();
  const cpuStarted = process.cpuUsage();
  let failures = 0;
  const started = performance.now();
  for (let index = 0; index < iterations; index += 1) {
    const operationStarted = performance.now();
    try {
      await operation(index, false);
    } catch (error) {
      failures += 1;
      if (failureSamples.length < 5) failureSamples.push(error instanceof Error ? error.message : String(error));
    } finally {
      samples.push(performance.now() - operationStarted);
    }
  }
  const elapsedMs = performance.now() - started;
  const cpu = process.cpuUsage(cpuStarted);
  const memoryAfter = process.memoryUsage();
  const attemptedRequests = iterations * requestsPerIteration;
  const successfulRequests = (iterations - failures) * requestsPerIteration;
  benchmarkTotals.attemptedRequests += attemptedRequests;
  benchmarkTotals.successfulRequests += successfulRequests;
  benchmarkTotals.failedRequests += failures * requestsPerIteration;
  const result = {
    name,
    iterations,
    attempted_requests: attemptedRequests,
    successful_requests: successfulRequests,
    failed_requests: failures * requestsPerIteration,
    elapsed_ms: Number(elapsedMs.toFixed(2)),
    operations_per_second: Number(((iterations - failures) / (elapsedMs / 1000)).toFixed(2)),
    requests_per_second: Number((successfulRequests / (elapsedMs / 1000)).toFixed(2)),
    p50_ms: Number(percentile(samples, 0.50).toFixed(3)),
    p95_ms: Number(percentile(samples, 0.95).toFixed(3)),
    p99_ms: Number(percentile(samples, 0.99).toFixed(3)),
    cpu_user_ms: Number((cpu.user / 1000).toFixed(2)),
    cpu_system_ms: Number((cpu.system / 1000).toFixed(2)),
    rss_before_bytes: memoryBefore.rss,
    rss_after_bytes: memoryAfter.rss,
    rss_delta_bytes: memoryAfter.rss - memoryBefore.rss,
    heap_before_bytes: memoryBefore.heapUsed,
    heap_after_bytes: memoryAfter.heapUsed,
    heap_delta_bytes: memoryAfter.heapUsed - memoryBefore.heapUsed,
    failure_samples: failureSamples,
  };
  results.push(result);
  process.stdout.write(name + ": " + result.requests_per_second + " requests/s; p50=" + result.p50_ms +
    "ms; p95=" + result.p95_ms + "ms; p99=" + result.p99_ms + "ms; failures=" + result.failed_requests + "\n");
  return result;
}

let database;
let cache;
let rocks;
let databaseReady = false;
let cacheReady = false;
let rocksReady = false;
try {
  delay.enable();
  const runtime = await load("dist/helpers/commands/interaction-sessions.js");
  const games = await load("dist/helpers/community/games.js");
  database = await load("dist/src/utility/database/libsql/database.js");
  cache = await load("dist/src/utility/database/Redis/cache.js");
  rocks = await load("dist/src/utility/database/rocksdb/rocksdb.js");
  const pqc = await load("dist/helpers/security/pqc.js");

  const session = { ownerId: "111111111111111111", guildId: "222222222222222222", createdAt: 1_000 };
  const sessions = new Map([["token", session]]);
  await measure("runtime/session-map-hit", 200_000, () => {
    if (runtime.getUserGuildSession(sessions, "token", session.ownerId, session.guildId, 1_001) !== session) {
      throw new Error("Interaction session lookup changed its result.");
    }
  });
  await measure("media/clue-normalization", 200_000, () => {
    const clues = games.normalizeMediaClues([
      "title: An original title", "creator: An author", "release: 2020s", "franchise: Shared universe",
    ]);
    if (clues.length !== 4) throw new Error("Media clue normalization returned an unexpected count.");
  });

  await database.initDatabase({ path: join(temporary, "bot.db"), primaryGuildId: null });
  databaseReady = true;
  await database.query("CREATE TABLE IF NOT EXISTS performance_probe (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)");
  await measure("libsql/parameterized-upsert", 10_000, index => database.query(
    "INSERT INTO performance_probe (id,payload) VALUES ($1,$2) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
    [index, "lemegeton-performance-" + index],
  ));
  await measure("libsql/point-read", 20_000, async index => {
    const row = await database.queryOne("SELECT payload FROM performance_probe WHERE id = $1", [index % 10_000]);
    if (typeof row?.payload !== "string") throw new Error("libSQL point read returned no payload.");
  });
  await measure("libsql/transaction-read-write", 1_000, index => database.transaction(async client => {
    await client.query(
      "INSERT INTO performance_probe (id,payload) VALUES ($1,$2) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
      [10_000 + index, "transaction-" + index],
    );
    const selected = await client.query("SELECT id FROM performance_probe WHERE id = $1", [10_000 + index]);
    if (selected.rows.length !== 1) throw new Error("libSQL transaction did not read its inserted row.");
  }), 2);

  await cache.openCache({
    redisUrl: process.env.REDIS_TEST_URL || null,
    l3Path: join(temporary, "cache.redb"),
    l1MaxBytes: 8 * 1024 * 1024,
    l3MaxEntries: 10_000,
    l3MaxBytes: 32 * 1024 * 1024,
    maxEntryBytes: 64 * 1024,
    defaultTtlSeconds: 300,
    redisConnectTimeoutMs: 200,
  });
  cacheReady = true;
  await cache.cacheSet("performance", "warm", { value: "warm" }, 300);
  if ((await cache.cacheGet("performance", "warm"))?.value !== "warm") throw new Error("Cache warm-up returned no value.");
  await measure("cache/moka-write-through-read-after-write", 100_000, async index => {
    const key = "entry-" + (index % 250);
    await cache.cacheSet("performance", key, { index, value: "x".repeat(128) }, 300);
    const value = await cache.cacheGet("performance", key);
    if (value?.index !== index) throw new Error("Cache read-after-write returned a stale value.");
  }, 2);
  const cacheStats = { moka_and_tiered: await cache.cacheStats() };
  if (process.env.REDIS_TEST_URL) {
    await cache.closeCache();
    cacheReady = false;
    await cache.openCache({
      redisUrl: process.env.REDIS_TEST_URL,
      l3Path: join(temporary, "cache.redb"),
      l1MaxBytes: 8 * 1024 * 1024,
      l3MaxEntries: 10_000,
      l3MaxBytes: 32 * 1024 * 1024,
      maxEntryBytes: 64 * 1024,
      defaultTtlSeconds: 300,
      redisConnectTimeoutMs: 200,
    });
    cacheReady = true;
    const redisValue = await cache.cacheGet("performance", "warm");
    if (redisValue?.value !== "warm") throw new Error("Redis L2 cold-start lookup failed.");
    cacheStats.redis_l2 = await cache.cacheStats();
    if (process.env.REQUIRE_REDIS_PERFORMANCE === "1" && (cacheStats.redis_l2?.l2_hits ?? 0) < 1) {
      throw new Error("Redis was required but the cold-start lookup did not record an L2 hit.");
    }
  } else if (process.env.REQUIRE_REDIS_PERFORMANCE === "1") {
    throw new Error("Redis performance was required but REDIS_TEST_URL is not configured.");
  }

  await cache.closeCache();
  cacheReady = false;
  await cache.openCache({
    redisUrl: null,
    l3Path: join(temporary, "cache.redb"),
    l1MaxBytes: 8 * 1024 * 1024,
    l3MaxEntries: 10_000,
    l3MaxBytes: 32 * 1024 * 1024,
    maxEntryBytes: 64 * 1024,
    defaultTtlSeconds: 300,
  });
  cacheReady = true;
  const diskValue = await cache.cacheGet("performance", "warm");
  if (diskValue?.value !== "warm") throw new Error("redb L3 cold-start lookup failed.");
  cacheStats.redb_l3 = await cache.cacheStats();
  if ((cacheStats.redb_l3?.l3_hits ?? 0) < 1) {
    throw new Error("The cold-start lookup did not record a redb L3 hit.");
  }

  const keyPair = pqc.generatePqcKemKeyPair();
  process.env.DATABASE_PQC_KEM_KEYS = "performance:" + keyPair.privateKey + ":" + keyPair.publicKey;
  process.env.DATABASE_PQC_ACTIVE_KEY_ID = "performance";
  await rocks.openRocksDb(join(temporary, "objects"));
  rocksReady = true;

  const rocksSizes = [
    { label: "4KiB", bytes: 4 * 1024, iterations: 20 },
    { label: "64KiB", bytes: 64 * 1024, iterations: 12 },
    { label: "1MiB", bytes: 1024 * 1024, iterations: 4 },
  ];
  const rocksProfiles = [];
  for (const profile of rocksSizes) {
    const payload = Buffer.alloc(profile.bytes, 0x5a);
    const keys = [];
    await measure("rocksdb/" + profile.label + "/encrypted-write", profile.iterations, async (index, warmup) => {
      const key = "performance/" + profile.label + "/" + (warmup ? "warm" : index);
      await rocks.putRocksObject(key, payload, { contentType: "application/octet-stream", benchmark: true });
      if (!warmup) keys[index] = key;
    });
    await measure("rocksdb/" + profile.label + "/authenticated-read", profile.iterations, async index => {
      const stored = await rocks.getRocksObject(keys[index]);
      if (!stored || stored.length !== payload.length || stored[0] !== 0x5a) throw new Error("RocksDB integrity validation failed.");
    });
    rocksProfiles.push({ label: profile.label, bytes: profile.bytes, iterations: profile.iterations });
    for (const key of keys) await rocks.deleteRocksObject(key);
  }

  const finalCpu = process.cpuUsage(runCpuStarted);
  const memory = process.memoryUsage();
  const resourceUsage = process.resourceUsage();
  const report = {
    schema_version: 2,
    branch: "lemegeton-v3",
    commit: process.env.GITHUB_SHA || null,
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    environment: {
      node: process.version,
      platform,
      release: release(),
      arch,
      cpu_model: cpus()[0]?.model ?? "unknown",
      logical_cpu_count: availableParallelism(),
      total_memory_bytes: totalmem(),
      redis_configured: Boolean(process.env.REDIS_TEST_URL),
    },
    totals: {
      benchmark_requests: benchmarkTotals.attemptedRequests,
      successful_requests: benchmarkTotals.successfulRequests,
      failed_requests: benchmarkTotals.failedRequests,
      cpu_user_ms: Number((finalCpu.user / 1000).toFixed(2)),
      cpu_system_ms: Number((finalCpu.system / 1000).toFixed(2)),
    },
    memory: {
      rss_bytes: memory.rss,
      heap_used_bytes: memory.heapUsed,
      external_bytes: memory.external,
      array_buffers_bytes: memory.arrayBuffers,
      peak_rss_kb: resourceUsage.maxRSS,
    },
    resource_usage: {
      minor_page_faults: resourceUsage.minorPageFault,
      major_page_faults: resourceUsage.majorPageFault,
      voluntary_context_switches: resourceUsage.voluntaryContextSwitches,
      involuntary_context_switches: resourceUsage.involuntaryContextSwitches,
    },
    event_loop_delay_ms: {
      mean: Number((delay.mean / 1e6).toFixed(3)),
      p95: Number((delay.percentile(95) / 1e6).toFixed(3)),
      max: Number((delay.max / 1e6).toFixed(3)),
    },
    cache_stats: cacheStats,
    rocksdb_profiles: rocksProfiles,
    results,
  };
  const reportPath = process.env.PERFORMANCE_REPORT_PATH
    ? resolve(process.env.PERFORMANCE_REPORT_PATH)
    : join(tmpdir(), "lemegeton-performance-" + randomUUID() + ".json");
  await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
  process.stdout.write("Benchmark requests: " + benchmarkTotals.attemptedRequests.toLocaleString() +
    " attempted; " + benchmarkTotals.failedRequests + " failed.\n");
  if (benchmarkTotals.attemptedRequests < 596_000) {
    process.stderr.write("The benchmark suite did not reach its 596,000-request minimum.\n");
    process.exitCode = 1;
  }
  if (benchmarkTotals.failedRequests > 0) process.exitCode = 1;
  process.stdout.write("Performance report: " + reportPath + "\n");
} catch (error) {
  process.stderr.write((error instanceof Error ? error.stack : String(error)) + "\n");
  process.exitCode = 1;
} finally {
  delay.disable();
  if (rocksReady) rocks.closeRocksDb();
  if (cacheReady) await cache.closeCache().catch(error => {
    process.stderr.write("Cache shutdown warning: " + String(error) + "\n");
    process.exitCode = 1;
  });
  if (databaseReady) await database.closeDatabase().catch(error => {
    process.stderr.write("Database shutdown warning: " + String(error) + "\n");
    process.exitCode = 1;
  });
  if (previousPqc.keys === undefined) delete process.env.DATABASE_PQC_KEM_KEYS;
  else process.env.DATABASE_PQC_KEM_KEYS = previousPqc.keys;
  if (previousPqc.active === undefined) delete process.env.DATABASE_PQC_ACTIVE_KEY_ID;
  else process.env.DATABASE_PQC_ACTIVE_KEY_ID = previousPqc.active;
  await rm(temporary, { recursive: true, force: true });
}
