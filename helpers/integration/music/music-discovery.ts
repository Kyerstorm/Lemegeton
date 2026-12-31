import type { BotConfig } from "@/helpers/runtime/config.js";
import { fetchWithProviderEgress } from "@/helpers/integration/provider-egress.js";
import { providerCacheOptions } from "@/helpers/integration/provider-http.js";

const MUSICBRAINZ_API = "https://musicbrainz.org/ws/2";
const LASTFM_API = "https://ws.audioscrobbler.com/2.0/";
const SETLISTFM_API = "https://api.setlist.fm/rest/1.0";
const USER_AGENT = "Lemegeton/3.0 (https://github.com/Kyerstorm/Lemegeton)";
const REQUEST_TIMEOUT_MS = 10_000;
const CACHE_TTL_MS = 15 * 60_000;

export type MusicArtistProviderLink = {
  provider: "spotify" | "youtube" | "soundcloud";
  url: string;
};

export type MusicArtistResult = {
  id: string;
  name: string;
  type: string | null;
  country: string | null;
  beginArea: string | null;
  beginDate: string | null;
  disambiguation: string | null;
  score: number | null;
  providerLinks: MusicArtistProviderLink[];
};

export type MusicLabelResult = {
  id: string;
  name: string;
  type: string | null;
  country: string | null;
  beginArea: string | null;
  beginDate: string | null;
  endDate: string | null;
  labelCode: string | null;
  disambiguation: string | null;
  score: number | null;
  sourceUrl: string;
};

export type MusicReleaseGroup = {
  id: string;
  title: string;
  artistCredit: string | null;
  type: string | null;
  secondaryTypes: string[];
  firstReleaseDate: string | null;
};

export type MusicReleaseType = "album" | "ep" | "single";

export type MusicChartEntry = {
  rank: number;
  title: string;
  artist: string;
  url: string | null;
  listeners: number | null;
  playcount: number | null;
  mbid: string | null;
};

export type MusicSetlist = {
  id: string;
  artist: string;
  venue: string;
  city: string | null;
  country: string | null;
  date: string | null;
  tour: string | null;
  songs: string[];
  url: string | null;
};

type JsonObject = Record<string, unknown>;

const cache = new Map<string, { expiresAt: number; value: unknown }>();
let musicBrainzQueue: Promise<void> = Promise.resolve();
let musicBrainzNextRequestAt = 0;

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : null;
}

function string(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function number(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function providerLinks(value: unknown): MusicArtistProviderLink[] {
  if (!Array.isArray(value)) return [];
  const found = new Map<MusicArtistProviderLink["provider"], string>();
  for (const raw of value) {
    const relation = object(raw);
    const resource = string(object(relation?.url)?.resource);
    if (!resource) continue;
    let url: URL;
    try { url = new URL(resource); } catch { continue; }
    if (url.protocol !== "https:" || url.username || url.password || url.port) continue;
    const host = url.hostname.toLowerCase();
    let provider: MusicArtistProviderLink["provider"] | null = null;
    if (host === "open.spotify.com" && /^\/artist\/[A-Za-z0-9]{10,40}\/?$/.test(url.pathname)) {
      provider = "spotify";
    } else if ((host === "youtube.com" || host === "www.youtube.com")
      && (/^\/channel\/UC[A-Za-z0-9_-]{20,30}\/?$/.test(url.pathname)
        || /^\/@[A-Za-z0-9._-]{3,30}\/?$/.test(url.pathname))) {
      provider = "youtube";
    } else if ((host === "soundcloud.com" || host === "www.soundcloud.com")
      && /^\/[A-Za-z0-9_-]{2,100}\/?$/.test(url.pathname)
      && !["discover", "you", "stream", "upload"].includes(url.pathname.split("/")[1]?.toLowerCase() ?? "")) {
      provider = "soundcloud";
    }
    if (provider && !found.has(provider)) found.set(provider, url.toString());
  }
  return [...found.entries()].map(([provider, url]) => ({ provider, url }));
}

function cached<T>(key: string): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.value as T;
}

function remember<T>(key: string, value: T): T {
  if (cache.size >= 300) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

async function fetchJson(url: URL, headers: Record<string, string> = {}, fetcher: typeof fetch = globalThis.fetch): Promise<unknown> {
  const response = await fetchWithProviderEgress(fetcher, url, {
    headers: { Accept: "application/json", "User-Agent": USER_AGENT, ...headers },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error("Music provider returned HTTP " + response.status + ".");
  return response.json() as Promise<unknown>;
}

async function cachedJson(url: URL, headers: Record<string, string> = {}, fetcher: typeof fetch = globalThis.fetch): Promise<unknown> {
  const key = providerCacheOptions("music-discovery-local", url, CACHE_TTL_MS / 1000).key;
  const hit = cached<unknown>(key);
  if (hit !== null) return hit;
  return remember(key, await fetchJson(url, headers, fetcher));
}

async function musicBrainzJson(path: string, fetcher: typeof fetch = globalThis.fetch, minimumIntervalMs = 1_100): Promise<unknown> {
  const url = MUSICBRAINZ_API + path;
  const hit = cached<unknown>(url);
  if (hit !== null) return hit;

  const task = musicBrainzQueue.then(async () => {
    const wait = Math.max(0, musicBrainzNextRequestAt - Date.now());
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    const queuedHit = cached<unknown>(url);
    if (queuedHit !== null) return queuedHit;
    musicBrainzNextRequestAt = Date.now() + minimumIntervalMs;
    const result = await fetchJson(new URL(url), {}, fetcher);
    return remember(url, result);
  });
  musicBrainzQueue = task.then(() => undefined, () => undefined);
  return task;
}

export function parseMusicBrainzArtists(payload: unknown): MusicArtistResult[] {
  const artists = object(payload)?.artists;
  if (!Array.isArray(artists)) return [];
  return artists.flatMap(entry => {
    const artist = object(entry);
    const id = string(artist?.id);
    const name = string(artist?.name);
    if (!artist || !id || !name) return [];
    const lifeSpan = object(artist["life-span"]);
    const beginArea = object(artist["begin-area"]);
    return [{
      id,
      name,
      type: string(artist.type),
      country: string(artist.country),
      beginArea: string(beginArea?.name),
      beginDate: string(lifeSpan?.begin),
      disambiguation: string(artist.disambiguation),
      score: number(artist.score),
      providerLinks: providerLinks(artist.relations),
    }];
  });
}

export function parseMusicBrainzLabels(payload: unknown): MusicLabelResult[] {
  const labels = object(payload)?.labels;
  if (!Array.isArray(labels)) return [];
  return labels.flatMap(entry => {
    const label = object(entry);
    const id = string(label?.id);
    const name = string(label?.name);
    if (!label || !id || !/^[0-9a-f-]{36}$/i.test(id) || !name) return [];
    const lifeSpan = object(label["life-span"]);
    const beginArea = object(label["begin-area"]);
    return [{
      id,
      name,
      type: string(label.type),
      country: string(label.country),
      beginArea: string(beginArea?.name),
      beginDate: string(lifeSpan?.begin),
      endDate: string(lifeSpan?.end),
      labelCode: string(label["label-code"]),
      disambiguation: string(label.disambiguation),
      score: number(label.score),
      sourceUrl: "https://musicbrainz.org/label/" + id,
    }];
  }).slice(0, 10);
}

export function parseMusicBrainzReleaseGroups(payload: unknown): MusicReleaseGroup[] {
  const groups = object(payload)?.["release-groups"];
  if (!Array.isArray(groups)) return [];
  return groups.flatMap(entry => {
    const group = object(entry);
    const id = string(group?.id);
    const title = string(group?.title);
    if (!group || !id || !title) return [];
    const secondaryTypes = Array.isArray(group["secondary-types"])
      ? group["secondary-types"].filter((value): value is string => typeof value === "string")
      : [];
    const artistCredit = Array.isArray(group["artist-credit"])
      ? group["artist-credit"].map(entry => {
        const credit = object(entry);
        return string(credit?.name) ?? string(object(credit?.artist)?.name);
      }).filter((value): value is string => value !== null).join("")
      : null;
    return [{
      id,
      title,
      artistCredit: artistCredit || null,
      type: string(group["primary-type"]),
      secondaryTypes,
      firstReleaseDate: string(group["first-release-date"]),
    }];
  });
}

export function parseLastFmChart(payload: unknown, kind: "artists" | "tracks"): MusicChartEntry[] {
  const root = object(payload);
  const collection = object(root?.[kind]);
  const entries = collection?.[kind === "artists" ? "artist" : "track"];
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry, index) => {
    const item = object(entry);
    const artist = kind === "artists" ? item : object(item?.artist);
    const title = string(kind === "artists" ? item?.name : item?.name);
    const artistName = string(artist?.name);
    if (!item || !title || !artistName) return [];
    return [{
      rank: number(item["@attr"] && object(item["@attr"])?.rank) ?? index + 1,
      title,
      artist: artistName,
      url: string(item.url),
      listeners: number(item.listeners),
      playcount: number(item.playcount),
      mbid: string(item.mbid) ?? string(artist?.mbid),
    }];
  });
}

export function parseSetlistFmSetlists(payload: unknown): MusicSetlist[] {
  const setlists = object(payload)?.setlist;
  if (!Array.isArray(setlists)) return [];
  return setlists.flatMap(entry => {
    const setlist = object(entry);
    const artist = object(setlist?.artist);
    const venue = object(setlist?.venue);
    const city = object(venue?.city);
    const id = string(setlist?.id);
    const artistName = string(artist?.name);
    const venueName = string(venue?.name);
    if (!setlist || !id || !artistName || !venueName) return [];
    const sets = Array.isArray(setlist.set) ? setlist.set : [];
    const songs = sets.flatMap(set => {
      const songSet = object(set);
      return Array.isArray(songSet?.song)
        ? songSet.song.flatMap(song => {
          const name = string(object(song)?.name);
          return name ? [name] : [];
        })
        : [];
    });
    return [{
      id,
      artist: artistName,
      venue: venueName,
      city: string(city?.name),
      country: string(object(city?.country)?.name),
      date: string(setlist.eventDate),
      tour: string(object(setlist.tour)?.name),
      songs,
      url: string(setlist.url),
    }];
  });
}


export interface MusicSimilarTrack {
  title: string;
  artist: string;
  match: number | null;
  url: string;
}

export interface MusicSimilarAlbum {
  title: string;
  artist: string;
  url: string;
  sharedTags: string[];
}

export interface MusicSimilarResult {
  tracks: MusicSimilarTrack[];
  albums: MusicSimilarAlbum[];
  sourceTags: string[];
}

export function parseLastFmAlbumInfo(payload: unknown): {
  tracks: Array<{ title: string; artist: string }>;
  tags: string[];
} {
  const album = object(object(payload)?.album);
  if (!album) return { tracks: [], tags: [] };
  const tracksRoot = object(album.tracks);
  const rawTracks = tracksRoot?.track;
  const tracks = (Array.isArray(rawTracks) ? rawTracks : rawTracks ? [rawTracks] : [])
    .flatMap(value => {
      const track = object(value);
      const title = string(track?.name);
      const artist = string(track?.artist) ?? string(object(track?.artist)?.name);
      return title && artist ? [{ title, artist }] : [];
    });
  const tagsRoot = object(album.tags);
  const rawTags = object(tagsRoot?.toptags)?.tag;
  const tags = (Array.isArray(rawTags) ? rawTags : rawTags ? [rawTags] : [])
    .flatMap(value => {
      const name = string(object(value)?.name);
      return name ? [name.toLocaleLowerCase("en")] : [];
    });
  return { tracks: tracks.slice(0, 20), tags: [...new Set(tags)].slice(0, 12) };
}

function lastFmAlbumUrl(value: unknown): string | null {
  const raw = string(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!["last.fm", "www.last.fm"].includes(url.hostname.toLowerCase())) return null;
    if (!url.pathname.startsWith("/music/")) return null;
    url.protocol = "https:";
    url.hostname = "www.last.fm";
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

export function parseLastFmSimilarTracks(payload: unknown): MusicSimilarTrack[] {
  const entries = object(object(payload)?.similartracks)?.track;
  const list = Array.isArray(entries) ? entries : entries ? [entries] : [];
  return list.flatMap(value => {
    const track = object(value);
    const title = string(track?.name);
    const artistValue = track?.artist;
    const artist = string(artistValue) ?? string(object(artistValue)?.name);
    const url = lastFmAlbumUrl(track?.url);
    if (!track || !title || !artist || !url) return [];
    return [{ title, artist, match: number(track.match), url }];
  }).slice(0, 20);
}

export function parseLastFmTagTopAlbums(payload: unknown, tag: string): Array<MusicSimilarAlbum> {
  const entries = object(object(payload)?.albums)?.album;
  const list = Array.isArray(entries) ? entries : entries ? [entries] : [];
  return list.flatMap(value => {
    const album = object(value);
    const title = string(album?.name);
    const artist = string(object(album?.artist)?.name) ?? string(album?.artist);
    const url = lastFmAlbumUrl(album?.url);
    if (!album || !title || !artist || !url) return [];
    return [{ title, artist, url, sharedTags: [tag.toLocaleLowerCase("en")] }];
  }).slice(0, 20);
}

export class MusicDiscovery {
  constructor(
    private readonly config: BotConfig,
    private readonly fetcher: typeof fetch = globalThis.fetch,
    private readonly musicBrainzMinimumIntervalMs = 1_100,
  ) {}

  providerStatus(): { musicbrainz: boolean; lastfm: boolean; setlistfm: boolean } {
    return {
      musicbrainz: true,
      lastfm: Boolean(this.config.lastFmApiKey && this.config.lastFmNonCommercialConfirmed),
      setlistfm: Boolean(this.config.setlistFmApiKey && this.config.setlistFmNonCommercialConfirmed),
    };
  }

  async searchArtists(query: string): Promise<MusicArtistResult[]> {
    const term = query.trim();
    if (!term || term.length > 100) return [];
    const phrase = term.replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
    const params = new URLSearchParams({ query: "artist:\"" + phrase + "\"", fmt: "json", limit: "5" });
    const result = await musicBrainzJson("/artist?" + params.toString(), this.fetcher, this.musicBrainzMinimumIntervalMs);
    return parseMusicBrainzArtists(result);
  }

  async artist(id: string): Promise<MusicArtistResult | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const result = await musicBrainzJson("/artist/" + encodeURIComponent(id) + "?inc=url-rels&fmt=json", this.fetcher, this.musicBrainzMinimumIntervalMs);
    const parsed = parseMusicBrainzArtists({ artists: [result] });
    return parsed[0] ?? null;
  }

  async discography(id: string, offset = 0): Promise<MusicReleaseGroup[]> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return [];
    const params = new URLSearchParams({
      artist: id,
      type: "album|ep|single|compilation",
      fmt: "json",
      limit: "10",
      offset: String(Math.max(0, Math.min(500, Math.floor(offset)))),
    });
    const result = await musicBrainzJson("/release-group?" + params.toString(), this.fetcher, this.musicBrainzMinimumIntervalMs);
    return parseMusicBrainzReleaseGroups(result);
  }

  async searchReleaseGroups(
    query: string,
    scope: "recent" | "upcoming" = "recent",
    type: MusicReleaseType | "all" = "all",
  ): Promise<MusicReleaseGroup[]> {
    const term = query.trim().replace(/\s+/g, " ").slice(0, 100);
    if (term.length < 2) return [];
    const today = new Date().toISOString().slice(0, 10);
    const end = new Date(Date.now() + 366 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const start = scope === "upcoming"
      ? today
      : new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const phrase = term.replace(/[+\-!(){}\[\]^"~*?:\/\\&|]/g, "\\$&");
    const clauses = [
      '(releasegroup:"' + phrase + '" OR artistname:"' + phrase + '")',
      "firstreleasedate:[" + start + " TO " + (scope === "upcoming" ? end : today) + "]",
      ...(type === "all" ? [] : ["primarytype:" + (type === "ep" ? "EP" : type === "album" ? "Album" : "Single")]),
    ];
    const params = new URLSearchParams({ query: clauses.join(" AND "), fmt: "json", limit: "50", offset: "0" });
    const groups = parseMusicBrainzReleaseGroups(await musicBrainzJson(
      "/release-group?" + params.toString(),
      this.fetcher,
      this.musicBrainzMinimumIntervalMs,
    ));
    return groups
      .filter(group => {
        const date = group.firstReleaseDate;
        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
        if (scope === "upcoming") return date > today && date <= end;
        return date >= start && date <= today;
      })
      .filter(group => type === "all" || group.type?.toLocaleLowerCase("en-US") === type)
      .sort((left, right) => scope === "upcoming"
        ? (left.firstReleaseDate ?? "").localeCompare(right.firstReleaseDate ?? "")
        : (right.firstReleaseDate ?? "").localeCompare(left.firstReleaseDate ?? ""))
      .slice(0, 20);
  }

  async recentReleases(
    artistId: string,
    type: MusicReleaseType | "all" = "all",
    scope: "recent" | "upcoming" = "recent",
  ): Promise<MusicReleaseGroup[]> {
    if (!/^[0-9a-f-]{36}$/i.test(artistId)) return [];

    const currentYear = new Date().getUTCFullYear();
    const firstYear = currentYear - 1;
    const today = new Date().toISOString().slice(0, 10);
    const end = new Date(Date.now() + 366 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const primaryType = type === "all" ? null : type === "album" ? "Album" : type === "ep" ? "EP" : "Single";
    const dateRange = scope === "upcoming" ? "[" + today + " TO " + end + "]" : "[" + firstYear + " TO " + today + "]";
    const clauses = [
      "arid:" + artistId,
      "firstreleasedate:" + dateRange,
      ...(primaryType ? ["primarytype:" + primaryType] : []),
    ];
    const params = new URLSearchParams({
      query: clauses.join(" AND "),
      fmt: "json",
      limit: "100",
      offset: "0",
    });
    const payload = await musicBrainzJson(
      "/release-group?" + params.toString(),
      this.fetcher,
      this.musicBrainzMinimumIntervalMs,
    );

    return parseMusicBrainzReleaseGroups(payload)
      .filter(group => {
        const date = group.firstReleaseDate;
        if (!date || !/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(date)) return false;
        if (scope === "upcoming") return date.length === 10 && date > today && date <= end;
        const year = Number(date.slice(0, 4));
        if (year < firstYear || year > currentYear) return false;
        if (date.length >= 7 && date.slice(0, 7) > today.slice(0, 7)) return false;
        if (date.length === 10 && date > today) return false;
        return type === "all" || group.type?.toLocaleLowerCase("en-US") === type;
      })
      .filter(group => scope === "upcoming" || type === "all" || group.type?.toLocaleLowerCase("en-US") === type)
      .sort((left, right) => scope === "upcoming"
        ? (left.firstReleaseDate ?? "").localeCompare(right.firstReleaseDate ?? "")
          || left.title.localeCompare(right.title, "en")
        : (right.firstReleaseDate ?? "").localeCompare(left.firstReleaseDate ?? "")
          || left.title.localeCompare(right.title, "en"))
      .slice(0, 100);
  }

  async searchLabels(query: string): Promise<MusicLabelResult[]> {
    const term = query.trim();
    if (term.length < 2 || term.length > 100) return [];
    const phrase = term.replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
    const params = new URLSearchParams({ query: 'label:"' + phrase + '"', fmt: "json", limit: "10" });
    return parseMusicBrainzLabels(await musicBrainzJson("/label?" + params.toString(), this.fetcher, this.musicBrainzMinimumIntervalMs));
  }

  async label(id: string): Promise<MusicLabelResult | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const result = await musicBrainzJson("/label/" + encodeURIComponent(id) + "?fmt=json", this.fetcher, this.musicBrainzMinimumIntervalMs);
    return parseMusicBrainzLabels({ labels: [result] })[0] ?? null;
  }

  async charts(kind: "artists" | "tracks"): Promise<MusicChartEntry[]> {
    const apiKey = this.config.lastFmApiKey;
    if (!apiKey || !this.providerStatus().lastfm) throw new Error("Last.fm requires an API key and LASTFM_NONCOMMERCIAL_CONFIRMED=true.");
    const url = new URL(LASTFM_API);
    url.search = new URLSearchParams({
      method: kind === "artists" ? "chart.gettopartists" : "chart.gettoptracks",
      api_key: apiKey,
      format: "json",
      limit: "10",
      page: "1",
    }).toString();
    return parseLastFmChart(await cachedJson(url, {}, this.fetcher), kind);
  }

  async setlists(artistMbid: string, page = 1): Promise<MusicSetlist[]> {
    const apiKey = this.config.setlistFmApiKey;
    if (!apiKey || !this.providerStatus().setlistfm) throw new Error("setlist.fm requires an API key and SETLISTFM_NONCOMMERCIAL_CONFIRMED=true.");
    if (!/^[0-9a-f-]{36}$/i.test(artistMbid)) return [];
    const url = new URL(SETLISTFM_API + "/artist/" + encodeURIComponent(artistMbid) + "/setlists");
    url.searchParams.set("p", String(Math.max(1, Math.min(20, Math.floor(page)))));
    return parseSetlistFmSetlists(await cachedJson(url, { "x-api-key": apiKey }, this.fetcher));
  }

  async similarMusic(artist: string, album: string): Promise<MusicSimilarResult> {
    const artistName = artist.trim().slice(0, 150);
    const albumName = album.trim().slice(0, 180);
    if (!artistName || !albumName) throw new Error("Provide an album title and artist.");
    const apiKey = this.config.lastFmApiKey;
    if (!apiKey || !this.providerStatus().lastfm) throw new Error("Last.fm requires an API key and LASTFM_NONCOMMERCIAL_CONFIRMED=true.");

    const infoUrl = new URL(LASTFM_API);
    infoUrl.search = new URLSearchParams({
      method: "album.getInfo",
      artist: artistName,
      album: albumName,
      api_key: apiKey,
      format: "json",
      autocorrect: "1",
    }).toString();
    const info = parseLastFmAlbumInfo(await cachedJson(infoUrl, {}, this.fetcher));

    const trackRequests = info.tracks.slice(0, 3).map(async track => {
      const url = new URL(LASTFM_API);
      url.search = new URLSearchParams({
        method: "track.getSimilar",
        artist: track.artist,
        track: track.title,
        api_key: apiKey,
        format: "json",
        autocorrect: "1",
        limit: "10",
      }).toString();
      return parseLastFmSimilarTracks(await cachedJson(url, {}, this.fetcher));
    });
    const tagRequests = info.tags.slice(0, 3).map(async tag => {
      const url = new URL(LASTFM_API);
      url.search = new URLSearchParams({
        method: "tag.getTopAlbums",
        tag,
        api_key: apiKey,
        format: "json",
        limit: "15",
      }).toString();
      return parseLastFmTagTopAlbums(await cachedJson(url, {}, this.fetcher), tag);
    });
    const [trackResults, albumResults] = await Promise.all([
      Promise.all(trackRequests),
      Promise.all(tagRequests),
    ]);

    const trackMap = new Map<string, MusicSimilarTrack & { sources: number }>();
    for (const result of trackResults) {
      for (const track of result) {
        const key = (track.artist + "\u0000" + track.title).toLocaleLowerCase("en");
        const current = trackMap.get(key);
        if (!current) trackMap.set(key, { ...track, sources: 1 });
        else {
          current.sources += 1;
          if ((track.match ?? 0) > (current.match ?? 0)) current.match = track.match;
        }
      }
    }
    const sourceTrackKeys = new Set(info.tracks.map(track =>
      (track.artist + "\u0000" + track.title).toLocaleLowerCase("en")));
    const tracks = [...trackMap.entries()]
      .filter(([key]) => !sourceTrackKeys.has(key))
      .map(([, track]) => track)
      .sort((left, right) => right.sources - left.sources || (right.match ?? 0) - (left.match ?? 0))
      .slice(0, 8)
      .map(({ sources: _sources, ...track }) => track);

    const albumMap = new Map<string, MusicSimilarAlbum>();
    for (const result of albumResults) {
      for (const candidate of result) {
        const key = (candidate.artist + "\u0000" + candidate.title).toLocaleLowerCase("en");
        const current = albumMap.get(key);
        if (current) {
          if (!current.sharedTags.includes(candidate.sharedTags[0]!)) current.sharedTags.push(candidate.sharedTags[0]!);
        } else albumMap.set(key, candidate);
      }
    }
    const sourceAlbumKey = (artistName + "\u0000" + albumName).toLocaleLowerCase("en");
    const albums = [...albumMap.entries()]
      .filter(([key]) => key !== sourceAlbumKey)
      .map(([, candidate]) => candidate)
      .sort((left, right) => right.sharedTags.length - left.sharedTags.length
        || left.title.localeCompare(right.title))
      .slice(0, 8);

    return { tracks, albums, sourceTags: info.tags };
  }

}
