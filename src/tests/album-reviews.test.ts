import assert from "node:assert/strict";
import test from "node:test";
import { albumRatingsPayload } from "../../helpers/embeds/album-presenter.js";
import {
  albumReviewPage,
  parseAllMusicAlbumPage,
  parseAnyDecentMusicAlbumPage,
  parseMetacriticCriticReviewsPage,
  parseRateYourMusicSearchResult,
} from "../../helpers/integration/music/album-reviews.js";

test("AllMusic parser normalizes editorial stars and attributes its short review", () => {
  const html = [
    '<link rel="canonical" href="https://www.allmusic.com/album/sir-mw0004830990">',
    '<div id="albumHeadline"><h1 id="albumTitle"><span class="albumTitleText">Sir!</span></h1><div id="albumArtists"><a>Astrig Siranossian</a></div></div>',
    '<div id="musicRatingContain"><div class="allmusicRating ratingAllmusic9"></div></div>',
    '<section id="review"><h3>Sir! Review by <a>Jane Harrison</a></h3><p>This soloist produces remarkable tones in contrasting twentieth century compositions.</p></section>',
  ].join("");
  const result = parseAllMusicAlbumPage(html, "Sir!", "Astrig Siranossian", "https://www.allmusic.com/album/sir-mw0004830990");
  assert.ok(result);
  assert.equal(result.rating, "5.0/5");
  assert.equal(result.reviews[0]?.critic, "Jane Harrison");
  assert.equal(result.reviews[0]?.publication, "AllMusic");
  assert.ok((result.reviews[0]?.excerpt?.split(/\s+/).length ?? 99) <= 20);
  assert.equal(parseAllMusicAlbumPage(html, "Another Album", "Astrig Siranossian", "https://www.allmusic.com/album/sir-mw0004830990"), null);
});

test("Metacritic parser retains critic publications, scores, short excerpts and source links", () => {
  const html = [
    '<link rel="canonical" href="https://www.metacritic.com/music/oi/peter-gabriel/">',
    '<div data-testid="hero-title"><h1>o\\i</h1></div><div data-testid="music-hero-artists">By Peter Gabriel</div>',
    '<span data-testid="global-score-value">72</span><span data-testid="global-score-sentiment">Generally Favorable</span><span data-testid="global-score-review-count">Based on 1 Critic Review</span>',
    '<article data-testid="review-card"><span data-testid="review-card-date">Nov 24, 2026</span>',
    '<a data-testid="review-card-header" href="https://www.metacritic.com/publication/mojo/"><span class="c-siteReviewScore" title="Metascore 80 out of 100"></span><span data-testid="review-card-author">Mojo</span></a>',
    '<div data-testid="review-quote-text">It\'s Gabriel\'s longest album to date, yet it grips the attention throughout.</div>',
    '<a data-testid="review-full-review-link" href="https://example.com/review">FULL REVIEW</a></article>',
  ].join("");
  const result = parseMetacriticCriticReviewsPage(html, "o\\i", "Peter Gabriel", "https://www.metacritic.com/music/oi/peter-gabriel/");
  assert.ok(result);
  assert.equal(result.rating, "72/100");
  assert.equal(result.ratingCount, 1);
  assert.equal(result.reviews[0]?.publication, "Mojo");
  assert.equal(result.reviews[0]?.rating, "80/100");
  assert.equal(result.reviews[0]?.url, "https://example.com/review");
  assert.ok((result.reviews[0]?.excerpt?.split(/\s+/).length ?? 99) <= 4);
});

test("Rate Your Music search snippets provide community ratings without fabricating critic reviews", () => {
  const result = parseRateYourMusicSearchResult("The Dark Side of the Moon by Pink Floyd (Album, Art Rock)", "RYM Rating 4.53 / 5.00 from 112 ratings · Ranked #7 overall", "The Dark Side of the Moon", "Pink Floyd", "https://rateyourmusic.com/release/album/pink-floyd/the-dark-side-of-the-moon/");
  assert.ok(result);
  assert.equal(result.rating, "4.53/5");
  assert.equal(result.ratingCount, 112);
  assert.equal(result.sentiment, "Community rating");
  assert.deepEqual(result.reviews, []);
});

test("AnyDecentMusic page returns no aggregate score when none is present in public metadata", () => {
  const html = [
    '<link rel="canonical" href="https://anydecentmusic.com/review/15772/Kings-Of-Leon-O-My-Beloved-.aspx">',
    '<h1>O My Beloved by Kings Of Leon reviews</h1><div class="artist"><a>Kings Of Leon</a></div><p>Reviews of O My Beloved by Kings Of Leon.</p>',
  ].join("");
  const result = parseAnyDecentMusicAlbumPage(html, "O My Beloved", "Kings Of Leon", "https://anydecentmusic.com/review/15772/Kings-Of-Leon-O-My-Beloved-.aspx");
  assert.ok(result);
  assert.equal(result.rating, null);
  assert.equal(result.reviews.length, 0);
});

test("album review pagination preserves source summaries and bounds pages", () => {
  const result = { album: "Album", artist: "Artist", sources: [{
    provider: "AllMusic" as const, album: "Album", artist: "Artist", rating: "4.5/5", ratingCount: null, sentiment: "Editorial review",
    url: "https://www.allmusic.com/album/album-mw123",
    reviews: Array.from({ length: 7 }, (_, index) => ({ critic: "Critic " + index, publication: "AllMusic", rating: null, excerpt: null, date: null, url: "https://www.allmusic.com/album/album-mw123#review" })),
  }] };
  const page = albumReviewPage(result, 1, 5);
  assert.equal(page.page, 1);
  assert.equal(page.pageCount, 2);
  assert.equal(page.reviews.length, 2);
  assert.equal(page.summary[0]?.rating, "4.5/5");
  assert.equal(albumReviewPage(result, 99, 5).page, 1);
});

test("AllMusic parser rejects credentials in the URL authority but allows @ outside it", () => {
  const html = [
    '<div id="albumHeadline"><h1 id="albumTitle"><span class="albumTitleText">Sir!</span></h1><div id="albumArtists"><a>Astrig Siranossian</a></div></div>',
  ].join("");
  const credentialedUrls = [
    "https://u@www.allmusic.com/album/sir-mw0004830990",
    "https://:x@www.allmusic.com/album/sir-mw0004830990",
  ];
  for (const url of credentialedUrls) {
    assert.equal(parseAllMusicAlbumPage(html, "Sir!", "Astrig Siranossian", url), null);
  }
  assert.ok(parseAllMusicAlbumPage(
    html,
    "Sir!",
    "Astrig Siranossian",
    "https://www.allmusic.com/album/sir-mw0004830990?ref=artist@example.test",
  ));
});

test("album presentation escapes literal backslashes before Markdown characters", () => {
  const payload = albumRatingsPayload({
    album: "North\\\\lane *Anemoia*",
    artist: "Northlane",
    sources: [],
  }, "session", 0, "music");
  const title = payload.embeds[0]?.data.title ?? "";
  assert.ok(title.endsWith("North\\\\\\\\lane \\*Anemoia\\*"));
});
