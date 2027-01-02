# Media Sources, Scraping & Evidence

Lemegeton's source inventory is broader than its currently enabled provider clients. This guide separates **coverage targets**, **integration routes**, **registry readiness**, and **runtime enablement**. The source registry and explicit integration-mode map are the authority; the diagrams are a visual index of those same records.

**Reviewed:** 2026-11-27  
**Inventory:** 64 unique source targets · 8 categories · 9 integration routes

## Source coverage atlas

<p align="center">
  <img src="../assets/media-source-atlas.svg" alt="All 64 Lemegeton media sources grouped by category, each with registry status, declared access methods and mapped integration route" width="100%" />
</p>

| Category | Targets |
|:--|--:|
| Chronology and reading order | 9 |
| Franchise encyclopedias and wikis | 16 |
| Anime, manga and light novels | 11 |
| Film and television | 5 |
| Books, comics and webnovels | 14 |
| Structured knowledge | 1 |
| Community and context | 2 |
| Music | 6 |
| **Total** | **64** |

The registry deduplicates repeated source names from the original source inventory. It records source identity, category, acceptable method(s), readiness status, homepage and access notes.

## Reading the status and route fields

The two labels are separate:

- **Registry status** describes readiness or a restriction: implemented, credential-required, licensed-access, license-review, terms-review, mediawiki-conditional, manual-reference, needs-review, restricted-noncommercial or retired.
- **Integration route** describes the evaluated access path: API, credentialed API, licensed API, restricted API, MediaWiki, public-page scraping, feed, manual reference or retired.

An `implemented` status does not mean all provider features are connected to every command. Conversely, a `scrape` route does not mean requests are currently enabled: all five registered webnovel parsers are disabled by default and require explicit IDs in `MEDIA_SOURCE_SCRAPE_ALLOWLIST`; each source still requires current access and terms review before an operator enables it.

**A registry row is not permission to scrape or redistribute content.** Each source still needs its own current access, licence, attribution, rate-limit and content-scope review. Some entries intentionally have no homepage or a manual/citation-only route.

## Source access and extraction pipeline

<p align="center">
  <img src="../assets/scraping-pipeline.svg" alt="Source selection, allowlist, URL/DNS validation, bounded requests, isolated Botasaurus and local Firecrawl engines, metadata extraction and provenance pipeline" width="100%" />
</p>

### Shared HTTP and browser extraction

The shared TypeScript transport is `helpers/integration/web-scraper.ts`. It supports bounded public HTTP(S) page and JSON reads, batch fetches, sitemap discovery, structured metadata extraction and a bounded public-site crawl. Its selectable engines are the built-in HTTP and browser paths plus the optional local Firecrawl engine.

The primary protections are part of the actual request path:

- URL validation rejects embedded credentials, local/internal hostnames, private or reserved addresses and non-standard ports.
- DNS answers are checked for public unicast addresses and pinned for the request. Redirect targets are revalidated and DNS-pinned again.
- Response bytes, text extraction, selectors, links, timeout, retries, redirects, concurrency and crawl page counts are bounded.
- Generic 401/403 responses, login/paywall gates, explicit denials, IP/network blocks, and provider-wide rate limits remain blocked. The separate API-egress path permits per-exit HTTP 429 failover only for an explicitly approved and configured provider (currently AniList); it does not apply to page scraping or webnovel adapters. A detected Cloudflare challenge may use the Botasaurus challenge flow by default for eligible public metadata scrapes; an individual scrape can disable it with `cfBypass: false`. Other CAPTCHA types remain blocked. The optional Turnstile solver runs only when `CAPTCHA_SOLVER_PROVIDER` is `twocaptcha` or `capsolver` and an API key is configured.
- The general TypeScript fetch/crawl path does **not** fetch or parse `robots.txt`; Firecrawl Local's native map/crawl path does. Neither behavior removes the need to review each source's terms, access restrictions, licence, attribution and permitted reuse.

### Optional browser worker

The browser-rendered path is optional and isolated from the Discord runtime:

- `helpers/integration/botasaurus-bridge.ts` manages local, remote, automatic or disabled worker mode and scopes jobs by guild and user.
- `workers/botasaurus.py` runs the isolated browser worker with independent Lightpanda, Obscura and Moli CDP runtimes. Automatic selection prefers Obscura for challenge-enabled requests, Lightpanda for fast non-challenge extraction, and Moli for layout/rendering. A configured engine is a preference; rendering requests use only engines that support layout and screenshots.
- The worker starts engines lazily, keeps their processes under one lifecycle manager, creates isolated CDP contexts per request, bounds concurrency and shuts the processes down with the worker. Startup/navigation failures try the next compatible engine; blocked destinations, denials and unresolved challenges remain blocked.
- Playwright is a CDP protocol client only. No Playwright-managed browser binary is installed or launched. If the worker is unavailable, batch scrapes degrade to the existing HTTP path; a single explicit browser request returns an unavailable error instead of starting another local browser.
- A remote worker must use HTTPS. The local worker can use a private loopback/container HTTP endpoint.

#### Optional local Firecrawl engine

- `workers/firecrawl.rs` is the only project-owned Rust source for Firecrawl. The isolated `workers/Cargo.toml` package links the pinned `firecrawl-local` **0.1.1** library directly; it does not shell out to a second CLI executable. The TypeScript bridge starts it lazily and shuts it down with the bot.
- The worker binds the Firecrawl v2 API to `127.0.0.1` on an ephemeral port and requires a generated 256-bit bearer token. Its Firecrawl engine uses `NetworkPolicy::PublicOnly`; the bridge also rejects local/private URL inputs. The child process receives only the environment values needed for its runtime and optional browser configuration. Cloud credentials and other bot secrets are not inherited.
- Select the shared HTML engine explicitly with `fetchPublicPage(url, { engine: "firecrawl" })`. `fetchMany` uses Firecrawl's bounded batch endpoint when request-scoped credentials are not present; otherwise it makes separate requests. The shared HTTP and Botasaurus CDP paths remain the normal defaults.
- The local v2 API exposes `POST /v2/scrape`, `POST /v2/map`, `POST /v2/crawl`, `POST /v2/batch/scrape`, job status and cancellation routes for crawl/batch jobs, and `GET /health`. The bridge exports `scrapeWithFirecrawl`, `mapWithFirecrawl`, `startCrawlWithFirecrawl`, `startBatchScrapeWithFirecrawl`, `scrapeManyWithFirecrawl`, `getFirecrawlJob`, `cancelFirecrawlJob` and `waitForFirecrawlJob`; the shared scraper also exposes `mapPublicSiteWithFirecrawl` and `crawlPublicSiteWithFirecrawl`.
- Local scraping supports Markdown, cleaned HTML, raw HTML, extracted links and supported PDF/Office document parsing. Native map/crawl uses sitemap discovery, path filters, crawl depth/concurrency limits and robots.txt handling. Crawl and batch jobs are held in memory and expire after one hour; stopping the worker ends outstanding jobs.
- Firecrawl Local runs with `BrowserMode::Never`. JavaScript rendering and screenshots are routed through the shared Lightpanda/Obscura/Moli CDP worker instead of starting a separate browser runtime. JSON/summary scrape formats and browser action sequences are not implemented by the Local engine.
- Firecrawl Cloud Search, blocked-page fallback, Alexandria providers, sign-in and Cloud-backed MCP tools are deliberately not exposed. They require remote services and would violate this integration's local-only boundary. A blocked or inaccessible page remains a local failure; it is not sent to Firecrawl Cloud.
- For local development, build the separate worker package from the repository root with `cargo build --release --package lemegeton-firecrawl-worker`. Docker builds and bundles the same worker. The pinned Firecrawl Local crate is AGPL-3.0; see the [upstream repository](https://github.com/firecrawl/firecrawl) and [third-party disclosure](legal/THIRD_PARTY_DISCLOSURE.md). Review licence compatibility before distributing a combined binary.

### Opt-in Cloudflare and Turnstile handling

`cfBypass` defaults to true for Botasaurus requests and can be disabled per request with `cfBypass: false`. Novel Updates explicitly passes `cfBypass: true` on its Botasaurus browser path. It affects Obscura's isolated stealth runtime only. The worker uses these bounded settings:

| Variable | Default | Enforced range |
|:--|--:|:--:|
| `BOTASAURUS_CF_CHALLENGE_WAIT_MS` | `30000` ms | `5000..120000` ms |
| `BOTASAURUS_CF_CHALLENGE_POLL_MS` | `1000` ms | `500..5000` ms |
| `CAPTCHA_SOLVER_TIMEOUT_MS` | `120000` ms | `30000..300000` ms |

`CAPTCHA_SOLVER_PROVIDER` is unset by default, which disables external solving. Set it to `twocaptcha` or `capsolver` and provide `CAPTCHA_SOLVER_API_KEY` to enable the optional Cloudflare Turnstile solver. The selected solver receives the public challenge page URL, Turnstile site key, and operator API credential; its returned token is used transiently by the worker. Do not include sensitive query parameters in challenge URLs, persist solver tokens, or log API keys. Review the selected solver's privacy terms and processing role before enabling it.

This path resolves only an eligible Cloudflare/Turnstile anti-bot challenge. It does not authorize access to authenticated, paywalled, private, or otherwise restricted resources, nor does it override source terms, explicit denials, IP/network blocks, or rate limits. Unsupported or unresolved challenges remain blocked.

### Provider-approved API rate-limit egress

The shared API transport in `helpers/integration/provider-http.ts` and `provider-egress.ts` has a separate, explicit `rateLimitFailoverProviders` allowlist. It currently permits HTTP 429 failover for AniList only. When an approved exit returns 429, its Retry-After cooldown and request budget are recorded against that exit in Redis; the same request may try another unused configured exit, up to the retry and exit-count bounds. The last 429 is returned when no eligible exit remains.

This is not a general 429 retry policy. All exits share their own per-exit budget and cooldown across processes, but the code does not rotate exits to evade provider-wide or API-key-wide quotas. Other providers, web scraping and webnovel discovery continue to treat 429/rate-limit responses as blocked. Authentication failures, access denials, paywalls, bans and private-content restrictions never trigger egress failover.


The optional Python worker is a browser service only; the single Rust Firecrawl source embeds the pinned Firecrawl Local library as a separate worker package. Neither is a second bot runtime. The primary Lemegeton bot runtime remains TypeScript/Node.js.

## Webnovel discovery: registered, gated and inactive code paths

<p align="center">
  <img src="../assets/webnovel-discovery.svg" alt="Five allowlist-gated webnovel metadata adapters, an inactive unregistered helper, and separate story-specific RSS" width="100%" />
</p>

### Five registered metadata search providers

The `WEBNOVEL_SEARCH_PROVIDERS` array currently contains:

| Provider | Parser route | Registry status |
|:--|:--|:--|
| Novel Updates | Series-finder HTML; targeted Cloudflare challenge retry through Botasaurus | `needs-review` |
| NovelFire | HTML search/details and JSON chapter metadata | `terms-review` |
| Novel Archive | JSON search and details | `terms-review` |
| Wuxia Click | Server-rendered `__NEXT_DATA__` search/details | `terms-review` |
| Noveli.to | Paginated JSON search/details | `terms-review` |

All five registered providers remain disabled unless their source IDs are explicitly listed in `MEDIA_SOURCE_SCRAPE_ALLOWLIST`. One provider is still marked `needs-review`; do not enable it until the deployment operator confirms current access terms and authorization. The other four are marked `terms-review` and require the same operator review before opt-in. When enabled, the reviewed challenge-retry path uses Botasaurus only for its configured challenge/rendering cases; generic CAPTCHA challenges, authentication gates, paywalls, denials, rate limits and other blocked responses remain blocked. Return factual catalogue fields and canonical source links only; do not extract synopsis text, reviews, artwork or chapter contents. Mature/adult-labelled entries are filtered before they can appear in member-facing search results.

### Related code that is not active discovery

- **ScribbleHub:** parser/search helper code exists, but ScribbleHub is not one of the 64 registry entries and is not in `WEBNOVEL_SEARCH_PROVIDERS`.
- **Royal Road:** a separate integration reads the public RSS feed for an explicitly supplied fiction ID or supported URL. It is story-specific, not a global search or trending catalogue.

Do not describe either path as an active webnovel title-search provider.

## Timeline evidence and order types

<p align="center">
  <img src="../assets/timeline-evidence.svg" alt="Timeline model separating in-universe, publication, release, adaptation and continuity order types with source evidence and event provenance" width="100%" />
</p>

The stored sequence types are `in-universe`, `publication`, `release`, `adaptation` and `continuity`. They are not interchangeable:

- An episode's air date or a film's release date is **release order**, not an in-world event date.
- A book's publication date is not its recommended reading order or fictional chronology.
- An adaptation relationship links works; it does not establish a dated event sequence.
- A wiki revision or fan chronology is supporting evidence, not automatically primary canon.
- If the source does not provide a date or sequence, leave it unknown.

Timeline events retain provider identity, source URL, date precision, region, platform, continuity and retrieval metadata. If sources disagree, preserve the conflict or use a documented preference for the relevant event type; do not invent a date or silently average values.

### Current Timeline integration surface

The current Timeline search adapters include AniList (anime/manga/light novels), TMDB (film/TV), IGDB (games), Google Books and Open Library (books), and MusicBrainz (artists). Franchise Wiki search uses the individually enabled MediaWiki sources; chronology references require the operator allowlist; Wikidata is supplementary and its undated relation edges are not in-world dates.

The source inventory lists additional targets for evaluation and future coverage. It is not a claim that every target already provides event-level chronology.

## Industry directory sources

<p align="center">
  <img src="../assets/industry-directory.svg" alt="Industry directory provider map linking AniList, IGDB, TMDB, MusicBrainz, Wikidata, Google Books and BookBrainz to typed organization records and review queues" width="100%" />
</p>

The current Industry directory maps provider records to supported organization types:

| Provider | Current use |
|:--|:--|
| AniList | Animation studios and associated anime |
| IGDB | Game companies, developer/publisher roles and game records |
| TMDB | Screen production companies and TV networks |
| MusicBrainz | Music labels and release relationships |
| Wikidata | Sourced cross-domain organization relationships and enrichment |
| Google Books / BookBrainz | Publisher strings and publisher entities |

Provider IDs stay distinct. Similar company names do not automatically merge records. Parent/subsidiary, developer/publisher, production, network, label, publisher and successor relationships retain their source and type. Guild correction suggestions and proposed cross-provider identity links use a Manage Server review queue; approved associations do not rewrite or merge provider records.

Known remaining Industry gaps include global provider-identity reconciliation, broader label search beyond existing MusicBrainz records, organization founding/renaming/successor timelines, primary-source evidence for parent/subsidiary changes and verified ownership/merger event history.

## Additional v3 integrations outside the 64-target registry

The 64-entry inventory is scoped to the Timeline and Industry source research list. Other existing integrations remain relevant to cross-media discovery:

- **IGDB and Steam** provide game catalogue and Steam features.
- **Crossref** supports ISBN-filtered bibliographic matching through its public works endpoint.
- **Royal Road** supplies story-specific RSS metadata as described above.
- **MusicDiscovery** uses MusicBrainz and optional credentialed services such as Last.fm, setlist.fm, Spotify, YouTube Data API and SoundCloud.

These integrations keep their own provider identity, limits and provenance. They are not silently folded into the 64-entry research inventory.

## Music providers and release trackers

<p align="center">
  <img src="../assets/music-provider-flow.svg" alt="Music metadata providers and per-guild release tracker flow for MusicBrainz, Last.fm, setlist.fm, Spotify, YouTube Data API and SoundCloud" width="100%" />
</p>

The Music feature has two related but distinct integrations:

| Provider | Current use | Access boundary |
|:--|:--|:--|
| MusicBrainz | Artist identity, labels, release groups and discography | Public API; shared global queue keeps requests at approximately one per second. |
| Last.fm | Global artist/track charts and artist tags | API key required; label charts as provider-wide, not guild listening activity. |
| setlist.fm | Artist setlists, tour, venue, date and song order | API key required; preserve original setlist attribution. |
| Spotify Web API | Artist identity and latest album/single metadata | Client credentials and current app-mode eligibility required. |
| YouTube Data API | Channel identity, uploads playlist and video metadata | API key and quota required; cache the uploads playlist ID and poll playlist items. |
| SoundCloud | Artist identity and tracker release updates | API credentials resolve the user; its public RSS feed supplies release metadata. |

MusicBrainz discovery, Last.fm charts and setlist.fm Live are implemented. The per-guild tracker includes guild-scoped polling, management controls, release-type filters (album, EP, single, compilation, track and video) and individual or digest notifications. Release Radar and Community release discussions are planned, not current functionality.

No integration downloads audio or video. Trackers are guild-owned and do not become personal listening histories.

## RSS and feed integration paths

<p align="center">
  <img src="../assets/feed-integrations.svg" alt="Three distinct RSS integrations: Comic Book Herald gated editorial feed, story-specific Royal Road RSS and SoundCloud release feed polling" width="100%" />
</p>

| Feed | Purpose | Gate / limitation |
|:--|:--|:--|
| Comic Book Herald | Chronology and editorial reading-guide references | Manual-reference source; only unmodified RSS is eligible, with the source allowlisted and explicit non-commercial confirmation. No site-page scraping. |
| Royal Road | Metadata for a specific fiction selected by ID or supported URL | Story-specific RSS only; not global title search or trending discovery. |
| SoundCloud | Latest releases for a tracked artist | API resolves the artist/user first; the public RSS feed is used for release updates. Up to five items are parsed. |

These feed paths are separate from the four allowlisted webnovel metadata parsers. They keep each source's attribution, request scope and data boundaries.

## Canonical implementation references

| Purpose | Current source |
|:--|:--|
| 64-target inventory and registry status | `helpers/media/media-source-registry.ts` |
| One integration route for every inventory source | `helpers/integration/media-source-clients.ts` — `MEDIA_SOURCE_INTEGRATION_MODES` |
| Coverage and restricted-state tests | `src/tests/media-source-registry.test.ts` |
| Fifteen explicit MediaWiki endpoints | `helpers/integration/mediawiki.ts` |
| Shared HTTP/JSON and browser extraction | `helpers/integration/web-scraper.ts` |
| Botasaurus bridge and scoped job client | `helpers/integration/botasaurus-bridge.ts` |
| Isolated browser worker | `workers/botasaurus.py` |
| Embedded Firecrawl Local worker | `workers/firecrawl.rs` + `workers/Cargo.toml` |
| Webnovel parser helpers and active provider array | `helpers/integration/webnovel-discovery.ts` |
| Royal Road story RSS | `helpers/integration/royal-road.ts` |
| Crossref bibliographic matching | `helpers/integration/crossref.ts` |
| Timeline sequence persistence | `helpers/media/timeline-store.ts` |
| Industry organization directory | `helpers/media/industry-directory.ts` |
| Full source intent and access decisions | [Media Research & Source Directory](MEDIA_RESEARCH_INDEX.md) |
