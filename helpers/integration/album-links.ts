import { load } from "cheerio";
import type { BotConfig } from "../runtime/config.js";
import { scoreTitleSearchMatch } from "../media/title-matching.js";
import { getMusicRuntime } from "./music.js";
import { fetchJson, fetchPublicPage } from "./web-scraper.js";

const REQUEST_TIMEOUT_MS = 12_000;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const PLATFORM_ORDER = [
  "Spotify", "Apple Music", "SoundCloud", "Last.fm", "Deezer",
  "Bandcamp", "YouTube Music", "Tidal", "Qobuz", "Amazon Music", "Album of the Year",
];

export interface AlbumPlatformLink {
  platform: string;
  url: string;
}

export interface AlbumLinkResult {
  title: string;
  artist: string | null;
  links: AlbumPlatformLink[];
}

interface AlbumCandidate {
  title: string;
  artist: string | null;
  url: string | null;
}

interface AlbumLookupScope {
  guildId: string;
  userId: string;
}

interface AlbumLookupDependencies {
  fetcher?: typeof fetch;
  scrapePage?: typeof fetchPublicPage;
}

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function exactAlbumMatch(query: string, title: string | null): boolean {
  return Boolean(title && scoreTitleSearchMatch(query, [title]) === 1_000);
}

function normalizedUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

/** Accept only album-specific destinations. Search pages and platform homepages are never buttons. */
export function normalizeAlbumPlatformUrl(value: string): AlbumPlatformLink | null {
  const url = normalizedUrl(value);
  if (!url) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const path = url.pathname;
  let platform: string | null = null;

  if (host === "open.spotify.com" && /^\/album\/[A-Za-z0-9]+\/?$/.test(path)) platform = "Spotify";
  else if ((host === "music.apple.com" || host === "geo.music.apple.com") && /^\/[a-z]{2}\/album\/[^/]+\/\d+\/?$/i.test(path)) platform = "Apple Music";
  else if (host === "last.fm" && /^\/music\/[^/]+\/[^/]+\/?$/i.test(path)) platform = "Last.fm";
  else if (host === "deezer.com" && /^\/(?:[a-z]{2}\/)?album\/\d+\/?$/i.test(path)) platform = "Deezer";
  else if (host === "soundcloud.com" && /^\/[^/]+\/sets\/[^/]+\/?$/i.test(path)) platform = "SoundCloud";
  else if (host.endsWith(".bandcamp.com") && /^\/album\/[^/]+\/?$/i.test(path)) platform = "Bandcamp";
  else if ((host === "tidal.com" || host === "listen.tidal.com") && /^\/(?:browse\/)?album\/\d+\/?$/i.test(path)) platform = "Tidal";
  else if ((host === "music.youtube.com" || host === "youtube.com")
    && (/^\/browse\/MPRE[A-Za-z0-9_-]+\/?$/i.test(path)
      || (path === "/playlist" && /^OLAK5uy[A-Za-z0-9_-]+$/.test(url.searchParams.get("list") ?? "")))) platform = "YouTube Music";
  else if (host === "qobuz.com" && /^\/(?:[a-z]{2}-[a-z]{2}\/)?album\/[^/]+\/\d+\/?$/i.test(path)) platform = "Qobuz";
  else if (/^music\.amazon\.[a-z.]+$/i.test(host) && /^\/albums\/[A-Z0-9-]+\/?$/i.test(path)) platform = "Amazon Music";
  else if (host === "albumoftheyear.org" && /^\/album\/\d+-[^/]+\.php$/i.test(path)) platform = "Album of the Year";

  return platform ? { platform, url: url.toString() } : null;
}

function appendLinks(target: Map<string, AlbumPlatformLink>, values: Iterable<AlbumPlatformLink>): void {
  for (const link of values) if (!target.has(link.platform)) target.set(link.platform, link);
}

function exactCandidates(query: string, candidates: AlbumCandidate[]): AlbumCandidate[] {
  return candidates.filter(candidate => exactAlbumMatch(query, candidate.title));
}

function parseAppleAlbums(payload: unknown): AlbumCandidate[] {
  return readArray(object(payload)?.results).flatMap(value => {
    const item = object(value);
    const title = readString(item?.collectionName);
    const artist = readString(item?.artistName);
    const rawUrl = readString(item?.collectionViewUrl);
    const link = rawUrl ? normalizeAlbumPlatformUrl(rawUrl) : null;
    return item && title && artist && link?.platform === "Apple Music"
      ? [{ title, artist, url: link.url }]
      : [];
  });
}

function parseDeezerAlbums(payload: unknown): AlbumCandidate[] {
  return readArray(object(payload)?.data).flatMap(value => {
    const item = object(value);
    const title = readString(item?.title);
    const artist = readString(object(item?.artist)?.name);
    const rawUrl = readString(item?.link);
    const link = rawUrl ? normalizeAlbumPlatformUrl(rawUrl) : null;
    return item && title && artist && link?.platform === "Deezer"
      ? [{ title, artist, url: link.url }]
      : [];
  });
}

function parseLastFmAlbums(payload: unknown): AlbumCandidate[] {
  const matches = object(object(object(payload)?.results)?.albummatches);
  return readArray(matches?.album).flatMap(value => {
    const item = object(value);
    const title = readString(item?.name);
    const artist = readString(item?.artist);
    const rawUrl = readString(item?.url);
    const link = rawUrl ? normalizeAlbumPlatformUrl(rawUrl) : null;
    return item && title && artist && link?.platform === "Last.fm"
      ? [{ title, artist, url: link.url }]
      : [];
  });
}

async function providerJson(url: string, fetcher: typeof fetch): Promise<unknown> {
  return fetchJson(url, {
    fetchImpl: fetcher, timeoutMs: REQUEST_TIMEOUT_MS, retries: 1, maxResponseBytes: MAX_PAGE_BYTES,
  });
}

async function searchAppleMusic(album: string, fetcher: typeof fetch): Promise<AlbumCandidate[]> {
  const url = new URL("https://itunes.apple.com/search");
  url.search = new URLSearchParams({ term: album, entity: "album", limit: "15", country: "us" }).toString();
  return parseAppleAlbums(await providerJson(url.toString(), fetcher));
}

async function searchDeezer(album: string, fetcher: typeof fetch): Promise<AlbumCandidate[]> {
  const url = new URL("https://api.deezer.com/search/album");
  url.search = new URLSearchParams({ q: album, limit: "15" }).toString();
  return parseDeezerAlbums(await providerJson(url.toString(), fetcher));
}

async function searchLastFm(album: string, apiKey: string, fetcher: typeof fetch): Promise<AlbumCandidate[]> {
  const url = new URL("https://ws.audioscrobbler.com/2.0/");
  url.search = new URLSearchParams({ method: "album.search", album, api_key: apiKey, format: "json", limit: "15" }).toString();
  return parseLastFmAlbums(await providerJson(url.toString(), fetcher));
}

function unwrapSearchResult(value: string): string | null {
  const url = normalizedUrl(value);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  const isSearchHost = ["bing.com", "duckduckgo.com", "google.com"].some(domain =>
    host === domain || host.endsWith("." + domain),
  );
  if (isSearchHost) {
    const redirect = url.searchParams.get("url") ?? url.searchParams.get("uddg") ?? url.searchParams.get("q");
    if (redirect) {
      try { return new URL(redirect).toString(); } catch { return null; }
    }
  }
  return url.toString();
}

function aotyAlbumCandidate(value: string, text: string): { url: string; score: number } | null {
  const unwrapped = unwrapSearchResult(value);
  if (!unwrapped) return null;
  const url = normalizedUrl(unwrapped);
  if (!url || !["albumoftheyear.org", "www.albumoftheyear.org"].includes(url.hostname.toLowerCase())
    || !/^\/album\/\d+-[^/]+\.php$/i.test(url.pathname)) return null;
  const slug = url.pathname.match(/^\/album\/\d+-(.+)\.php$/i)?.[1]?.replace(/-/g, " ") ?? "";
  return { url: url.toString(), score: Math.max(scoreTitleSearchMatch(text, [slug]), scoreTitleSearchMatch(text, [url.pathname])) };
}

async function findAotyPageUrls(album: string, fetcher: typeof fetch, scrapePage: typeof fetchPublicPage): Promise<string[]> {
  const queries = [
    "https://www.bing.com/search?q=" + encodeURIComponent('site:albumoftheyear.org/album/ "' + album + '"'),
    "https://html.duckduckgo.com/html/?q=" + encodeURIComponent('site:albumoftheyear.org/album/ "' + album + '"'),
  ];
  for (const query of queries) {
    try {
      const page = await scrapePage(query, {
        fetchImpl: fetcher, includeLinks: true, includeHtml: true, includeText: false,
        timeoutMs: 10_000, retries: 0, maxResponseBytes: MAX_PAGE_BYTES,
      });
      const candidates = new Map<string, number>();
      for (const link of page.links ?? []) {
        const candidate = aotyAlbumCandidate(link.url, link.text);
        if (candidate) candidates.set(candidate.url, Math.max(candidates.get(candidate.url) ?? 0, candidate.score));
      }
      if (page.html) {
        const $ = load(page.html);
        $("a[href]").each((_, node) => {
          const candidate = aotyAlbumCandidate($(node).attr("href") ?? "", $(node).text());
          if (candidate) candidates.set(candidate.url, Math.max(candidates.get(candidate.url) ?? 0, candidate.score));
        });
      }
      const result = [...candidates.entries()].filter(([, score]) => score >= 700)
        .sort((left, right) => right[1] - left[1]).slice(0, 5).map(([url]) => url);
      if (result.length) return result;
    } catch {
      // Try another public search index if the first is unavailable.
    }
  }
  return [];
}

/** Parse only a verified Album of the Year album detail page and its album-specific streaming links. */
export function parseAotyAlbumPage(html: string, requestedAlbumName: string, pageUrl: string): AlbumLinkResult | null {
  if (!html) return null;
  const $ = load(html);
  const title = $(".albumHeadline h1.albumTitle, h1.albumTitle").first().text().replace(/\s+/g, " ").trim();
  if (!exactAlbumMatch(requestedAlbumName, title)) return null;
  const artist = $(".albumHeadline .artist").first().text().replace(/\s+/g, " ").trim() || null;
  const canonical = readString($('link[rel="canonical"]').attr("href"));
  const albumLink = normalizeAlbumPlatformUrl(canonical ?? pageUrl);
  if (!albumLink || albumLink.platform !== "Album of the Year") return null;

  const links = new Map<string, AlbumPlatformLink>();
  $("div.albumLinks a[href]").each((_, node) => {
    const link = normalizeAlbumPlatformUrl($(node).attr("href") ?? "");
    if (link) appendLinks(links, [link]);
  });
  appendLinks(links, [albumLink]);
  return {
    title,
    artist,
    links: [...links.values()].sort((left, right) =>
      PLATFORM_ORDER.indexOf(left.platform) - PLATFORM_ORDER.indexOf(right.platform)),
  };
}

async function discoverAotyAlbum(
  album: string,
  scope: AlbumLookupScope,
  fetcher: typeof fetch,
  scrapePage: typeof fetchPublicPage,
): Promise<AlbumLinkResult | null> {
  const candidates = await findAotyPageUrls(album, fetcher, scrapePage);
  for (const url of candidates) {
    try {
      const page = await scrapePage(url, {
        engine: "browser", includeHtml: true, includeText: true,
        maxTextChars: 8_000, timeoutMs: 30_000, retries: 0, cfBypass: true,
        cacheScope: { guildId: scope.guildId, userId: scope.userId },
      });
      const result = parseAotyAlbumPage(page.html ?? "", album, page.canonicalUrl || url);
      if (result) return result;
    } catch {
      // Keep other providers available when the optional AOTY browser source is blocked or offline.
    }
  }
  return null;
}

async function findLastFmAppleMusicLink(
  album: AlbumCandidate | undefined,
  fetcher: typeof fetch,
  scrapePage: typeof fetchPublicPage,
  scope: AlbumLookupScope,
): Promise<AlbumPlatformLink | null> {
  if (!album?.url) return null;
  try {
    const page = await scrapePage(album.url, {
      fetchImpl: fetcher, includeHtml: true, includeLinks: true, includeText: false,
      timeoutMs: REQUEST_TIMEOUT_MS, retries: 0,
      cacheScope: { guildId: scope.guildId, userId: scope.userId },
    });
    const links = new Map<string, AlbumPlatformLink>();
    for (const item of page.links ?? []) {
      const normalized = normalizeAlbumPlatformUrl(item.url);
      if (normalized?.platform === "Apple Music") appendLinks(links, [normalized]);
    }
    if (page.html) {
      const $ = load(page.html);
      $("a[href]").each((_, node) => {
        const normalized = normalizeAlbumPlatformUrl($(node).attr("href") ?? "");
        if (normalized?.platform === "Apple Music") appendLinks(links, [normalized]);
      });
    }
    return links.values().next().value ?? null;
  } catch {
    return null;
  }
}

/** Discover verified album-specific destinations. Failed providers are omitted; search/homepage URLs are never returned. */
export async function findAlbumLinks(
  albumName: string,
  config: BotConfig,
  scope: AlbumLookupScope,
  dependencies: AlbumLookupDependencies = {},
): Promise<AlbumLinkResult> {
  const album = albumName.trim().replace(/\s+/g, " ").slice(0, 200);
  if (!album) throw new Error("Enter an album name.");
  const fetcher = dependencies.fetcher ?? globalThis.fetch;
  const scrapePage = dependencies.scrapePage ?? fetchPublicPage;
  const safeScope = { guildId: scope.guildId.slice(0, 64), userId: scope.userId.slice(0, 64) };

  const [aoty, apple, deezer, lastFm, musicMatches] = await Promise.all([
    discoverAotyAlbum(album, safeScope, fetcher, scrapePage).catch(() => null),
    searchAppleMusic(album, fetcher).then(value => exactCandidates(album, value)).catch(() => []),
    searchDeezer(album, fetcher).then(value => exactCandidates(album, value)).catch(() => []),
    config.lastFmApiKey
      ? searchLastFm(album, config.lastFmApiKey, fetcher).then(value => exactCandidates(album, value)).catch(() => [])
      : Promise.resolve([] as AlbumCandidate[]),
    getMusicRuntime(config).searchAlbums(album).catch(() => []),
  ]);

  const musicCandidates: AlbumCandidate[] = musicMatches.map(match => ({
    title: match.title,
    artist: match.artist,
    url: match.url,
  }));
  const exactMusic = exactCandidates(album, musicCandidates);
  const anchorArtist = aoty?.artist ?? lastFm[0]?.artist ?? apple[0]?.artist
    ?? exactMusic[0]?.artist ?? deezer[0]?.artist ?? null;
  const matchesArtist = (candidate: AlbumCandidate): boolean => !anchorArtist
    || scoreTitleSearchMatch(anchorArtist, [candidate.artist ?? ""]) >= 650;
  const firstMatch = (candidates: AlbumCandidate[]): AlbumCandidate | undefined =>
    candidates.find(candidate => exactAlbumMatch(album, candidate.title) && matchesArtist(candidate));

  const links = new Map<string, AlbumPlatformLink>();
  if (aoty) appendLinks(links, aoty.links);
  const addCandidate = (candidate: AlbumCandidate | undefined): void => {
    if (!candidate?.url) return;
    const link = normalizeAlbumPlatformUrl(candidate.url);
    if (link) appendLinks(links, [link]);
  };

  for (const candidate of exactMusic) addCandidate(candidate);
  let appleCandidate = firstMatch(apple);
  addCandidate(appleCandidate);
  const lastFmCandidate = firstMatch(lastFm);
  addCandidate(lastFmCandidate);
  addCandidate(firstMatch(deezer));

  // If Apple catalogue search misses, use Last.fm's artist identity (or the best confirmed artist) for a second search.
  if (!links.has("Apple Music")) {
    const fallbackArtist = lastFmCandidate?.artist ?? anchorArtist;
    if (fallbackArtist) {
      const fallback = await searchAppleMusic(fallbackArtist + " " + album, fetcher)
        .then(value => exactCandidates(album, value)).catch(() => []);
      appleCandidate = fallback.find(matchesArtist);
      addCandidate(appleCandidate);
    }
  }

  // Last.fm album pages can expose a canonical Apple Music destination even when catalogue search does not.
  if (!links.has("Apple Music")) {
    const fallback = await findLastFmAppleMusicLink(lastFmCandidate, fetcher, scrapePage, safeScope);
    if (fallback) appendLinks(links, [fallback]);
  }

  const sorted = [...links.values()].sort((left, right) =>
    PLATFORM_ORDER.indexOf(left.platform) - PLATFORM_ORDER.indexOf(right.platform));
  return { title: album, artist: anchorArtist, links: sorted };
}
