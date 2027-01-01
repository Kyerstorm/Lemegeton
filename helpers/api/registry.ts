import {
  MEDIA_SOURCES,
  getMediaSource,
  type MediaSourceDefinition,
  type MediaSourceMethod,
  type MediaSourceStatus,
} from "@/helpers/media/media-source-registry.js";

export type ApiAccessMethod =
  | "official-api"
  | "reverse-engineered-api"
  | "feed"
  | "scrape"
  | "manual";

export interface ApiProviderDefinition {
  id: string;
  name: string;
  category: MediaSourceDefinition["category"];
  methods: readonly ApiAccessMethod[];
  status: MediaSourceStatus;
  homepage: string | null;
}

export interface ApiEndpointMatcher {
  providerId: string;
  hostname: string;
  pathPrefix?: string;
}

export const API_ACCESS_PRIORITY: readonly ApiAccessMethod[] = [
  "official-api",
  "reverse-engineered-api",
  "feed",
  "scrape",
  "manual",
];

function accessMethods(methods: readonly MediaSourceMethod[]): ApiAccessMethod[] {
  const values = new Set<ApiAccessMethod>();
  if (methods.some(method => method === "api" || method === "licensed-api" || method === "mediawiki" || method === "dataset")) {
    values.add("official-api");
  }
  if (methods.includes("feed")) values.add("feed");
  if (methods.includes("public-reference")) values.add("scrape");
  if (methods.includes("manual")) values.add("manual");
  return API_ACCESS_PRIORITY.filter(method => values.has(method));
}

/** Source identity, terms status and access methods are inherited from MEDIA_SOURCES. */
export const API_PROVIDER_REGISTRY: readonly ApiProviderDefinition[] = MEDIA_SOURCES.map(source => ({
  id: source.id,
  name: source.name,
  category: source.category,
  methods: accessMethods(source.method),
  status: source.status,
  homepage: source.homepage,
}));

export const API_ENDPOINT_MATCHERS: readonly ApiEndpointMatcher[] = [
  { providerId: "anilist", hostname: "graphql.anilist.co" },
  { providerId: "finnhub", hostname: "finnhub.io" },
  { providerId: "finnhub", hostname: "finnhub.com" },
  { providerId: "twelve-data", hostname: "api.twelvedata.com" },
  { providerId: "fmp", hostname: "financialmodelingprep.com" },
  { providerId: "yahoo-finance", hostname: "query1.finance.yahoo.com" },
  { providerId: "yahoo-finance", hostname: "query2.finance.yahoo.com" },
  { providerId: "yahoo-finance", hostname: "fc.yahoo.com" },
  { providerId: "sec-edgar", hostname: "data.sec.gov" },
  { providerId: "sec-edgar", hostname: "www.sec.gov" },
  { providerId: "fred", hostname: "api.stlouisfed.org" },
  { providerId: "ecb", hostname: "data-api.ecb.europa.eu" },
  { providerId: "world-bank", hostname: "api.worldbank.org" },
  { providerId: "igdb", hostname: "api.igdb.com" },
  { providerId: "igdb", hostname: "id.twitch.tv" },
  { providerId: "steam", hostname: "api.steampowered.com" },
  { providerId: "steam", hostname: "store.steampowered.com" },
  { providerId: "steam", hostname: "steamcommunity.com" },
  { providerId: "steam", hostname: "media.steampowered.com" },
  { providerId: "spotify", hostname: "accounts.spotify.com" },
  { providerId: "royal-road", hostname: "www.royalroad.com" },
  { providerId: "myanimelist", hostname: "api.myanimelist.net", pathPrefix: "/v2/" },
  { providerId: "kitsu", hostname: "kitsu.io", pathPrefix: "/api/edge/" },
  { providerId: "shikimori", hostname: "shikimori.one", pathPrefix: "/api/" },
  { providerId: "mangadex", hostname: "api.mangadex.org" },
  { providerId: "tmdb", hostname: "api.themoviedb.org", pathPrefix: "/3/" },
  { providerId: "thetvdb", hostname: "api4.thetvdb.com", pathPrefix: "/v4/" },
  { providerId: "tvmaze", hostname: "api.tvmaze.com" },
  { providerId: "trakt", hostname: "api.trakt.tv" },
  { providerId: "google-books", hostname: "www.googleapis.com", pathPrefix: "/books/v1/" },
  { providerId: "youtube-data-api", hostname: "www.googleapis.com", pathPrefix: "/youtube/v3/" },
  { providerId: "bookbrainz", hostname: "api.bookbrainz.org" },
  { providerId: "open-library", hostname: "openlibrary.org", pathPrefix: "/search" },
  { providerId: "wikidata", hostname: "www.wikidata.org", pathPrefix: "/w/api.php" },
  { providerId: "musicbrainz", hostname: "musicbrainz.org", pathPrefix: "/ws/2/" },
  { providerId: "last-fm", hostname: "ws.audioscrobbler.com" },
  { providerId: "setlist-fm", hostname: "api.setlist.fm" },
  { providerId: "reddit", hostname: "oauth.reddit.com" },
  { providerId: "reddit", hostname: "www.reddit.com", pathPrefix: "/api/v1/" },
  { providerId: "spotify", hostname: "api.spotify.com" },
  { providerId: "soundcloud", hostname: "api.soundcloud.com" },
  { providerId: "soundcloud", hostname: "secure.soundcloud.com" },
  { providerId: "soundcloud", hostname: "feeds.soundcloud.com" },
  { providerId: "comic-vine", hostname: "comicvine.gamespot.com", pathPrefix: "/api/" },
  { providerId: "noveli-to", hostname: "noveli.to", pathPrefix: "/api/" },
  { providerId: "novelfire", hostname: "novelfire.net" },
  { providerId: "novel-archive", hostname: "novelarchive.cc" },
  { providerId: "wuxia-click", hostname: "wuxia.click" },
  { providerId: "novel-updates", hostname: "www.novelupdates.com" },
];

export const API_FALLBACK_ROUTES = {
  "media.anime.search": ["shikimori", "myanimelist"],
  "media.manga.search": ["shikimori", "myanimelist"],
  "media.book.search": ["bookbrainz", "open-library", "google-books"],
  "media.publisher.search": ["bookbrainz", "google-books"],
  "media.screen.search": ["tmdb", "trakt", "thetvdb"],
} as const satisfies Readonly<Record<string, readonly string[]>>;

const fallbackEligibleStatuses = new Set<MediaSourceStatus>([
  "implemented",
  "credential-required",
  "licensed-access",
]);

function normalizeHost(value: string): string {
  return value.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
}

function hostMatches(hostname: string, expected: string): boolean {
  const host = normalizeHost(hostname);
  const target = normalizeHost(expected);
  return host === target || host.endsWith("." + target);
}

export function getApiProvider(providerId: string): ApiProviderDefinition | null {
  return API_PROVIDER_REGISTRY.find(provider => provider.id === providerId) ?? null;
}

export function getApiFallbackRoute(routeId: string): readonly string[] | null {
  return Object.prototype.hasOwnProperty.call(API_FALLBACK_ROUTES, routeId)
    ? API_FALLBACK_ROUTES[routeId as keyof typeof API_FALLBACK_ROUTES]
    : null;
}

export function isApiFallbackEligible(providerId: string, allowLicensed = false): boolean {
  const source = getMediaSource(providerId);
  return Boolean(source && fallbackEligibleStatuses.has(source.status)
    && (source.status !== "licensed-access" || allowLicensed));
}

export function getApiAccessMethod(providerId: string): ApiAccessMethod {
  return getApiProvider(providerId)?.methods[0] ?? "manual";
}

/** Resolves known API and scraping hosts without treating arbitrary URLs as providers. */
export function resolveApiProviderId(input: RequestInfo | URL): string | null {
  const raw = input instanceof URL ? input.toString() : typeof input === "string" ? input : input.url;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  const explicit = API_ENDPOINT_MATCHERS
    .filter(matcher => hostMatches(url.hostname, matcher.hostname)
      && (!matcher.pathPrefix || url.pathname.startsWith(matcher.pathPrefix)))
    .sort((left, right) => (right.pathPrefix?.length ?? 0) - (left.pathPrefix?.length ?? 0));
  if (explicit[0]) return explicit[0].providerId;

  for (const source of MEDIA_SOURCES) {
    if (!source.homepage) continue;
    try {
      if (hostMatches(url.hostname, new URL(source.homepage).hostname)) return source.id;
    } catch {
      continue;
    }
  }
  return null;
}
