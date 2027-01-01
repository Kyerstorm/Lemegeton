import test from "node:test";
import assert from "node:assert/strict";
import {
  API_PROVIDER_REGISTRY,
  getApiAccessMethod,
  getApiFallbackRoute,
  isApiFallbackEligible,
  resolveApiProviderId,
} from "@/helpers/api/registry.js";
import { executeApiFallback, executeApiFallbackResult, mergeApiRecords } from "@/helpers/api/fallback.js";
import { ProviderCircuitOpenError, ProviderHealthRegistry } from "@/helpers/api/provider-health.js";
import { MEDIA_SOURCES } from "@/helpers/media/media-source-registry.js";

test("the API registry covers every media source without duplicating source status", () => {
  assert.equal(API_PROVIDER_REGISTRY.length, MEDIA_SOURCES.length);
  assert.deepEqual(API_PROVIDER_REGISTRY.map(source => source.id), MEDIA_SOURCES.map(source => source.id));
  assert.equal(getApiFallbackRoute("media.book.search")?.[0], "bookbrainz");
  assert.equal(isApiFallbackEligible("tvmaze"), false);
  assert.equal(isApiFallbackEligible("thetvdb"), false);
  assert.equal(isApiFallbackEligible("thetvdb", true), true);
});

test("endpoint resolution distinguishes shared API hosts and identifies scraper sources", () => {
  assert.equal(
    resolveApiProviderId("https://www.googleapis.com/books/v1/volumes?q=novel"),
    "google-books",
  );
  assert.equal(
    resolveApiProviderId("https://www.googleapis.com/youtube/v3/search?part=snippet"),
    "youtube-data-api",
  );
  assert.equal(resolveApiProviderId("https://novelfire.net/search"), "novelfire");
  assert.equal(resolveApiProviderId("https://unknown.example/api"), null);
});

test("the Result API represents provider success and exhaustion without throwing", async () => {
  const success = await executeApiFallbackResult("media.book.search", [
    { providerId: "bookbrainz", run: async () => ["primary"] },
  ], providers => providers.flatMap(provider => provider.value));

  assert.equal(success.isOk(), true);
  if (success.isOk()) assert.deepEqual(success.value, ["primary"]);
  else assert.fail("Expected the primary provider result.");

  const failure = await executeApiFallbackResult("media.book.search", [
    { providerId: "bookbrainz", run: async () => { throw new Error("HTTP 503 from primary"); } },
  ], providers => providers.flatMap(provider => provider.value));

  assert.equal(failure.isErr(), true);
  if (failure.isErr()) assert.ok(failure.error instanceof Error);
  else assert.fail("Expected provider exhaustion to be represented as Err.");
});

test("fallback keeps the primary result when successful", async () => {
  let fallbackCalls = 0;
  const result = await executeApiFallback("media.book.search", [
    { providerId: "bookbrainz", run: async () => ["primary"] },
    { providerId: "open-library", run: async () => { fallbackCalls += 1; return ["fallback"]; } },
  ], providers => providers.flatMap(provider => provider.value));

  assert.deepEqual(result, ["primary"]);
  assert.equal(fallbackCalls, 0);
});

test("an empty primary result is authoritative and does not activate fallback", async () => {
  let fallbackCalls = 0;
  const result = await executeApiFallback("media.book.search", [
    { providerId: "bookbrainz", run: async () => [] },
    { providerId: "open-library", run: async () => { fallbackCalls += 1; return ["fallback"]; } },
  ], providers => providers.flatMap(provider => provider.value));

  assert.deepEqual(result, []);
  assert.equal(fallbackCalls, 0);
});

test("fallback adapters run concurrently after a transient primary failure", async () => {
  let active = 0;
  let maximumActive = 0;
  const fallback = (providerId: string) => ({
    providerId,
    run: async () => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise(resolve => setTimeout(resolve, 10));
      active -= 1;
      return [providerId];
    },
  });
  const result = await executeApiFallback("media.book.search", [
    { providerId: "bookbrainz", run: async () => { throw new Error("HTTP 503 from primary"); } },
    fallback("open-library"),
    fallback("google-books"),
  ], providers => providers.map(provider => provider.providerId));

  assert.equal(maximumActive, 2);
  assert.deepEqual(result, ["open-library", "google-books"]);
});

test("access denials and rate limits never activate a fallback", async () => {
  for (const status of [401, 403, 404, 410, 429, 451]) {
    let fallbackCalls = 0;
    await assert.rejects(
      executeApiFallback("media.book.search", [
        { providerId: "bookbrainz", run: async () => { throw new Error("HTTP " + status + " from primary"); } },
        { providerId: "open-library", run: async () => { fallbackCalls += 1; return []; } },
      ], providers => providers),
      /HTTP /,
    );
    assert.equal(fallbackCalls, 0, "HTTP " + status + " must not fail over");
  }
});

test("scraper access challenges are not treated as provider failures eligible for failover", async () => {
  let fallbackCalls = 0;
  const blocked = Object.assign(new Error("Scraping stopped after access challenge."), { name: "ScrapeBlockedError" });
  await assert.rejects(
    executeApiFallback("media.book.search", [
      { providerId: "bookbrainz", run: async () => { throw blocked; } },
      { providerId: "open-library", run: async () => { fallbackCalls += 1; return []; } },
    ], providers => providers),
    /access challenge/,
  );
  assert.equal(fallbackCalls, 0);
});

test("field merging requires a stable identity and records field-level sources", () => {
  const merged = mergeApiRecords([
    {
      sourceId: "bookbrainz",
      sourceUrl: "https://bookbrainz.org/work/example",
      id: "shared-work-id",
      title: "Example Work",
      author: null,
      publishedYear: null,
    },
    {
      sourceId: "open-library",
      sourceUrl: "https://openlibrary.org/works/OL123W",
      id: "shared-work-id",
      title: "Different title is not allowed to replace the primary",
      author: "Example Author",
      publishedYear: 2020,
    },
  ], item => item.id);

  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.record.title, "Example Work");
  assert.equal(merged[0]?.record.author, "Example Author");
  assert.equal(merged[0]?.fieldSources.author, "open-library");
  assert.deepEqual(merged[0]?.sources.map(source => source.sourceId), ["bookbrainz", "open-library"]);
  assert.equal(mergeApiRecords([
    { sourceId: "bookbrainz", sourceUrl: "https://bookbrainz.org/work/a", id: "a" },
  ], () => null).length, 0);
});

test("provider circuits open after consecutive transient failures and recover on a probe", async () => {
  let now = 1_000;
  const health = new ProviderHealthRegistry({
    failureThreshold: 2,
    cooldownMs: 1_000,
    now: () => now,
  });

  await assert.rejects(health.run("bookbrainz", async () => { throw new Error("socket timeout"); }), /socket timeout/);
  await assert.rejects(health.run("bookbrainz", async () => { throw new Error("HTTP 503"); }), /HTTP 503/);
  assert.equal(health.snapshot()[0]?.state, "open");
  await assert.rejects(health.run("bookbrainz", async () => "not called"), ProviderCircuitOpenError);

  now += 1_000;
  assert.equal(await health.run("bookbrainz", async () => "recovered"), "recovered");
  assert.equal(health.snapshot()[0]?.state, "closed");
  assert.equal(health.snapshot()[0]?.consecutiveFailures, 0);
});

test("access denials and rate limits do not increment the provider circuit", async () => {
  const health = new ProviderHealthRegistry({ failureThreshold: 1 });
  for (const status of [401, 403, 404, 429, 451]) {
    await assert.rejects(health.run("provider", async () => {
      throw new Error("HTTP " + status);
    }));
  }
  assert.equal(health.snapshot()[0]?.state, "closed");
  assert.equal(health.snapshot()[0]?.consecutiveFailures, 0);
});

test("endpoint resolution rejects non-http(s) schemes and malformed input", () => {
  assert.equal(resolveApiProviderId("ftp://api.igdb.com/games"), null);
  assert.equal(resolveApiProviderId("not a url"), null);
  assert.equal(resolveApiProviderId("https://api.igdb.com/v4/games"), "igdb");
  assert.equal(resolveApiProviderId("https://oauth.reddit.com/r/anime/top"), "reddit");
});

test("a route with no enabled or eligible providers throws a clear configuration error", async () => {
  await assert.rejects(
    executeApiFallback("media.book.search", [
      { providerId: "bookbrainz", enabled: false, run: async () => ["ignored"] },
    ], providers => providers),
    /No permitted providers are configured/,
  );
});

test("field merging fills an empty-array field from a later non-empty source", () => {
  const merged = mergeApiRecords([
    { sourceId: "bookbrainz", sourceUrl: "https://bookbrainz.org/work/a", id: "shared", tags: [] as string[] },
    { sourceId: "open-library", sourceUrl: "https://openlibrary.org/works/OL1W", id: "shared", tags: ["fantasy"] },
  ], item => item.id);

  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0]?.record.tags, ["fantasy"]);
  assert.equal(merged[0]?.fieldSources.tags, "open-library");
});

test("the access method is the highest-priority method, and defaults to manual when unknown", () => {
  assert.equal(getApiAccessMethod("definitely-not-a-registered-provider"), "manual");
  const known = API_PROVIDER_REGISTRY.find(provider => provider.methods.length > 0);
  assert.ok(known, "expected at least one provider with a derived access method");
  if (known) assert.equal(getApiAccessMethod(known.id), known.methods[0]);
});
