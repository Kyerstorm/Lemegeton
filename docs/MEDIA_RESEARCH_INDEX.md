# Media Research & Source Directory

> **Research index · Reviewed 30 November 2026**
>
> A link-first directory for the media domains, metadata providers, identifiers, standards, research methods and source-use rules relevant to Lemegeton. This page points to primary documentation and the repository's own implementation; it is not a claim that every listed source is integrated, licensed for every deployment, or currently reachable.

## Purpose and scope

Lemegeton covers distinct but related media domains: anime, manga, manhwa, manhua, light novels, general books, comics, webnovels, films, television, video games and music. It also needs reliable information about franchises, adaptations, creators, studios, publishers, developers, labels, release dates, chronology and regional availability.

Use this document to:

- Find official API references, catalogues, identifier standards and source policies before researching or implementing a provider.
- Distinguish an existing integration from a research target, a credential-gated source, a licensed source and a manual reference.
- Keep provider IDs, source links, dates, editions, continuities and provenance intact.
- Route future research to the authoritative references instead of copying external documentation into this repository.
- Avoid treating a web page, a parser, a registry entry or a successful HTTP response as proof of permission to automate access or redistribute data.

**This is a research directory, not a feature roadmap or an integration promise.** A link being present means it is a useful starting point for investigation. It does not imply that Lemegeton currently queries it.

## Start with the repository

The current implementation and its source contracts are more authoritative than assumptions based on provider names or old documentation.

### Internal documentation

| Reference | What it covers |
|---|---|
| [Documentation index](README.md) | The complete documentation map. |
| [Media Sources, Scraping & Evidence](MEDIA_SOURCES.md) | The 64-target source inventory, registry statuses, route map, worker boundaries, webnovel paths, music providers, RSS and provenance. |
| [Media Discovery](MEDIA_DISCOVERY.md) | Existing browse, franchise, comparison, timeline and community discovery behaviour. Check its referenced source files before relying on old operational descriptions. |
| [Architecture](ARCHITECTURE.md) | Runtime boundaries and application data flow. |
| [API Guide](API_GUIDE.md) | API and service boundaries. |
| [Database Guide](DATABASE.md) | The current libSQL/RocksDB data model and storage boundary. |
| [Code Style Guide](CODE_STYLE_GUIDE.md) | Provider adapter and application conventions. |
| [Security Requirements](SECURITY_REQUIREMENTS.md) | Security requirements for requests, data and runtime services. |
| [Threat Model](THREAT_MODEL.md) | Trust boundaries, assets and threat scenarios. |
| [Security Architecture](SECURITY_ARCHITECTURE.md) | Security boundaries across the bot, dashboard, workers and storage. |
| [Security Checklist](SECURITY_CHECKLIST.md) | Security review and release checks. |
| [UX Guidelines](UX_GUIDELINES.md) | Member-facing discovery, errors, empty states and metadata presentation. |
| [Attribution](ATTRIBUTION.md) | Project and third-party attribution references. |
| [Legal and Privacy Index](legal/README.md) | Copyright, privacy, terms and community policies. |

### Canonical implementation paths

| Responsibility | Current source |
|---|---|
| Source identity, category, homepage, methods, status and source notes | [helpers/media/media-source-registry.ts](../helpers/media/media-source-registry.ts) |
| Per-source integration route | [helpers/integration/metadata/media-source-clients.ts](../helpers/integration/metadata/media-source-clients.ts) |
| Source search links and research navigation | [helpers/media/media-source-adapters.ts](../helpers/media/media-source-adapters.ts) |
| Field provenance and source attribution | [helpers/media/media-provenance.ts](../helpers/media/media-provenance.ts) |
| Metadata-source review/audit | [helpers/media/metadata-source-audit.ts](../helpers/media/metadata-source-audit.ts) |
| Timeline source and event persistence | [helpers/media/timeline-store.ts](../helpers/media/timeline-store.ts) |
| Media relationship and recommendation helpers | [helpers/media/cross-media-recommendations.ts](../helpers/media/cross-media-recommendations.ts), [helpers/media/franchise-order.ts](../helpers/media/franchise-order.ts) |
| Shared HTTP, JSON, HTML and browser extraction | [helpers/integration/web-scraper.ts](../helpers/integration/web-scraper.ts) |
| Botasaurus worker bridge | [helpers/integration/botasaurus-bridge.ts](../helpers/integration/botasaurus-bridge.ts) |
| Local Firecrawl worker bridge | [helpers/integration/firecrawl-bridge.ts](../helpers/integration/firecrawl-bridge.ts) |
| AniList | [helpers/integration/anime/anilist.ts](../helpers/integration/anime/anilist.ts) |
| MangaDex | [helpers/integration/manga/mangadex.ts](../helpers/integration/manga/mangadex.ts) |
| Kitsu | [helpers/integration/anime/kitsu.ts](../helpers/integration/anime/kitsu.ts) |
| Google Books | [helpers/integration/books/google-books.ts](../helpers/integration/books/google-books.ts) |
| Open Library | [helpers/integration/books/open-library.ts](../helpers/integration/books/open-library.ts) |
| BookBrainz | [helpers/integration/metadata/media-source-clients.ts](../helpers/integration/metadata/media-source-clients.ts) |
| Crossref | [helpers/integration/books/crossref.ts](../helpers/integration/books/crossref.ts) |
| TMDB | [helpers/integration/metadata/tmdb.ts](../helpers/integration/metadata/tmdb.ts) |
| IGDB | [helpers/integration/gaming/igdb.ts](../helpers/integration/gaming/igdb.ts) |
| Steam | [helpers/integration/gaming/steam.ts](../helpers/integration/gaming/steam.ts) |
| Music metadata and discovery | [helpers/integration/music/music-discovery.ts](../helpers/integration/music/music-discovery.ts), [helpers/integration/music/music.ts](../helpers/integration/music/music.ts) |
| Webnovel metadata parsers and provider list | [helpers/integration/webnovels/webnovel-discovery.ts](../helpers/integration/webnovels/webnovel-discovery.ts) |
| Story-specific Royal Road RSS | [helpers/integration/webnovels/royal-road.ts](../helpers/integration/webnovels/royal-road.ts) |
| Media source registry tests | [src/tests/media-source-registry.test.ts](../src/tests/media-source-registry.test.ts) |
| Provider coverage tests | [src/tests/provider-coverage.test.ts](../src/tests/provider-coverage.test.ts) |

**Current architecture reminder:** the v3 bot uses TypeScript/Node.js, shared local libSQL and private RocksDB object storage. Do not copy PostgreSQL or S3 assumptions from older feature prose into new work. Consult [DATABASE.md](DATABASE.md), [ARCHITECTURE.md](ARCHITECTURE.md) and the current source code for the active storage contract. Some older paragraphs in media feature documentation still contain legacy storage terminology and should be reconciled separately.

## How to read provider status

The source registry separates two independent concepts:

1. **Readiness/status** — whether the source is implemented, gated, licensed, under review, manual-only or retired.
2. **Integration route** — whether the source is queried through an API, credentialed or licensed API, restricted API, MediaWiki, scraping, a feed, a manual reference or a retired route.

The registry's current status values mean:

| Status | Meaning |
|---|---|
| `implemented` | An integration path is recorded in the registry. It does not mean every endpoint, media category or command is supported. |
| `credential-required` | The provider requires deployment credentials or an approved application. |
| `licensed-access` | A provider plan, data licence or access agreement is required. |
| `license-review` | Licence, attribution or reuse conditions need review before use. |
| `restricted-noncommercial` | The documented route is restricted to non-commercial use unless the provider grants permission. |
| `terms-review` | Parser or source research exists, but automated access is disabled until an operator reviews current terms and explicitly enables it. |
| `mediawiki-conditional` | The source is a MediaWiki site; verify that individual wiki's API, terms, attribution and access rules. |
| `manual-reference` | Link to the source for human verification. No automated extraction is implied. |
| `needs-review` | The canonical route, terms, access or coverage remain unresolved. |
| `retired` | The recorded hosted route is no longer available. A self-hosted alternative is a separate decision. |

An adapter function, URL builder, parser, API key, registry row or search link does not independently establish that a provider is enabled. Check the registry, integration-mode map, allowlists, configuration, call sites and tests together.

## Media domains and metadata model

Media categories are related, but they must not be forced into one identical record shape.

| Domain | Important fields to preserve |
|---|---|
| Anime and animation | Original and alternate titles, language, format, season, release year, episodes, airing data, studios, staff, source and adaptation relationships. |
| Manga, manhwa and manhua | Work title, original script/title, creator roles, publisher, serialization, chapter and volume numbering, format, status, language and source. Keep publication systems and national naming distinctions. |
| Light novels | Work and edition identity, author, illustrator, translator, imprint, publisher, original language, volume number, ISBN, publication date and adaptation relationships. |
| General books and novels | Work versus edition, authors/editors/translators, publisher, imprint, ISBN-10/ISBN-13, language, edition statement, publication date, format and series. |
| Comics and graphic novels | Publisher, series, issue, volume, arc, creative team, cover/variant relationships, publication date, imprint and continuity. |
| Webnovels | Work ID, author, publishing platform, language, original publication date, chapter count when verified, update timestamp, status and official source/feed URL. |
| Film | Original title, localized titles, release type, territory, release date, runtime, credits, production companies, ratings and provider IDs. |
| Television | Series, season, episode, episode order, original air date, region, network, runtime, cast/crew and continuation status. |
| Video games | Title, platform, release date by platform/region, developer, publisher, franchise, genres, modes, supported devices and provider IDs. |
| Music | Artist, release group, release/edition, recording, track, label, credits, release date, country, format, ISRC/ISWC and streaming catalogue IDs. |
| Industry entities | Company or organization identity, role, parent/subsidiary relationship, label, studio, publisher, network, region, source and effective dates. |

### Work, edition, release and event are different things

- A **work** is the abstract creative work.
- An **edition** is a particular published manifestation, translation, format or revision of a work.
- A **volume**, **issue**, **season**, **episode**, **track** or **platform release** is a category-specific unit.
- A **release date** is a source- and territory-specific event. A first publication, theatrical opening, digital release, broadcast date and local release can differ.
- An **adaptation** is a relationship between works. It does not automatically prove that their story events occur in the same order.
- A **franchise** is not a single continuity. Reboots, alternate universes, remakes, adaptations, editions and spin-offs must remain distinguishable.

Do not turn title similarity, a fan wiki link, a recommendation or a community suggestion into a confirmed sequel, adaptation, canon relationship or chronology.

## Anime, animation, manga and light novels

### Primary catalogue and research links

| Source | Research destination | Lemegeton status / use |
|---|---|---|
| AniList | [Official GraphQL documentation](https://docs.anilist.co/), [API reference](https://docs.anilist.co/reference/), [media queries](https://docs.anilist.co/guide/graphql/queries/media) | Implemented. Existing GraphQL client and stable AniList IDs are the primary supported anime/manga path. |
| MyAnimeList | [Official API v2 references](https://myanimelist.net/apiconfig/references/api/v2) | Credential-required. Keep MAL IDs separate from AniList IDs. |
| MangaDex | [MangaDex](https://mangadex.org/), [API documentation](https://api.mangadex.org/docs) | Implemented. Use metadata endpoints only; do not download or redistribute chapter content. |
| Kitsu | [Kitsu](https://kitsu.app/), [API documentation](https://kitsu.docs.apiary.io/) | Implemented. Treat its JSON:API IDs and relationships as Kitsu-specific. |
| Shikimori | [Shikimori](https://shikimori.one/), [API reference](https://shikimori.one/api/doc) | Implemented search adapter; audience-rating filtering remains provider-specific. |
| AniDB | [AniDB](https://anidb.net/), [API documentation](https://wiki.anidb.net/API) | Research/review only until access conditions and route are verified. |
| Anime News Network Encyclopedia | [Encyclopedia](https://www.animenewsnetwork.com/encyclopedia/), [API](https://www.animenewsnetwork.com/encyclopedia/api.php) | Needs review. Verify availability, attribution and request conditions. |
| Anime-Planet | [Anime-Planet](https://www.anime-planet.com/) | Reference only. No unrestricted API is assumed. |
| MangaUpdates | [MangaUpdates](https://www.mangaupdates.com/) | Reference only until current API/export and terms are confirmed. |

### Research topics

- Separate Japanese animation, animation from other regions, theatrical animation, original video animation, shorts and television series where provider fields support those distinctions.
- Preserve original titles and scripts instead of replacing them with a single translated title.
- Distinguish manga, manhwa, manhua and other regional publishing formats where the source provides reliable evidence.
- Keep author, artist, illustrator, translator, editor, studio and publisher as separate credited roles.
- Preserve serialization/chapter numbering and print-volume numbering as different dimensions.
- Do not infer an anime adaptation from a shared title alone. Require a provider-declared relation or reviewed source evidence.
- Use source-supplied age/classification labels when available. They are jurisdiction- and provider-specific, not a universal safety guarantee.

### Historical and discontinued routes

[Jikan's public REST API repository](https://github.com/jikan-me/jikan-rest) is retained as a historical reference. Its maintainers announced that the hosted public API was discontinued on **1 October 2026**; the repository registry marks the hosted route as retired. See the [discontinuation notice](https://github.com/jikan-me/jikan-rest/issues/613). A self-hosted fork or later successor is a separate provider decision, not a replacement URL for the retired service.

## Manga, comics and graphic publishing

Manga-specific discovery overlaps with the anime catalogue, but comic metadata often needs different identifiers and structures.

### Catalogue and industry links

- [MangaDex](https://mangadex.org/) — manga work and chapter catalogue; the project's integration is metadata-only.
- [AniList](https://anilist.co/) — manga works, relationships, staff and related anime metadata.
- [MyAnimeList](https://myanimelist.net/) — manga catalogue and API v2 reference above.
- [Kitsu](https://kitsu.app/) — manga and anime records through its API.
- [MangaUpdates](https://www.mangaupdates.com/) — specialist manga and publication reference; verify API access before automation.
- [Comic Vine API](https://comicvine.gamespot.com/api/) — comic metadata API; the repository registry marks it restricted to non-commercial use unless written permission says otherwise.
- [Publisher websites](https://www.loc.gov/publishers/) — publisher-originated announcements, issue numbering and edition records; the Library of Congress publisher directory is a discovery aid, not a universal publisher API.
- [Grand Comics Database](https://www.comics.org/) — specialist community bibliography and issue/creator reference. Treat as a manual citation source unless its current access and reuse rules are verified.

### Comic metadata questions

- Is the record a series, volume, issue, one-shot, collected edition, omnibus or digital release?
- Which publisher, imprint, territory and language apply?
- Is an issue number an original publication number, a collected-edition number or a platform-specific chapter number?
- Are creator credits tied to the issue, series, story, cover or reprint?
- Is the source describing official continuity, a licensed adaptation, editorial reading order or fan chronology?

Do not mirror page scans, panels, covers, scripts or chapter bodies into provider metadata storage. Use canonical provider links and minimum factual metadata.

## Books, general novels, light novels and bibliographic research

This is the most edition-sensitive media category. Search results that share a title are not necessarily the same work, translation, printing or edition.

### Bibliographic databases and APIs

| Source | Documentation / catalogue | Best research use |
|---|---|---|
| Google Books | [API getting started](https://developers.google.com/books/docs/v1/using), [API reference](https://developers.google.com/books/docs/v1/reference/), [Volume resource](https://developers.google.com/books/docs/v1/reference/volumes) | Public book-volume metadata, ISBNs, publisher, publication date and provider volume IDs. |
| Open Library | [Developer centre](https://openlibrary.org/developers), [API reference](https://openlibrary.org/docs), [Search API](https://openlibrary.org/dev/docs/api/search), [Books API](https://openlibrary.org/dev/docs/api/books), [data dumps](https://openlibrary.org/developers/dumps) | Work/edition modelling, ISBN lookup, authors, editions and public catalogue data. Its public web APIs are intended for low-volume use; use approved dumps for large research jobs. |
| BookBrainz | [BookBrainz](https://bookbrainz.org/), [REST API reference](https://api.bookbrainz.org/1/docs/) | Works, editions, authors, publishers, aliases, identifiers and relationships using BBIDs. |
| Crossref | [Metadata retrieval](https://www.crossref.org/documentation/retrieve-metadata/), [REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api), [Swagger reference](https://api.crossref.org/swagger-ui/index.html) | DOI-registered bibliographic records, publication relationships, ISBN-filtered matching and publisher metadata. |
| Library of Congress | [APIs](https://www.loc.gov/apis/), [catalogue](https://www.loc.gov/books/), [MARC](https://www.loc.gov/marc/) | Library catalogue records, authority data, bibliographic identifiers and subject headings. |
| National Diet Library | [NDL Search](https://ndlsearch.ndl.go.jp/), [API help](https://ndlsearch.ndl.go.jp/help/api) | Japanese publication and bibliographic research, including original-language publication records. |
| WorldCat / OCLC | [WorldCat](https://search.worldcat.org/), [OCLC developer network](https://www.oclc.org/developer/home.en.html) | Library holdings and bibliographic records when a current licensed OCLC product is available. The old WorldCat Search API 1.0 is not a current integration contract. |
| ISFDB | [Internet Speculative Fiction Database](https://www.isfdb.org/) | Specialist science-fiction/fantasy bibliography and publication history; verify current data access and licensing before automation. |

### Books, authors and edition research

- [ISBN International Agency](https://www.isbn-international.org/) and its [ISBN Users' Manual](https://www.isbn-international.org/content/isbn-users-manual/29) — ISBN rules, allocation and edition identity.
- [ISSN International Centre](https://www.issn.org/) — serial identifiers, useful for magazines and continuing publications.
- [ORCID](https://orcid.org/) — researcher/author identity where the person has an ORCID; see [API integration guidance](https://info.orcid.org/documentation/integration-and-api-faq/).
- [ISNI](https://isni.org/) — identity for public identities of people and organizations involved in creative activity.
- [VIAF](https://viaf.org/) — virtual international authority file linking library authority records.
- [Dublin Core terms](https://www.dublincore.org/specifications/dublin-core/dcmi-terms/) — general resource metadata vocabulary.
- [BIBFRAME](https://www.loc.gov/bibframe/) — bibliographic description model and linked-data transition work.

### Work/edition matching rules

1. Prefer ISBN-13 for a specific edition when the provider supplies a valid identifier; retain ISBN-10 where present.
2. Keep the provider's work ID, edition ID and volume ID separately.
3. Treat publication dates with their original precision. A year-only date must not become an invented month and day.
4. Preserve language, publisher, imprint, format, edition statement and translator credits per edition.
5. Distinguish original publication, translation publication, reprint, revised edition, omnibus and digital publication.
6. Crossref is useful for registered scholarly/bibliographic metadata, not a universal fiction catalogue.
7. Open Library and Google Books are enrichment sources; conflicting edition assertions should remain attributable to their provider.

Crossref states that most bibliographic metadata is reusable as factual metadata, but abstracts may remain copyrighted; identify requests with a mailto/contact where its guidance asks for it and use caching. See [Crossref's licensing and access notes](https://www.crossref.org/documentation/retrieve-metadata/) and [REST API usage guidance](https://www.crossref.org/documentation/retrieve-metadata/rest-api/tips-for-using-the-crossref-rest-api/).

## Webnovels and serialized fiction

Webnovels need platform-specific source identity and update semantics. A web edition is not automatically equivalent to a print edition, and a chapter count can change or differ by region.

### Existing source routes

| Source | Research / source link | Actual repository status |
|---|---|---|
| Novel Updates | [Novel Updates](https://www.novelupdates.com/) | Registered but disabled by default because its status is `needs-review`. Enable only after the deployment operator confirms current access terms and explicitly allowlists the source. Mature/adult-labelled entries are filtered and the parser is limited to factual catalogue metadata. |
| NovelFire | [NovelFire](https://novelfire.net/) | Parser code exists; `terms-review`. Disabled unless the deployment operator confirms current terms and explicitly adds its source ID to `MEDIA_SOURCE_SCRAPE_ALLOWLIST`. |
| Novel Archive | [Novel Archive](https://novelarchive.cc/) | Parser code exists; `terms-review`, same explicit operator gate. |
| Wuxia Click | [Wuxia Click](https://wuxia.click/) | Parser code exists; `terms-review`, same explicit operator gate. |
| Noveli.to | [Noveli.to](https://noveli.to/) | Parser code exists; `terms-review`, same explicit operator gate. |
| ScribbleHub | [ScribbleHub](https://www.scribblehub.com/) | A parser/search helper exists, but it is not in the active `WEBNOVEL_SEARCH_PROVIDERS` array and is not one of the 64 registry targets. Do not describe it as an active discovery provider. |
| Royal Road | [Royal Road](https://www.royalroad.com/) | Separate story-specific public RSS path. The current helper accepts a supported fiction ID/URL and reads that fiction's syndication feed; this is not a global title search or trending catalogue. |

### Webnovel research checklist

- Keep the platform's stable ID and canonical story URL.
- Record author and platform separately from a later print publisher or translator.
- Distinguish the platform's chapter count from the count of chapters visible in a particular language or edition.
- Preserve the source timestamp and retrieval timestamp separately.
- A latest-chapter date is not a guarantee of future updates or a publication-status transition.
- Do not fetch or reproduce chapter bodies, full synopses, reader comments, covers or artwork where the adapter's allowed scope is metadata-only.
- A missing feed item is not proof that the story or chapter does not exist.
- Do not enable a parser until the source's terms, access policy, attribution and request limits have been reviewed.

## Film, television and screen media

### Provider references

| Source | API / research link | Notes |
|---|---|---|
| TMDB | [Developer documentation](https://developer.themoviedb.org/docs/getting-started), [API FAQ and attribution](https://developer.themoviedb.org/docs/faq) | Implemented. The developer API is free for non-commercial use with attribution; commercial use requires a commercial licence. Follow the required TMDB notice and logo guidance. |
| TVmaze | [TV API documentation](https://www.tvmaze.com/api) | Implemented in the source-client layer. Public API data is offered under CC BY-SA; review attribution and ShareAlike before redistribution or combination. |
| TheTVDB | [API and data licensing](https://www.thetvdb.com/api-information), [API signup](https://www.thetvdb.com/api-information/signup) | Licensed/credentialed access. The provider asks for direct-link attribution unless approved otherwise. |
| Trakt | [Trakt](https://trakt.tv/), [API documentation](https://trakt.docs.apiary.io/) | Credentialed OAuth route. Private/member information requires the member's authorization and appropriate scopes. |
| IMDb | [IMDb datasets](https://developer.imdb.com/non-commercial-datasets/), [developer portal](https://developer.imdb.com/) | Prefer official datasets and licensed routes. Do not assume a general free commercial metadata API or scrape the consumer website. |
| Letterboxd | [Official API documentation](https://api-docs.letterboxd.com/) | No Lemegeton integration is implied. The current API documents OAuth2, public-data client credentials, member-authorized access and endpoints restricted to first-party clients. Review API access, scopes, attribution, rate limits and data-use terms before proposing profile linking. |
| OMDb | [OMDb API](https://www.omdbapi.com/) | Candidate API; access is key/subscription dependent. Review current terms and attribution before use. |

### Screen-media data distinctions

- Separate a film from a TV episode, TV season, miniseries, web series, special, short, remake and re-release.
- Preserve season/episode numbering supplied by the source. Absolute episode order and season order are not interchangeable.
- Use original broadcast/theatrical dates and regional release dates as separate values.
- Keep theatrical, festival, limited, digital, physical and broadcast release types distinct.
- Cast, crew, production company, distributor, network and streaming provider are separate organization roles.
- Watch-provider results are regional and time-sensitive. Always display the selected region and the provider source; never imply universal streaming availability.
- Runtime, certification and localization can vary by cut, territory and edition.

## Video games

### Provider references

| Source | Research link | Notes |
|---|---|---|
| IGDB | [Official IGDB API reference](https://api-docs.igdb.com/) | Integrated outside the 64-target source registry. Twitch application credentials are required. Commercial distribution uses IGDB's partner process and attribution requirements; its docs describe caching and data-dump terms. |
| Steam | [Steamworks Web API overview](https://partner.steamgames.com/doc/webapi_overview), [Web API reference](https://partner.steamgames.com/doc/webapi) | Existing Steam integration. Separate public store metadata from authenticated/user-owned and partner-only methods. |
| RAWG | [RAWG API documentation](https://rawg.io/apidocs), [API terms](https://rawg.io/tos_api) | Research-only candidate, not an installed Lemegeton provider. Plans and permitted use differ; review the live terms before any integration. |
| Wikidata | [Wikidata Query Service](https://query.wikidata.org/), [SPARQL help](https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service) | Supplementary cross-domain facts and relationships, not a replacement for a game's authoritative provider record. |

### Game metadata checklist

- Store the IGDB ID, Steam App ID and other provider identifiers independently.
- Record platform-specific release dates; a game can release on different days in different territories and platforms.
- Distinguish developer, publisher, porting studio, support studio, franchise owner and distributor.
- Preserve edition, bundle, expansion, DLC, remake, remaster and platform relationships.
- Do not merge two titles solely because their names are similar.
- Keep store availability, system requirements, supported platforms and user ownership as different kinds of data.
- Prefer official platform/store/developer/publisher sources for release announcements and patch information.

## Music, recordings, releases and live events

### Provider references

| Source | API / documentation | Notes |
|---|---|---|
| MusicBrainz | [API documentation](https://musicbrainz.org/doc/MusicBrainz_API), [rate limiting](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting), [data licence](https://musicbrainz.org/doc/About/Data_License), [MBID guide](https://musicbrainz.org/doc/MusicBrainz_Identifier) | Implemented. Use a meaningful User-Agent and no more than one request per second. Core database data is CC0; supplementary data has separate CC BY-NC-SA terms. The web service is free for non-commercial use. |
| Last.fm | [Last.fm API](https://www.last.fm/api) | Credential-required. Keep provider-wide charts and tags labelled as Last.fm data; do not describe them as guild listening activity. |
| setlist.fm | [API documentation](https://api.setlist.fm/docs/1.0/index.html) | Credential-required. Its API terms say free access is for non-commercial projects; commercial use requires contacting the provider. Preserve source attribution. |
| Spotify | [Web API documentation](https://developer.spotify.com/documentation/web-api), [quota modes](https://developer.spotify.com/documentation/web-api/concepts/quota-modes), [February 2026 migration guide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide) | Credential-required. Development Mode restrictions changed in 2026, including a Premium owner requirement and a five-user cap for new Development Mode apps. Re-check current app eligibility and endpoint restrictions before adding features. |
| YouTube Data API | [Getting started](https://developers.google.com/youtube/data/getting-started?hl=en), [API reference](https://developers.google.com/youtube/v3/docs), [quota guide](https://developers.google.com/youtube/data/determine_quota_cost) | Credential- and quota-required. Search calls have distinct quota costs; prefer stable channel/uploads-playlist identifiers for polling where possible. Do not download or redistribute audio/video. |
| SoundCloud | [API guide](https://developers.soundcloud.com/docs/api/guide), [API documentation](https://developers.soundcloud.com/docs/api/) | Credential-required. Follow OAuth, token-refresh, app access and endpoint limits. Use approved API/RSS paths only. |
| Apple Music | [Apple Music API](https://developer.apple.com/documentation/applemusicapi/) | Research-only provider candidate. Supports catalogue resources and developer-token authentication; personal-library data needs user authorization. |
| Discogs | [Discogs Developers](https://www.discogs.com/developers) | Research-only candidate for releases, labels, artists and marketplace-linked release records. Review current rate limits, authentication and data-use terms. |
| ListenBrainz | [ListenBrainz](https://listenbrainz.org/), [API documentation](https://listenbrainz.readthedocs.io/en/latest/users/api/) | Research-only candidate for user-authorized listening data and open music community services. Do not infer a user's listening history without consent. |

### Music entity distinctions

- **Artist**: the credited performer or creator entity.
- **Release group**: the conceptual album/single/EP grouping.
- **Release**: a particular country, date, label, format or edition.
- **Recording**: a distinct audio recording; a live recording and studio recording are different recordings.
- **Track**: a position on a release, linked to a recording.
- **Label**: a release-label relationship, not necessarily the recording owner.
- **Musical work**: the underlying composition, separate from a recording.
- **Setlist**: a performance event's reported ordered songs; it is not a canonical studio tracklist.

MusicBrainz documents the distinction between recordings, releases and other core entities. See [Recording](https://musicbrainz.org/doc/Recording), [MBIDs](https://musicbrainz.org/doc/MusicBrainz_Identifier), [ISRC](https://isrc.ifpi.org/) and [ISWC](https://www.iswc.org/).

Do not store or reproduce lyrics, full recordings, music videos or copyrighted album artwork as metadata. Link to the authorised provider resource.

## Franchises, continuity, timelines and community evidence

### Primary and secondary evidence

Use this source order when the question concerns canon, publication, adaptation or chronology:

1. Rights-holder or publisher primary material: official book numbering, episode guides, release announcements, production credits, press kits and original publication records.
2. The relevant work or edition itself, when the fact is directly observable and legally accessible.
3. Provider-declared relations from a catalogue with a documented source/ID.
4. Library, national bibliography, standards registry or industry authority record.
5. A specialist wiki or editorial guide with revision history and citations.
6. Community suggestions and social posts as leads for review, not as verified facts.

### Wiki and community sources in the registry

The following sources are reference targets, not equivalent official canon authorities. Verify each wiki's actual API endpoint, terms, attribution and current access before automated use.

- [Wookieepedia](https://starwars.fandom.com/) — Star Wars continuity references.
- [Memory Alpha](https://memory-alpha.fandom.com/) — Star Trek episode and production references.
- [Tardis Wiki](https://tardis.fandom.com/) — Doctor Who cross-media references.
- [Marvel Database](https://marvel.fandom.com/) — Marvel comics and alternate-reality references.
- [DC Database](https://dc.fandom.com/) — DC comics and continuity references.
- [Tolkien Gateway](https://tolkiengateway.net/) — Tolkien bibliography and chronology.
- [Harry Potter Wiki](https://harrypotter.fandom.com/) — community reference material.
- [A Song of Ice and Fire Wiki](https://awoiaf.westeros.org/) — book/television records; keep continuities separate.
- [The Witcher Wiki](https://witcher.fandom.com/) — novels, games and screen continuity.
- [Narutopedia](https://naruto.fandom.com/) — manga/anime/film references.
- [Dragon Ball Wiki](https://dragonball.fandom.com/) — manga, anime, film and game continuities.
- [One Piece Wiki](https://onepiece.fandom.com/) — chapter, arc and episode references.
- [JoJo's Bizarre Encyclopedia](https://jojowiki.com/) — part and continuity references.
- [Pokémon Wiki](https://pokemon.fandom.com/) — game/anime/film references.
- [Transformers Wiki](https://tfwiki.net/) — Transformers continuity and release references.
- [Fandom](https://www.fandom.com/) — a site family, not a single database or single API contract.

Other reference targets:

- [Comic Book Herald](https://www.comicbookherald.com/) — editorial reading guidance, not official canon; registry notes limit the eligible automated path to its unmodified feed after explicit non-commercial confirmation.
- [Order of Book Series](https://orderofbookseries.com/) — publication/series order; do not convert publication order into in-world chronology.
- [The Canonicle](https://thecanonicle.com/en/) and [Chronelines](https://chronelines.com/) — manual reference until each source's automated-access permission is established.
- ChronoCanon and Chronologeek — present in the registry, but no canonical homepage is recorded. Do not guess their URLs.
- [TV Tropes](https://tvtropes.org/) — narrative context and discovery only, not a factual chronology authority.
- [Reddit](https://www.reddit.com/) — credentialed API/reference route; posts are unverified community evidence, not primary metadata.

### Timeline order types

Lemegeton's timeline model distinguishes:

- `in-universe` — story-world chronology.
- `publication` — book, chapter, issue or edition publication order.
- `release` — public release, premiere, broadcast or platform availability order.
- `adaptation` — cross-medium adaptation relationships.
- `continuity` — reboot, universe, canon or alternate-storyline grouping.

Keep event date, source publication date, retrieval date, region, platform and continuity separate. A missing date stays unknown. If two sources disagree, preserve the conflict and its evidence rather than inventing a date or averaging values.

## Industry directory and creator identity

The existing Industry directory connects source-backed organization records across the providers already mapped by Lemegeton.

| Provider | Existing directory use |
|---|---|
| AniList | Animation studios and anime relationships. |
| IGDB | Game companies and developer/publisher roles. |
| TMDB | Film/TV production companies and networks. |
| MusicBrainz | Music labels and release relationships. |
| Wikidata | Supplementary cross-domain organization facts and typed relationships. |
| Google Books / BookBrainz | Publisher strings and publisher entities. |

Identity rules:

- Do not merge organizations because their names look similar.
- Keep parent, subsidiary, successor, developer, publisher, distributor, production company, network, label, imprint and studio as distinct relationship types.
- Store provider IDs independently. A Wikidata QID or a community-approved link does not replace a provider's canonical record.
- Store the evidence URL, source, retrieval date and reviewer/approval context for manually confirmed links.
- Record renamed organizations and mergers as dated events where supported; do not rewrite old credits to the current company name.

Useful authority directories include [ISNI](https://isni.org/), [VIAF](https://viaf.org/), [ORCID](https://orcid.org/), [ROR](https://ror.org/), [Wikidata](https://www.wikidata.org/) and [MusicBrainz](https://musicbrainz.org/).

## The 64-source registry directory

The following source directory mirrors the 64 unique records in [MEDIA_SOURCES.md](MEDIA_SOURCES.md) and [media-source-registry.ts](../helpers/media/media-source-registry.ts). The status is the repository's recorded readiness value, not a fresh legal review.

### Chronology and reading order · 9 targets

| Target | Registry status | Destination |
|---|---|---|
| The Canonicle | `manual-reference` | [The Canonicle](https://thecanonicle.com/en/) |
| ChronoCanon | `needs-review` | No canonical URL recorded; verify identity first. |
| Chronelines | `manual-reference` | [Chronelines](https://chronelines.com/) |
| Chronologeek | `needs-review` | No canonical URL recorded; verify identity first. |
| Order of Book Series | `manual-reference` | [Order of Book Series](https://orderofbookseries.com/) |
| Comic Book Herald | `manual-reference` | [Comic Book Herald](https://www.comicbookherald.com/) |
| Official Franchise Timelines | `manual-reference` | Primary-source class; locate the rights-holder's official site for the specific franchise. |
| Official Episode Guides | `manual-reference` | Primary-source class; locate the broadcaster/studio's official guide. |
| Official Novel Series Guides | `manual-reference` | Primary-source class; locate the publisher/rightsholder's official guide. |

### Franchise wikis and encyclopedias · 16 targets

| Target | Registry status | Destination |
|---|---|---|
| Wookieepedia | `mediawiki-conditional` | [Wookieepedia](https://starwars.fandom.com/) |
| Memory Alpha | `mediawiki-conditional` | [Memory Alpha](https://memory-alpha.fandom.com/) |
| Tardis Wiki | `mediawiki-conditional` | [Tardis Wiki](https://tardis.fandom.com/) |
| Marvel Database | `mediawiki-conditional` | [Marvel Database](https://marvel.fandom.com/) |
| DC Database | `mediawiki-conditional` | [DC Database](https://dc.fandom.com/) |
| Tolkien Gateway | `mediawiki-conditional` | [Tolkien Gateway](https://tolkiengateway.net/) |
| Harry Potter Wiki | `mediawiki-conditional` | [Harry Potter Wiki](https://harrypotter.fandom.com/) |
| A Song of Ice and Fire Wiki | `mediawiki-conditional` | [A Wiki of Ice and Fire](https://awoiaf.westeros.org/) |
| The Witcher Wiki | `mediawiki-conditional` | [The Witcher Wiki](https://witcher.fandom.com/) |
| Narutopedia | `mediawiki-conditional` | [Narutopedia](https://naruto.fandom.com/) |
| Dragon Ball Wiki | `mediawiki-conditional` | [Dragon Ball Wiki](https://dragonball.fandom.com/) |
| One Piece Wiki | `mediawiki-conditional` | [One Piece Wiki](https://onepiece.fandom.com/) |
| JoJo's Bizarre Encyclopedia | `mediawiki-conditional` | [JoJo's Bizarre Encyclopedia](https://jojowiki.com/) |
| Pokémon Wiki | `mediawiki-conditional` | [Pokémon Wiki](https://pokemon.fandom.com/) |
| Transformers Wiki | `mediawiki-conditional` | [Transformers Wiki](https://tfwiki.net/) |
| Fandom Wikis | `manual-reference` | [Fandom](https://www.fandom.com/); choose an individual wiki before any automation. |

### Anime, manga and light novels · 11 targets

| Target | Registry status | Destination |
|---|---|---|
| MyAnimeList | `credential-required` | [MyAnimeList](https://myanimelist.net/) |
| Anime-Planet | `needs-review` | [Anime-Planet](https://www.anime-planet.com/) |
| MangaUpdates | `needs-review` | [MangaUpdates](https://www.mangaupdates.com/) |
| Novel Updates | `needs-review` | [Novel Updates](https://www.novelupdates.com/) |
| MangaDex | `implemented` | [MangaDex](https://mangadex.org/) |
| AniList | `implemented` | [AniList](https://anilist.co/) |
| AniDB | `needs-review` | [AniDB](https://anidb.net/) |
| Jikan | `retired` | [Jikan project](https://github.com/jikan-me/jikan-rest); hosted public API ended 1 October 2026. |
| Kitsu | `implemented` | [Kitsu](https://kitsu.app/) |
| Shikimori | `implemented` | [Shikimori](https://shikimori.one/) |
| Anime News Network Encyclopedia | `needs-review` | [ANN Encyclopedia](https://www.animenewsnetwork.com/encyclopedia/) |

### Film and television · 5 targets

| Target | Registry status | Destination |
|---|---|---|
| TMDB | `implemented` | [TMDB](https://www.themoviedb.org/) |
| TheTVDB | `licensed-access` | [TheTVDB](https://thetvdb.com/) |
| TVmaze | `license-review` | [TVmaze API](https://www.tvmaze.com/api) |
| Trakt | `credential-required` | [Trakt](https://trakt.tv/) |
| IMDb | `license-review` | [IMDb](https://www.imdb.com/) |

### Books, comics and webnovels · 14 targets

| Target | Registry status | Destination |
|---|---|---|
| NovelFire | `terms-review` | [NovelFire](https://novelfire.net/) |
| Novel Archive | `terms-review` | [Novel Archive](https://novelarchive.cc/) |
| Wuxia Click | `terms-review` | [Wuxia Click](https://wuxia.click/) |
| Noveli.to | `terms-review` | [Noveli.to](https://noveli.to/) |
| Goodreads | `needs-review` | [Goodreads](https://www.goodreads.com/) |
| StoryGraph | `needs-review` | [The StoryGraph](https://thestorygraph.com/) |
| Hardcover | `credential-required` | [Hardcover](https://hardcover.app/) |
| Comic Vine | `restricted-noncommercial` | [Comic Vine API](https://comicvine.gamespot.com/api/) |
| Publisher Websites | `manual-reference` | Primary-source class; identify the actual publisher and edition. |
| Google Books | `implemented` | [Google Books](https://books.google.com/) |
| Open Library | `implemented` | [Open Library](https://openlibrary.org/) |
| BookBrainz | `implemented` | [BookBrainz](https://bookbrainz.org/) |
| ISFDB | `needs-review` | [ISFDB](https://www.isfdb.org/) |
| WorldCat | `licensed-access` | [WorldCat](https://www.worldcat.org/) |

### Structured knowledge · 1 target

| Target | Registry status | Destination |
|---|---|---|
| Wikidata | `implemented` | [Wikidata](https://www.wikidata.org/) and [SPARQL Query Service](https://query.wikidata.org/). |

### Community and narrative context · 2 targets

| Target | Registry status | Destination |
|---|---|---|
| TV Tropes | `needs-review` | [TV Tropes](https://tvtropes.org/) |
| Reddit | `credential-required` | [Reddit](https://www.reddit.com/) |

### Music · 6 targets

| Target | Registry status | Destination |
|---|---|---|
| MusicBrainz | `implemented` | [MusicBrainz](https://musicbrainz.org/) |
| Last.fm | `credential-required` | [Last.fm API](https://www.last.fm/api) |
| setlist.fm | `credential-required` | [setlist.fm](https://www.setlist.fm/) |
| Spotify Web API | `credential-required` | [Spotify Web API](https://developer.spotify.com/documentation/web-api) |
| YouTube Data API | `credential-required` | [YouTube Data API](https://developers.google.com/youtube/v3) |
| SoundCloud | `credential-required` | [SoundCloud API](https://developers.soundcloud.com/docs/api/guide) |

**Registry total: 64 targets.** The source inventory deliberately contains manual-only, terms-review, licensed and retired entries. Do not flatten these states into a single "supported" label.

## Additional integrations and research routes outside the 64-target registry

The source registry is a defined coverage inventory, not every integration in the repository.

| Integration | Current role | Source |
|---|---|---|
| IGDB | Game catalogue, companies and game metadata | [helpers/integration/gaming/igdb.ts](../helpers/integration/gaming/igdb.ts) · [official API docs](https://api-docs.igdb.com/) |
| Steam | Steam profile/store/game integration | [helpers/integration/gaming/steam.ts](../helpers/integration/gaming/steam.ts) · [Steam Web API](https://partner.steamgames.com/doc/webapi_overview) |
| Crossref | ISBN/bibliographic matching | [helpers/integration/books/crossref.ts](../helpers/integration/books/crossref.ts) · [Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) |
| Royal Road | Fiction-specific RSS metadata | [helpers/integration/webnovels/royal-road.ts](../helpers/integration/webnovels/royal-road.ts) |
| ScribbleHub | Parser/search helper code only; not active in the webnovel provider list | [helpers/integration/webnovels/webnovel-discovery.ts](../helpers/integration/webnovels/webnovel-discovery.ts) |
| Atlas | Internal relationship/metadata presentation layer, not a replacement for provider source records | [helpers/media/atlas.ts](../helpers/media/atlas.ts), [helpers/media/atlas-renderer.ts](../helpers/media/atlas-renderer.ts) |

Other provider parsers may be present in [media-source-clients.ts](../helpers/integration/metadata/media-source-clients.ts). Their presence is not proof that credentials, user consent, commercial permission, full coverage or production access are configured.

## Metadata identifiers and standards

Do not use one provider's numeric ID as if it were globally meaningful. Keep IDs namespaced by provider and entity type.

### Books, serials and publishing

| Identifier / standard | What it identifies | Reference |
|---|---|---|
| ISBN-13 / ISBN-10 | A particular book edition or format, not a universal work ID. | [International ISBN Agency](https://www.isbn-international.org/), [ISBN Users' Manual](https://www.isbn-international.org/content/isbn-users-manual/29) |
| ISSN | A continuing resource such as a journal or serial. | [ISSN International Centre](https://www.issn.org/) |
| DOI | A persistent identifier for a registered digital object, often an article, chapter or book. | [DOI Foundation](https://www.doi.org/), [DOI Handbook](https://www.doi.org/the-identifier/resources/handbook/) |
| LCCN | Library of Congress Control Number, associated with a library catalogue record. | [Library of Congress](https://www.loc.gov/) |
| OLID | Open Library work/edition/author identifier; it is not an ISBN. | [Open Library](https://openlibrary.org/developers) |
| BBID | BookBrainz entity identifier. | [BookBrainz API](https://api.bookbrainz.org/1/docs/) |

### People, creators and organizations

| Identifier | Use | Reference |
|---|---|---|
| ORCID iD | Researcher identity. It is not a universal identifier for every author or artist. | [ORCID](https://orcid.org/), [API FAQ](https://info.orcid.org/documentation/integration-and-api-faq/) |
| ISNI | Public identity reference for people and organizations involved in creative activity. | [ISNI](https://isni.org/) |
| VIAF ID | Aggregated library authority identity. | [VIAF](https://viaf.org/) |
| ROR ID | Research organization identity. | [Research Organization Registry](https://ror.org/) |
| Wikidata QID | Identifier for a Wikidata item; a knowledge-graph record, not a primary provider ID. | [Wikidata](https://www.wikidata.org/) |

### Screen, games and music

| Identifier | Use | Reference |
|---|---|---|
| IMDb title/name IDs | IMDb-specific title and person records. | [IMDb developer datasets](https://developer.imdb.com/non-commercial-datasets/) |
| TMDB IDs | TMDB-specific movie, TV, season, episode and person records. | [TMDB docs](https://developer.themoviedb.org/docs/getting-started) |
| TheTVDB IDs | TheTVDB-specific series, season and episode records. | [TheTVDB API](https://www.thetvdb.com/api-information) |
| EIDR | Audiovisual work and version identification. | [EIDR](https://www.eidr.org/) |
| IGDB IDs | IGDB game, company and related records. | [IGDB docs](https://api-docs.igdb.com/) |
| Steam App IDs | Steam application/store identity. | [Steamworks Web API](https://partner.steamgames.com/doc/webapi) |
| MBID | MusicBrainz artist, release, recording, work, label and other entities. | [MusicBrainz Identifier](https://musicbrainz.org/doc/MusicBrainz_Identifier) |
| ISRC | A sound recording or music-video recording identifier. | [IFPI ISRC](https://isrc.ifpi.org/) |
| ISWC | A musical work/composition identifier, not a recording ID. | [ISWC](https://www.iswc.org/) |

### Locale and time

| Standard | Use | Reference |
|---|---|---|
| ISO 639 | Language identifiers; retain the exact code system and precision used by the provider. | [ISO 639](https://www.iso.org/iso-639-language-codes.html) |
| ISO 3166 | Country/territory identifiers for region-dependent releases and availability. | [ISO 3166](https://www.iso.org/iso-3166-country-codes.html) |
| ISO 8601 | Date/time representation; keep date-only values distinct from timestamps. | [ISO 8601 overview](https://www.iso.org/iso-8601-date-and-time-format.html) |
| IANA Time Zone Database | Historical and current time-zone rules. | [IANA tz database](https://www.iana.org/time-zones) |

## Data formats and technical standards

| Standard | Why it matters | Reference |
|---|---|---|
| GraphQL | Query language and schema model used by AniList. | [GraphQL documentation](https://graphql.org/learn/) |
| OpenAPI | Machine-readable HTTP API contract, useful for provider clients and schema drift checks. | [OpenAPI Specification](https://spec.openapis.org/oas/latest.html) |
| JSON:API | Resource/relationship conventions used by some media catalogues. | [JSON:API specification](https://jsonapi.org/format/) |
| RSS 2.0 | Syndication feed format used by supported feed integrations. | [RSS specification](https://www.rssboard.org/rss-specification) |
| Atom | Standard syndication format. | [RFC 4287](https://www.rfc-editor.org/rfc/rfc4287) |
| Schema.org | Shared structured-data vocabulary for books, movies, TV series, music recordings, video games, people and organizations. | [Schema.org](https://schema.org/), [CreativeWork](https://schema.org/CreativeWork) |
| JSON-LD | JSON serialization for linked data. | [W3C JSON-LD 1.1](https://www.w3.org/TR/json-ld11/) |
| RDF | Graph data model for linked resources. | [W3C RDF 1.1 Concepts](https://www.w3.org/TR/rdf11-concepts/) |
| SPARQL | Query language for RDF datasets such as Wikidata. | [W3C SPARQL 1.1](https://www.w3.org/TR/sparql11-query/) |
| MARC 21 | Library bibliographic and authority records. | [Library of Congress MARC](https://www.loc.gov/marc/) |
| BIBFRAME | Linked-data bibliographic description model. | [Library of Congress BIBFRAME](https://www.loc.gov/bibframe/) |
| Dublin Core | General-purpose descriptive metadata terms. | [DCMI Metadata Terms](https://www.dublincore.org/specifications/dublin-core/dcmi-terms/) |

## Provenance and source quality

Every externally sourced assertion should retain enough information to be rechecked.

Recommended provenance fields:

- Provider/source ID and provider record ID.
- Canonical provider URL and, where applicable, the original source URL.
- Entity type and the exact field(s) supported by the source.
- Retrieval time and source-updated time, stored separately.
- Source locale, release region and language where relevant.
- Source revision/version or ETag/Last-Modified value when available.
- Access method: official API, licensed API, feed, permitted page extraction, dataset or manual verification.
- Licence, attribution requirement and terms-review state.
- Confidence/review state and any unresolved conflict.
- For human-reviewed links: reviewer, review time and the evidence that was checked.

A provider's rating must retain its provider name, scale, vote count and timestamp. Do not convert unlike ratings into a single comparable score without an explicitly documented methodology. A user-submitted suggestion is not the same as a provider-declared relationship. A fan wiki is not automatically an official source. A source URL by itself does not prove that the linked statement supports every field on the record.

### Source priority and conflict handling

1. Keep the original assertion from each source.
2. Compare entity identity first; two same-title records may be different works, editions, people or releases.
3. Compare field meaning, territory, language, date precision and retrieval time.
4. Prefer the source designed to own that particular fact: publisher for edition data, broadcaster for broadcast dates, rights-holder for official continuity, platform for platform release details, and the relevant industry registry for its identifier.
5. Preserve contradictory claims when they cannot be resolved.
6. Do not silently overwrite an attributed fact because another provider returned a newer response.

## API access, scraping and legal-use research

This section is an engineering checklist, not legal advice. Provider terms and licence texts can change; consult the live provider documents before enabling a new source or redistributing its data.

### Access-policy references

- [RFC 9309 — Robots Exclusion Protocol](https://www.rfc-editor.org/rfc/rfc9309.html) defines robots.txt conventions. The RFC explicitly states that robots rules are **not a form of access authorization**.
- [MediaWiki API documentation](https://www.mediawiki.org/wiki/API:Main_page) is the general technical reference. Every wiki still has its own site policy, configuration and attribution needs.
- [Creative Commons licences](https://creativecommons.org/share-your-work/cclicenses/) explain the standard CC licence families. Check the actual version, attribution, share-alike and commercial-use terms on the source record.
- [U.S. Copyright Office — What is Copyright?](https://www.copyright.gov/what-is-copyright/) is a basic official explanation of protected expression and ownership.
- [WIPO copyright treaty guide](https://www.wipo.int/publications/en/details.jsp?id=4844) provides international treaty background.
- Project-specific upload and community policy is in [DMCA & Copyright Policy](legal/DMCA.md), [Community Guidelines](legal/COMMUNITY_GUIDELINES.md) and [Terms of Service](legal/TERMS_OF_SERVICE.md).

### Provider-specific restrictions already worth remembering

| Provider / source | Important access or reuse point |
|---|---|
| TMDB | Non-commercial API use requires attribution; commercial use requires a commercial licence. Follow the [official FAQ](https://developer.themoviedb.org/docs/faq). |
| MusicBrainz | One request per second, meaningful User-Agent, and non-commercial web-service terms. Core and supplementary database components have different licences. See [API policy](https://musicbrainz.org/doc/MusicBrainz_API), [rate limits](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) and [data licence](https://musicbrainz.org/doc/About/Data_License). |
| setlist.fm | API key required; its API terms say free access is for non-commercial projects. Commercial projects must contact the provider. See [API terms/documentation](https://api.setlist.fm/docs/1.0/index.html). |
| Spotify | Development Mode rules changed during 2026. Verify account, user caps, endpoints and app-mode eligibility using the [migration guide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide). |
| TheTVDB | API/data licensing and direct-link attribution apply unless the provider approves an alternative. See [API and data licensing](https://www.thetvdb.com/api-information). |
| TVmaze | Public API data is CC BY-SA. Attribution and ShareAlike obligations must be considered before redistribution. See [TVmaze API](https://www.tvmaze.com/api). |
| Open Library | Public web API is low-volume; its developer centre provides separate API and monthly data-dump guidance. See [Developer Centre](https://openlibrary.org/developers). |
| Letterboxd | API endpoints have OAuth scopes and first-party-only restrictions on some operations. Do not use private member data without the required member authorization. See [API docs](https://api-docs.letterboxd.com/). |
| IGDB | Commercial use requires its partner process and attribution. Follow [IGDB's official FAQ/docs](https://api-docs.igdb.com/). |
| Comic Vine | The repository registry marks the API as non-commercial-only unless written permission is obtained. |
| RAWG | A research candidate only; the API has plan-specific terms and data redistribution restrictions. Review [its API terms](https://rawg.io/tos_api) instead of assuming it is an open dataset. |

### Before an adapter is enabled

- Confirm the provider's canonical domain and official API/documentation.
- Record the date the access terms were reviewed and who reviewed them.
- Verify API key type, OAuth flow, scopes, token lifetime, allowed app type and account eligibility.
- Confirm non-commercial/commercial usage, attribution, image terms, cache duration and redistribution rights separately.
- Read rate-limit, quota, pagination, retry and deprecation guidance.
- Use stable provider identifiers and canonical links.
- Use descriptive User-Agent/contact details where required.
- Set hard timeouts, response-size limits, per-host concurrency, bounded retries and cache lifetimes.
- Handle 401, 403, 404, 410 and 429 intentionally. Do not repeatedly retry denial or rate-limit responses.
- Keep secrets out of logs, query strings where possible, issue attachments, browser bundles and public diagnostics.
- Validate user-supplied URLs against the project's SSRF protections before server-side requests.
- Revalidate redirects and DNS results; block private/local addresses and unsafe schemes.
- Do not bypass login, paywalls, user/age/entitlement gates, explicit denials, bans or rate limits.
- A Cloudflare challenge exception in the existing isolated worker is narrow and does not change those rules.
- Collect only the factual metadata needed for discovery and attribution. Do not mirror full articles, books, chapters, comics, scripts, episodes, lyrics, artwork or recordings.
- Keep provider failure non-fatal where other sources can still answer the request.

### Web extraction implementation references

- [Shared scraper](../helpers/integration/web-scraper.ts)
- [Source-specific client/route map](../helpers/integration/metadata/media-source-clients.ts)
- [Botasaurus bridge](../helpers/integration/botasaurus-bridge.ts)
- [Isolated Botasaurus worker](../workers/botasaurus.py)
- [Local Firecrawl bridge](../helpers/integration/firecrawl-bridge.ts)
- [Local Firecrawl Rust worker](../workers/firecrawl.rs)
- [Media source policy and pipeline](MEDIA_SOURCES.md)

The local Firecrawl worker is a local integration boundary, not permission to use Firecrawl Cloud or a substitute for source-specific access review. The general scraper's protections and current worker policy are described in [MEDIA_SOURCES.md](MEDIA_SOURCES.md).

## Research workflow for a new media source

1. **Name the entity and problem.** Is the target a work, edition, issue, episode, person, organization, event, recording or relationship?
2. **Find the primary source.** Locate the official catalogue/API, data owner, publisher, rightsholder or registry.
3. **Find an independent corroborating source.** Use a specialist database, library catalogue or documented secondary source where this adds real value.
4. **Read access and licence terms.** Do this before creating or enabling an adapter.
5. **Check identifiers and entity semantics.** Determine whether the provider ID points to a work, edition, release, track, season or another entity.
6. **Inspect coverage and missingness.** Verify language, region, historical range, update frequency, pagination and field completeness.
7. **Choose the smallest route.** Prefer an existing provider helper or source-specific client; avoid adding a new dependency or a universal media abstraction without a demonstrated need.
8. **Record the route and limitations.** Update the source registry and integration-mode map only when the status is evidenced.
9. **Test real response shapes.** Include malformed, empty, ambiguous, missing-field, rate-limited and timeout cases.
10. **Preserve provenance.** Keep source IDs, canonical URLs, date precision and provider-specific rating scales.
11. **Review multi-guild boundaries.** Provider metadata may be shared where intended; user data, guild settings, private archive records and community decisions must remain correctly scoped.
12. **Update documentation.** Keep the source registry, source atlas, discovery docs, API guide, legal attribution and tests aligned with the actual implementation.

## Research backlog and unresolved questions

These are research prompts, not approved implementation work:

- Re-check the canonical domains, operator and access method for ChronoCanon and Chronologeek; the registry intentionally has no guessed URLs.
- Review whether ANN Encyclopedia, AniDB, Anime-Planet and MangaUpdates provide an appropriate current route and permitted usage.
- Verify current API access and attribution for TheTVDB, Trakt, Hardcover, Comic Vine, Reddit and any proposed account-linked integrations.
- Evaluate Letterboxd's third-party API access and scopes for a future profile-linking feature; no Letterboxd feature is claimed to exist today.
- Determine whether additional national libraries or publisher metadata feeds would materially improve Japanese light-novel and translated-edition coverage.
- Review the best permitted source for comic issue/variant data and specialist bibliographies.
- Keep official franchise guides separate from fan-maintained chronology and editorial reading orders.
- Re-check music API eligibility, provider quotas and commercial terms before expanding the current tracker.
- Keep global metadata, guild-curated links and member-private information in distinct ownership scopes.
- Reconcile legacy PostgreSQL/S3 storage wording in older media documentation with current libSQL/RocksDB architecture in a separate documentation-maintenance task.

## Glossary

| Term | Meaning |
|---|---|
| Adapter | Code that translates a provider's route and response into a repository-owned representation. |
| Canonical URL | Stable provider/source link for the exact entity or evidence page. |
| Continuity | A distinct canon/reboot/universe context for works and events. |
| Edition | A specific publishing manifestation of a work, such as a translation, format or printing. |
| Entity ID | Identifier scoped to one provider and entity type. |
| MBID | MusicBrainz Identifier. |
| Provenance | Evidence describing where a field came from, when it was retrieved and under what access conditions. |
| Release group | MusicBrainz grouping for related releases of an album/single/EP concept. |
| Registry status | Repository readiness/restriction value for a source target. |
| Route | The mechanism used to read a source: API, licensed API, feed, scrape, MediaWiki or manual reference. |
| Work | Abstract creative work, distinct from a particular edition or release. |

---

**Maintenance rule:** update this index only when a source, standard, provider contract or repository integration has been checked. Keep every claim proportional to the evidence, and keep the repository source registry and this research directory in agreement.
