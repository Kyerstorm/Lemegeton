import assert from "node:assert/strict";
import test from "node:test";
import {
  createAlbumLookupSession,
  getAlbumLookupSession,
  saveAlbumLookupReviews,
} from "../../helpers/media/album-sessions.js";

test("album lookup sessions are scoped to their creator and guild", () => {
  const session = createAlbumLookupSession({
    guildId: "guild-a",
    userId: "user-a",
    title: "Album",
    artist: "Artist",
    links: { title: "Album", artist: "Artist", links: [] },
  });
  assert.match(session.id, /^[a-f0-9]{32}$/);
  assert.equal(getAlbumLookupSession(session.id, "guild-a", "user-a")?.title, "Album");
  assert.equal(getAlbumLookupSession(session.id, "guild-b", "user-a"), null);
  assert.equal(getAlbumLookupSession(session.id, "guild-a", "user-b"), null);
});

test("album review results are cached on the matching lookup session", () => {
  const session = createAlbumLookupSession({
    guildId: "guild-cache",
    userId: "user-cache",
    title: "Album",
    artist: "Artist",
    links: { title: "Album", artist: "Artist", links: [] },
  });
  const result = { album: "Album", artist: "Artist", sources: [] };
  saveAlbumLookupReviews(session.id, result);
  assert.deepEqual(getAlbumLookupSession(session.id, "guild-cache", "user-cache")?.reviews, result);
});
