import { constants as fsConstants } from "node:fs";
import { open } from "node:fs/promises";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";

const baseUrl = process.env.DASHBOARD_STRESS_BASE_URL || "http://127.0.0.1:18080";
const reportPath = process.env.DASHBOARD_STRESS_REPORT_PATH ? resolve(process.env.DASHBOARD_STRESS_REPORT_PATH) : null;
const LEVELS = 50;
const LEVEL_50_OPERATIONS = 108_000_000;
const OPERATIONS_PER_LEVEL_INCREMENT = LEVEL_50_OPERATIONS / LEVELS;
const CONCURRENCY_PER_LEVEL = 12;
const STRESS_SCALE = Number(process.env.DASHBOARD_STRESS_SCALE ?? "0.00021641249092229484");
const MINIMUM_BENCHMARK_REQUESTS = Number(process.env.DASHBOARD_STRESS_MIN_REQUESTS ?? "596000");
const LEVEL_BUDGET_MS = 30_000;
const TOTAL_BUDGET_MS = 28 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;
const routes = [{ path: "/health/ready", requireBody: false }, { path: "/login", requireBody: true }];
const percentile = (values, ratio) => values[Math.max(0, Math.ceil(values.length * ratio) - 1)] ?? Infinity;
const profile = Array.from({ length: LEVELS }, (_, index) => {
  const targetOperations = (index + 1) * OPERATIONS_PER_LEVEL_INCREMENT;
  return {
    level: index + 1,
    target_operations: targetOperations,
    requests: Math.max(1, Math.ceil(targetOperations * STRESS_SCALE)),
    concurrency: (index + 1) * CONCURRENCY_PER_LEVEL,
  };
});
const targetOperations = profile.reduce((sum, level) => sum + level.target_operations, 0);
const scheduledRequests = profile.reduce((sum, level) => sum + level.requests, 0);
const startedAt = new Date().toISOString();
const runStarted = performance.now();
const results = [];
const findings = [];
let reportCreated = false;
let completedLevels = 0;
let attemptedRequests = 0;
let successfulRequests = 0;
let totalFailures = 0;

async function persistReport(status) {
  if (!reportPath) return;
  const report = JSON.stringify({
    schema_version: 1,
    status,
    base_url: baseUrl,
    started_at: startedAt,
    updated_at: new Date().toISOString(),
    profile: {
      levels: LEVELS,
      operations_per_level_increment: OPERATIONS_PER_LEVEL_INCREMENT,
      level_50_operations: profile.at(-1).target_operations,
      level_50_requests_at_full_scale: profile.at(-1).target_operations,
      level_50_scheduled_requests: profile.at(-1).requests,
      concurrency_per_level_increment: CONCURRENCY_PER_LEVEL,
      level_50_concurrency: profile.at(-1).concurrency,
      scale: STRESS_SCALE,
      total_target_operations: targetOperations,
      total_scheduled_requests: scheduledRequests,
      minimum_benchmark_requests: MINIMUM_BENCHMARK_REQUESTS,
      level_budget_ms: LEVEL_BUDGET_MS,
      total_budget_ms: TOTAL_BUDGET_MS,
    },
    totals: {
      completed_levels: completedLevels,
      target_operations: targetOperations,
      scheduled_requests: scheduledRequests,
      attempted_requests: attemptedRequests,
      successful_requests: successfulRequests,
      failed_requests: totalFailures,
    },
    levels: results,
    findings,
  }, null, 2) + "\n";
  const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_NOFOLLOW
    | (reportCreated ? fsConstants.O_TRUNC : fsConstants.O_EXCL);
  const file = await open(reportPath, flags, 0o600);
  try {
    await file.writeFile(report, "utf8");
    reportCreated = true;
  } finally {
    await file.close();
  }
}

try {
  if (!Number.isFinite(STRESS_SCALE) || STRESS_SCALE <= 0 || STRESS_SCALE > 1) {
    throw new Error("DASHBOARD_STRESS_SCALE must be greater than 0 and no greater than 1.");
  }
  if (!Number.isSafeInteger(MINIMUM_BENCHMARK_REQUESTS) || MINIMUM_BENCHMARK_REQUESTS < 1
    || scheduledRequests < MINIMUM_BENCHMARK_REQUESTS) {
    throw new Error("The stress profile must schedule at least " + MINIMUM_BENCHMARK_REQUESTS + " benchmark requests.");
  }

  const parsedBase = new URL(baseUrl);
  if (!["http:", "https:"].includes(parsedBase.protocol) || parsedBase.username || parsedBase.password) {
    throw new Error("DASHBOARD_STRESS_BASE_URL must be an HTTP(S) URL without embedded credentials.");
  }
  const warmup = await fetch(new URL("/health/ready", parsedBase), {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    redirect: "manual",
  });
  if (warmup.status !== 200) throw new Error("Dashboard warm-up returned an unexpected response.");
  await warmup.arrayBuffer();

  process.stdout.write("Dashboard stress profile: 50 levels; full-scale Level 50 = " +
    profile.at(-1).target_operations.toLocaleString() + " operations / " +
    profile.at(-1).concurrency + " concurrent; scheduled requests = " +
    scheduledRequests.toLocaleString() + " at scale " + STRESS_SCALE + ".\n");

  for (const level of profile) {
    if (performance.now() - runStarted >= TOTAL_BUDGET_MS) {
      findings.push("Global 28-minute stress-test budget exhausted before the next level.");
      break;
    }
    let next = 0;
    let completed = 0;
    let failures = 0;
    const failureSamples = [];
    const latencies = [];
    const levelStarted = performance.now();
    const levelDeadline = Math.min(levelStarted + LEVEL_BUDGET_MS, runStarted + TOTAL_BUDGET_MS);

    await Promise.all(Array.from({ length: level.concurrency }, async () => {
      while (true) {
        if (performance.now() >= levelDeadline) return;
        const index = next++;
        if (index >= level.requests) return;
        const route = routes[index % routes.length];
        const requestStarted = performance.now();
        try {
          const response = await fetch(new URL(route.path, parsedBase), {
            redirect: "manual",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          });
          const body = await response.arrayBuffer();
          if (response.status !== 200 || (route.requireBody && body.byteLength === 0)) {
            failures += 1;
            if (failureSamples.length < 20) failureSamples.push(route.path + ": unexpected HTTP response");
          }
        } catch (error) {
          failures += 1;
          if (failureSamples.length < 20) failureSamples.push(route.path + ": request failed");
        } finally {
          latencies.push(performance.now() - requestStarted);
          completed += 1;
        }
      }
    }));

    const elapsed = performance.now() - levelStarted;
    const sorted = latencies.sort((a, b) => a - b);
    const p50 = percentile(sorted, 0.50);
    const p95 = percentile(sorted, 0.95);
    const p99 = percentile(sorted, 0.99);
    const requestsPerSecond = elapsed > 0 ? completed / (elapsed / 1000) : 0;
    const complete = completed === level.requests;
    const withinTime = elapsed <= LEVEL_BUDGET_MS && performance.now() - runStarted <= TOTAL_BUDGET_MS;
    const passed = complete && withinTime && failures === 0 && p95 <= 3000 && p99 <= 5000;
    results.push({
      level: level.level,
      target_operations: level.target_operations,
      scheduled_requests: level.requests,
      completed_requests: completed,
      concurrency: level.concurrency,
      elapsed_ms: Number(elapsed.toFixed(2)),
      requests_per_second: Number(requestsPerSecond.toFixed(2)),
      p50_ms: Number(p50.toFixed(2)), p95_ms: Number(p95.toFixed(2)), p99_ms: Number(p99.toFixed(2)),
      errors: failures, passed, failure_samples: failureSamples,
    });
    attemptedRequests += completed;
    successfulRequests += completed - failures;
    totalFailures += failures;
    process.stdout.write("Level " + level.level + "/50: " + completed + "/" + level.requests +
      "; target operations=" + level.target_operations + "; concurrency=" + level.concurrency + "; " + requestsPerSecond.toFixed(0) + " req/s; p50=" +
      p50.toFixed(1) + "ms; p95=" + p95.toFixed(1) + "ms; p99=" + p99.toFixed(1) +
      "ms; errors=" + failures + "; " + (passed ? "PASS" : "FAIL") + "\n");
    await persistReport(passed ? "running" : "failed");

    if (!passed) {
      findings.push("Level " + level.level + "/50 failed completeness, timing, error-rate, p95, or p99 limits.");
      for (const sample of failureSamples) findings.push("Level " + level.level + ": " + sample);
      process.stderr.write("Load ramp stopped at Level " + level.level + "/50; higher levels were not attempted.\n");
      break;
    }
    completedLevels += 1;
    if (level.level < LEVELS) await new Promise(resolve => setTimeout(resolve, 500));
  }

  let recoveryPassed = 0;
  for (let index = 0; index < 10; index += 1) {
    try {
      const response = await fetch(new URL("/health/ready", parsedBase), {
        signal: AbortSignal.timeout(5000), redirect: "manual",
      });
      if (response.status === 200) recoveryPassed += 1;
      else findings.push("Recovery readiness probe returned an unexpected response.");
      await response.arrayBuffer();
    } catch (error) {
      findings.push("Recovery readiness probe failed.");
    }
  }
  if (completedLevels !== LEVELS) findings.push("Only " + completedLevels + " of " + LEVELS + " stress levels completed.");
  if (recoveryPassed !== 10) findings.push("Dashboard failed post-load readiness recovery.");
  if (findings.length) {
    await persistReport("failed");
    process.stderr.write("Stress validation failed: " + findings.length + " finding(s); recovery=" +
      recoveryPassed + "/10; attempted=" + attemptedRequests + "/" + scheduledRequests + ".\n");
    process.exitCode = 1;
  } else {
    await persistReport("passed");
    process.stdout.write("All 50 levels passed; " + successfulRequests.toLocaleString() +
      " scheduled requests completed; full-scale Level 50 target=" +
      LEVEL_50_OPERATIONS.toLocaleString() + " operations; post-load recovery " + recoveryPassed + "/10.\n");
  }
} catch (error) {
  findings.push(error instanceof Error ? error.message : String(error));
  await persistReport("failed").catch(() => undefined);
  process.stderr.write((error instanceof Error ? error.stack : String(error)) + "\n");
  process.exitCode = 1;
}
