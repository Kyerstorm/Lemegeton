# Media Discovery, Franchises, and Community Events

This guide documents the provider-backed media discovery features. Providers remain authoritative for their own metadata; the bot does not infer release dates, adaptation arcs, ratings, or chapter-to-episode mappings that the source does not supply.

> **Current v3 source authority:** see [Media Sources & Scraping](MEDIA_SOURCES.md) for the 64-target registry, active/disabled provider distinction and current safe extraction architecture. Later sections in this guide include predecessor-era storage and command notes; current v3 storage uses shared libSQL and private RocksDB objects, not the PostgreSQL/S3 arrangement described in those historical notes.

## Browse filters

Title results are relevance-ranked across the selected providers using their returned primary, alternate, synonym, and subtitle titles. A provider failure does not discard other providers’ results; the response names the sources that could not be reached. A missing result is not treated as proof that a title does not exist.

The current webnovel search provider array contains Novel Updates, NovelFire, Noveli.to, Novel Archive and Wuxia Click. Novel Updates is a metadata-only exception that remains enabled despite its `needs-review` registry status; mature/adult-labelled entries are filtered, and synopsis, reviews, artwork and chapter bodies are not extracted. The other four providers are marked `terms-review` and remain disabled unless the deployment operator confirms current terms and adds their source IDs to `MEDIA_SOURCE_SCRAPE_ALLOWLIST`. ScribbleHub parser helpers exist but it is not in the 64-source registry or active provider list. Royal Road is a separate story-specific RSS integration. Same-title records remain attributed to their own provider IDs and are not merged automatically.

Use **/browse** with a media category and a title for a detailed record. For TMDB movie/TV discovery, leave the title blank to receive a filtered list instead.

| Category | Supported filters |
| --- | --- |
| Anime and manga | Anime search combines AniList and Kitsu when AniList-specific filters are not selected. Manga search combines AniList `type:MANGA, format:MANGA`, safe-rated Kitsu and safe-rated MangaDex metadata when AniList-only filters are not selected. Kitsu results require an explicit `G` or `PG` rating and retain their genres and categories. Light novels use AniList `type:MANGA, format:NOVEL` only and are excluded from ordinary manga results. MangaDex adds creators, tags, language, demographic and cover metadata, without retrieving chapters. |
| General novels and books | Title and subject search through Google Books and low-volume Open Library APIs, plus Google Books volume lookup and exact Open Library ISBN-to-work lookup. |
| Webnovels | Four terms-review metadata parsers (NovelFire, Noveli.to, Novel Archive and Wuxia Click) are gated by `MEDIA_SOURCE_SCRAPE_ALLOWLIST`; Royal Road is a separate story-specific RSS lookup. Novel Updates and ScribbleHub are not active providers. |
| Movies and TV | TMDB genre, keyword/theme, original language code, status, release year range, runtime, director and cast filters. |

A filter that the selected metadata provider cannot support is rejected instead of silently returning unfiltered results. Browse applies filters to the provider's best matching title; when the title fails one of the filters, try a broader title or fewer filters.

AniList themes are rendered separately from genres. AniList spoiler-marked tags are called out; tags are not automatically treated as a complete content-warning system. NSFW access follows Discord's channel flag. Provider metadata can be incomplete, so these fields should not replace the original provider page.

## Franchise exploration

**/franchise** supports AniList anime/manga relationships, Google Books entries, and TMDB movie/TV entries.

- AniList relationship types are retained as provider metadata.
- TMDB movie collection members are labelled as collection members. When every collection member has a full release date, the bot shows a **release-order** list; it does not present that as in-universe chronology.
- AniList relations retain prequel, sequel, side-story, spin-off and other provider relation labels. An AniList release-order list is shown only when every linked entry and the current title have full start dates; no story chronology is inferred.
- TMDB movie/TV recommendations are labelled as recommendations, not confirmed sequels, prequels, adaptations, or a shared universe.
- Exact title matches on a second provider are listed as **unverified title matches**. Matching names alone do not prove an adaptation relationship.
- Google Books does not supply a dependable cross-media adaptation graph. In that case the result links to the book's metadata record rather than fabricating relationships.

No chapter-to-episode or volume-to-season mapping is guessed. Release-order and chronological-order guides should only be shown once a provider exposes those distinct orders.

## Cross-media similarity

**/similar** resolves supported titles through AniList, Kitsu, MangaDex, Google Books, Open Library, TMDB or IGDB, then searches across anime, manga, light novels, books, games, films and television. IGDB game candidates are found by resolving provider genre names to IGDB genre IDs and filtering the games endpoint by those IDs; genre labels are not submitted as fuzzy title searches. Search relevance includes AniList synonym titles, TMDB original-language titles, Open Library alternate titles, Kitsu and MangaDex alternate titles, IGDB alternative names and Google Books subtitles. Similarity keeps each provider's genres, tags, subjects and book categories in their native fields; Kitsu category lookups use its categories relationship. Generic catalogue labels such as "Fiction" are ignored. AniList light-novel pools remain `format:NOVEL`; ordinary manga pools remain `format:MANGA`. Provider-generated recommendations are displayed separately from local metadata-overlap matches.

The result has separate sections for:
- **Provider-generated recommendations**, where AniList, TMDB or IGDB supplies them.
- **Local metadata-overlap matches**, ranked using transparent provider-reported genres, tags, subjects or book categories and accompanied by the source-labelled overlaps.

The local ranking is a transparent metadata heuristic, not an AI-generated recommendation score. It uses normalized Dice overlap so providers with larger metadata lists do not win simply by returning more labels. It compares source labels without relabelling tags or subjects as genres. Each match records both sides of the overlap (for example, a candidate subject matched against a seed genre), and the saved Atlas relationship retains that overlap evidence alongside provider provenance. Providers with missing comparable metadata may not yield local matches; generic catalogue labels are ignored.

## TV season and episode guide

**/tv-guide title** displays TMDB's series summary, reported season list, creators, cast, runtime, status, US content rating when supplied, and next-episode information when available.

**/tv-guide title season:<number>** retrieves the selected season's episode records. Episode air dates and runtimes are shown only when TMDB supplies them, and episode synopsis text is spoiler-marked by default. The command links to TMDB as its source; it does not invent streaming availability.

## Release calendar

Run **/community action:calendar** to open the Media & Community Calendar. The filter can show 7, 14 or 30 days of provider releases and community sessions. The calendar includes controls for timezone/digest configuration and disabling delivery. Use **/community action:calendar-configure** to view the required channel, timezone, local time and cadence fields, with optional categories, region and weekday. Configuration and disable actions require Manage Server permission.

Currently supported sources are AniList airing schedules for anime, TMDB upcoming movie dates (using the configured region), and TMDB TV next-episode dates. The feed has a short in-memory cache and bounded request timeouts, and each entry names its source. Adult-flagged anime is excluded. The calendar does not claim to contain manga chapter or novel volume announcements because the configured providers do not expose a dependable, unified release schedule for those categories.

## Media Follow and Alert Centres

Use **/settings → Media Follow Centre** to manage guild-wide AniList follows. The existing anime episode follow remains available. The additional follow action supports:
- **Title**: an AniList anime or manga ID; monitors provider metadata such as status, episode/chapter/volume counts, dates, genres and scheduled anime episode metadata.
- **Creator**: an AniList STAFF or STUDIO ID; monitors credited works and provider-reported roles/active years.
- **Franchise**: an AniList anime or manga ID; monitors the provider-declared relation list without inferring story chronology.
- **Category**: an AniList genre plus ANIME or MANGA; watches the bounded set of matching catalogue results returned by AniList.

Manage Server permission is required. Subscriptions are scoped to the current guild, limited to 25 additional targets per server, and checked by the existing 15-minute media worker. Metadata changes are sent to the configured media notification channel. The server’s Anime/Manga notification toggles also control the corresponding title, franchise and genre follow checks; creator follows are checked while media notifications are enabled.

The **Media notifications** settings also include Films, TV and Games toggles. Those alerts use provider-reported release dates from TMDB and IGDB, plus AniList airing schedules for anime. The scanner checks a short due window and deduplicates by guild and provider event. Availability depends on the relevant provider credentials and returned data. Book publication dates and general manga chapter schedules remain unavailable unless a configured provider supplies a reliable date.

## Reading Hub

Reading Club data is stored per guild. **/reading** is the single entry point for nominations, voting, selecting the next community read, scheduling a spoiler-aware discussion, and exploring reading order.

1. **Nominate a title** opens a modal for the work title and optional HTTPS publisher/metadata link. Supported nomination categories are manga, manhwa, manhua, webtoon, light novels, webnovels, and general books.
2. **View nominations** lists this guild's open nominations and vote totals. **Vote** records or changes the member's active vote in this guild.
3. A moderator can use **Select the next read** to choose the highest-voted open nomination automatically, or supply a nomination ID to override the vote. Remaining open nominations are closed.
4. **Schedule a discussion** creates a public thread for the selected read at a future ISO-8601 time that includes a timezone offset. The bot posts a reminder at the scheduled time.
5. **Explore reading order** uses the existing provider relationship resolver. It displays supported relationships without guessing chapter-to-episode mappings or equating release order with story chronology.

Discussion threads explicitly ask users to mark plot spoilers with Discord's spoiler syntax (||spoiler||). This feature coordinates shared community events only; it does not store personal reading progress.

## Media Night

**/media-night start** supports anime, manga, movies and TV, with optional genre, mood, year range, runtime and content-suitability filters. TMDB discovery requires TMDB_BEARER_TOKEN; AniList powers anime/manga candidate pools. A vote is stored per guild/channel and can be changed while it is open.

The family-friendly option is a best-effort metadata filter, not a parental-rating guarantee. Provider adult flags are excluded from the candidate pool. If too few titles meet the requested filters, no under-filled vote is created.

## Comparison

**/compare** compares two to four selected entries side by side, including mixed categories such as a webnovel, anime, film, and TV series in the same comparison. Choose a default category and use the per-title category overrides when needed. Each selection remains its own source-backed provider record: missing fields stay unavailable, and different rating scales are not converted into a shared score or ranked against one another. Fields differ by media category rather than assuming that every media type has the same attributes.

## Configuration and operational notes

- Kitsu uses its public read-only JSON:API and needs no credential; discovery accepts only explicit G/PG age ratings and does not request R18 data.
- Configure TMDB_BEARER_TOKEN for movie/TV search, franchise lookups, TV guides, runtime and regional content-rating lookups, and TMDB-backed release-calendar categories.
- Exact book edition lookup uses Crossref's public ISBN-filtered works endpoint and a rate-limited Open Library ISBN/edition lookup. Webnovel parsers for NovelFire, Noveli.to, Novel Archive and Wuxia Click are disabled by default and run only after source-specific terms review and operator allowlisting. Novel Updates and ScribbleHub parser helpers are not active search providers. Royal Road supports a direct story-specific RSS lookup. Browser-rendered pages use the optional Botasaurus worker (Obscura preferred, Chromium fallback) or the TypeScript Playwright/Chromium fallback when the worker is unavailable.
- Google Books and AniList use the existing helpers already used elsewhere in the bot.
- Release-calendar settings, Reading Club nominations/votes, and Media Night sessions are persisted in the shared database and keyed by guild/channel as appropriate.
- Provider failures, unavailable metadata and missing release dates are treated as missing data. The bot does not make a failed source appear operational or manufacture metadata to fill gaps.

## Image asset storage

The bot uses a shared S3-compatible asset store and PostgreSQL `media_assets` registry. Configure `S3_BUCKET`, `S3_REGION`, and credentials; `S3_ENDPOINT_URL` is optional for AWS S3 and can point to R2, MinIO, or another S3-compatible endpoint. Keep this primary bucket private. Private media uses short-lived signed URLs.

New Panels images and configured community archive image/audio/video attachments use this store when configured. `panels.media_asset_id` and `community_archive_entries.media_asset_id` reference their registry entries. Existing Discord-hosted Panels continue to work without a bulk migration; when object storage is not configured, Panels and community archive attachments use their configured private Discord storage channel fallback. Newly uploaded Custom Role original images also use private object storage when configured and fall back to PostgreSQL otherwise. Existing records are retained; historical images are not automatically re-uploaded.

The `/3x3` generator and AniList staff-character collage can optionally publish their generated, non-sensitive composite images to a **separate** public bucket. Enable this only by setting both `S3_PUBLIC_BUCKET` and an HTTPS `S3_PUBLIC_BASE_URL` (usually a CDN URL). Never use that public bucket for custom-role source images, private uploads, or feedback attachments. Apply a lifecycle policy to generated-image prefixes to control retention. If public output storage is not configured, these commands continue sending Discord attachments.

## Shared cross-system relationship graph

Lemegeton uses a shared PostgreSQL relationship graph to connect the systems it already has instead of maintaining independent, command-only relationship lists.

- /franchise indexes relationships explicitly declared by AniList and TMDB collection membership. It then reads saved graph neighbors, approved links for the current server, safe title-linked Panels, approved public archive entries, and matching discussions or events from the current server.
- /similar stores provider recommendations and transparent genre-overlap recommendations as recommendation edges. It displays saved graph links separately from current provider results and from human-written entries in the approved recommendation board.
- /link-review adds an edge to the community graph only after a moderator approves a suggestion. Community edges remain scoped to the approving guild; global provider edges and recommendation edges are stored separately. The /link-suggest category list includes video games, and /game reads approved cross-media edges and matched community resources alongside its existing IGDB/Steam metadata.
- Approved archive entries and non-NSFW panel metadata are joined to a title when a conservative title or provider ID match is available. Reading Club nominations and active Media Night votes are also linked by exact title matches, with every nomination/session lookup restricted to the invoking guild. The graph does not copy or replace data from the existing archives.
- Discussions, adaptation polls, quizzes, and brackets are resolved only inside the invoking guild. A result from one guild cannot expose another guild's private event links.
- Missing optional archive tables do not take down the discovery command. Existing provider metadata remains the source of truth, and exact-title matches or recommendations are never promoted to confirmed adaptations.
- The graph schema is created idempotently through the existing PostgreSQL access layer. It uses indexes and a uniqueness constraint to avoid repeatedly adding the same relationship.

The graph is intentionally an integration layer, not a promise that every provider exposes every category or relation. AniList, TMDB, Google Books, Crossref, Open Library, Royal Road RSS, Steam/IGDB, and community archives keep their own authoritative metadata and limitations.

## Connected media commands and community archives

The interactive /discovery-hub command is the entry point for media navigation and community features. /connections reuses the existing /franchise resolver and provider-specific relationship handling. The /reading command's reading-order action presents source-attributed relationships with an explicit warning that release order is not story chronology. Exact-title matches and recommendations remain unverified unless a provider declares a relationship.

### TMDB tools

- /browse supports title-free TMDB discovery with genre, theme/keyword, language, TV status, year range, runtime, director/cast, minimum rating, and sorting filters. Movie queries reuse the calling guild's /media-region setting; TV queries use TMDB's first-air date fields. Discovery results are bounded to the first results page and retain TMDB as their source.
- /where-to-watch reads the documented movie or TV watch-provider endpoint using the selected two-letter region. /media-region stores the server's default region in PostgreSQL; an individual query can override it.
- /person-credits uses TMDB person search and combined credits to display movie and TV work.
- /trailers uses the documented movie/TV videos endpoints and constructs links only for returned YouTube or Vimeo keys. Provider-returned video types and official flags are retained.
- /collection-guide resolves a movie, loads its belongs_to_collection reference, then displays TMDB collection parts by release date. This is not an assertion of in-universe chronology.
- /author-works queries Google Books by author. Results may include co-authored works and editions; this is not presented as a universal cross-provider bibliography.
- **/discover category:Webnovels** accepts a Royal Road fiction ID or an HTTPS fiction/syndication URL on `www.royalroad.com`, then requests that story's official public RSS feed.
- The RSS result shows only the feed's story title/link, author when present, up to five recent chapter titles/links and publication timestamps. The integration never retrieves chapter bodies or scrapes site search/catalogue pages.
- Royal Road's feed is story-specific, not a global search or trending API. A missing feed entry is reported as missing metadata; it is not proof that a story or chapter does not exist. Other discovery providers use their own title-search interfaces.


TMDB watch-provider data is powered by JustWatch. /where-to-watch labels the queried region and links to the provider-details URL when supplied; it does not manufacture direct streaming links. TMDB requests require TMDB_BEARER_TOKEN. Availability changes and should be verified with the provider.

/release-calendar's Configure digests modal accepts a two-letter region code for movie-release queries. Existing installations gain a release_region field using a non-destructive ALTER TABLE ADD COLUMN IF NOT EXISTS operation. The existing default remains US for compatibility. Anime airings still come from AniList and TV next-episode records from TMDB.

### Link suggestions and discussions

/link-suggest opens a guided menu for source category, target category, and relationship type, then opens a modal for both work titles, HTTPS metadata URLs, and evidence. The saved suggestion is scoped to the current guild. /link-review remains moderator-gated and supports listing, inspecting, approving, and rejecting pending suggestions. Approval is labelled community-verified, not provider-confirmed.

/discussion is the single command for spoiler-aware chapter, volume, episode, season, or general discussion threads. Choose the scope in the interactive menu and then submit the work title, explicit spoiler cutoff, and optional metadata URL through a modal. It posts a starter message and stores the discussion thread against the current guild; it does not infer cross-medium chapter/episode mappings.

### Community archives and events

**/archive** is the single entry point for Manga Panels and community collections. Its modal keeps archive, related media, and action choices together. Each server can enable or hide Manga Panels, Quotes, Fanworks, Moodboards, Soundtracks, Scenes, Recommendations, and Theories from the selector.

Server admins choose **Configure archive** for two focused settings groups:
- **Categories & uploads** — choose visible Archive categories and accepted image, audio, and video uploads. Images remain enabled by default for the existing Panels workflow; audio and video are opt-in. Supported files are limited to 20 MiB each.
- **Storage & moderation** — configure a private upload-intake channel, an optional private Discord storage fallback, a moderation channel and moderator role. The primary S3-compatible bucket remains private; a Discord storage channel is only needed for guilds using the legacy fallback.

The upload-intake channel must deny **View Channel** to @everyone and allow the bot to view, send messages and manage messages. A configured legacy storage channel must also be hidden from @everyone and allow the bot to attach files. The bot validates those permissions when the channels are selected and rechecks the intake channel when an upload arrives. It copies accepted attachments into the private asset store, then deletes the original intake message. Downloads are restricted to Discord's attachment CDN and the configured byte limit is enforced while streaming the body.

Community attachments remain pending until moderator approval. Soundtrack entries require either an HTTPS platform link or an enabled audio/video attachment; an upload-only soundtrack does not enter the moderation queue until the attachment is saved. Approved images appear in the Archive entry; audio and video are linked from it. Contributor attachment replacement/removal returns an approved entry to moderation review. Rejected or removed entries have their stored attachments detached and queued for cleanup.

Asset registration and cleanup are durable: a cleanup lease is written before an object is uploaded and is removed only when the asset is linked to an Archive entry. Interrupted uploads therefore leave a retryable cleanup record instead of an untracked private object. Failed object deletion stays in the retry queue with bounded backoff.

Manga Panels retain their specialised AniList, chapter, tag, and age-gating fields, while their category visibility and image-upload permission follow the shared archive settings. This keeps the data models specialised without splitting the server configuration.
- **/archive → Manga Panels** — browse and search manga panels, view personal uploads, choose a random panel, add panels, configure shared storage/moderation, and open the panel moderation log.
- **/panel-of-the-day** — selects a non-NSFW record from the existing Panels table and persists one selection per server per date instead of maintaining a second panel database.
- **/media-bracket**, **/adaptation-vote**, and **/media-quiz** — persist server-scoped votes, polls, trivia questions, and user quiz sessions.

New community Archive submissions start pending. Approval takes place in the originating guild; approved entries are shared across servers. Moderation and votes remain guild-scoped. Contributors can edit approved server-only entries; metadata edits and attachment changes return the entry to the pending review queue. Publication visibility can be changed by the contributor or a server moderator when demoting to server-only, while promotion to global scope requires a configured global moderator. Collections and Trails cannot be promoted while they contain pending, removed, or server-only entries. Report review locks the report and entry together, so a report cannot be marked actioned without its removal transition committing. Fanworks submissions require HTTPS source links. Soundtrack submissions can use an HTTPS platform link or an admin-enabled audio/video attachment. Uploaders must confirm they own the media or have permission to share it. Quotes are limited to 280 characters; do not submit lyrics or long copyrighted passages. User-supplied links are not treated as proof of a media relationship.

### Database changes

New tables are initialized by their cogs and use the existing PostgreSQL access layer. They include connected_media_guild_settings, media_link_suggestions, connected_media_discussions, community_archive_entries (including media attachment metadata), guild_archive_settings, community_archive_reports, community_panel_daily_log, community_media_brackets, community_media_bracket_votes, community_adaptation_polls, community_adaptation_votes, community_media_quiz_questions and community_media_quiz_sessions. Existing archive tables and records are not copied or replaced.

These community features do not store personal reading or watching progress. Provider fields that are unavailable remain unavailable instead of being guessed.
