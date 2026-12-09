import { load } from "cheerio";
import { scoreTitleSearchMatch } from "../media/title-matching.js";
import { fetchPublicPage, type ScrapeResult } from "./web-scraper.js";

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const MAX_REVIEWS_PER_SOURCE = 30;

export type AlbumReviewProvider = "Rate Your Music" | "AllMusic" | "AnyDecentMusic" | "Metacritic";

export interface AlbumCriticReview {
  critic: string | null;
  publication: string;
  rating: string | null;
  excerpt: string | null;
  date: string | null;
  url: string;
}

export interface AlbumReviewSource {
  provider: AlbumReviewProvider;
  album: string;
  artist: string;
  rating: string | null;
  ratingCount: number | null;
  sentiment: string | null;
  url: string;
  reviews: AlbumCriticReview[];
}

export interface AlbumReviewsResult {
  album: string;
  artist: string;
  sources: AlbumReviewSource[];
}

export interface AlbumReviewPage {
  page: number;
  pageCount: number;
  totalReviews: number;
  summary: Array<{
    provider: AlbumReviewProvider;
    rating: string | null;
    ratingCount: number | null;
    sentiment: string | null;
    url: string;
  }>;
  reviews: AlbumCriticReview[];
}

interface AlbumReviewScope {
  guildId: string;
  userId: string;
}

interface AlbumReviewDependencies {
  scrapePage?: typeof fetchPublicPage;
}

interface AlbumSearchCandidate {
  url: string;
  resultTitle: string;
  context: string;
  titleScore: number;
}

interface SourceDefinition {
  provider: AlbumReviewProvider;
  domain: string;
  queryPath: string;
  accepts(url: URL): boolean;
}

const SOURCES: SourceDefinition[] = [
  {
    provider: "Metacritic",
    domain: "metacritic.com",
    queryPath: "/music/",
    accepts: url => /^\/music\/[^/]+\/[^/]+\/?$/i.test(url.pathname),
  },
  {
    provider: "AllMusic",
    domain: "allmusic.com",
    queryPath: "/album/",
    accepts: url => /^\/album\/.+-mw\d+\/?$/i.test(url.pathname),
  },
  {
    provider: "AnyDecentMusic",
    domain: "anydecentmusic.com",
    queryPath: "/review/",
    accepts: url => /^\/review\/\d+\/[^/]+\.aspx$/i.test(url.pathname),
  },
  {
    provider: "Rate Your Music",
    domain: "rateyourmusic.com",
    queryPath: "/release/album/",
    accepts: url => /^\/release\/(?:album|ep)\/[^/]+\/[^/]+\/?$/i.test(url.pathname),
  },
];

function compact(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function safeHttpsUrl(value: string, domain?: string): string | null {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const authority = url.href.slice(url.protocol.length + 2).split(/[/?#]/, 1)[0] ?? "";
    if (url.protocol !== "https:" || authority.includes("@") || url.port) return null;
    if (domain && host !== domain && !host.endsWith("." + domain)) return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function exactTitle(requested: string, candidate: string | null): boolean {
  return Boolean(candidate && scoreTitleSearchMatch(requested, [candidate]) === 1_000);
}

function exactArtist(requested: string, candidate: string | null): boolean {
  return Boolean(candidate && scoreTitleSearchMatch(requested, [candidate]) >= 650);
}

function resultTitle(value: string): string {
  return compact(value)
    .replace(/\s+by\s+.+$/i, "")
    .replace(/\s+reviews?$/i, "")
    .replace(/\s+\((?:album|ep|single|art rock|progressive rock).*$/i, "")
    .trim();
}

function slugWords(value: string): string {
  try {
    return decodeURIComponent(value).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  } catch {
    return value.replace(/[-_]+/g, " ").trim();
  }
}

function candidateTitle(source: SourceDefinition, url: URL, anchorText: string): string {
  const title = resultTitle(anchorText);
  if (title && scoreTitleSearchMatch(title, [slugWords(url.pathname.split("/").filter(Boolean).at(-1) ?? "")]) >= 850) {
    return title;
  }

  const parts = url.pathname.split("/").filter(Boolean);
  if (source.provider === "Rate Your Music") return slugWords((parts[3] ?? "").replace(/-\d+$/, ""));
  if (source.provider === "AllMusic") {
    const slug = url.pathname.match(/\/album\/(.+)-mw\d+\/?$/i)?.[1] ?? "";
    return slugWords(slug);
  }
  if (source.provider === "Metacritic") return slugWords(parts[1] ?? "");
  return title;
}

function candidateArtist(source: SourceDefinition, url: URL, anchorText: string, context: string): string {
  const parts = url.pathname.split("/").filter(Boolean);
  if (source.provider === "Rate Your Music") return slugWords(parts[2] ?? "");
  if (source.provider === "Metacritic") return slugWords(parts[2] ?? "");
  const combined = anchorText + " " + context;
  const byline = combined.match(/\bby\s+(.+?)(?:\s+reviews?|\s+\||$)/i)?.[1];
  return byline ? compact(byline) : "";
}

function unwrapSearchUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (["bing.com", "duckduckgo.com", "google.com"].some(domain =>
      url.hostname === domain || url.hostname.endsWith("." + domain))) {
      const redirect = url.searchParams.get("url") ?? url.searchParams.get("uddg") ?? url.searchParams.get("q");
      if (redirect) return new URL(redirect).toString();
    }
    return url.toString();
  } catch {
    return null;
  }
}

function searchResultContext($: ReturnType<typeof load>, anchor: unknown): string {
  const node = $(anchor as Parameters<ReturnType<typeof load>>[0]);
  const container = node.closest("li.b_algo, .result, .web-result, .g, article").first();
  return compact((container.length ? container : node.parent().parent()).text()).slice(0, 3_000);
}

function parseSearchCandidates(
  html: string,
  links: Array<{ text: string; url: string }>,
  source: SourceDefinition,
  album: string,
  artist: string,
): AlbumSearchCandidate[] {
  const candidates = new Map<string, AlbumSearchCandidate>();
  const add = (rawUrl: string, anchorText: string, context: string): void => {
    const unwrapped = unwrapSearchUrl(rawUrl);
    const normalized = unwrapped ? safeHttpsUrl(unwrapped, source.domain) : null;
    if (!normalized) return;
    let url: URL;
    try { url = new URL(normalized); } catch { return; }
    if (!source.accepts(url)) return;

    const title = candidateTitle(source, url, anchorText + " " + context.slice(0, 250));
    const slug = source.provider === "Rate Your Music"
      ? url.pathname.split("/").filter(Boolean)[3] ?? ""
      : source.provider === "AllMusic"
        ? url.pathname.match(/\/album\/(.+)-mw\d+\/?$/i)?.[1] ?? ""
        : source.provider === "Metacritic"
          ? url.pathname.split("/").filter(Boolean)[1] ?? ""
          : "";
    const titleScore = Math.max(
      scoreTitleSearchMatch(album, [title]),
      scoreTitleSearchMatch(album, [slugWords(slug)]),
    );
    const artistEvidence = candidateArtist(source, url, anchorText, context);
    const artistScore = scoreTitleSearchMatch(artist, [artistEvidence, anchorText, context]);
    if (titleScore < 700 || artistScore < 650) return;

    const previous = candidates.get(normalized);
    if (!previous || titleScore > previous.titleScore) {
      candidates.set(normalized, {
        url: normalized,
        resultTitle: title,
        context: compact(context).slice(0, 3_000),
        titleScore,
      });
    }
  };

  if (html) {
    const $ = load(html);
    $("a[href]").each((_, node) => {
      const text = compact($(node).text() || $(node).attr("title") || "");
      add($(node).attr("href") ?? "", text, searchResultContext($, node));
    });
  }
  for (const link of links) add(link.url, link.text, link.text);

  return [...candidates.values()].sort((left, right) => right.titleScore - left.titleScore).slice(0, 3);
}

async function findSearchCandidates(
  source: SourceDefinition,
  album: string,
  artist: string,
  scrapePage: typeof fetchPublicPage,
): Promise<AlbumSearchCandidate[]> {
  const query = 'site:' + source.domain + source.queryPath + ' "' + album + '" "' + artist + '"';
  const searchUrls = [
    "https://www.bing.com/search?q=" + encodeURIComponent(query),
    "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(query),
  ];
  for (const searchUrl of searchUrls) {
    try {
      const page = await scrapePage(searchUrl, {
        includeHtml: true,
        includeLinks: true,
        includeText: false,
        timeoutMs: 10_000,
        retries: 0,
        maxResponseBytes: MAX_PAGE_BYTES,
      });
      const candidates = parseSearchCandidates(page.html ?? "", page.links ?? [], source, album, artist);
      if (candidates.length) return candidates;
    } catch {
      // Continue with the next public search index when one is unavailable.
    }
  }
  return [];
}

function textExcerpt(value: string, maxWords: number): string | null {
  const words = compact(value).split(" ").filter(Boolean);
  if (!words.length || maxWords < 1) return null;
  return words.slice(0, maxWords).join(" ") + (words.length > maxWords ? "…" : "");
}

function parseRatingCount(value: string): number | null {
  const match = value.match(/([\d,]+)\s+ratings?/i);
  if (!match) return null;
  const count = Number(match[1]!.replace(/,/g, ""));
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

function sourceUrl(value: string, provider: AlbumReviewProvider): string | null {
  const domain = provider === "Rate Your Music" ? "rateyourmusic.com"
    : provider === "AllMusic" ? "allmusic.com"
      : provider === "AnyDecentMusic" ? "anydecentmusic.com" : "metacritic.com";
  const safe = safeHttpsUrl(value, domain);
  if (!safe) return null;
  const url = new URL(safe);
  const valid = provider === "Rate Your Music"
    ? /^\/release\/(?:album|ep)\/[^/]+\/[^/]+\/?$/i.test(url.pathname)
    : provider === "AllMusic"
      ? /^\/album\/.+-mw\d+\/?$/i.test(url.pathname)
      : provider === "AnyDecentMusic"
        ? /^\/review\/\d+\/[^/]+\.aspx$/i.test(url.pathname)
        : /^\/music\/[^/]+\/[^/]+\/(?:critic-reviews\/)?$/i.test(url.pathname);
  return valid ? url.toString() : null;
}

function sameAlbumIdentity(album: string, artist: string, title: string, pageArtist: string | null): boolean {
  return exactTitle(album, title) && (!pageArtist || exactArtist(artist, pageArtist));
}

export function parseAllMusicAlbumPage(
  html: string,
  requestedAlbum: string,
  requestedArtist: string,
  pageUrl: string,
): AlbumReviewSource | null {
  if (!html) return null;
  const $ = load(html);
  const title = compact($("#albumHeadline h1#albumTitle .albumTitleText, h1#albumTitle .albumTitleText").first().text());
  const artist = compact($("#albumArtists a").first().text()) || null;
  const url = sourceUrl($('link[rel="canonical"]').attr("href") ?? pageUrl, "AllMusic");
  if (!title || !url || !sameAlbumIdentity(requestedAlbum, requestedArtist, title, artist)) return null;

  const ratingClass = $("#musicRatingContain .allmusicRating").attr("class") ?? "";
  const ratingCode = Number(ratingClass.match(/\bratingAllmusic(\d+)\b/)?.[1]);
  const rating = Number.isInteger(ratingCode) && ratingCode >= 1 && ratingCode <= 9
    ? ((ratingCode + 1) / 2).toFixed(1) + "/5"
    : null;
  const review = $("#review").first();
  const critic = compact(review.find("h3 a").first().text()) || null;
  const reviewText = compact(review.text()).replace(/^.*?Review by\s*/i, "");
  const excerpt = textExcerpt(reviewText, 20);
  const reviewUrl = url + "#review";

  return {
    provider: "AllMusic",
    album: title,
    artist: artist ?? requestedArtist,
    rating,
    ratingCount: null,
    sentiment: critic ? "Editorial review" : null,
    url,
    reviews: critic ? [{
      critic,
      publication: "AllMusic",
      rating,
      excerpt,
      date: null,
      url: reviewUrl,
    }] : [],
  };
}

export function parseMetacriticCriticReviewsPage(
  html: string,
  requestedAlbum: string,
  requestedArtist: string,
  pageUrl: string,
): AlbumReviewSource | null {
  if (!html) return null;
  const $ = load(html);
  const title = compact($('[data-testid="hero-title"] h1').first().text())
    || compact($("main h1").first().text()).replace(/\s+Critic Reviews$/i, "");
  const artistText = compact($('[data-testid="music-hero-artists"]').first().text()
    || $('[data-testid="hero-summary"]').find("a[href*='/person/']").first().text());
  const artist = artistText.replace(/^By\s+/i, "").trim() || null;
  const url = sourceUrl($('link[rel="canonical"]').attr("href") ?? pageUrl, "Metacritic");
  if (!title || !url || !sameAlbumIdentity(requestedAlbum, requestedArtist, title, artist)) return null;

  const metascore = compact($('[data-testid="global-score-value"]').first().text());
  const sentiment = compact($('[data-testid="global-score-sentiment"]').first().text()) || null;
  const countText = compact($('[data-testid="global-score-review-count"]').first().text()
    || $('[data-testid="score-card-overview"]').text());
  const countMatch = countText.match(/(\d+)\s+Critic Reviews?/i);
  const ratingCount = countMatch ? Number(countMatch[1]) : null;
  const reviewPage = url.replace(/\/$/, "") + "/critic-reviews/";

  const reviews = $('[data-testid="review-card"]').toArray().flatMap((node, index) => {
    const card = $(node);
    const publication = compact(card.find('[data-testid="review-card-author"]').first().text());
    if (!publication) return [];
    const scoreText = card.find(".c-siteReviewScore").first().attr("title")
      ?? card.find(".c-siteReviewScore").first().attr("aria-label")
      ?? "";
    const score = scoreText.match(/(\d{1,3})\s+out of\s+100/i)?.[1] ?? null;
    const rawExcerpt = compact(card.find('[data-testid="review-quote-text"]').first().text());
    const fullUrl = card.find('[data-testid="review-full-review-link"]').first().attr("href")
      ?? card.find('[data-testid="review-card-header"]').first().attr("href")
      ?? reviewPage;
    const safeReviewUrl = safeHttpsUrl(new URL(fullUrl, reviewPage).toString()) ?? reviewPage;
    return [{
      critic: null,
      publication,
      rating: score ? score + "/100" : null,
      excerpt: index < 5 ? textExcerpt(rawExcerpt, 4) : null,
      date: compact(card.find('[data-testid="review-card-date"]').first().text()) || null,
      url: safeReviewUrl,
    }];
  }).slice(0, MAX_REVIEWS_PER_SOURCE);

  return {
    provider: "Metacritic",
    album: title,
    artist: artist ?? requestedArtist,
    rating: /^\d{1,3}$/.test(metascore) ? metascore + "/100" : null,
    ratingCount: Number.isSafeInteger(ratingCount) ? ratingCount : null,
    sentiment,
    url: url.replace(/\/$/, "") + "/critic-reviews/",
    reviews,
  };
}

export function parseRateYourMusicSearchResult(
  searchResultTitle: string,
  context: string,
  requestedAlbum: string,
  requestedArtist: string,
  pageUrl: string,
): AlbumReviewSource | null {
  const title = resultTitle(searchResultTitle);
  const url = sourceUrl(pageUrl, "Rate Your Music");
  if (!title || !url || !exactTitle(requestedAlbum, title)) return null;
  const artistMatch = (searchResultTitle + " " + context).match(/\bby\s+(.+?)(?:\s+\(|\s+RYM Rating|\s+Ranked|$)/i);
  const artist = artistMatch?.[1]?.trim() ?? requestedArtist;
  if (!exactArtist(requestedArtist, artist)) return null;
  const ratingMatch = context.match(/RYM\s*Rating\s*([\d.]+)\s*\/\s*5(?:\.00)?/i);
  const rating = ratingMatch ? Number(ratingMatch[1]).toFixed(2) + "/5" : null;
  return {
    provider: "Rate Your Music",
    album: title,
    artist,
    rating,
    ratingCount: parseRatingCount(context),
    sentiment: "Community rating",
    url,
    reviews: [],
  };
}

function parseAnyDecentMusicReviews($: ReturnType<typeof load>): AlbumCriticReview[] {
  const reviews: AlbumCriticReview[] = [];
  const seen = new Set<string>();
  const nodes = $("article, li, [class*='review'], [class*='critic'], [class*='rating']").toArray();
  for (const node of nodes) {
    const card = $(node);
    const text = compact(card.text());
    if (text.length < 20 || text.length > 2_500) continue;
    const scoreMatch = text.match(/(?:score|rating)?\s*(\d+(?:\.\d+)?)\s*(?:\/\s*10|out of 10)/i);
    if (!scoreMatch) continue;
    const link = card.find("a[href]").filter((_, anchor) => compact($(anchor).text()).length > 1).first();
    const publication = compact(link.text());
    if (!publication) continue;
    const url = safeHttpsUrl(new URL(link.attr("href") ?? "", "https://anydecentmusic.com").toString());
    if (!url || seen.has(url)) continue;
    seen.add(url);
    reviews.push({
      critic: null,
      publication,
      rating: scoreMatch[1] + "/10",
      excerpt: reviews.length < 5 ? textExcerpt(text, 4) : null,
      date: null,
      url,
    });
    if (reviews.length >= MAX_REVIEWS_PER_SOURCE) break;
  }
  return reviews;
}

export function parseAnyDecentMusicAlbumPage(
  html: string,
  requestedAlbum: string,
  requestedArtist: string,
  pageUrl: string,
): AlbumReviewSource | null {
  if (!html) return null;
  const $ = load(html);
  const pageHeading = compact($("h1").first().text() || $("title").first().text());
  const title = resultTitle(pageHeading);
  const artist = compact($("[class*='artist'] a, .artist a").first().text())
    || (pageHeading.match(/\bby\s+(.+?)(?:\s+reviews?|\s*$)/i)?.[1] ?? null);
  const url = sourceUrl($('link[rel="canonical"]').attr("href") ?? pageUrl, "AnyDecentMusic");
  if (!title || !url || !sameAlbumIdentity(requestedAlbum, requestedArtist, title, artist)) return null;

  const reviews = parseAnyDecentMusicReviews($);
  const text = compact($("body").text());
  const aggregate = text.match(/(?:ADM\s*(?:score|rating)|average\s*(?:score|rating))\s*:?\s*(\d+(?:\.\d+)?)\s*(?:\/\s*10|out of 10)/i);
  return {
    provider: "AnyDecentMusic",
    album: title,
    artist: artist ?? requestedArtist,
    rating: aggregate ? aggregate[1] + "/10" : null,
    ratingCount: reviews.length || null,
    sentiment: "Critic aggregation",
    url,
    reviews,
  };
}

function parseRateYourMusicHtml(
  html: string,
  requestedAlbum: string,
  requestedArtist: string,
  pageUrl: string,
): AlbumReviewSource | null {
  if (!html) return null;
  const $ = load(html);
  const heading = compact($("h1").first().text() || $("title").first().text());
  const title = resultTitle(heading);
  const artist = compact($("h1 a[href*='/artist/']").first().text())
    || (heading.match(/\bby\s+(.+?)(?:\s+\(|$)/i)?.[1] ?? null);
  const url = sourceUrl($('link[rel="canonical"]').attr("href") ?? pageUrl, "Rate Your Music");
  if (!title || !url || !sameAlbumIdentity(requestedAlbum, requestedArtist, title, artist)) return null;
  const text = compact($("body").text());
  const ratingMatch = text.match(/RYM\s*Rating\s*([\d.]+)\s*\/\s*5(?:\.00)?/i);
  return {
    provider: "Rate Your Music",
    album: title,
    artist: artist ?? requestedArtist,
    rating: ratingMatch ? Number(ratingMatch[1]).toFixed(2) + "/5" : null,
    ratingCount: parseRatingCount(text),
    sentiment: "Community rating",
    url,
    reviews: [],
  };
}

async function loadSourcePage(
  candidate: AlbumSearchCandidate,
  scope: AlbumReviewScope,
  scrapePage: typeof fetchPublicPage,
): Promise<ScrapeResult | null> {
  try {
    return await scrapePage(candidate.url, {
      includeHtml: true,
      includeText: true,
      includeLinks: false,
      maxTextChars: 10_000,
      maxResponseBytes: MAX_PAGE_BYTES,
      timeoutMs: REQUEST_TIMEOUT_MS,
      retries: 0,
      cacheScope: { guildId: scope.guildId, userId: scope.userId },
    });
  } catch {
    return null;
  }
}

async function discoverSource(
  source: SourceDefinition,
  album: string,
  artist: string,
  scope: AlbumReviewScope,
  scrapePage: typeof fetchPublicPage,
): Promise<AlbumReviewSource | null> {
  const candidates = await findSearchCandidates(source, album, artist, scrapePage);
  if (!candidates.length) return null;

  for (const candidate of candidates) {
    const page = await loadSourcePage(candidate, scope, scrapePage);
    if (page?.html) {
      const parsed = source.provider === "Metacritic"
        ? parseMetacriticCriticReviewsPage(page.html, album, artist, page.canonicalUrl || candidate.url)
        : source.provider === "AllMusic"
          ? parseAllMusicAlbumPage(page.html, album, artist, page.canonicalUrl || candidate.url)
          : source.provider === "AnyDecentMusic"
            ? parseAnyDecentMusicAlbumPage(page.html, album, artist, page.canonicalUrl || candidate.url)
            : parseRateYourMusicHtml(page.html, album, artist, page.canonicalUrl || candidate.url);
      if (parsed) return parsed;
    }

    if (source.provider === "Rate Your Music") {
      const parsed = parseRateYourMusicSearchResult(
        candidate.resultTitle,
        candidate.context,
        album,
        artist,
        candidate.url,
      );
      if (parsed) return parsed;
    }

    if (source.provider === "AnyDecentMusic") {
      const title = resultTitle(candidate.resultTitle);
      const url = sourceUrl(candidate.url, "AnyDecentMusic");
      if (url && exactTitle(album, title)) {
        return {
          provider: "AnyDecentMusic",
          album: title,
          artist,
          rating: null,
          ratingCount: null,
          sentiment: "Critic aggregation · details unavailable from the public page",
          url,
          reviews: [],
        };
      }
    }
  }
  return null;
}

export async function findAlbumReviews(
  albumName: string,
  artistName: string,
  scope: AlbumReviewScope,
  dependencies: AlbumReviewDependencies = {},
): Promise<AlbumReviewsResult> {
  const album = compact(albumName).slice(0, 200);
  const artist = compact(artistName).slice(0, 200);
  if (!album || !artist) throw new Error("An album title and a verified artist are required to find critic ratings.");
  const scrapePage = dependencies.scrapePage ?? fetchPublicPage;
  const safeScope = { guildId: scope.guildId.slice(0, 64), userId: scope.userId.slice(0, 64) };
  const sources = await Promise.all(SOURCES.map(source =>
    discoverSource(source, album, artist, safeScope, scrapePage).catch(() => null)));
  return {
    album,
    artist,
    sources: sources.filter((source): source is AlbumReviewSource => source !== null),
  };
}

export function albumReviewPage(result: AlbumReviewsResult, requestedPage: number, pageSize = 6): AlbumReviewPage {
  const allReviews = result.sources.flatMap(source => source.reviews);
  const safePageSize = Math.max(1, Math.min(10, Math.floor(pageSize)));
  const pageCount = Math.max(1, Math.ceil(allReviews.length / safePageSize));
  const page = Math.max(0, Math.min(pageCount - 1, Math.floor(requestedPage)));
  return {
    page,
    pageCount,
    totalReviews: allReviews.length,
    summary: result.sources.map(source => ({
      provider: source.provider,
      rating: source.rating,
      ratingCount: source.ratingCount,
      sentiment: source.sentiment,
      url: source.url,
    })),
    reviews: allReviews.slice(page * safePageSize, (page + 1) * safePageSize),
  };
}
