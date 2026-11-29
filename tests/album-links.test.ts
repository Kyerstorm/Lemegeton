import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeAlbumPlatformUrl,
  parseAotyAlbumPage,
} from "../helpers/integration/album-links.js";

test("album-link validation only accepts provider-specific album destinations", () => {
  assert.deepEqual(normalizeAlbumPlatformUrl("https://open.spotify.com/album/7yMWsbfHNltTLoasYCbXBw"), {
    platform: "Spotify",
    url: "https://open.spotify.com/album/7yMWsbfHNltTLoasYCbXBw",
  });
  assert.equal(normalizeAlbumPlatformUrl("https://open.spotify.com/"), null);
  assert.equal(normalizeAlbumPlatformUrl("https://open.spotify.com/search/Anemoia"), null);
  assert.deepEqual(normalizeAlbumPlatformUrl("https://music.apple.com/us/album/anemoia/6796652471"), {
    platform: "Apple Music",
    url: "https://music.apple.com/us/album/anemoia/6796652471",
  });
  assert.equal(normalizeAlbumPlatformUrl("https://www.amazon.com/gp/search?keywords=northlane+anemoia"), null);
  assert.deepEqual(normalizeAlbumPlatformUrl("https://www.albumoftheyear.org/album/1947021-northlane-anemoia.php"), {
    platform: "Album of the Year",
    url: "https://www.albumoftheyear.org/album/1947021-northlane-anemoia.php",
  });
});

test("Album of the Year parsing returns only a title-verified album and specific streaming links", () => {
  const html = [
    '<link rel="canonical" href="https://www.albumoftheyear.org/album/1947021-northlane-anemoia.php">',
    '<div class="albumHeadline"><div class="artist"><a>Northlane</a></div><h1 class="albumTitle">Anemoia</h1></div>',
    '<div class="albumLinks">',
    '<a href="https://geo.music.apple.com/gb/album/anemoia/6796652471?uo=4">Apple Music</a>',
    '<a href="https://open.spotify.com/album/7yMWsbfHNltTLoasYCbXBw">Spotify</a>',
    '<a href="https://northlane.bandcamp.com/album/anemoia">Bandcamp</a>',
    '<a href="https://www.amazon.com/gp/search?keywords=northlane+anemoia">Amazon</a>',
    '</div>',
  ].join("");

  const result = parseAotyAlbumPage(
    html,
    "Anemoia",
    "https://www.albumoftheyear.org/album/1947021-northlane-anemoia.php",
  );

  assert.ok(result);
  assert.equal(result.title, "Anemoia");
  assert.equal(result.artist, "Northlane");
  assert.deepEqual(result.links.map(link => link.platform), [
    "Spotify",
    "Apple Music",
    "Bandcamp",
    "Album of the Year",
  ]);
  assert.equal(
    parseAotyAlbumPage(html, "A Different Album", "https://www.albumoftheyear.org/album/1947021-northlane-anemoia.php"),
    null,
  );
});

test("album-link validation rejects unsafe protocols, credentials and non-album paths", () => {
  assert.equal(normalizeAlbumPlatformUrl("http://open.spotify.com/album/7yMWsbfHNltTLoasYCbXBw"), null);
  assert.equal(normalizeAlbumPlatformUrl("https://user:pass@open.spotify.com/album/7yMWsbfHNltTLoasYCbXBw"), null);
  assert.equal(normalizeAlbumPlatformUrl("https://music.youtube.com/"), null);
  assert.equal(normalizeAlbumPlatformUrl("https://soundcloud.com/artist"), null);
});
