import test from "node:test";
import assert from "node:assert/strict";
import {
  missingChannelPermissions,
  providerConfigurationChecks,
  jobQueueChecks,
  summarizeServerDiagnostics,
} from "../../helpers/runtime/server-diagnostics.js";

test("channel diagnostics reports missing permissions in stable order", () => {
  assert.deepEqual(missingChannelPermissions({
    viewChannel: false,
    sendMessages: true,
    embedLinks: false,
  }), ["View Channel", "Embed Links"]);
});

test("channel diagnostics checks thread sending and archive upload permissions only when required", () => {
  assert.deepEqual(missingChannelPermissions({
    viewChannel: true,
    sendMessages: false,
    sendMessagesInThreads: false,
    embedLinks: true,
    attachFiles: false,
  }), ["Send Messages in Threads", "Attach Files"]);

  assert.deepEqual(missingChannelPermissions({
    viewChannel: true,
    sendMessages: false,
    sendMessagesInThreads: true,
    embedLinks: true,
    attachFiles: true,
  }), []);
});

test("provider diagnostics distinguishes configured integrations from missing optional setup", () => {
  const checks = providerConfigurationChecks({
    aniListEndpointConfigured: true,
    tmdbCredentialsConfigured: true,
    googleBooksKeyConfigured: false,
    igdbCredentialsConfigured: false,
    steamKeyConfigured: true,
    objectStorageConfigured: false,
  });

  assert.deepEqual(checks.map(item => [item.name, item.configured]), [
    ["AniList", true],
    ["TMDB", true],
    ["Google Books", false],
    ["IGDB", false],
    ["Steam", true],
    ["RocksDB private asset storage", false],
  ]);
});

test("provider diagnostic output never includes supplied credentials", () => {
  const checks = providerConfigurationChecks({
    aniListEndpointConfigured: true,
    tmdbCredentialsConfigured: true,
    googleBooksKeyConfigured: true,
    igdbCredentialsConfigured: true,
    steamKeyConfigured: true,
    objectStorageConfigured: true,
  });
  assert.ok(checks.every(check => !/[A-Za-z0-9_-]{24,}/.test(check.detail)));
});

test("scheduled delivery diagnostics distinguish healthy, due and failed queues", () => {
  assert.deepEqual(jobQueueChecks([
    { name: "Daily Drop", due_count: 0, failed_count: 0, stale_count: 0 },
    { name: "Release digest", due_count: 3, failed_count: 0, stale_count: 0 },
    { name: "Media follow", due_count: 0, failed_count: 1, stale_count: 0 },
    { name: "Automation", due_count: 0, failed_count: 0, stale_count: 2 },
  ]), [
    { name: "Daily Drop", status: "Healthy", detail: "0 due · 0 failed · 0 expired claims." },
    { name: "Release digest", status: "Backlog", detail: "3 due · 0 failed · 0 expired claims." },
    { name: "Media follow", status: "Needs attention", detail: "0 due · 1 failed · 0 expired claims." },
    { name: "Automation", status: "Needs attention", detail: "0 due · 0 failed · 2 expired claims." },
  ]);
});

test("scheduled delivery diagnostics mark invalid counters for attention", () => {
  assert.deepEqual(jobQueueChecks([
    { name: "Invalid counters", due_count: Number.POSITIVE_INFINITY, failed_count: Number.NaN, stale_count: -3 },
    { name: "Fractional counters", due_count: 2.9, failed_count: 0, stale_count: 0 },
  ]), [
    { name: "Invalid counters", status: "Needs attention", detail: "0 due · 0 failed · 0 expired claims. Invalid queue counter values were reported." },
    { name: "Fractional counters", status: "Needs attention", detail: "0 due · 0 failed · 0 expired claims. Invalid queue counter values were reported." },
  ]);
});

test("server diagnostic summary counts the supported statuses", () => {
  assert.deepEqual(summarizeServerDiagnostics([
    { status: "Healthy" },
    { status: "Healthy" },
    { status: "Backlog" },
    { status: "Needs attention" },
    { status: "Not configured" },
    { status: "Unknown" },
  ]), {
    healthy: 2,
    backlog: 1,
    needsAttention: 1,
    notConfigured: 1,
  });
});
