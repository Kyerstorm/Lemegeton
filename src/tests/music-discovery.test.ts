import test from "node:test";
import assert from "node:assert/strict";
import {
  parseLastFmChart,
  parseLastFmAlbumInfo,
  parseLastFmSimilarTracks,
  parseLastFmTagTopAlbums,
  parseMusicBrainzArtists,
  parseMusicBrainzLabels,
  MusicDiscovery,
  parseMusicBrainzReleaseGroups,
  parseSetlistFmSetlists,
} from "../../helpers/integration/music/music-discovery.js";

test("MusicBrainz artist search normalizes identity and origin metadata", () => {
  const artists = parseMusicBrainzArtists({
    artists: [{
      id: "12345678-1234-1234-1234-123456789012",
      name: "Artist",
      type: "Group",
      country: "IE",
      "begin-area": { name: "Dublin" },
      "life-span": { begin: "2012" },
      disambiguation: "Irish band",
      score: "98",
    }],
  });
  assert.deepEqual(artists[0], {
    id: "12345678-1234-1234-1234-123456789012",
    name: "Artist",
    type: "Group",
    country: "IE",
    beginArea: "Dublin",
    beginDate: "2012",
    disambiguation: "Irish band",
    score: 98,
    providerLinks: [],
  });
  assert.deepEqual(parseMusicBrainzArtists({ artists: [{ name: "Missing ID" }] }), []);

  const linked = parseMusicBrainzArtists({
    artists: [{
      id: "12345678-1234-1234-1234-123456789012",
      name: "Artist",
      relations: [
        { url: { resource: "https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb" } },
        { url: { resource: "https://www.youtube.com/channel/UC1234567890123456789012" } },
        { url: { resource: "https://soundcloud.com/artist-name" } },
        { url: { resource: "https://example.com/artist-name" } },
        { url: { resource: "http://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb" } },
      ],
    }],
  });
  assert.deepEqual(linked[0]?.providerLinks, [
    { provider: "spotify", url: "https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb" },
    { provider: "youtube", url: "https://www.youtube.com/channel/UC1234567890123456789012" },
    { provider: "soundcloud", url: "https://soundcloud.com/artist-name" },
  ]);
});

test("MusicBrainz discography groups release editions by release-group identity", () => {
  const groups = parseMusicBrainzReleaseGroups({
    "release-groups": [{
      id: "22345678-1234-1234-1234-123456789012",
      title: "First Album",
      "primary-type": "Album",
      "secondary-types": ["Live"],
      "first-release-date": "2024-04-01",
    }],
  });
  assert.deepEqual(groups[0], {
    id: "22345678-1234-1234-1234-123456789012",
    title: "First Album",
    type: "Album",
    secondaryTypes: ["Live"],
    firstReleaseDate: "2024-04-01",
  });
});

test("MusicBrainz release search separates recent and upcoming catalogue results", async () => {
  const recentDate = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const futureDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const oldDate = new Date(Date.now() - 500 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const requests: URL[] = [];
  const fetcher: typeof fetch = async input => {
    requests.push(new URL(String(input)));
    return new Response(JSON.stringify({
      "release-groups": [
        {
          id: "52345678-1234-1234-1234-123456789012",
          title: "Recent release",
          "primary-type": "Album",
          "first-release-date": recentDate,
          "artist-credit": [{ name: "Example Artist" }],
        },
        {
          id: "62345678-1234-1234-1234-123456789012",
          title: "Upcoming release",
          "primary-type": "Single",
          "first-release-date": futureDate,
          "artist-credit": [{ name: "Example Artist" }],
        },
        {
          id: "72345678-1234-1234-1234-123456789012",
          title: "Outside the window",
          "primary-type": "Album",
          "first-release-date": oldDate,
          "artist-credit": [{ name: "Example Artist" }],
        },
        {
          id: "82345678-1234-1234-1234-123456789012",
          title: "No date",
          "primary-type": "EP",
          "artist-credit": [{ name: "Example Artist" }],
        },
      ],
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const discovery = new MusicDiscovery({} as never, fetcher, 0);
  const recent = await discovery.searchReleaseGroups("Example Artist", "recent");
  const upcoming = await discovery.searchReleaseGroups("Example Artist", "upcoming");
  await discovery.searchReleaseGroups("AC/DC (Live)", "recent");

  assert.deepEqual(recent.map(group => group.title), ["Recent release"]);
  assert.deepEqual(upcoming.map(group => group.title), ["Upcoming release"]);
  assert.equal(recent[0]?.artistCredit, "Example Artist");
  assert.ok(requests.every(url => url.hostname === "musicbrainz.org" && url.pathname === "/ws/2/release-group"));
  const recentQuery = requests[0]?.searchParams.get("query") ?? "";
  const escapedQuery = requests[2]?.searchParams.get("query") ?? "";
  assert.match(recentQuery, /releasegroup:/);
  assert.match(recentQuery, /artistname:/);
  assert.match(recentQuery, /firstreleasedate:/);
  assert.equal(requests[0]?.searchParams.get("limit"), "50");
  assert.notEqual(requests[0]?.searchParams.get("query"), requests[1]?.searchParams.get("query"));
  assert.ok(escapedQuery.includes("AC\\/DC"));
  assert.ok(escapedQuery.includes("\\(Live\\)"));
});

test("Release Radar filters, sorts and excludes future or out-of-window MusicBrainz records", async () => {
  const artistId = "42345678-1234-1234-1234-123456789012";
  const currentYear = new Date().getUTCFullYear();
  const today = new Date();
  const recentDate = new Date(today.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const previousYearDate = String(currentYear - 1) + "-12-01";
  const futureDate = new Date(today.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  let requested = new URL("https://example.com");
  const fetcher: typeof fetch = async input => {
    requested = new URL(String(input));
    return new Response(JSON.stringify({
      "release-groups": [
        { id: "52345678-1234-1234-1234-123456789012", title: "Older single", "primary-type": "Single", "first-release-date": previousYearDate },
        { id: "62345678-1234-1234-1234-123456789012", title: "Latest single", "primary-type": "Single", "first-release-date": recentDate },
        { id: "72345678-1234-1234-1234-123456789012", title: "Future single", "primary-type": "Single", "first-release-date": futureDate },
        { id: "82345678-1234-1234-1234-123456789012", title: "Old single", "primary-type": "Single", "first-release-date": String(currentYear - 2) + "-01-01" },
        { id: "92345678-1234-1234-1234-123456789012", title: "Latest album", "primary-type": "Album", "first-release-date": recentDate },
      ],
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const discovery = new MusicDiscovery({} as never, fetcher, 0);
  const releases = await discovery.recentReleases(artistId, "single");

  assert.deepEqual(releases.map(release => release.title), ["Latest single", "Older single"]);
  assert.equal(requested.hostname, "musicbrainz.org");
  assert.equal(requested.pathname, "/ws/2/release-group");
  assert.equal(requested.searchParams.get("fmt"), "json");
  assert.equal(requested.searchParams.get("limit"), "100");
  assert.equal(requested.searchParams.get("offset"), "0");
  assert.equal(
    requested.searchParams.get("query"),
    "arid:" + artistId + " AND firstreleasedate:[" + (currentYear - 1) + " TO " + currentYear + "] AND primarytype:Single",
  );
});

test("Last.fm global charts normalize artist and track entries", () => {
  const artists = parseLastFmChart({
    artists: { artist: [{ name: "Artist", listeners: "100", playcount: "250", url: "https://www.last.fm/music/Artist", mbid: "mbid", "@attr": { rank: "1" } }] },
  }, "artists");
  const tracks = parseLastFmChart({
    tracks: { track: [{ name: "Track", artist: { name: "Artist", mbid: "artist-mbid" }, listeners: "25", playcount: "80", url: "https://www.last.fm/music/Artist/_/Track" }] },
  }, "tracks");
  assert.equal(artists[0]?.title, "Artist");
  assert.equal(artists[0]?.rank, 1);
  assert.equal(artists[0]?.playcount, 250);
  assert.equal(tracks[0]?.title, "Track");
  assert.equal(tracks[0]?.artist, "Artist");
  assert.equal(tracks[0]?.mbid, "artist-mbid");
});

test("setlist.fm results retain venue, location, date, tour and song order", () => {
  const setlists = parseSetlistFmSetlists({
    setlist: [{
      id: "setlist-id",
      artist: { name: "Artist" },
      venue: { name: "Venue", city: { name: "Dublin", country: { name: "Ireland" } } },
      eventDate: "12-06-2026",
      tour: { name: "Summer Tour" },
      url: "https://www.setlist.fm/setlist/example",
      set: [{ song: [{ name: "First" }, { name: "Second" }] }],
    }],
  });
  assert.deepEqual(setlists[0], {
    id: "setlist-id",
    artist: "Artist",
    venue: "Venue",
    city: "Dublin",
    country: "Ireland",
    date: "12-06-2026",
    tour: "Summer Tour",
    songs: ["First", "Second"],
    url: "https://www.setlist.fm/setlist/example",
  });
});

test("MusicBrainz labels preserve identity and label-specific metadata", () => {
  const labels = parseMusicBrainzLabels({ labels: [{
    id: "32345678-1234-1234-1234-123456789012",
    name: "Example Records",
    type: "Original Production",
    country: "GB",
    "begin-area": { name: "London" },
    "life-span": { begin: "1998", end: null },
    "label-code": "LC 12345",
    disambiguation: "Independent record label",
    score: "97",
  }] });
  assert.deepEqual(labels[0], {
    id: "32345678-1234-1234-1234-123456789012",
    name: "Example Records",
    type: "Original Production",
    country: "GB",
    beginArea: "London",
    beginDate: "1998",
    endDate: null,
    labelCode: "LC 12345",
    disambiguation: "Independent record label",
    score: 97,
    sourceUrl: "https://musicbrainz.org/label/32345678-1234-1234-1234-123456789012",
  });
  assert.deepEqual(parseMusicBrainzLabels({ labels: [{ id: "bad", name: "Invalid" }] }), []);
});

test("MusicBrainz label search uses the official label resource and a bounded query", async () => {
  let requested = new URL("https://example.com");
  const fetcher: typeof fetch = async input => {
    requested = new URL(String(input));
    return new Response(JSON.stringify({ labels: [{
      id: "32345678-1234-1234-1234-123456789012",
      name: "Example Records",
      "label-code": "LC 12345",
    }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const client = new MusicDiscovery({ lastFmApiKey: "", setlistFmApiKey: "" } as never, fetcher, 0);
  const labels = await client.searchLabels("Example Records");
  assert.equal(labels[0]?.name, "Example Records");
  assert.equal(requested.hostname, "musicbrainz.org");
  assert.equal(requested.pathname, "/ws/2/label");
  assert.equal(requested.searchParams.get("fmt"), "json");
  assert.equal(requested.searchParams.get("limit"), "10");
  assert.match(requested.searchParams.get("query") ?? "", /^label:/);
  assert.deepEqual(await client.label("invalid-id"), null);
});


test("Last.fm album metadata normalizes tracks and album tags", () => {
  const result = parseLastFmAlbumInfo({
    album: {
      tracks: { track: [
        { name: "First Track", artist: { name: "Artist" } },
        { name: "Second Track", artist: "Artist" },
      ] },
      tags: { toptags: { tag: [{ name: "Shoegaze" }, { name: "Dream Pop" }, { name: "Shoegaze" }] } },
    },
  });
  assert.deepEqual(result, {
    tracks: [
      { title: "First Track", artist: "Artist" },
      { title: "Second Track", artist: "Artist" },
    ],
    tags: ["shoegaze", "dream pop"],
  });
});

test("Last.fm similar tracks require provider album URLs and normalize HTTPS", () => {
  const tracks = parseLastFmSimilarTracks({
    similartracks: { track: [
      { name: "Similar Song", artist: { name: "Other Artist" }, match: "0.91", url: "http://www.last.fm/music/Other+Artist/_/Similar+Song" },
      { name: "Unsafe", artist: { name: "Other Artist" }, match: "0.5", url: "https://example.com/unsafe" },
    ] },
  });
  assert.deepEqual(tracks, [{
    title: "Similar Song",
    artist: "Other Artist",
    match: 0.91,
    url: "https://www.last.fm/music/Other+Artist/_/Similar+Song",
  }]);
});

test("Last.fm tag album results preserve the tag evidence and reject external links", () => {
  const albums = parseLastFmTagTopAlbums({
    albums: { album: [
      { name: "Related Album", artist: { name: "Related Artist" }, url: "https://www.last.fm/music/Related+Artist/Related+Album" },
      { name: "Unsafe", artist: { name: "Related Artist" }, url: "https://example.com/album" },
    ] },
  }, "Shoegaze");
  assert.deepEqual(albums, [{
    title: "Related Album",
    artist: "Related Artist",
    url: "https://www.last.fm/music/Related+Artist/Related+Album",
    sharedTags: ["shoegaze"],
  }]);
});

test("similarMusic ranks similar tracks and tag-overlapping albums without invented scores", async () => {
  const requests: string[] = [];
  const fetcher: typeof fetch = async input => {
    const url = new URL(String(input));
    const method = url.searchParams.get("method") ?? "";
    requests.push(method);
    let payload: unknown;
    if (method === "album.getInfo") {
      payload = { album: {
        tracks: { track: [
          { name: "Source One", artist: { name: "Source Artist" } },
          { name: "Source Two", artist: { name: "Source Artist" } },
        ] },
        tags: { toptags: { tag: [{ name: "shoegaze" }, { name: "dream pop" }] } },
      } };
    } else if (method === "track.getSimilar") {
      const track = url.searchParams.get("track");
      payload = { similartracks: { track: track === "Source One" ? [
        { name: "Related Song", artist: { name: "Related Artist" }, match: "0.9", url: "https://www.last.fm/music/Related+Artist/_/Related+Song" },
        { name: "Source One", artist: { name: "Source Artist" }, match: "1", url: "https://www.last.fm/music/Source+Artist/_/Source+One" },
      ] : [
        { name: "Related Song", artist: { name: "Related Artist" }, match: "0.8", url: "https://www.last.fm/music/Related+Artist/_/Related+Song" },
        { name: "Third Song", artist: { name: "Third Artist" }, match: "0.7", url: "https://www.last.fm/music/Third+Artist/_/Third+Song" },
      ] } };
    } else if (method === "tag.getTopAlbums") {
      const tag = url.searchParams.get("tag");
      payload = { albums: { album: tag === "shoegaze" ? [
        { name: "Shared Album", artist: { name: "New Artist" }, url: "https://www.last.fm/music/New+Artist/Shared+Album" },
        { name: "Source Album", artist: { name: "Source Artist" }, url: "https://www.last.fm/music/Source+Artist/Source+Album" },
      ] : [
        { name: "Shared Album", artist: { name: "New Artist" }, url: "https://www.last.fm/music/New+Artist/Shared+Album" },
        { name: "Another Album", artist: { name: "Another Artist" }, url: "https://www.last.fm/music/Another+Artist/Another+Album" },
      ] } };
    } else {
      throw new Error("Unexpected Last.fm method " + method);
    }
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  };
  const discovery = new MusicDiscovery({ lastFmApiKey: "test-similar-unique" } as never, fetcher);
  const result = await discovery.similarMusic("Source Artist", "Source Album");
  assert.deepEqual(requests.sort(), [
    "album.getInfo", "tag.getTopAlbums", "tag.getTopAlbums", "track.getSimilar", "track.getSimilar",
  ]);
  assert.deepEqual(result.tracks.map(track => track.title), ["Related Song", "Third Song"]);
  assert.equal(result.tracks[0]?.match, 0.9);
  assert.deepEqual(result.albums[0], {
    title: "Shared Album",
    artist: "New Artist",
    url: "https://www.last.fm/music/New+Artist/Shared+Album",
    sharedTags: ["shoegaze", "dream pop"],
  });
  assert.deepEqual(result.sourceTags, ["shoegaze", "dream pop"]);
});
