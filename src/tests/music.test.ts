import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanMusicText,
  extractSoundCloudUserId,
  extractSpotifyArtistId,
  extractYoutubeChannelId,
  extractYoutubeHandle,
  musicPollJitter,
  musicReleaseKey,
  musicRetryDelayMs,
  nextMusicCheckAt,
  normalizeMusicReleaseTypes,
  parseMusicProviderState,
  parseSoundCloudFeed,
} from "../../helpers/integration/music/music.js";

test("Spotify artist IDs resolve from direct IDs and canonical artist URLs only", () => {
  const id = "4Z8W4fKeB5YxbusRsdQVPb";
  assert.equal(extractSpotifyArtistId(id), id);
  assert.equal(extractSpotifyArtistId("https://open.spotify.com/artist/" + id), id);
  assert.equal(extractSpotifyArtistId("https://example.com/artist/" + id), null);
  assert.equal(extractSpotifyArtistId("https://open.spotify.com/track/" + id), null);
  assert.equal(extractSpotifyArtistId("http://open.spotify.com/artist/" + id), null);
  assert.equal(extractSpotifyArtistId("https://user@open.spotify.com/artist/" + id), null);
});

test("YouTube channel IDs and handles are parsed without accepting other hosts", () => {
  const channelId = "UC1234567890123456789012";
  assert.equal(extractYoutubeChannelId(channelId), channelId);
  assert.equal(extractYoutubeChannelId("https://www.youtube.com/channel/" + channelId), channelId);
  assert.equal(extractYoutubeChannelId("https://youtube.example/channel/" + channelId), null);
  assert.equal(extractYoutubeHandle("https://www.youtube.com/@Artist_Official"), "Artist_Official");
  assert.equal(extractYoutubeHandle("https://example.com/@Artist_Official"), null);
  assert.equal(extractYoutubeChannelId("http://www.youtube.com/channel/" + channelId), null);
  assert.equal(extractYoutubeHandle("http://www.youtube.com/@Artist_Official"), null);
});

test("SoundCloud user IDs are extracted from provider feed identifiers", () => {
  assert.equal(extractSoundCloudUserId("soundcloud:users:123456"), "123456");
  assert.equal(extractSoundCloudUserId("no user id"), null);
});

test("SoundCloud RSS releases decode entities and reject non-SoundCloud links", () => {
  const xml = `<rss><channel>
    <item><title><![CDATA[Track &amp; Mix]]></title><link>https://soundcloud.com/artist/track</link><guid>soundcloud:tracks:1</guid><pubDate>Mon, 02 Jan 2006 15:04:05 GMT</pubDate></item>
    <item><title>Unsafe</title><link>https://example.com/track</link><guid>2</guid></item>
  </channel></rss>`;
  const releases = parseSoundCloudFeed(xml, "Artist");
  assert.equal(releases.length, 1);
  assert.equal(releases[0]?.title, "Track & Mix");
  assert.equal(releases[0]?.artist, "Artist");
  assert.equal(releases[0]?.provider, "soundcloud");
  assert.equal(releases[0]?.url, "https://soundcloud.com/artist/track");
  assert.equal(releases[0]?.release_id, "soundcloud:tracks:1");
  assert.equal(releases[0]?.release_date, "2006-01-02T15:04:05.000Z");
});

test("SoundCloud feed decoding preserves entity-escaped markup as text", () => {
  const xml = `<rss><channel><item><title>&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;</title><link>https://soundcloud.com/artist/track</link></item></channel></rss>`;
  const releases = parseSoundCloudFeed(xml, "Artist");
  assert.equal(releases[0]?.title, "&lt;script&gt;alert(1)&lt;/script&gt;");
});

test("SoundCloud feed text removes incomplete markup delimiters", () => {
  const xml = `<rss><channel><item><title>&lt;script</title><link>https://soundcloud.com/artist/track</link></item></channel></rss>`;
  const releases = parseSoundCloudFeed(xml, "Artist");
  assert.equal(releases[0]?.title, "script");
});

test("music notification IDs are namespaced by provider", () => {
  assert.equal(musicReleaseKey({ provider: "spotify", release_id: "123" }), "spotify:123");
  assert.notEqual(
    musicReleaseKey({ provider: "spotify", release_id: "123" }),
    musicReleaseKey({ provider: "youtube", release_id: "123" }),
  );
});

test("music embed text neutralizes mass mentions and escapes markdown", () => {
  const cleaned = cleanMusicText("@everyone *new* @here", 100);
  assert.ok(!cleaned.includes("@everyone"));
  assert.ok(!cleaned.includes("@here"));
  assert.ok(cleaned.includes("\\*new\\*"));
});


test("music release filters normalize invalid and duplicate values", () => {
  assert.deepEqual(normalizeMusicReleaseTypes(["album", "single", "album", "unknown"]), ["album", "single"]);
  assert.deepEqual(normalizeMusicReleaseTypes([]), ["album", "ep", "single", "compilation", "track", "video"]);
  assert.deepEqual(normalizeMusicReleaseTypes(null), ["album", "ep", "single", "compilation", "track", "video"]);
});

test("music provider health state is parsed defensively and bounded", () => {
  assert.deepEqual(parseMusicProviderState(null), {});
  assert.deepEqual(parseMusicProviderState("{invalid"), {});
  const state = parseMusicProviderState(JSON.stringify({
    spotify: {
      status: "rate_limited",
      failures: 4,
      seeded: true,
      last_attempt_at: "2026-11-30T12:00:00.000Z",
      retry_at: "2026-11-30T12:05:00.000Z",
      last_error: "x".repeat(120),
    },
    unknown: { status: "healthy" },
  }));
  assert.equal(state.spotify?.status, "rate_limited");
  assert.equal(state.spotify?.failures, 4);
  assert.equal(state.spotify?.seeded, true);
  assert.equal(state.spotify?.last_error?.length, 80);
  assert.equal(state.youtube, undefined);
});

test("music retries use capped exponential backoff and bounded jitter", () => {
  assert.equal(musicRetryDelayMs(1, 5), 5 * 60_000);
  assert.equal(musicRetryDelayMs(2, 5), 10 * 60_000);
  assert.equal(musicRetryDelayMs(3, 5, 0.1), 22 * 60_000);
  assert.equal(musicRetryDelayMs(99, 60), 6 * 60 * 60_000);
  assert.equal(musicRetryDelayMs(2, 5, 5), 11.5 * 60_000);
});

test("music polling jitter is stable, bounded and scoped to guild and tracker", () => {
  const first = musicPollJitter("guild-a", "tracker-a");
  assert.equal(musicPollJitter("guild-a", "tracker-a"), first);
  assert.ok(first >= 0 && first < 0.15);
  assert.notEqual(musicPollJitter("guild-a", "tracker-a"), musicPollJitter("guild-b", "tracker-a"));
  assert.notEqual(musicPollJitter("guild-a", "tracker-a"), musicPollJitter("guild-a", "tracker-b"));
});

test("music scheduler honors provider cooldowns only when all providers are cooling down", () => {
  const now = Date.parse("2026-11-30T12:00:00.000Z");
  const spotifyRetry = new Date(now + 2 * 60_000).toISOString();
  const youtubeRetry = new Date(now + 4 * 60_000).toISOString();
  const states = {
    spotify: {
      status: "rate_limited" as const,
      last_attempt_at: null,
      last_success_at: null,
      retry_at: spotifyRetry,
      failures: 1,
      seeded: true,
      last_error: "rate_limited",
    },
    youtube: {
      status: "error" as const,
      last_attempt_at: null,
      last_success_at: null,
      retry_at: youtubeRetry,
      failures: 1,
      seeded: true,
      last_error: "request_failed",
    },
  };
  assert.equal(nextMusicCheckAt(now, 5, 0, states), spotifyRetry);
  assert.equal(
    nextMusicCheckAt(now, 5, 0, { spotify: states.spotify, youtube: { ...states.youtube, retry_at: null } }),
    new Date(now + 5 * 60_000).toISOString(),
  );
  assert.equal(
    nextMusicCheckAt(now, 5, 0.1, {}),
    new Date(now + 5.5 * 60_000).toISOString(),
  );
});
