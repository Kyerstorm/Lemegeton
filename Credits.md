# Credits

Lemegeton is an independent project maintained by Kyerstorm. This page acknowledges the software dependencies, external platforms and source websites referenced by the project, and the creative and technical references that inform its design.

These credits do not imply contribution, endorsement, sponsorship or affiliation.

**Contents:** [Dependencies](#software-dependencies) · [External sources](#external-platforms-and-sources) · [Inspiration](#design-and-documentation-inspirations) · [Rights](#attribution-and-rights)

---

## Software dependencies

The inventories below reflect direct declarations in the manifests on this branch. Version values are declared versions or ranges, not a resolved transitive dependency report. Each package retains its own licence and required notices.

### Bot runtime

**Manifest:** [package.json](package.json)

**Runtime dependencies**

| Package | Declared version |
|---|---:|
| [discord.js](https://www.npmjs.com/package/discord.js) | 14.27.0 |
| [sharp](https://www.npmjs.com/package/sharp) | 0.35.5 |
| [@extractus/article-extractor](https://www.npmjs.com/package/@extractus/article-extractor) | ^9.0.1 |
| [cheerio](https://www.npmjs.com/package/cheerio) | ^1.2.0 |
| [fast-xml-parser](https://www.npmjs.com/package/fast-xml-parser) | ^5.12.1 |
| [axios](https://www.npmjs.com/package/axios) | ^1.21.1 |
| [jsdom](https://www.npmjs.com/package/jsdom) | ^26.1.0 |
| [node-html-parser](https://www.npmjs.com/package/node-html-parser) | ^9.0.7 |
| [p-limit](https://www.npmjs.com/package/p-limit) | ^7.3.3 |
| [p-retry](https://www.npmjs.com/package/p-retry) | ^9.0.0 |
| [playwright](https://www.npmjs.com/package/playwright) | ^1.65.1 |
| [tough-cookie](https://www.npmjs.com/package/tough-cookie) | ^6.1.0 |
| [undici](https://www.npmjs.com/package/undici) | ^7.30.2 |
| [node-addon-api](https://www.npmjs.com/package/node-addon-api) | ^8.9.2 |

**Development dependencies**

| Package | Declared version |
|---|---:|
| [@types/node](https://www.npmjs.com/package/@types/node) | 22.16.0 |
| [typescript](https://www.npmjs.com/package/typescript) | 7.0.2 |
| [@types/jsdom](https://www.npmjs.com/package/@types/jsdom) | ^21.1.7 |
| [node-gyp](https://www.npmjs.com/package/node-gyp) | ^12.1.0 |

### Dashboard frontend

**Manifest:** [web/frontend/package.json](web/frontend/package.json)

**Runtime dependencies**

| Package | Declared version |
|---|---:|
| [react](https://www.npmjs.com/package/react) | 19.3.1 |
| [react-dom](https://www.npmjs.com/package/react-dom) | 19.3.1 |
| [next](https://www.npmjs.com/package/next) | 16.4.5 |
| [@react-three/fiber](https://www.npmjs.com/package/@react-three/fiber) | 9.8.2 |
| [three](https://www.npmjs.com/package/three) | 0.187.0 |
| [thinking-orbs](https://www.npmjs.com/package/thinking-orbs) | 0.3.2 |
| [motion](https://www.npmjs.com/package/motion) | ^12.23.24 |
| [js-cookie](https://www.npmjs.com/package/js-cookie) | ^3.0.8 |

**Development and test dependencies**

| Package | Declared version |
|---|---:|
| [@types/react](https://www.npmjs.com/package/@types/react) | 19.3.0 |
| [@types/react-dom](https://www.npmjs.com/package/@types/react-dom) | 19.3.0 |
| [@types/node](https://www.npmjs.com/package/@types/node) | 22.16.0 |
| [@types/three](https://www.npmjs.com/package/@types/three) | 0.187.0 |
| [@types/js-cookie](https://www.npmjs.com/package/@types/js-cookie) | ^3.0.6 |
| [typescript](https://www.npmjs.com/package/typescript) | 7.0.2 |
| [@playwright/test](https://www.npmjs.com/package/@playwright/test) | 1.65.1 |
| [@testing-library/react](https://www.npmjs.com/package/@testing-library/react) | 16.3.3 |
| [jsdom](https://www.npmjs.com/package/jsdom) | 26.1.0 |
| [vitest](https://www.npmjs.com/package/vitest) | 5.1.2 |
| [bla-agents](https://www.npmjs.com/package/bla-agents) | 3.10.8 |

### Dashboard backend

**Manifest:** [web/backend/Cargo.toml](web/backend/Cargo.toml)

| Crate | Declared version |
|---|---:|
| [axum](https://crates.io/crates/axum) | 0.8 |
| [base64](https://crates.io/crates/base64) | 0.22 |
| [cookie](https://crates.io/crates/cookie) | 0.18.3 |
| [dotenvy](https://crates.io/crates/dotenvy) | 0.15 |
| [reqwest](https://crates.io/crates/reqwest) | 0.12 |
| [libsql](https://crates.io/crates/libsql) | 0.10 |
| [serde](https://crates.io/crates/serde) | 1 |
| [serde_json](https://crates.io/crates/serde_json) | 1 |
| [sha2](https://crates.io/crates/sha2) | 0.10 |
| [subtle](https://crates.io/crates/subtle) | 2.6 |
| [tokio](https://crates.io/crates/tokio) | 1.54.1 |
| [tracing](https://crates.io/crates/tracing) | 0.1 |
| [tracing-subscriber](https://crates.io/crates/tracing-subscriber) | 0.3 |
| [urlencoding](https://crates.io/crates/urlencoding) | 2.1 |
| [zeroize](https://crates.io/crates/zeroize) | 1 |
| [uuid](https://crates.io/crates/uuid) | 1 |

The backend also uses the project-maintained local crates [lemegeton-storage](src/utility/database/libsql/rust/storage) and [lemegeton-cache-node](src/utility/database/Redis).

### Other Rust workspace crates

The following dependencies are declared by the supporting workspace manifests.

| Workspace crate | Dependency | Declared version |
|---|---|---:|
| Redis/cache | [moka](https://crates.io/crates/moka) | 0.12 |
| Redis/cache | [redis](https://crates.io/crates/redis) | 0.32 |
| Redis/cache | [rustls](https://crates.io/crates/rustls) | 0.23 |
| Redis/cache | [redb](https://crates.io/crates/redb) *(optional)* | 3 |
| Redis/cache | [serde](https://crates.io/crates/serde) | 1 |
| Redis/cache | [serde_json](https://crates.io/crates/serde_json) | 1 |
| Redis/cache | [tokio](https://crates.io/crates/tokio) | 1 |
| Redis/cache | [napi](https://crates.io/crates/napi) *(optional)* | 3 |
| Redis/cache | [napi-derive](https://crates.io/crates/napi-derive) *(optional)* | 3 |
| Redis/cache | [uuid](https://crates.io/crates/uuid) *(development)* | 1 |
| Encrypted libSQL storage | [libsql](https://crates.io/crates/libsql) | 0.10 |
| Encrypted libSQL storage | [serde](https://crates.io/crates/serde) | 1 |
| Encrypted libSQL storage | [serde_json](https://crates.io/crates/serde_json) | 1 |
| Encrypted libSQL storage | [base64](https://crates.io/crates/base64) | 0.22 |
| Encrypted libSQL storage | [chacha20poly1305](https://crates.io/crates/chacha20poly1305) | 0.10 |
| Encrypted libSQL storage | [aws-lc-rs](https://crates.io/crates/aws-lc-rs) | =1.19.0 |
| Encrypted libSQL storage | [zeroize](https://crates.io/crates/zeroize) | 1 |
| Encrypted libSQL storage | [tokio](https://crates.io/crates/tokio) | 1 |
| Encrypted libSQL storage | [uuid](https://crates.io/crates/uuid) *(development)* | 1 |
| libSQL Node addon | [libsql](https://crates.io/crates/libsql) | 0.10 |
| libSQL Node addon | [napi](https://crates.io/crates/napi) | 3 |
| libSQL Node addon | [napi-derive](https://crates.io/crates/napi-derive) | 3 |
| libSQL Node addon | [serde_json](https://crates.io/crates/serde_json) | 1 |
| libSQL Node addon | [base64](https://crates.io/crates/base64) | 0.22 |
| libSQL Node addon | [zeroize](https://crates.io/crates/zeroize) | 1 |
| libSQL Node addon | [tokio](https://crates.io/crates/tokio) | 1 |
| libSQL Node addon | [uuid](https://crates.io/crates/uuid) | 1 |
| Firecrawl worker | [firecrawl-local](https://crates.io/crates/firecrawl-local) | =0.1.1 |
| Firecrawl worker | [mimalloc](https://crates.io/crates/mimalloc) | 0.1.52 |
| Firecrawl worker | [tokio](https://crates.io/crates/tokio) | 1.54.1 |

### Python worker

**Manifest:** [workers/requirements.txt](workers/requirements.txt)

| Package | Declared version |
|---|---:|
| [Botasaurus](https://pypi.org/project/botasaurus/) | ==4.0.97 |
| [openpyxl](https://pypi.org/project/openpyxl/) | >=3.1,<4 |
| [Playwright](https://pypi.org/project/playwright/) | >=1.50,<2 |

---

## External platforms and sources

A listing here identifies a platform or source referenced by integrations, provider clients, worker configuration or the source registry. It does not mean every integration is enabled, credentials are configured, or unrestricted automated access is permitted. The [media source registry](helpers/media/media-source-registry.ts) records individual source status and access methods.

### Platform and infrastructure

- [Discord Developer Platform](https://discord.com/developers/docs) — bot platform, interactions, API and dashboard OAuth sign-in.
- [GitHub](https://github.com/) — source hosting, issue tracking and project automation.
- [Cap](https://trycap.dev/) — dashboard sign-in challenge and server-side verification.
- [Botasaurus](https://github.com/omkarcloud/botasaurus) — isolated browser automation worker.
- [Firecrawl](https://github.com/firecrawl/firecrawl) — optional locally embedded scraping engine. [firecrawl-local 0.1.1](https://crates.io/crates/firecrawl-local/0.1.1) is AGPL-3.0 and carries separate distribution obligations.

### Media metadata, discovery and music

**Anime and manga**

[AniList](https://anilist.co/) · [Kitsu](https://kitsu.app/) · [MangaDex](https://mangadex.org/) · [Shikimori](https://shikimori.one/) · [MyAnimeList](https://myanimelist.net/) · [AniDB](https://anidb.net/) · [Anime News Network Encyclopedia](https://www.animenewsnetwork.com/encyclopedia/) · [Jikan](https://github.com/jikan-me/jikan-rest) *(retired hosted API; see the source registry)*.

**Games**

[Steam](https://store.steampowered.com/) · [Steamworks Web API](https://steamcommunity.com/dev) · [IGDB](https://www.igdb.com/) · [IGDB API](https://api-docs.igdb.com/).

**Film and television**

[TMDB](https://www.themoviedb.org/) · [TheTVDB](https://thetvdb.com/) · [TVmaze](https://www.tvmaze.com/api) · [Trakt](https://trakt.tv/) · [IMDb](https://www.imdb.com/).

**Books, comics and webnovels**

[Google Books](https://books.google.com/) · [Open Library](https://openlibrary.org/) · [BookBrainz](https://bookbrainz.org/) · [Crossref](https://www.crossref.org/) · [WorldCat](https://www.worldcat.org/) · [ISFDB](https://www.isfdb.org/) · [Goodreads](https://www.goodreads.com/) · [The StoryGraph](https://thestorygraph.com/) · [Hardcover](https://hardcover.app/) · [Comic Vine](https://comicvine.gamespot.com/api/) · [Royal Road](https://www.royalroad.com/) · [Novel Updates](https://www.novelupdates.com/) · [NovelFire](https://novelfire.net/) · [Novel Archive](https://novelarchive.cc/) · [Wuxia Click](https://wuxia.click/) · [Noveli.to](https://noveli.to/).

**Knowledge, franchises and community**

[Wikidata](https://www.wikidata.org/) · [TV Tropes](https://tvtropes.org/) · [Reddit](https://www.reddit.com/) · [Wookieepedia](https://starwars.fandom.com/) · [Memory Alpha](https://memory-alpha.fandom.com/) · [Tardis Wiki](https://tardis.fandom.com/) · [Marvel Database](https://marvel.fandom.com/) · [DC Database](https://dc.fandom.com/) · [Tolkien Gateway](https://tolkiengateway.net/) · [Harry Potter Wiki](https://harrypotter.fandom.com/) · [A Song of Ice and Fire Wiki](https://awoiaf.westeros.org/) · [The Witcher Wiki](https://witcher.fandom.com/) · [Narutopedia](https://naruto.fandom.com/) · [Dragon Ball Wiki](https://dragonball.fandom.com/) · [One Piece Wiki](https://onepiece.fandom.com/) · [JoJo's Bizarre Encyclopedia](https://jojowiki.com/) · [Pokémon Wiki](https://pokemon.fandom.com/) · [Transformers Wiki](https://tfwiki.net/).

**Music**

[MusicBrainz](https://musicbrainz.org/) · [Last.fm API](https://www.last.fm/api) · [setlist.fm](https://www.setlist.fm/) · [Spotify Web API](https://developer.spotify.com/documentation/web-api) · [YouTube Data API](https://developers.google.com/youtube/v3) · [SoundCloud API](https://developers.soundcloud.com/docs/api/guide).

The source registry also tracks manually referenced chronology and reading-order sources, publisher websites, licensed or credential-gated providers, conditional MediaWiki endpoints, and sources requiring terms review. These are not blanket permission to scrape or redistribute material. See [Media Sources & Scraping](docs/MEDIA_SOURCES.md) for the full source inventory and integration boundaries.

---

## Design and documentation inspirations

These references informed the project's visual language, interaction patterns, motion, graphics or documentation approach. They are not implementation dependencies.

| Reference | Area | Inspiration |
|---|---|---|
| [Nothing OS](https://nothing.tech/nothing-os) | Visual identity | Monochrome language, typography, iconography and purposeful motion. |
| [COSS UI](https://coss.com/ui) | Interface systems | Accessible, composable components and design-system structure. |
| [pqoqubbw/icons](https://github.com/pqoqubbw/icons) | Iconography | Crafted animated icons and interaction feedback. |
| [Dqnamo Kitchen](https://www.dqnamo.com/kitchen) | Interaction | Tactile controls and focused component experiments. |
| [bencho.dev](https://bencho.dev) | React components | Interactive components and micro-interactions. |
| [ReactVibe](https://reactvibe.com/docs) | React components | Motion-oriented components and UI patterns. |
| [Synsation UI](https://www.youtube.com/@synsation) | Product design | UX/UI and product-design commentary. |
| [ShaderGradient](https://shadergradient.co/) · [source](https://github.com/ruucm/shadergradient) | Real-time graphics | Gradient and shader treatments. |
| [Vercel Labs](https://vercel.com/labs) · [vgpu](https://github.com/vercel-labs/vgpu) | Graphics research | WebGPU, shader and 3D experiments. |
| [Animmaster](https://www.animmasterlib.dev/) · [documentation](https://github.com/Animmaster/docs) | Motion | Animation patterns and frontend motion workflows. |
| [diagram-design](https://github.com/cathrynlavery/diagram-design) | Documentation | Editorial diagrams, hierarchy, geometry, typography and SVG craft. |
| [shadcn Design](https://shadcn.io/design) · [DesignMD](https://designmd.app) · [oh-my-design](https://oh-my-design.kr) · [DesignMD Pro](https://designmdpro.app) · [Web Design Hot](https://webdesignhot.com/design.md) · [designmd.co](https://designmd.co) · [OpenDesignMD](https://opendesignmd.com) · [Inspo MCP](https://inspomcp.dev) · [FreeDesignMD](https://freedesignmd.com) | Design research | Design-system catalogues, examples and implementation references; see [docs/DESIGN.md](docs/DESIGN.md). |
| [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/) | Accessibility | Accessibility requirements and success criteria. |
| [Nielsen Norman Group](https://www.nngroup.com/articles/ten-usability-heuristics/) | Usability | Usability heuristics and evaluation principles. |

---

## Attribution and rights

For deeper context and the applicable legal records, see:

- [Design attribution notes](docs/ATTRIBUTION.md)
- [Media source inventory](docs/MEDIA_SOURCES.md)
- [Open-source licence register](docs/legal/OPEN_SOURCE_LICENSES.md)
- [Third-party service disclosure](docs/legal/THIRD_PARTY_DISCLOSURE.md)
- [Project NOTICE](NOTICE)
- [Apache License 2.0](LICENSE)

Third-party names, trademarks, source data, code, documentation, assets and logos remain the property of their respective owners. Provider data and other third-party material remain subject to their own terms, licences, attribution and access restrictions. These credits do not grant permission to reuse such material or imply endorsement.

The Apache-2.0 licence applies to original Lemegeton source code within its scope; it does not relicense third-party work or user submissions.
