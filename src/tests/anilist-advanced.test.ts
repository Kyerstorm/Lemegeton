import assert from "node:assert/strict";
import test from "node:test";
import {
  AniListClient,
  AniListError,
  type AniListDiscoveryFeed,
} from "@/helpers/integration/anime/anilist.js";

interface GraphQLRequest {
  query: string;
  variables: Record<string, unknown>;
}

type Fetcher = (request: GraphQLRequest) => Response | Promise<Response>;

function clientFor(
  fetcher: Fetcher,
  requests: GraphQLRequest[] = [],
  timeoutMs = 1_000,
): AniListClient {
  return new AniListClient(
    "https://anilist.example/graphql",
    timeoutMs,
    async (_input, init) => {
      const request = JSON.parse(String(init?.body)) as GraphQLRequest;
      requests.push(request);
      return fetcher(request);
    },
  );
}

function response(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function media(id: number, type: "ANIME" | "MANGA" = "ANIME", extra: Record<string, unknown> = {}) {
  return {
    id,
    type,
    isAdult: false,
    title: { romaji: `Example ${id}`, english: `Example ${id}`, native: null },
    siteUrl: `https://anilist.co/${type === "ANIME" ? "anime" : "manga"}/${id}`,
    ...extra,
  };
}

test("AniList advanced search sends schema-typed filters and returns PageInfo", async () => {
  const requests: GraphQLRequest[] = [];
  const client = clientFor(() => response({
    Page: {
      pageInfo: { total: 121, currentPage: 2, lastPage: 7, hasNextPage: true, perPage: 20 },
      media: [media(42)],
    },
  }), requests);

  const result = await client.searchPage("  Example  ", "ANIME", {
    genreIn: ["Action", "Fantasy", "Action"],
    genreNotIn: ["Horror"],
    tagIn: ["Mythology"],
    tagCategoryNotIn: ["Content Warnings"],
    formatIn: ["TV", "MOVIE"],
    statusIn: ["RELEASING"],
    statusNot: "CANCELLED",
    statusNotIn: ["CANCELLED"],
    source: "ORIGINAL",
    sourceIn: ["ORIGINAL", "MANGA"],
    isLicensed: true,
    licensedBy: "Crunchyroll",
    licensedById: 123,
    licensedByIn: ["Crunchyroll", "HIDIVE"],
    licensedByIdIn: [123, 456],
    countryOfOrigin: "jp",
    countryOfOriginIn: ["JP", "KR"],
    countryOfOriginNotIn: ["CN"],
    formatNot: "NOVEL",
    formatNotIn: ["MANGA"],
    averageScoreGreater: 75,
    averageScoreNot: 1,
    popularityGreater: 1_000,
    popularityNot: 0,
    idIn: [42, 43],
    idNot: 99,
    idMalIn: [100, 101],
    startDateLike: "2025",
    endDateLike: "2025",
    sort: ["POPULARITY_DESC", "SCORE_DESC"],
    page: 2,
    perPage: 20,
  });

  const request = requests[0];
  assert.ok(request);
  assert.equal(request.variables.search, "Example");
  assert.equal(request.variables.type, "ANIME");
  assert.deepEqual(request.variables.genreIn, ["Action", "Fantasy"]);
  assert.deepEqual(request.variables.genreNotIn, ["Horror"]);
  assert.deepEqual(request.variables.tagIn, ["Mythology"]);
  assert.deepEqual(request.variables.tagCategoryNotIn, ["Content Warnings"]);
  assert.deepEqual(request.variables.formatIn, ["TV", "MOVIE"]);
  assert.deepEqual(request.variables.statusIn, ["RELEASING"]);
  assert.equal(request.variables.statusNot, "CANCELLED");
  assert.deepEqual(request.variables.statusNotIn, ["CANCELLED"]);
  assert.equal(request.variables.source, "ORIGINAL");
  assert.deepEqual(request.variables.sourceIn, ["ORIGINAL", "MANGA"]);
  assert.equal(request.variables.isLicensed, true);
  assert.equal(request.variables.licensedBy, "Crunchyroll");
  assert.equal(request.variables.licensedById, 123);
  assert.deepEqual(request.variables.licensedByIn, ["Crunchyroll", "HIDIVE"]);
  assert.deepEqual(request.variables.licensedByIdIn, [123, 456]);
  assert.equal(request.variables.countryOfOrigin, "JP");
  assert.deepEqual(request.variables.countryOfOriginIn, ["JP", "KR"]);
  assert.deepEqual(request.variables.countryOfOriginNotIn, ["CN"]);
  assert.equal(request.variables.formatNot, "NOVEL");
  assert.deepEqual(request.variables.formatNotIn, ["MANGA"]);
  assert.equal(request.variables.averageScoreGreater, 75);
  assert.equal(request.variables.averageScoreNot, 1);
  assert.equal(request.variables.popularityGreater, 1_000);
  assert.equal(request.variables.popularityNot, 0);
  assert.deepEqual(request.variables.idIn, [42, 43]);
  assert.equal(request.variables.idNot, 99);
  assert.deepEqual(request.variables.idMalIn, [100, 101]);
  assert.equal(request.variables.startDateLike, "2025");
  assert.equal(request.variables.endDateLike, "2025");
  assert.deepEqual(request.variables.sort, ["POPULARITY_DESC", "SCORE_DESC"]);
  assert.equal(request.variables.page, 2);
  assert.equal(request.variables.perPage, 20);
  assert.match(request.query, /isAdult:false/);
  assert.match(request.query, /format_not_in:\$formatNotIn/);
  assert.match(request.query, /source_in:\$sourceIn/);
  assert.match(request.query, /status_not:\$statusNot/);
  assert.match(request.query, /licensedBy_in:\$licensedByIn/);
  assert.match(request.query, /licensedById_in:\$licensedByIdIn/);
  assert.deepEqual(result.pageInfo, {
    total: 121,
    currentPage: 2,
    lastPage: 7,
    hasNextPage: true,
    perPage: 20,
  });
  assert.equal(result.media[0]?.id, 42);
});

test("AniList year filters include every calendar date in their requested years", async () => {
  const requests: GraphQLRequest[] = [];
  const client = clientFor(() => response({ Page: { media: [] } }), requests);

  await client.searchPage("Example", "ANIME", { yearFrom: 2025, yearTo: 2025 });

  assert.equal(requests[0]?.variables.startDateGreater, 20240000);
  assert.equal(requests[0]?.variables.startDateLesser, 20260000);
  assert.equal(requests[0]?.variables.seasonYear, undefined);
});

test("AniList empty list filters are omitted and contradictory ranges are rejected", async () => {
  const requests: GraphQLRequest[] = [];
  const client = clientFor(() => response({ Page: { media: [] } }), requests);

  await client.searchPage("Example", "ANIME", {
    formatIn: [],
    formatNotIn: [],
    statusIn: [],
    statusNotIn: [],
    sourceIn: [],
  });
  assert.equal(requests[0]?.variables.formatIn, undefined);
  assert.equal(requests[0]?.variables.formatNotIn, undefined);
  assert.equal(requests[0]?.variables.statusIn, undefined);
  assert.equal(requests[0]?.variables.statusNotIn, undefined);
  assert.equal(requests[0]?.variables.sourceIn, undefined);

  await assert.rejects(
    client.searchPage("Example", "ANIME", { episodesGreater: 13, episodesLesser: 12 }),
    /minimum episode count cannot exceed its maximum/,
  );
  await assert.rejects(
    client.searchPage("Example", "ANIME", { status: "RELEASING", statusNot: "RELEASING" }),
    /excluded status must not conflict/,
  );
  await assert.rejects(
    client.searchPage("Example", "ANIME", { format: "TV", formatNot: "TV" }),
    /excluded format must not conflict/,
  );
});

test("AniList pagination, enum, date and cross-format filters reject invalid inputs", async () => {
  const client = clientFor(() => response({ Page: { media: [] } }));

  await assert.rejects(client.searchPage("Example", "ANIME", { page: 0 }), /page must be an integer/);
  await assert.rejects(client.searchPage("Example", "ANIME", { perPage: 51 }), /page size must be an integer/);
  await assert.rejects(client.searchPage("Example", "ANIME", { page: 101, perPage: 50 }), /first 5,000 results/);
  await assert.rejects(client.searchPage("Example", "ANIME", { startDateGreater: "2025-02-29" }), /valid calendar date/);
  await assert.rejects(client.searchPage("Example", "ANIME", { seasonYear: 2025 }), /seasonYear requires a season/);
  await assert.rejects(client.searchPage("Example", "ANIME", { season: "AUTUMN" as "WINTER" }), /valid AniList season/);
  await assert.rejects(client.searchPage("Example", "ANIME", { source: "UNKNOWN" as "ORIGINAL" }), /valid AniList media source/);
  await assert.rejects(client.searchPage("Example", "ANIME", { countryOfOrigin: "JPN" }), /two-letter country code/);
  await assert.rejects(client.searchPage("Example", "ANIME", { tagIn: Array.from({ length: 51 }, (_, i) => `Tag ${i}`) }), /at most 50 values/);
  await assert.rejects(client.searchPage("Example", "MANGA", { formatIn: ["NOVEL"] }), /light-novel mode/);
  await assert.rejects(client.searchPage("Example", "MANGA", { format: "NOVEL" }), /separate MANGA records from light novels/);
  await assert.rejects(client.searchPage("Example", "MANGA", { format: "MANGA", formatIn: ["NOVEL"] }), /single-format and multi-format filters must agree/);
});

test("AniList manga and light-novel multi-format searches retain their separate domains", async () => {
  const requests: GraphQLRequest[] = [];
  const client = clientFor(() => response({ Page: { media: [] } }), requests);

  await client.searchPage("Manga", "MANGA", { formatIn: ["MANGA", "ONE_SHOT"] });
  await client.searchPage("Novel", "MANGA", { formatIn: ["NOVEL"] }, true);

  assert.deepEqual(requests[0]?.variables.formatIn, ["MANGA", "ONE_SHOT"]);
  assert.equal(requests[0]?.variables.format, undefined);
  assert.deepEqual(requests[1]?.variables.formatIn, ["NOVEL"]);
  assert.equal(requests[1]?.variables.format, undefined);
});

test("AniList discovery batches use fixed aliases, bounded pages, and seasonal filters", async () => {
  const requests: GraphQLRequest[] = [];
  const client = clientFor(request => response({
    animeTrending: { media: [media(1)] },
    mangaTopRated: { media: [media(2, "MANGA")] },
    ...(request.query.includes("animeSeasonal:") ? { animeSeasonal: { media: [media(3)] } } : {}),
  }), requests);

  const result = await client.discoverFeeds(["animeTrending", "mangaTopRated"], 5);

  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.variables.perPage, 5);
  assert.match(requests[0]?.query ?? "", /animeTrending:Page\\(page:1,perPage:\\$perPage\\)/);
  assert.match(requests[0]?.query ?? "", /mangaTopRated:Page\\(page:1,perPage:\\$perPage\\)/);
  assert.match(requests[0]?.query ?? "", /isAdult:false/);
  assert.doesNotMatch(requests[0]?.query ?? "", /\\$season/);
  assert.equal(result.animeTrending?.[0]?.id, 1);
  assert.equal(result.mangaTopRated?.[0]?.type, "MANGA");

  const seasonal = await client.discoverFeeds(
    ["animeSeasonal"],
    6,
    { season: "WINTER", year: 2027 },
  );
  assert.equal(requests.length, 2);
  assert.equal(requests[1]?.variables.perPage, 6);
  assert.equal(requests[1]?.variables.season, "WINTER");
  assert.equal(requests[1]?.variables.seasonYear, 2027);
  assert.match(requests[1]?.query ?? "", /animeSeasonal:Page/);
  assert.match(requests[1]?.query ?? "", /season:\\$season,seasonYear:\\$seasonYear/);
  assert.equal(seasonal.animeSeasonal?.[0]?.id, 3);

  await assert.rejects(client.discoverFeeds(["animeSeasonal"]), /require a season and season year/);
  await assert.rejects(
    client.discoverFeeds(["animeTrending"], 8, { season: "WINTER", year: 2027 }),
    /only apply to seasonal feeds/,
  );
  await assert.rejects(
    client.discoverFeeds(["animeTrending", "animePopular", "animeTopRated", "mangaTrending", "mangaPopular"]),
    /limited to four categories/,
  );
  await assert.rejects(client.discoverFeeds(["animeTrending"], 11), /between 1 and 10/);
  await assert.rejects(
    client.discoverFeeds(["customAlias" as AniListDiscoveryFeed]),
    /unsupported category/,
  );
});

test("AniList detail parsing exposes characters, voice actors, staff, studios and public metadata", async () => {
  let query = "";
  const client = clientFor(request => {
    query = request.query;
    return response({
      Media: media(501, "ANIME", {
        idMal: 12345,
        hashtag: "#Example",
        updatedAt: 1_800_000_000,
        startDate: { year: 2026, month: 1, day: 2 },
        endDate: { year: 2026, month: 3, day: 1 },
        season: "WINTER",
        seasonYear: 2026,
        duration: 24,
        meanScore: 82,
        trending: 50,
        countryOfOrigin: "JP",
        source: "MANGA",
        studios: { edges: [{
          isMain: true,
          node: { id: 60, name: "Example Studio", siteUrl: "https://anilist.co/studio/60", isAnimationStudio: true },
        }] },
        staff: { edges: [{
          role: "Series Composition",
          node: { id: 61, name: { full: "Example Writer" }, siteUrl: "https://anilist.co/staff/61" },
        }, {
          role: "Writer",
          node: { id: 62, name: {}, siteUrl: "https://anilist.co/staff/62" },
        }] },
        characters: { edges: [{
          role: "MAIN",
          node: { id: 70, name: { full: "Example Character" }, siteUrl: "https://anilist.co/character/70", isAdult: false },
          voiceActors: [{
            id: 71,
            name: { full: "Example Voice Actor" },
            siteUrl: "https://anilist.co/staff/71",
            languageV2: "Japanese",
          }, {
            id: 73,
            name: { full: "Voice Actor Without URL" },
            languageV2: "Japanese",
          }],
        }, {
          role: "SUPPORTING",
          node: { id: 72, name: { full: "Adult Character" }, isAdult: true },
          voiceActors: [],
        }, {
          role: "SUPPORTING",
          node: { id: 74, name: { full: "Character Without URL" }, isAdult: false },
          voiceActors: [],
        }] },
        tags: [{
          id: 80, name: "Mystery", description: "A mystery story", category: "Themes",
          rank: 90, isGeneralSpoiler: false, isMediaSpoiler: false, isAdult: false,
        }],
        stats: {
          statusDistribution: [{ status: "CURRENT", amount: 10 }],
          scoreDistribution: [{ score: 80, amount: 7 }],
        },
        recommendations: { edges: [{
          node: { mediaRecommendation: media(502, "ANIME") },
        }] },
        relations: { edges: [{
          relationType: "PREQUEL",
          node: media(500, "ANIME", { status: "FINISHED", startDate: { year: 2024, month: 1, day: 1 } }),
        }] },
        reviews: { edges: [{
          node: {
            id: 90,
            summary: "A concise review",
            score: 85,
            rating: 12,
            ratingAmount: 14,
            createdAt: 1_800_000_001,
            siteUrl: "https://anilist.co/review/90",
            user: { name: "Reviewer", siteUrl: "https://anilist.co/user/91" },
          },
        }] },
        nextAiringEpisode: { airingAt: 1_800_100_000, episode: 3 },
        airingSchedule: { nodes: [{ airingAt: 1_800_100_000, episode: 3 }] },
        externalLinks: [
          { id: 101, url: "https://example.com/official", site: "Official", isDisabled: false },
          { id: 102, url: "javascript:alert(1)", site: "Unsafe", isDisabled: false },
          { id: 103, url: "https://example.com/disabled", site: "Disabled", isDisabled: true },
        ],
        streamingEpisodes: [{
          title: "Episode 1",
          url: "https://stream.example/watch/1",
          site: "Official Stream",
          thumbnail: "https://images.example/episode-1.jpg",
        }],
        rankings: [{
          id: 110, rank: 12, type: "RATED", format: "TV", year: 2026, season: "WINTER",
          allTime: false, context: "highest rated",
        }],
      }),
    });
  });

  const result = await client.getMediaById(501, "ANIME");

  assert.ok(result);
  assert.equal(result.idMal, 12345);
  assert.equal(result.hashtag, "#Example");
  assert.equal(result.season, "WINTER");
  assert.equal(result.seasonYear, 2026);
  assert.deepEqual(result.studioCredits?.[0], {
    id: 60,
    name: "Example Studio",
    url: "https://anilist.co/studio/60",
    isMain: true,
    isAnimationStudio: true,
  });
  assert.equal(result.staffCredits.length, 1);
  assert.equal(result.staffCredits[0]?.role, "Series Composition");
  assert.equal(result.characters.length, 1);
  assert.equal(result.characters[0]?.url, "https://anilist.co/character/70");
  assert.equal(result.characters[0]?.voiceActors?.[0]?.language, "Japanese");
  assert.equal(result.characters[0]?.voiceActors?.[1]?.url, null);
  assert.deepEqual(result.tags[0], {
    name: "Mystery",
    rank: 90,
    isSpoiler: false,
    id: 80,
    description: "A mystery story",
    category: "Themes",
    isGeneralSpoiler: false,
  });
  assert.equal(result.recommendations[0]?.id, 502);
  assert.equal(result.relations[0]?.relation, "PREQUEL");
  assert.equal(result.reviews?.[0]?.summary, "A concise review");
  assert.equal(result.nextAiringEpisode?.episode, 3);
  assert.deepEqual(result.airingSchedule, [{ airingAt: 1_800_100_000, episode: 3 }]);
  assert.equal(result.externalLinks?.length, 1);
  assert.equal(result.streamingEpisodes?.[0]?.site, "Official Stream");
  assert.equal(result.rankings?.[0]?.rank, 12);
  assert.match(query, /characters\(page:1,perPage:24/);
  assert.match(query, /voiceActors\(sort:RELEVANCE\)/);
  assert.match(query, /studios\{edges/);
  assert.match(query, /reviews\(limit:5,perPage:5\)/);
  assert.match(query, /airingSchedule\(page:1,perPage:12/);
  assert.match(query, /externalLinks\{/);
  assert.match(query, /streamingEpisodes\{/);
  assert.match(query, /Media\(id:\$id,type:\$type,isAdult:false\)/);
  assert.doesNotMatch(query, /mediaListEntry|isFavourite|progressVolumes|repeat/);
});

test("AniList result parsing consistently drops adult, malformed and untrusted records", async () => {
  const client = clientFor(() => response({
    Page: {
      media: [
        media(1, "ANIME", { isAdult: true }),
        media(2, "MANGA", { siteUrl: "http://anilist.co/manga/2" }),
        media(3, "MANGA"),
        media(4, "ANIME", { title: null }),
      ],
    },
  }));

  const results = await client.search("Example", "ANIME");
  assert.equal(results.length, 1);
  assert.equal(results[0]?.id, 4);
  assert.equal(results[0]?.title.english, null);
  assert.equal(results[0]?.siteUrl, "https://anilist.co/anime/4");
});

test("AniList public profiles exclude adult favorites and taste contributions", async () => {
  const requests: GraphQLRequest[] = [];
  const client = clientFor(request => {
    if (request.query.includes("UserTaste")) {
      return response({
        anime: { lists: [{ entries: [
          { media: { isAdult: false, genres: ["Drama"], tags: [{ name: "Mystery", rank: 90, isMediaSpoiler: false }] } },
          { media: { isAdult: true, genres: ["Restricted"], tags: [{ name: "Restricted Tag", rank: 100, isMediaSpoiler: false }] } },
        ] }] },
        manga: { lists: [{ entries: [
          { media: { isAdult: false, genres: ["Fantasy"], tags: [{ name: "Adventure", rank: 85, isMediaSpoiler: false }] } },
          { media: { isAdult: true, genres: ["Restricted"], tags: [] } },
        ] }] },
      });
    }
    return response({
      User: {
        id: 9,
        name: "Public User",
        siteUrl: "https://anilist.co/user/PublicUser",
        favourites: {
          anime: { nodes: [media(1), media(2, "ANIME", { isAdult: true })] },
          manga: { nodes: [media(3, "MANGA"), media(4, "MANGA", { isAdult: true })] },
          characters: { nodes: [] },
          staff: { nodes: [] },
          studios: { nodes: [] },
        },
      },
    });
  }, requests);

  const profile = await client.getUser("PublicUser");
  assert.deepEqual(profile?.favorites.anime.map(item => item.id), [1]);
  assert.deepEqual(profile?.favorites.manga.map(item => item.id), [3]);

  const interests = await client.getUserInterests("PublicUser");
  assert.deepEqual(interests?.anime.genres, ["Drama"]);
  assert.deepEqual(interests?.anime.tags, ["Mystery"]);
  assert.deepEqual(interests?.manga.genres, ["Fantasy"]);
  assert.deepEqual(interests?.manga.tags, ["Adventure"]);

  const profileQuery = requests.find(request => request.query.includes("query User("))?.query ?? "";
  const tasteQuery = requests.find(request => request.query.includes("UserTaste"))?.query ?? "";
  assert.match(profileQuery, /isAdult/);
  assert.match(tasteQuery, /media\{isAdult genres/);
});

test("AniList recently finished discovery excludes adult and mismatched media", async () => {
  let query = "";
  const client = clientFor(request => {
    query = request.query;
    return response({
      Page: {
        media: [
          media(810, "ANIME", { status: "FINISHED", endDate: { year: 2025, month: 5, day: 1 } }),
          media(811, "ANIME", { isAdult: true, status: "FINISHED", endDate: { year: 2025, month: 6, day: 1 } }),
          media(812, "MANGA", { status: "FINISHED", endDate: { year: 2025, month: 7, day: 1 } }),
        ],
      },
    });
  });

  const results = await client.recentlyFinished(
    "ANIME",
    new Date("2025-01-01T00:00:00.000Z"),
    new Date("2025-12-31T23:59:59.000Z"),
  );

  assert.deepEqual(results.map(item => item.id), [810]);
  assert.match(query, /isAdult:false/);
  assert.match(query, /id type isAdult/);
});

test("AniList manga details preserve chapters, volumes, authors, illustrators and release dates", async () => {
  let query = "";
  const client = clientFor(request => {
    query = request.query;
    return response({
      Media: media(920, "MANGA", {
        format: "MANGA",
        source: "ORIGINAL",
        chapters: 120,
        volumes: 12,
        startDate: { year: 2020, month: 4, day: 1 },
        endDate: { year: 2024, month: 10, day: 15 },
        staff: { edges: [
          {
            role: "Story",
            node: { id: 921, name: { full: "Example Writer" }, siteUrl: "https://anilist.co/staff/921" },
          },
          {
            role: "Art",
            node: { id: 922, name: { full: "Example Illustrator" }, siteUrl: "https://anilist.co/staff/922" },
          },
        ] },
      }),
    });
  });

  const result = await client.getMediaById(920, "MANGA");

  assert.ok(result);
  assert.equal(result.type, "MANGA");
  assert.equal(result.format, "MANGA");
  assert.equal(result.chapters, 120);
  assert.equal(result.volumes, 12);
  assert.deepEqual(result.startDate, { year: 2020, month: 4, day: 1 });
  assert.deepEqual(result.endDate, { year: 2024, month: 10, day: 15 });
  assert.deepEqual(result.staffCredits.map(credit => credit.role), ["Story", "Art"]);
  assert.deepEqual(result.staffCredits.map(credit => credit.name), ["Example Writer", "Example Illustrator"]);
  assert.match(query, /Media\(id:\$id,type:\$type,isAdult:false\)/);
  assert.match(query, /chapters volumes/);
  assert.match(query, /staff\(page:1,perPage:16/);
});

test("AniList media details reject a provider record from the wrong media type", async () => {
  const client = clientFor(() => response({ Media: media(650, "MANGA") }));

  assert.equal(await client.getMediaById(650, "ANIME"), null);
});

test("AniList identical concurrent detail requests share one provider request", async () => {
  let calls = 0;
  const client = clientFor(async () => {
    calls += 1;
    await new Promise(resolve => setTimeout(resolve, 10));
    return response({ Media: media(601) });
  });

  const [first, second] = await Promise.all([
    client.getMediaById(601, "ANIME"),
    client.getMediaById(601, "ANIME"),
  ]);

  assert.equal(calls, 1);
  assert.equal(first?.id, 601);
  assert.equal(second?.id, 601);
});

test("AniList rate-limit responses expose Retry-After and prevent immediate follow-up requests", async () => {
  let calls = 0;
  const client = clientFor(() => {
    calls += 1;
    return response({ errors: [{ message: "Too many requests" }] }, 429, { "retry-after": "45" });
  });

  await assert.rejects(
    client.getMediaById(701, "ANIME"),
    (error: unknown) => error instanceof AniListError
      && error.statusCode === 429
      && (error.retryAfterMs ?? 0) >= 45_000,
  );
  await assert.rejects(
    client.getMediaById(702, "ANIME"),
    (error: unknown) => error instanceof AniListError
      && error.statusCode === 429
      && (error.retryAfterMs ?? 0) > 0,
  );
  assert.equal(calls, 1);
});

test("AniList malformed GraphQL payloads fail with stable provider errors", async () => {
  const errors = clientFor(() => response({ errors: [{ message: "Invalid field" }] }));
  await assert.rejects(errors.getMediaById(801, "ANIME"), (error: unknown) =>
    error instanceof AniListError && /GraphQL query failed/.test(error.message));

  const malformed = new AniListClient(
    "https://anilist.example/graphql",
    1_000,
    async () => new Response("{", { status: 200, headers: { "content-type": "application/json" } }),
  );
  await assert.rejects(malformed.getMediaById(802, "ANIME"), (error: unknown) =>
    error instanceof AniListError && /malformed JSON/.test(error.message));
});

test("AniList provider timeouts are surfaced as timeout errors", async () => {
  const client = new AniListClient(
    "https://anilist.example/graphql",
    5,
    async (_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      const abort = () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      if (signal?.aborted) abort();
      else signal?.addEventListener("abort", abort, { once: true });
    }),
  );

  await assert.rejects(client.getMediaById(901, "ANIME"), (error: unknown) =>
    error instanceof AniListError && /timed out/.test(error.message));
});
