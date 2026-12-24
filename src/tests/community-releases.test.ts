import test from "node:test";
import assert from "node:assert/strict";
import { upcomingProviderReleases } from "../../helpers/community/community-sessions.js";
import type { AniListClient } from "../../helpers/integration/anime/anilist.js";
import type { TmdbClient } from "../../helpers/integration/metadata/tmdb.js";
import {
  nextReleaseOccurrence,
  normalizeReleaseCategories,
  normalizeReleaseEntityTypes,
  normalizeReleaseEntityIds,
  parseReleaseCadenceInput,
  previousReleaseDigestEventWindow,
} from "../../helpers/community/community-releases.js";

test("daily release digest uses the selected timezone and next local time", () => {
  const next = nextReleaseOccurrence("Europe/Dublin", "18:30", "daily", 1, new Date("2026-11-09T17:00:00.000Z"));
  assert.equal(next.toISOString(), "2026-11-09T18:30:00.000Z");
});

test("weekly release digest advances to the selected local weekday", () => {
  const next = nextReleaseOccurrence("Europe/Dublin", "09:15", "weekly", 4, new Date("2026-11-09T10:00:00.000Z"));
  assert.equal(next.toISOString(), "2026-11-12T09:15:00.000Z");
});

test("release digest schedule rejects invalid timezones, local times and weekdays", () => {
  assert.throws(() => nextReleaseOccurrence("Mars/Olympus", "09:15", "daily", 1), /timezone/i);
  assert.throws(() => nextReleaseOccurrence("Europe/Dublin", "25:00", "daily", 1), /HH:MM/);
  assert.throws(() => nextReleaseOccurrence("Europe/Dublin", "09:15", "weekly", 7), /weekday/i);
});

test("release digest categories are deduplicated and restricted to provider-backed types", () => {
  assert.deepEqual(normalizeReleaseCategories(["anime", "tv", "anime"]), ["anime", "tv"]);
  assert.throws(() => normalizeReleaseCategories([]), /supported categories/i);
  assert.throws(() => normalizeReleaseCategories(["anime", "unknown"]), /supported categories/i);
});

test("release calendar includes date-only movie and TV releases scheduled today", async () => {
  const from = new Date("2026-11-09T18:00:00.000Z");
  const to = new Date("2026-11-11T18:00:00.000Z");
  const anilist = {
    upcomingAirings: async () => [{
      id: 1, title: "Current Anime", episode: 3, airingAt: Math.floor(new Date("2026-11-09T19:00:00.000Z").getTime() / 1000),
      url: "https://anilist.co/anime/1",
    }],
  } as unknown as AniListClient;
  const tmdb = {
    upcomingMovies: async (region: string) => [{
      id: 2, category: "movie", title: "Release Today", overview: null, sourceUrl: "https://www.themoviedb.org/movie/2",
      image: null, releaseDate: "2026-11-09", rating: null,
    }],
    upcomingTvEpisodes: async () => [{
      showId: 3, showTitle: "Returning Series",
      episode: {
        episodeNumber: 4, seasonNumber: 2, name: "Next Episode", airDate: "2026-11-10",
        runtime: 42, overview: null, sourceUrl: "https://www.themoviedb.org/tv/3/episode/4",
      },
    }],
  } as unknown as TmdbClient;
  const calendar = await upcomingProviderReleases(anilist, tmdb, from, to, "IE", ["anime", "tv", "movies"]);
  const results = calendar.results;
  assert.deepEqual(calendar.unavailableProviders, []);
  assert.deepEqual(results.map((item) => item.provider), ["TMDB Movies · IE", "AniList", "TMDB TV"]);
  assert.equal(results[0]?.title, "Release Today");
  assert.equal(results[2]?.title, "Returning Series · S2 E4 · Next Episode");
});

test("release calendar only requests selected provider categories", async () => {
  let movieCalls = 0;
  let tvCalls = 0;
  const anilist = { upcomingAirings: async () => [] } as unknown as AniListClient;
  const tmdb = {
    upcomingMovies: async () => { movieCalls += 1; return []; },
    upcomingTvEpisodes: async () => { tvCalls += 1; return []; },
  } as unknown as TmdbClient;
  const calendar = await upcomingProviderReleases(anilist, tmdb, new Date("2026-11-09T00:00:00Z"), new Date("2026-11-15T00:00:00Z"), "IE", ["anime"]);
  assert.deepEqual(calendar.unavailableProviders, []);
  assert.equal(movieCalls, 0);
  assert.equal(tvCalls, 0);
});


test("release calendar preserves successful provider results when another provider fails", async () => {
  const from = new Date("2026-11-09T00:00:00.000Z");
  const to = new Date("2026-11-15T00:00:00.000Z");
  const anilist = {
    upcomingAirings: async () => [{
      id: 1, title: "Available Anime", episode: 2,
      airingAt: Math.floor(new Date("2026-11-10T12:00:00.000Z").getTime() / 1000),
      url: "https://anilist.co/anime/1",
    }],
  } as unknown as AniListClient;
  const tmdb = {
    upcomingMovies: async () => { throw new Error("provider unavailable"); },
    upcomingTvEpisodes: async () => [{
      showId: 3, showTitle: "Available Series",
      episode: {
        episodeNumber: 4, seasonNumber: 1, name: "Next Episode", airDate: "2026-11-11",
        runtime: 42, overview: null, sourceUrl: "https://www.themoviedb.org/tv/3/episode/4",
      },
    }],
  } as unknown as TmdbClient;

  const calendar = await upcomingProviderReleases(anilist, tmdb, from, to, "IE", ["anime", "tv", "movies"]);
  assert.deepEqual(calendar.unavailableProviders, ["TMDB Movies"]);
  assert.deepEqual(calendar.results.map(item => item.provider), ["AniList", "TMDB TV"]);
});

test("release calendar reports all selected providers unavailable without inventing empty results", async () => {
  const anilist = { upcomingAirings: async () => { throw new Error("AniList down"); } } as unknown as AniListClient;
  const tmdb = {
    upcomingMovies: async () => { throw new Error("TMDB down"); },
    upcomingTvEpisodes: async () => { throw new Error("TMDB down"); },
  } as unknown as TmdbClient;
  const calendar = await upcomingProviderReleases(
    anilist, tmdb, new Date("2026-11-09T00:00:00Z"), new Date("2026-11-15T00:00:00Z"),
    "IE", ["anime", "tv", "movies"],
  );
  assert.deepEqual(calendar.results, []);
  assert.deepEqual(calendar.unavailableProviders, ["AniList", "TMDB Movies", "TMDB TV"]);
});

test("release schedules accept provider-backed game release dates", () => {
  assert.deepEqual(normalizeReleaseCategories(["games", "anime", "games"]), ["games", "anime"]);
});

test("release calendar includes provider-dated IGDB game releases without inventing dates", async () => {
  const from = new Date("2026-11-20T00:00:00.000Z");
  const to = new Date("2026-12-20T00:00:00.000Z");
  const anilist = { upcomingAirings: async () => { throw new Error("not selected"); } } as unknown as AniListClient;
  const tmdb = {
    upcomingMovies: async () => { throw new Error("not selected"); },
    upcomingTvEpisodes: async () => { throw new Error("not selected"); },
  } as unknown as TmdbClient;
  const igdb = {
    upcomingReleaseDates: async () => [{
      gameId: 12, title: "Scheduled Game", when: new Date("2026-12-01T12:00:00.000Z"),
      sourceUrl: "https://www.igdb.com/games/scheduled-game", region: "Worldwide", platform: "PC", image: null,
    }],
  } as unknown as import("../../helpers/integration/gaming/igdb.js").IgdbClient;
  const calendar = await upcomingProviderReleases(anilist, tmdb, from, to, "IE", ["games"], igdb);
  assert.deepEqual(calendar.unavailableProviders, []);
  assert.deepEqual(calendar.results, [{
    title: "Scheduled Game · PC",
    when: new Date("2026-12-01T12:00:00.000Z"),
    provider: "IGDB · Worldwide",
    url: "https://www.igdb.com/games/scheduled-game",
    category: "games",
  }]);
});


test("media digest entity type filters are deduplicated and restricted", () => {
  assert.deepEqual(
    normalizeReleaseEntityTypes(["title", "creator", "title", "episodes"]),
    ["title", "creator", "episodes"],
  );
  assert.deepEqual(normalizeReleaseEntityTypes([]), []);
  assert.throws(() => normalizeReleaseEntityTypes(["book-publications"]), /followed-entity types/i);
});

test("media digest entity selections support all, none and explicit server follow IDs", () => {
  assert.deepEqual(normalizeReleaseEntityIds(["subscription:12", "anime:123", "subscription:12"]), ["subscription:12", "anime:123"]);
  assert.deepEqual(normalizeReleaseEntityIds(["all", "anime:123"]), ["all"]);
  assert.deepEqual(normalizeReleaseEntityIds(["none"]), ["none"]);
  assert.throws(() => normalizeReleaseEntityIds(["invalid"]), /valid server follow/i);
});

test("media digest cadence accepts daily or an explicit weekly weekday", () => {
  assert.deepEqual(parseReleaseCadenceInput("daily", 4), { cadence: "daily", weekday: 4 });
  assert.deepEqual(parseReleaseCadenceInput("weekly:thu"), { cadence: "weekly", weekday: 4 });
  assert.deepEqual(parseReleaseCadenceInput("weekly", 0), { cadence: "weekly", weekday: 0 });
  assert.throws(() => parseReleaseCadenceInput("monthly"), /daily or weekly/i);
});

test("daily release digest preserves its local wall-clock time across the Dublin spring DST change", () => {
  const next = nextReleaseOccurrence(
    "Europe/Dublin", "09:00", "daily", 1, new Date("2026-03-29T00:30:00.000Z"),
  );
  assert.equal(next.toISOString(), "2026-03-29T08:00:00.000Z");
});


test("followed-entity digest updates cover the previous digest interval", () => {
  const currentRun = new Date("2026-11-16T18:30:00.000Z");
  const nextRun = new Date("2026-11-17T18:30:00.000Z");
  const eventWindow = previousReleaseDigestEventWindow(currentRun, nextRun);
  assert.equal(eventWindow.start.toISOString(), "2026-11-15T18:30:00.000Z");
  assert.equal(eventWindow.end.toISOString(), "2026-11-16T18:30:00.000Z");
});

test("followed-entity digest event windows reject invalid release ranges", () => {
  assert.throws(
    () => previousReleaseDigestEventWindow(new Date("invalid"), new Date("2026-11-17T18:30:00.000Z")),
    /valid increasing dates/i,
  );
  assert.throws(
    () => previousReleaseDigestEventWindow(new Date("2026-11-17T18:30:00.000Z"), new Date("2026-11-16T18:30:00.000Z")),
    /valid increasing dates/i,
  );
});
