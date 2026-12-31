import { createHash } from "node:crypto";
import { emoji } from "@/helpers/emoji.js";
import {
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  TextChannel,
  type Client,
} from "discord.js";
import { query, transaction } from "@/src/utility/database/libsql/database.js";
import type { BotConfig } from "@/helpers/runtime/config.js";
import { fetchWithProviderEgress } from "@/helpers/integration/provider-egress.js";
import { logger } from "@/helpers/runtime/logger.js";
import { isFeatureEnabled } from "@/helpers/runtime/settings.js";

export type MusicProvider = "spotify" | "youtube" | "soundcloud";

export interface MusicAlbumSearchResult {
  provider: "spotify" | "soundcloud";
  title: string;
  artist: string;
  url: string;
  release_date: string | null;
  release_date_precision: "day" | "month" | "year" | null;
  kind: "album" | "single" | "compilation" | null;
}

export type MusicReleaseKind = "album" | "ep" | "single" | "compilation" | "track" | "video";
export type MusicNotificationMode = "individual" | "digest";

export interface MusicProviderState {
  status: "not_checked" | "healthy" | "rate_limited" | "error" | "unavailable";
  last_attempt_at: string | null;
  last_success_at: string | null;
  retry_at: string | null;
  failures: number;
  seeded: boolean;
  last_error: string | null;
}

export type MusicProviderStateMap = Partial<Record<MusicProvider, MusicProviderState>>;

export interface MusicRelease {
  provider: MusicProvider;
  release_id: string;
  artist: string;
  title: string;
  url: string;
  release_date: string | null;
  release_date_precision?: "day" | "month" | "year" | null;
  image_url: string | null;
  description: string | null;
  kind: string;
}

export interface MusicCatalogueArtist {
  provider: MusicProvider;
  providerId: string;
  name: string;
  url: string;
  summary: string | null;
  imageUrl: string | null;
}

export interface MusicTracker {
  id: string;
  guild_id: string;
  channel_id: string;
  artist_name: string;
  providers: MusicProvider[];
  spotify_target: string | null;
  youtube_target: string | null;
  soundcloud_target: string | null;
  mention_mode: "user" | "role" | "none";
  mention_user_id: string | null;
  mention_role_id: string | null;
  enabled: boolean;
  created_by: string;
  created_at: string;
  last_checked_at: string | null;
  last_success_at: string | null;
  last_notification_at: string | null;
  next_check_at: string | null;
  release_types: MusicReleaseKind[];
  notification_mode: MusicNotificationMode;
  provider_state: MusicProviderStateMap;
  seen_ids: string[];
}

export interface ResolvedMusicArtist {
  providers: MusicProvider[];
  spotify_target: string | null;
  youtube_target: string | null;
  soundcloud_target: string | null;
}

interface MusicTrackerRow {
  id: string;
  guild_id: string;
  channel_id: string;
  artist_name: string;
  providers: string[];
  spotify_target: string | null;
  youtube_target: string | null;
  soundcloud_target: string | null;
  mention_mode: string;
  mention_user_id: string | null;
  mention_role_id: string | null;
  enabled: boolean;
  created_by: string;
  created_at: Date | string;
  last_checked_at: Date | string | null;
  last_success_at: Date | string | null;
  last_notification_at: Date | string | null;
  next_check_at: Date | string | null;
  release_types: string[] | null;
  notification_mode: string;
  provider_state: string | null;
  seen_ids: string[] | null;
}

const MAX_TRACKERS_PER_GUILD = 25;
const MAX_SEEN_IDS = 75;
const REQUEST_TIMEOUT_MS = 15_000;

function musicCacheKey(provider: string, path: string, params: Record<string, string>): string {
  const stableParams = Object.entries(params).sort(([left], [right]) => left.localeCompare(right));
  return createHash("sha256").update(JSON.stringify([provider, path, stableParams])).digest("hex");
}
const SPOTIFY_API = "https://api.spotify.com/v1";
const SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token";
const YOUTUBE_API = "https://www.googleapis.com/youtube/v3";
const SOUNDCLOUD_API = "https://api.soundcloud.com";
const SOUNDCLOUD_TOKEN_URL = "https://secure.soundcloud.com/oauth/token";

export class MusicProviderError extends Error {
  constructor(
    readonly provider: MusicProvider,
    readonly statusCode: number | null,
    readonly code: string,
  ) {
    super(provider + " request failed (" + code + ").");
    this.name = "MusicProviderError";
  }
}

function timestampString(value: Date | string | null): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

function isMusicProvider(value: string): value is MusicProvider {
  return value === "spotify" || value === "youtube" || value === "soundcloud";
}

const MUSIC_RELEASE_TYPES: readonly MusicReleaseKind[] = ["album", "ep", "single", "compilation", "track", "video"];
const DEFAULT_MUSIC_RELEASE_TYPES: MusicReleaseKind[] = [...MUSIC_RELEASE_TYPES];

export function isMusicReleaseKind(value: unknown): value is MusicReleaseKind {
  return typeof value === "string" && MUSIC_RELEASE_TYPES.includes(value as MusicReleaseKind);
}

export function normalizeMusicReleaseTypes(value: unknown): MusicReleaseKind[] {
  const selected = Array.isArray(value)
    ? [...new Set(value.filter(isMusicReleaseKind))]
    : [];
  return selected.length ? selected : [...DEFAULT_MUSIC_RELEASE_TYPES];
}

function defaultProviderState(): MusicProviderState {
  return {
    status: "not_checked",
    last_attempt_at: null,
    last_success_at: null,
    retry_at: null,
    failures: 0,
    seeded: false,
    last_error: null,
  };
}

export function parseMusicProviderState(value: string | null): MusicProviderStateMap {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const source = parsed as Record<string, unknown>;
    const result: MusicProviderStateMap = {};
    for (const provider of ["spotify", "youtube", "soundcloud"] as const) {
      const raw = source[provider];
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const item = raw as Record<string, unknown>;
      const status = item.status;
      result[provider] = {
        status: status === "healthy" || status === "rate_limited" || status === "error" || status === "unavailable"
          ? status : "not_checked",
        last_attempt_at: typeof item.last_attempt_at === "string" ? item.last_attempt_at : null,
        last_success_at: typeof item.last_success_at === "string" ? item.last_success_at : null,
        retry_at: typeof item.retry_at === "string" ? item.retry_at : null,
        failures: Number.isSafeInteger(item.failures) && Number(item.failures) >= 0 ? Number(item.failures) : 0,
        seeded: item.seeded === true,
        last_error: typeof item.last_error === "string" ? item.last_error.slice(0, 80) : null,
      };
    }
    return result;
  } catch {
    return {};
  }
}

export function musicRetryDelayMs(
  failures: number,
  pollIntervalMinutes: number,
  jitter = 0,
): number {
  const count = Math.max(1, Math.min(12, Math.floor(failures)));
  const base = Math.max(1, Math.min(60, Math.floor(pollIntervalMinutes))) * 60_000;
  const exponential = Math.min(6 * 60 * 60_000, base * (2 ** (count - 1)));
  const spread = Math.max(0, Math.min(0.15, Number.isFinite(jitter) ? jitter : 0));
  return Math.round(exponential * (1 + spread));
}

export function musicPollJitter(guildId: string, trackerId: string): number {
  let hash = 0x811c9dc5;
  for (const character of guildId + ":" + trackerId) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193);
  }
  return (hash >>> 0) / 0x1_0000_0000 * 0.15;
}

export function nextMusicCheckAt(
  now: number,
  pollIntervalMinutes: number,
  jitter: number,
  providerState: MusicProviderStateMap,
): string {
  const interval = Math.max(1, Math.min(60, Math.floor(pollIntervalMinutes))) * 60_000;
  const normal = now + Math.round(interval * (1 + Math.max(0, Math.min(0.15, jitter))));
  const states = Object.values(providerState).filter((state): state is MusicProviderState => Boolean(state));
  const retries = states
    .map(state => state.retry_at ? Date.parse(state.retry_at) : NaN)
    .filter(value => Number.isFinite(value) && value > now);
  const allCoolingDown = states.length > 0 && retries.length === states.length;
  return new Date(allCoolingDown ? Math.min(...retries) : normal).toISOString();
}

function toTracker(row: MusicTrackerRow): MusicTracker {
  return {
    id: String(row.id),
    guild_id: String(row.guild_id),
    channel_id: String(row.channel_id),
    artist_name: row.artist_name,
    providers: Array.isArray(row.providers) ? row.providers.filter(isMusicProvider) : [],
    spotify_target: row.spotify_target,
    youtube_target: row.youtube_target,
    soundcloud_target: row.soundcloud_target,
    mention_mode: row.mention_mode === "role" || row.mention_mode === "none" ? row.mention_mode : "user",
    mention_user_id: row.mention_user_id ? String(row.mention_user_id) : null,
    mention_role_id: row.mention_role_id ? String(row.mention_role_id) : null,
    enabled: Boolean(row.enabled),
    created_by: String(row.created_by),
    created_at: timestampString(row.created_at) ?? new Date(0).toISOString(),
    last_checked_at: timestampString(row.last_checked_at),
    last_success_at: timestampString(row.last_success_at),
    last_notification_at: timestampString(row.last_notification_at),
    next_check_at: timestampString(row.next_check_at),
    release_types: normalizeMusicReleaseTypes(row.release_types),
    notification_mode: row.notification_mode === "digest" ? "digest" : "individual",
    provider_state: parseMusicProviderState(row.provider_state),
    seen_ids: Array.isArray(row.seen_ids) ? row.seen_ids.map(String).slice(-MAX_SEEN_IDS) : [],
  };
}

const TRACKER_SELECT =
  "SELECT music_trackers.id, music_trackers.guild_id::text, music_trackers.channel_id::text, music_trackers.artist_name, music_trackers.providers, " +
  "music_trackers.spotify_target, music_trackers.youtube_target, music_trackers.soundcloud_target, music_trackers.mention_mode, " +
  "music_trackers.mention_user_id::text, music_trackers.mention_role_id::text, music_trackers.enabled, music_trackers.created_by::text, " +
  "music_trackers.created_at, music_trackers.last_checked_at, music_trackers.last_success_at, music_trackers.last_notification_at, " +
  "music_trackers.next_check_at, music_trackers.release_types, music_trackers.notification_mode, music_trackers.provider_state, " +
  "music_trackers.seen_ids FROM music_trackers ";

export function cleanMusicText(value: unknown, maximum = 1024): string {
  const text = String(value ?? "")
    .replace(/@everyone/gi, "@\u200beveryone")
    .replace(/@here/gi, "@\u200bhere")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .replace(/([\\\x60*_{}\[\]()#+\-.!|])/g, "\\$1");
  return text.length > maximum ? text.slice(0, Math.max(0, maximum - 3)) + "..." : text;
}

export function extractSpotifyArtistId(value: string): string | null {
  const input = value.trim();
  if (/^[A-Za-z0-9]{10,30}$/.test(input)) return input;
  try {
    const url = new URL(input);
    if (!/(^|\.)spotify\.com$/i.test(url.hostname)) return null;
    const match = url.pathname.match(/^\/artist\/([A-Za-z0-9]{10,30})\/?$/i);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export function extractYoutubeChannelId(value: string): string | null {
  const input = value.trim();
  if (/^UC[A-Za-z0-9_-]{20,30}$/.test(input)) return input;
  try {
    const url = new URL(input);
    if (!/(^|\.)youtube\.com$/i.test(url.hostname)) return null;
    const match = url.pathname.match(/^\/channel\/(UC[A-Za-z0-9_-]{20,30})\/?$/i);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export function extractYoutubeHandle(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (!/(^|\.)youtube\.com$/i.test(url.hostname)) return null;
    const match = url.pathname.match(/^\/@([A-Za-z0-9_.-]{2,100})\/?$/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export function extractSoundCloudUserId(value: string): string | null {
  const match = value.match(/soundcloud:users:(\d+)/i);
  return match?.[1] ?? null;
}

function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, digits: string) => {
      const code = Number.parseInt(digits, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, digits: string) => {
      const code = Number.parseInt(digits, 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function readXmlTag(block: string, tag: string): string | null {
  const match = block.match(new RegExp("<" + tag + "\\b[^>]*>([\\s\\S]*?)</" + tag + ">", "i"));
  if (!match?.[1]) return null;
  return decodeXml(match[1].trim()).replace(/[<>]/g, "").trim() || null;
}

export function parseSoundCloudFeed(xml: string, artist: string): MusicRelease[] {
  const items = [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].slice(0, 5);
  const releases: MusicRelease[] = [];
  for (const item of items) {
    const block = item[1] ?? "";
    const title = readXmlTag(block, "title");
    const link = readXmlTag(block, "link");
    const guid = readXmlTag(block, "guid");
    const published = readXmlTag(block, "pubDate");
    if (!link) continue;
    try {
      const url = new URL(link);
      if (url.protocol !== "https:" || !/(^|\.)soundcloud\.com$/i.test(url.hostname)) continue;
      const date = published ? new Date(published) : null;
      releases.push({
        provider: "soundcloud",
        release_id: guid || url.toString(),
        artist,
        title: title || "New Track",
        url: url.toString(),
        release_date: date && Number.isFinite(date.getTime()) ? date.toISOString() : published,
        image_url: null,
        description: null,
        kind: "track",
      });
    } catch {
      continue;
    }
  }
  return releases;
}

export function musicReleaseKey(release: Pick<MusicRelease, "provider" | "release_id">): string {
  return release.provider + ":" + release.release_id;
}

export async function listMusicTrackers(guildId: string): Promise<MusicTracker[]> {
  const rows = await query<MusicTrackerRow>(
    TRACKER_SELECT + "WHERE music_trackers.guild_id = $1 ORDER BY music_trackers.created_at DESC, music_trackers.id",
    [guildId],
  );
  return rows.map(toTracker);
}

export async function getMusicTracker(guildId: string, trackerId: string): Promise<MusicTracker | null> {
  const rows = await query<MusicTrackerRow>(
    TRACKER_SELECT + "WHERE music_trackers.guild_id = $1 AND music_trackers.id = $2 LIMIT 1",
    [guildId, trackerId],
  );
  return rows[0] ? toTracker(rows[0]) : null;
}

export async function addMusicTracker(tracker: MusicTracker): Promise<void> {
  await transaction(async client => {
    const count = await client.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM music_trackers WHERE guild_id = $1",
      [tracker.guild_id],
    );
    if (Number(count.rows[0]?.count ?? 0) >= MAX_TRACKERS_PER_GUILD) {
      throw new Error("MUSIC_TRACKER_LIMIT");
    }
    await client.query(
      "INSERT INTO music_trackers (id, guild_id, channel_id, artist_name, providers, spotify_target, youtube_target, " +
      "soundcloud_target, mention_mode, mention_user_id, mention_role_id, enabled, created_by, created_at, last_checked_at, " +
      "last_success_at, last_notification_at, next_check_at, release_types, notification_mode, provider_state, seen_ids) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)",
      [
        tracker.id, tracker.guild_id, tracker.channel_id, tracker.artist_name, tracker.providers,
        tracker.spotify_target, tracker.youtube_target, tracker.soundcloud_target, tracker.mention_mode,
        tracker.mention_user_id, tracker.mention_role_id, tracker.enabled, tracker.created_by,
        tracker.created_at, tracker.last_checked_at, tracker.last_success_at, tracker.last_notification_at,
        tracker.next_check_at, tracker.release_types, tracker.notification_mode,
        JSON.stringify(tracker.provider_state), tracker.seen_ids.slice(-MAX_SEEN_IDS),
      ],
    );
  });
}

export async function updateMusicTracker(tracker: MusicTracker): Promise<void> {
  await query(
    "UPDATE music_trackers SET enabled = $3, mention_mode = $4, mention_user_id = $5, mention_role_id = $6, " +
    "last_checked_at = $7, seen_ids = $8, last_success_at = $9, last_notification_at = $10, next_check_at = $11, " +
    "release_types = $12, notification_mode = $13, provider_state = $14, updated_at = NOW() WHERE guild_id = $1 AND id = $2",
    [
      tracker.guild_id, tracker.id, tracker.enabled, tracker.mention_mode, tracker.mention_user_id,
      tracker.mention_role_id, tracker.last_checked_at, tracker.seen_ids.slice(-MAX_SEEN_IDS),
      tracker.last_success_at, tracker.last_notification_at, tracker.next_check_at, tracker.release_types,
      tracker.notification_mode, JSON.stringify(tracker.provider_state),
    ],
  );
}

export async function deleteMusicTracker(guildId: string, trackerId: string): Promise<boolean> {
  const result = await query<{ id: string }>(
    "DELETE FROM music_trackers WHERE guild_id = $1 AND id = $2 RETURNING id",
    [guildId, trackerId],
  );
  return result.length > 0;
}

export class MusicRuntime {
  private spotifyToken: string | null = null;
  private spotifyTokenExpiresAt = 0;
  private soundcloudToken: string | null = null;
  private soundcloudTokenExpiresAt = 0;
  private readonly youtubeUploadPlaylists = new Map<string, { id: string; name: string }>();
  private timer: NodeJS.Timeout | undefined;
  private polling: Promise<void> | undefined;

  constructor(private readonly config: BotConfig) {}

  get pollIntervalMinutes(): number {
    return this.config.musicPollIntervalMinutes;
  }

  providerStatus(): { spotify: boolean; youtube: boolean; soundcloudSearch: boolean } {
    return {
      spotify: Boolean(this.config.spotifyClientId && this.config.spotifyClientSecret),
      youtube: Boolean(this.config.youtubeApiKey),
      soundcloudSearch: Boolean(this.config.soundcloudClientId && this.config.soundcloudClientSecret),
    };
  }

  private async spotifyAccessToken(): Promise<string | null> {
    if (!this.config.spotifyClientId || !this.config.spotifyClientSecret) return null;
    if (this.spotifyToken && Date.now() < this.spotifyTokenExpiresAt - 60_000) return this.spotifyToken;
    try {
      const response = await fetchWithProviderEgress(globalThis.fetch, SPOTIFY_TOKEN_URL, {
        method: "POST",
        headers: {
          Authorization: "Basic " + Buffer.from(this.config.spotifyClientId + ":" + this.config.spotifyClientSecret).toString("base64"),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ grant_type: "client_credentials" }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        logger.warn("Spotify client credentials request failed", { status: response.status });
        return null;
      }
      const payload = await response.json() as { access_token?: string; expires_in?: number };
      if (!payload.access_token) return null;
      this.spotifyToken = payload.access_token;
      this.spotifyTokenExpiresAt = Date.now() + Math.max(60, Number(payload.expires_in ?? 3600)) * 1000;
      return this.spotifyToken;
    } catch (error) {
      logger.warn("Spotify token request failed", { reason: error instanceof Error ? error.message : "Unknown error" });
      return null;
    }
  }

  private async spotifyGet(
    path: string,
    params: Record<string, string> = {},
    strict = false,
  ): Promise<Record<string, any> | null> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = await this.spotifyAccessToken();
      if (!token) {
        if (strict) throw new MusicProviderError("spotify", null, "credentials_unavailable");
        return null;
      }
      const url = new URL(SPOTIFY_API + path);
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      try {
        const response = await fetchWithProviderEgress(globalThis.fetch, url, {
          headers: { Authorization: "Bearer " + token },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }, { cache: { namespace: "music-spotify", key: musicCacheKey("spotify", path, params), ttlSeconds: 900 } });
        if (response.status === 401) {
          this.spotifyToken = null;
          this.spotifyTokenExpiresAt = 0;
          if (attempt === 1 && strict) throw new MusicProviderError("spotify", 401, "unauthorized");
          continue;
        }
        if (!response.ok) {
          if (strict) throw new MusicProviderError("spotify", response.status, "http_" + response.status);
          logger.warn("Spotify API request failed", { path, status: response.status });
          return null;
        }
        return await response.json() as Record<string, any>;
      } catch (error) {
        if (strict) {
          if (error instanceof MusicProviderError) throw error;
          throw new MusicProviderError("spotify", null, "request_failed");
        }
        logger.warn("Spotify API request failed", { path, reason: error instanceof Error ? error.message : "Unknown error" });
        return null;
      }
    }
    if (strict) throw new MusicProviderError("spotify", 401, "unauthorized");
    return null;
  }

  private async resolveSpotify(target: string): Promise<string | null> {
    if (!this.providerStatus().spotify) return null;
    const directId = extractSpotifyArtistId(target);
    if (directId) {
      const artist = await this.spotifyGet("/artists/" + directId);
      return artist?.id === directId ? directId : null;
    }
    const result = await this.spotifyGet("/search", { q: target, type: "artist", limit: "1" });
    const items = result?.artists?.items;
    return Array.isArray(items) && typeof items[0]?.id === "string" ? items[0].id : null;
  }

  async searchAlbums(query: string): Promise<MusicAlbumSearchResult[]> {
    const term = query.trim().replace(/\s+/g, " ").slice(0, 100);
    if (term.length < 2) return [];
    const [spotify, soundcloud] = await Promise.all([
      this.spotifyGet("/search", { q: "album:" + term, type: "album", limit: "10" }).catch(() => null),
      this.soundcloudGet("/search/albums", { q: term, limit: "10" }).catch(() => null),
    ]);
    const results: MusicAlbumSearchResult[] = [];
    const spotifyItems = Array.isArray(spotify?.albums?.items) ? spotify.albums.items : [];
    for (const item of spotifyItems) {
      const title = cleanMusicText(item?.name, 200);
      const artist = cleanMusicText(item?.artists?.[0]?.name, 200);
      const url = typeof item?.external_urls?.spotify === "string" ? item.external_urls.spotify : "";
      const precision = item?.release_date_precision;
      const releaseDatePrecision = precision === "day" || precision === "month" || precision === "year" ? precision : null;
      const kind = item?.album_type === "album" || item?.album_type === "single" || item?.album_type === "compilation"
        ? item.album_type as MusicAlbumSearchResult["kind"] : null;
      if (title && artist && url) results.push({
        provider: "spotify", title, artist, url,
        release_date: typeof item?.release_date === "string" ? item.release_date : null,
        release_date_precision: releaseDatePrecision,
        kind,
      });
    }
    const soundcloudItems = Array.isArray(soundcloud?.collection) ? soundcloud.collection : [];
    for (const item of soundcloudItems) {
      const title = cleanMusicText(item?.title, 200);
      const artist = cleanMusicText(item?.user?.username, 200);
      const url = typeof item?.permalink_url === "string" ? item.permalink_url : "";
      if (title && artist && url) results.push({
        provider: "soundcloud", title, artist, url,
        release_date: null,
        release_date_precision: null,
        kind: null,
      });
    }
    return results.slice(0, 20);
  }

  async searchMusicVideos(query: string): Promise<MusicRelease[]> {
    const term = query.trim().replace(/\s+/g, " ").slice(0, 100);
    if (term.length < 2 || !this.config.youtubeApiKey) return [];
    const result = await this.youtubeGet("search", {
      part: "snippet",
      q: term,
      type: "video",
      videoCategoryId: "10",
      order: "date",
      maxResults: "5",
    }, true);
    const items = Array.isArray(result?.items) ? result.items : [];
    return items.flatMap((item: Record<string, any>) => {
      const videoId = item?.id?.videoId;
      const snippet = item?.snippet;
      if (typeof videoId !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(videoId) || !snippet) return [];
      const title = cleanMusicText(snippet.title, 250);
      const artist = cleanMusicText(snippet.channelTitle, 180);
      if (!title || !artist) return [];
      const thumbnails = snippet.thumbnails ?? {};
      const thumbnail = thumbnails.high ?? thumbnails.medium ?? thumbnails.default ?? {};
      return [{
        provider: "youtube" as const,
        release_id: videoId,
        artist,
        title,
        url: "https://www.youtube.com/watch?v=" + videoId,
        release_date: typeof snippet.publishedAt === "string" ? snippet.publishedAt : null,
        release_date_precision: "day" as const,
        image_url: typeof thumbnail.url === "string" ? thumbnail.url : null,
        description: null,
        kind: "video",
      }];
    });
  }

  private async youtubeGet(
    endpoint: string,
    params: Record<string, string>,
    strict = false,
  ): Promise<Record<string, any> | null> {
    if (!this.config.youtubeApiKey) {
      if (strict) throw new MusicProviderError("youtube", null, "credentials_unavailable");
      return null;
    }
    const url = new URL(YOUTUBE_API + "/" + endpoint);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    url.searchParams.set("key", this.config.youtubeApiKey);
    try {
      const response = await fetchWithProviderEgress(globalThis.fetch, url, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }, { cache: { namespace: "music-youtube", key: musicCacheKey("youtube", endpoint, params), ttlSeconds: 600 } });
      if (!response.ok) {
        if (strict) throw new MusicProviderError("youtube", response.status, "http_" + response.status);
        logger.warn("YouTube Data API request failed", { endpoint, status: response.status });
        return null;
      }
      return await response.json() as Record<string, any>;
    } catch (error) {
      if (strict) {
        if (error instanceof MusicProviderError) throw error;
        throw new MusicProviderError("youtube", null, "request_failed");
      }
      logger.warn("YouTube Data API request failed", { endpoint, reason: error instanceof Error ? error.message : "Unknown error" });
      return null;
    }
  }

  private async resolveYoutube(target: string): Promise<string | null> {
    if (!this.config.youtubeApiKey) return null;
    const directId = extractYoutubeChannelId(target);
    if (directId) {
      const result = await this.youtubeGet("channels", { part: "snippet", id: directId });
      return result?.items?.[0]?.id === directId ? directId : null;
    }
    const handle = extractYoutubeHandle(target);
    if (handle) {
      const result = await this.youtubeGet("channels", { part: "snippet", forHandle: handle });
      const id = result?.items?.[0]?.id;
      return typeof id === "string" && /^UC[A-Za-z0-9_-]{20,30}$/.test(id) ? id : null;
    }
    const result = await this.youtubeGet("search", { part: "snippet", q: target, type: "channel", maxResults: "1" });
    const id = result?.items?.[0]?.id?.channelId;
    return typeof id === "string" ? id : null;
  }

  private async soundcloudAccessToken(): Promise<string | null> {
    if (!this.config.soundcloudClientId || !this.config.soundcloudClientSecret) return null;
    if (this.soundcloudToken && Date.now() < this.soundcloudTokenExpiresAt - 60_000) return this.soundcloudToken;
    try {
      const response = await fetchWithProviderEgress(globalThis.fetch, SOUNDCLOUD_TOKEN_URL, {
        method: "POST",
        headers: {
          Authorization: "Basic " + Buffer.from(this.config.soundcloudClientId + ":" + this.config.soundcloudClientSecret).toString("base64"),
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({ grant_type: "client_credentials" }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        logger.warn("SoundCloud client credentials request failed", { status: response.status });
        return null;
      }
      const payload = await response.json() as { access_token?: string; expires_in?: number };
      if (!payload.access_token) return null;
      this.soundcloudToken = payload.access_token;
      this.soundcloudTokenExpiresAt = Date.now() + Math.max(60, Number(payload.expires_in ?? 3600)) * 1000;
      return this.soundcloudToken;
    } catch (error) {
      logger.warn("SoundCloud token request failed", { reason: error instanceof Error ? error.message : "Unknown error" });
      return null;
    }
  }

  private async soundcloudGet(
    path: string,
    params: Record<string, string> = {},
    strict = false,
  ): Promise<Record<string, any> | null> {
    const token = await this.soundcloudAccessToken();
    if (!token) {
      if (strict) throw new MusicProviderError("soundcloud", null, "credentials_unavailable");
      return null;
    }
    const url = new URL(SOUNDCLOUD_API + path);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    try {
      const response = await fetchWithProviderEgress(globalThis.fetch, url, {
        headers: { Authorization: "OAuth " + token, Accept: "application/json; charset=utf-8" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }, { cache: { namespace: "music-soundcloud", key: musicCacheKey("soundcloud", path, params), ttlSeconds: 900 } });
      if (!response.ok) {
        if (strict) throw new MusicProviderError("soundcloud", response.status, "http_" + response.status);
        logger.warn("SoundCloud API request failed", { path, status: response.status });
        return null;
      }
      return await response.json() as Record<string, any>;
    } catch (error) {
      if (strict) {
        if (error instanceof MusicProviderError) throw error;
        throw new MusicProviderError("soundcloud", null, "request_failed");
      }
      logger.warn("SoundCloud API request failed", { path, reason: error instanceof Error ? error.message : "Unknown error" });
      return null;
    }
  }

  private async resolveSoundCloud(target: string): Promise<string | null> {
    const directId = extractSoundCloudUserId(target);
    if (directId) return directId;
    let profileUrl: URL | null = null;
    try {
      const parsed = new URL(target);
      if (parsed.protocol === "https:" && /(^|\.)soundcloud\.com$/i.test(parsed.hostname) &&
          !parsed.username && !parsed.password && !parsed.port) profileUrl = parsed;
    } catch {
      profileUrl = null;
    }
    if (profileUrl) {
      try {
        let current = profileUrl;
        for (let redirect = 0; redirect <= 3; redirect += 1) {
          const response = await fetchWithProviderEgress(globalThis.fetch, current, {
            redirect: "manual",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            headers: { "User-Agent": "Lemegeton-Music/1.0" },
          });
          if ([301, 302, 303, 307, 308].includes(response.status)) {
            const location = response.headers.get("location");
            if (!location || redirect === 3) return null;
            const next = new URL(location, current);
            if (next.protocol !== "https:" || !/(^|\.)soundcloud\.com$/i.test(next.hostname) ||
                next.username || next.password || next.port) return null;
            current = next;
            continue;
          }
          if (!response.ok) return null;
          return extractSoundCloudUserId(await response.text());
        }
        return null;
      } catch (error) {
        logger.warn("SoundCloud profile lookup failed", { reason: error instanceof Error ? error.message : "Unknown error" });
        return null;
      }
    }
    if (!this.config.soundcloudClientId || !this.config.soundcloudClientSecret) return null;
    const payload = await this.soundcloudGet("/users", { q: target, limit: "1" });
    const items = Array.isArray(payload?.collection) ? payload.collection : [];
    const id = items[0]?.id;
    return id !== undefined && id !== null ? String(id) : null;
  }

  async searchCatalogueArtists(query: string, limit = 8): Promise<MusicCatalogueArtist[]> {
    const term = query.trim().replace(/\s+/g, " ").slice(0, 100);
    if (term.length < 2) return [];
    const count = String(Math.max(1, Math.min(8, Math.floor(limit))));
    const [spotify, youtube, soundcloud] = await Promise.all([
      this.spotifyGet("/search", { q: term, type: "artist", limit: count }).catch(() => null),
      this.youtubeGet("search", { part: "snippet", q: term, type: "channel", maxResults: count }).catch(() => null),
      this.soundcloudGet("/users", { q: term, limit: count }).catch(() => null),
    ]);
    const results: MusicCatalogueArtist[] = [];
    const spotifyArtists = Array.isArray(spotify?.artists?.items) ? spotify.artists.items : [];
    for (const artist of spotifyArtists) {
      if (typeof artist?.id !== "string" || typeof artist?.name !== "string") continue;
      const url = artist.external_urls?.spotify;
      if (typeof url !== "string" || !/^https:\/\/open\.spotify\.com\/artist\/[A-Za-z0-9]+(?:\?.*)?$/i.test(url)) continue;
      const imageUrl = typeof artist.images?.[0]?.url === "string" ? artist.images[0].url : null;
      results.push({ provider: "spotify", providerId: artist.id, name: artist.name.slice(0, 200), url, summary: null, imageUrl });
    }
    const youtubeChannels = Array.isArray(youtube?.items) ? youtube.items : [];
    for (const channel of youtubeChannels) {
      const id = channel?.id?.channelId;
      const name = channel?.snippet?.title;
      if (typeof id !== "string" || !/^UC[A-Za-z0-9_-]{20,30}$/.test(id) || typeof name !== "string") continue;
      const imageUrl = typeof channel.snippet?.thumbnails?.high?.url === "string"
        ? channel.snippet.thumbnails.high.url
        : null;
      results.push({
        provider: "youtube",
        providerId: id,
        name: name.slice(0, 200),
        url: "https://www.youtube.com/channel/" + id,
        summary: null,
        imageUrl,
      });
    }
    const soundCloudUsers = Array.isArray(soundcloud?.collection) ? soundcloud.collection
      : Array.isArray(soundcloud?.items) ? soundcloud.items : [];
    for (const user of soundCloudUsers) {
      const id = user?.id;
      const name = user?.username ?? user?.full_name;
      const url = user?.permalink_url;
      if ((typeof id !== "number" && typeof id !== "string") || typeof name !== "string" || typeof url !== "string") continue;
      let parsed: URL;
      try { parsed = new URL(url); } catch { continue; }
      if (parsed.protocol !== "https:" || !/(^|\.)soundcloud\.com$/i.test(parsed.hostname) || parsed.username || parsed.password) continue;
      results.push({
        provider: "soundcloud",
        providerId: String(id),
        name: name.slice(0, 200),
        url: parsed.toString(),
        summary: null,
        imageUrl: typeof user.avatar_url === "string" ? user.avatar_url : null,
      });
    }
    const seen = new Set<string>();
    return results.filter(item => {
      const key = item.provider + ":" + item.providerId;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 24);
  }

  async catalogueArtist(provider: MusicProvider, providerId: string): Promise<MusicCatalogueArtist | null> {
    const id = providerId.trim();
    if (provider === "spotify") {
      if (!/^[A-Za-z0-9]{10,30}$/.test(id)) return null;
      const artist = await this.spotifyGet("/artists/" + encodeURIComponent(id));
      const url = artist?.external_urls?.spotify;
      if (artist?.id !== id || typeof url !== "string" || extractSpotifyArtistId(url) !== id) return null;
      return {
        provider,
        providerId: id,
        name: String(artist.name ?? "Unknown artist").slice(0, 200),
        url,
        summary: null,
        imageUrl: typeof artist.images?.[0]?.url === "string" ? artist.images[0].url : null,
      };
    }

    if (provider === "youtube") {
      if (!/^UC[A-Za-z0-9_-]{20,30}$/.test(id)) return null;
      const result = await this.youtubeGet("channels", { part: "snippet", id });
      const channel = result?.items?.[0];
      const name = channel?.snippet?.title;
      if (channel?.id !== id || typeof name !== "string") return null;
      return {
        provider,
        providerId: id,
        name: name.slice(0, 200),
        url: "https://www.youtube.com/channel/" + id,
        summary: typeof channel.snippet?.description === "string" ? channel.snippet.description.slice(0, 500) : null,
        imageUrl: typeof channel.snippet?.thumbnails?.high?.url === "string" ? channel.snippet.thumbnails.high.url : null,
      };
    }

    if (!/^\d{1,20}$/.test(id) || Number(id) <= 0) return null;
    const user = await this.soundcloudGet("/users/" + encodeURIComponent(id));
    const url = typeof user?.permalink_url === "string" ? user.permalink_url : "";
    let parsed: URL;
    try { parsed = new URL(url); } catch { return null; }
    const name = user?.username ?? user?.full_name;
    if (String(user?.id ?? "") !== id || typeof name !== "string"
      || parsed.protocol !== "https:" || !/(^|\.)soundcloud\.com$/i.test(parsed.hostname)
      || parsed.username || parsed.password || parsed.port) return null;
    return {
      provider,
      providerId: id,
      name: name.slice(0, 200),
      url: parsed.toString(),
      summary: typeof user.description === "string" ? user.description.slice(0, 500) : null,
      imageUrl: typeof user.avatar_url === "string" ? user.avatar_url : null,
    };
  }

  async resolveArtistLinks(
    links: readonly { provider: MusicProvider; url: string }[],
  ): Promise<ResolvedMusicArtist> {
    const unique = new Map<MusicProvider, string>();
    for (const link of links) {
      let url: URL;
      try { url = new URL(link.url); } catch { continue; }
      if (url.protocol !== "https:" || url.username || url.password || url.port) continue;
      const host = url.hostname.toLowerCase();
      const valid = link.provider === "spotify"
        ? host === "open.spotify.com" && extractSpotifyArtistId(url.toString()) !== null
        : link.provider === "youtube"
          ? (host === "youtube.com" || host === "www.youtube.com")
            && (extractYoutubeChannelId(url.toString()) !== null || extractYoutubeHandle(url.toString()) !== null)
          : (host === "soundcloud.com" || host === "www.soundcloud.com")
            && /^\/[A-Za-z0-9_-]{2,100}\/?$/.test(url.pathname)
            && !["discover", "you", "stream", "upload"].includes(url.pathname.split("/")[1]?.toLowerCase() ?? "");
      if (valid && !unique.has(link.provider)) unique.set(link.provider, url.toString());
    }

    const resolved = await Promise.all([...unique].map(async ([provider, url]) => {
      const id = provider === "spotify"
        ? await this.resolveSpotify(url).catch(() => null)
        : provider === "youtube"
          ? await this.resolveYoutube(url).catch(() => null)
          : await this.resolveSoundCloud(url).catch(() => null);
      return [provider, id] as const;
    }));
    const targets: ResolvedMusicArtist = {
      providers: [],
      spotify_target: null,
      youtube_target: null,
      soundcloud_target: null,
    };
    for (const [provider, id] of resolved) {
      if (!id) continue;
      targets.providers.push(provider);
      if (provider === "spotify") targets.spotify_target = id;
      else if (provider === "youtube") targets.youtube_target = id;
      else targets.soundcloud_target = id;
    }
    return targets;
  }

  async resolveArtist(artist: string): Promise<ResolvedMusicArtist> {
    const value = artist.trim();
    const spotifyId = extractSpotifyArtistId(value);
    if (spotifyId) return this.resolveArtistLinks([{
      provider: "spotify",
      url: value.startsWith("https://") ? value : "https://open.spotify.com/artist/" + spotifyId,
    }]);

    const youtubeId = extractYoutubeChannelId(value);
    const youtubeHandle = extractYoutubeHandle(value);
    if (youtubeId || youtubeHandle) return this.resolveArtistLinks([{
      provider: "youtube",
      url: value.startsWith("https://") ? value : "https://www.youtube.com/channel/" + youtubeId,
    }]);

    const soundcloudId = extractSoundCloudUserId(value);
    if (soundcloudId) {
      return {
        providers: ["soundcloud"],
        spotify_target: null,
        youtube_target: null,
        soundcloud_target: soundcloudId,
      };
    }
    if (/^https:\/\//i.test(value)) {
      return this.resolveArtistLinks([{ provider: "soundcloud", url: value }]);
    }
    return {
      providers: [],
      spotify_target: null,
      youtube_target: null,
      soundcloud_target: null,
    };
  }

  private async latestSpotify(artistId: string, artist: string): Promise<MusicRelease[]> {
    const result = await this.spotifyGet("/artists/" + artistId + "/albums", {
      include_groups: "album,single",
      limit: "10",
      market: "IE",
    }, true);
    const items = Array.isArray(result?.items) ? result.items : [];
    return items
      .filter((item: Record<string, any>) => typeof item.id === "string" && typeof item.external_urls?.spotify === "string")
      .map((item: Record<string, any>): MusicRelease => ({
        provider: "spotify",
        release_id: item.id,
        artist: artist,
        title: String(item.name ?? "Unknown Release"),
        url: item.external_urls.spotify,
        release_date: typeof item.release_date === "string" ? item.release_date : null,
        release_date_precision: item.release_date_precision === "day" || item.release_date_precision === "month" || item.release_date_precision === "year"
          ? item.release_date_precision : null,
        image_url: typeof item.images?.[0]?.url === "string" ? item.images[0].url : null,
        description: null,
        kind: String(item.album_type ?? "release"),
      }))
      .sort((a: MusicRelease, b: MusicRelease) => Date.parse(b.release_date ?? "") - Date.parse(a.release_date ?? ""))
      .slice(0, 5);
  }

  private async latestYoutube(channelId: string, artist: string): Promise<MusicRelease[]> {
    let playlist = this.youtubeUploadPlaylists.get(channelId);
    if (!playlist) {
      const channel = await this.youtubeGet("channels", { part: "snippet,contentDetails", id: channelId }, true);
      const item = channel?.items?.[0];
      const playlistId = item?.contentDetails?.relatedPlaylists?.uploads;
      if (typeof playlistId !== "string") throw new MusicProviderError("youtube", null, "uploads_playlist_unavailable");
      playlist = { id: playlistId, name: String(item?.snippet?.title ?? artist) };
      this.youtubeUploadPlaylists.set(channelId, playlist);
    }
    const result = await this.youtubeGet("playlistItems", {
      part: "snippet,contentDetails",
      playlistId: playlist.id,
      maxResults: "5",
    });
    const items = Array.isArray(result?.items) ? result.items : [];
    return items
      .map((item: Record<string, any>): MusicRelease | null => {
        const snippet = item.snippet ?? {};
        const videoId = snippet.resourceId?.videoId ?? item.contentDetails?.videoId;
        if (typeof videoId !== "string") return null;
        const thumbnails = snippet.thumbnails ?? {};
        const thumbnail = thumbnails.high ?? thumbnails.medium ?? thumbnails.default ?? {};
        return {
          provider: "youtube",
          release_id: videoId,
          artist: playlist?.name ?? artist,
          title: String(snippet.title ?? "New Upload"),
          url: "https://www.youtube.com/watch?v=" + videoId,
          release_date: typeof snippet.publishedAt === "string" ? snippet.publishedAt : null,
          release_date_precision: "day",
          image_url: typeof thumbnail.url === "string" ? thumbnail.url : null,
          description: typeof snippet.description === "string" ? snippet.description : null,
          kind: "video",
        };
      })
      .filter((release: MusicRelease | null): release is MusicRelease => release !== null);
  }

  private async latestSoundCloud(userId: string, artist: string): Promise<MusicRelease[]> {
    const url = "https://feeds.soundcloud.com/users/soundcloud:users:" + userId + "/sounds.rss";
    try {
      const response = await fetchWithProviderEgress(globalThis.fetch, url, {
        headers: { Accept: "application/rss+xml, application/xml, text/xml" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }, { cache: { namespace: "music-soundcloud-feed", key: userId, ttlSeconds: 300 } });
      if (!response.ok) throw new MusicProviderError("soundcloud", response.status, "http_" + response.status);
      return parseSoundCloudFeed(await response.text(), artist);
    } catch (error) {
      if (error instanceof MusicProviderError) throw error;
      throw new MusicProviderError("soundcloud", null, "request_failed");
    }
  }

  private latestForProvider(tracker: MusicTracker, provider: MusicProvider): Promise<MusicRelease[]> {
    if (provider === "spotify" && tracker.spotify_target) {
      return this.latestSpotify(tracker.spotify_target, tracker.artist_name);
    }
    if (provider === "youtube" && tracker.youtube_target) {
      return this.latestYoutube(tracker.youtube_target, tracker.artist_name);
    }
    if (provider === "soundcloud" && tracker.soundcloud_target) {
      return this.latestSoundCloud(tracker.soundcloud_target, tracker.artist_name);
    }
    return Promise.reject(new MusicProviderError(provider, null, "target_unavailable"));
  }

  async latestWithStatus(tracker: MusicTracker, now = Date.now()): Promise<{
    releases: MusicRelease[];
    baseline: MusicRelease[];
    provider_state: MusicProviderStateMap;
    attempted: number;
    successful: number;
  }> {
    const state: MusicProviderStateMap = { ...tracker.provider_state };
    const releases: MusicRelease[] = [];
    const baseline: MusicRelease[] = [];
    let attempted = 0;
    let successful = 0;

    for (const provider of tracker.providers) {
      const current = { ...(state[provider] ?? defaultProviderState()) };
      const retryAt = current.retry_at ? Date.parse(current.retry_at) : NaN;
      if (Number.isFinite(retryAt) && retryAt > now) {
        state[provider] = current;
        continue;
      }

      attempted += 1;
      current.last_attempt_at = new Date(now).toISOString();
      try {
        const items = await this.latestForProvider(tracker, provider);
        successful += 1;
        current.status = "healthy";
        current.last_success_at = new Date(now).toISOString();
        current.retry_at = null;
        current.failures = 0;
        current.last_error = null;
        if (!current.seeded) {
          baseline.push(...items);
          current.seeded = true;
        } else {
          releases.push(...items);
        }
      } catch (error) {
        current.failures = Math.min(12, current.failures + 1);
        current.status = error instanceof MusicProviderError && error.statusCode === 429
          ? "rate_limited"
          : error instanceof MusicProviderError && error.code === "credentials_unavailable"
            ? "unavailable"
            : "error";
        current.last_error = error instanceof MusicProviderError
          ? error.code
          : "request_failed";
        current.retry_at = new Date(
          now + musicRetryDelayMs(
            current.failures,
            this.config.musicPollIntervalMinutes,
            musicPollJitter(tracker.guild_id, tracker.id + ":" + provider),
          ),
        ).toISOString();
      }
      state[provider] = current;
    }

    const order = (left: MusicRelease, right: MusicRelease) =>
      Date.parse(right.release_date ?? "") - Date.parse(left.release_date ?? "");
    return {
      releases: releases.sort(order).slice(0, 30),
      baseline: baseline.sort(order).slice(0, MAX_SEEN_IDS),
      provider_state: state,
      attempted,
      successful,
    };
  }

  async latest(tracker: MusicTracker): Promise<MusicRelease[]> {
    const results = await Promise.all(tracker.providers.map(provider =>
      this.latestForProvider(tracker, provider).catch(() => [] as MusicRelease[]),
    ));
    return results.flat()
      .sort((a, b) => Date.parse(b.release_date ?? "") - Date.parse(a.release_date ?? ""))
      .slice(0, 15);
  }

  start(client: Client): void {
    if (this.timer) return;
    const poll = () => {
      if (this.polling) return;
      const task = this.poll(client).catch(error => {
        logger.error("Music release polling cycle failed", { reason: error instanceof Error ? error.message : "Unknown error" });
      });
      this.polling = task;
      void task.finally(() => {
        if (this.polling === task) this.polling = undefined;
      });
    };
    poll();
    this.timer = setInterval(poll, 60_000);
    this.timer.unref();
    logger.info("Music release tracker scheduler started", {
      intervalMinutes: this.config.musicPollIntervalMinutes,
      schedulerTickSeconds: 60,
    });
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.polling;
    this.polling = undefined;
  }

  private releaseUrl(release: MusicRelease): string | null {
    try {
      const url = new URL(release.url);
      if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
      const valid = release.provider === "spotify"
        ? url.hostname === "open.spotify.com"
        : release.provider === "youtube"
          ? url.hostname === "www.youtube.com" || url.hostname === "youtube.com" || url.hostname === "youtu.be"
          : url.hostname === "soundcloud.com" || url.hostname.endsWith(".soundcloud.com");
      return valid ? url.toString() : null;
    } catch {
      return null;
    }
  }

  private mentionPayload(tracker: MusicTracker): {
    content?: string;
    allowedMentions: { parse: []; users: string[]; roles: string[] };
  } {
    const user = tracker.mention_mode === "user" ? tracker.mention_user_id : null;
    const role = tracker.mention_mode === "role" ? tracker.mention_role_id : null;
    return {
      ...(user ? { content: "<@" + user + ">" } : role ? { content: "<@&" + role + ">" } : {}),
      allowedMentions: { parse: [], users: user ? [user] : [], roles: role ? [role] : [] },
    };
  }

  private async sendRelease(channel: TextChannel, tracker: MusicTracker, release: MusicRelease): Promise<boolean> {
    if (!await isFeatureEnabled(tracker.guild_id, "music")) return false;
    const url = this.releaseUrl(release);
    if (!url) return false;
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(providerName(release.provider) + " · New " + cleanMusicText(release.kind, 30))
      .setDescription("## " + cleanMusicText(release.title, 250))
      .addFields(
        { name: "Artist", value: cleanMusicText(release.artist, 200), inline: true },
        { name: "Platform", value: providerName(release.provider), inline: true },
        { name: "Source", value: "[Open release](" + url + ")", inline: true },
      )
      .setURL(url);
    if (release.release_date) embed.addFields({ name: "Released / published", value: cleanMusicText(release.release_date, 100), inline: true });
    if (release.description) embed.addFields({ name: "Details", value: cleanMusicText(release.description, 700), inline: false });
    if (release.image_url) embed.setThumbnail(release.image_url);

    try {
      if (!await isFeatureEnabled(tracker.guild_id, "music")) return false;
      await channel.send({
        ...this.mentionPayload(tracker),
        embeds: [embed],
      });
      return true;
    } catch (error) {
      logger.warn("Music release notification could not be sent", {
        guildId: tracker.guild_id,
        trackerId: tracker.id,
        channelId: tracker.channel_id,
        reason: error instanceof Error ? error.message : "Unknown error",
      });
      return false;
    }
  }

  private async sendReleaseDigest(
    channel: TextChannel,
    tracker: MusicTracker,
    releases: MusicRelease[],
  ): Promise<boolean> {
    if (!releases.length || !await isFeatureEnabled(tracker.guild_id, "music")) return false;
    const lines = releases.slice(0, 15).flatMap(release => {
      const url = this.releaseUrl(release);
      if (!url) return [];
      return [
        "• [" + cleanMusicText(release.title, 110) + "](" + url + ") — " +
        providerName(release.provider) + (release.release_date ? " · " + cleanMusicText(release.release_date, 24) : ""),
      ];
    });
    if (!lines.length) return false;
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(emoji.music + " New releases · " + cleanMusicText(tracker.artist_name, 180))
      .setDescription(lines.join("\n").slice(0, 3_900))
      .setFooter({ text: lines.length + " new release(s) · Sources remain separate by provider" });
    const first = releases.find(release => this.releaseUrl(release) && release.image_url);
    if (first?.image_url) embed.setThumbnail(first.image_url);
    try {
      if (!await isFeatureEnabled(tracker.guild_id, "music")) return false;
      await channel.send({
        ...this.mentionPayload(tracker),
        embeds: [embed],
      });
      return true;
    } catch (error) {
      logger.warn("Music release digest could not be sent", {
        guildId: tracker.guild_id,
        trackerId: tracker.id,
        channelId: tracker.channel_id,
        reason: error instanceof Error ? error.message : "Unknown error",
      });
      return false;
    }
  }

  private async poll(client: Client): Promise<void> {
    const guildIds = [...client.guilds.cache.keys()];
    if (!guildIds.length) return;
    const rows = await query<MusicTrackerRow>(
      TRACKER_SELECT +
      "JOIN guild_retention_settings retention ON retention.guild_id = music_trackers.guild_id " +
      "WHERE music_trackers.guild_id = ANY($1::bigint[]) AND music_trackers.enabled = TRUE " +
      "AND (music_trackers.next_check_at IS NULL OR music_trackers.next_check_at <= NOW()) " +
      "AND retention.leave_action IN ('delete','retain') AND retention.deleted_at IS NULL " +
      "ORDER BY music_trackers.guild_id, music_trackers.next_check_at, music_trackers.created_at",
      [guildIds],
    );
    const featureState = new Map<string, boolean>();
    for (const row of rows) {
      let featureEnabled = featureState.get(row.guild_id);
      if (featureEnabled === undefined) {
        featureEnabled = await isFeatureEnabled(row.guild_id, "music");
        featureState.set(row.guild_id, featureEnabled);
      }
      if (!featureEnabled) continue;
      const tracker = toTracker(row);
      try {
        const now = Date.now();
        const channelValue = await client.channels.fetch(tracker.channel_id).catch(() => null);
        if (!channelValue || channelValue.type !== ChannelType.GuildText || !client.user) {
          tracker.next_check_at = nextMusicCheckAt(now, this.config.musicPollIntervalMinutes, musicPollJitter(tracker.guild_id, tracker.id), tracker.provider_state);
          await updateMusicTracker(tracker);
          continue;
        }
        const channel = channelValue as TextChannel;
        const permissions = channel.permissionsFor(client.user);
        if (!permissions?.has([
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.EmbedLinks,
        ])) {
          tracker.next_check_at = nextMusicCheckAt(now, this.config.musicPollIntervalMinutes, musicPollJitter(tracker.guild_id, tracker.id), tracker.provider_state);
          await updateMusicTracker(tracker);
          continue;
        }

        const checked = await this.latestWithStatus(tracker, now);
        if (!await isFeatureEnabled(tracker.guild_id, "music")) continue;
        tracker.last_checked_at = new Date(now).toISOString();
        tracker.provider_state = checked.provider_state;
        if (checked.successful > 0) tracker.last_success_at = new Date(now).toISOString();
        tracker.next_check_at = nextMusicCheckAt(
          now,
          this.config.musicPollIntervalMinutes,
          musicPollJitter(tracker.guild_id, tracker.id),
          tracker.provider_state,
        );

        const known = new Set(tracker.seen_ids);
        for (const release of checked.baseline) known.add(musicReleaseKey(release));
        const unseen = checked.releases.filter(release => {
          const key = musicReleaseKey(release);
          if (known.has(key)) return false;
          if (!isMusicReleaseKind(release.kind) || !tracker.release_types.includes(release.kind)) {
            known.add(key);
            return false;
          }
          return true;
        }).sort((left, right) =>
          Date.parse(left.release_date ?? "") - Date.parse(right.release_date ?? ""),
        );

        tracker.seen_ids = [...known].slice(-MAX_SEEN_IDS);
        if (tracker.notification_mode === "digest") {
          if (unseen.length && await this.sendReleaseDigest(channel, tracker, unseen)) {
            for (const release of unseen) tracker.seen_ids.push(musicReleaseKey(release));
            tracker.last_notification_at = new Date().toISOString();
          }
        } else {
          for (const release of unseen) {
            if (await this.sendRelease(channel, tracker, release)) {
              tracker.seen_ids.push(musicReleaseKey(release));
              tracker.last_notification_at = new Date().toISOString();
            }
          }
        }
        tracker.seen_ids = [...new Set(tracker.seen_ids)].slice(-MAX_SEEN_IDS);
        await updateMusicTracker(tracker);
      } catch (error) {
        tracker.next_check_at = nextMusicCheckAt(
          Date.now(),
          this.config.musicPollIntervalMinutes,
          musicPollJitter(tracker.guild_id, tracker.id),
          tracker.provider_state,
        );
        try {
          await updateMusicTracker(tracker);
        } catch (scheduleError) {
          logger.warn("Music tracker retry schedule could not be saved", {
            guildId: tracker.guild_id,
            trackerId: tracker.id,
            reason: scheduleError instanceof Error ? scheduleError.message : "Unknown error",
          });
        }
        logger.warn("Music release tracker check failed", {
          guildId: tracker.guild_id,
          trackerId: tracker.id,
          reason: error instanceof Error ? error.message : "Unknown error",
        });
      }
    }
  }
}

let sharedRuntime: MusicRuntime | undefined;

export function getMusicRuntime(config: BotConfig): MusicRuntime {
  if (!sharedRuntime) sharedRuntime = new MusicRuntime(config);
  return sharedRuntime;
}

export function startMusicScheduler(client: Client, config: BotConfig): void {
  getMusicRuntime(config).start(client);
}

export async function stopMusicScheduler(): Promise<void> {
  await sharedRuntime?.stop();
  sharedRuntime = undefined;
}

export function providerName(provider: MusicProvider): string {
  if (provider === "spotify") return "Spotify";
  if (provider === "youtube") return "YouTube Music";
  return "SoundCloud";
}
