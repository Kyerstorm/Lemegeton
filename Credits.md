# Credits

Lemegeton is an independent project maintained by Kyerstorm. This file records direct software dependencies, external platforms and metadata sources referenced by the code, and creative and technical references that informed the project.

These acknowledgements are attribution only. They do not imply that an external project, provider, creator or organisation contributed to, sponsors, endorses or is affiliated with Lemegeton.

## Software dependencies

The lists below reflect direct declarations in the manifests on this branch. Version ranges are manifest requirements, not exact resolved versions. Dependencies repeated across packages are listed in each package context because those projects are built independently. Transitive dependencies retain their own licences and notices.

### Bot runtime — package.json

**Runtime:** [discord.js](https://www.npmjs.com/package/discord.js) 14.27.0 · [sharp](https://www.npmjs.com/package/sharp) 0.35.5 · [@extractus/article-extractor](https://www.npmjs.com/package/@extractus/article-extractor) ^9.0.1 · [cheerio](https://www.npmjs.com/package/cheerio) ^1.2.0 · [fast-xml-parser](https://www.npmjs.com/package/fast-xml-parser) ^5.12.1 · [axios](https://www.npmjs.com/package/axios) ^1.21.1 · [jsdom](https://www.npmjs.com/package/jsdom) ^26.1.0 · [node-html-parser](https://www.npmjs.com/package/node-html-parser) ^9.0.7 · [p-limit](https://www.npmjs.com/package/p-limit) ^7.3.3 · [p-retry](https://www.npmjs.com/package/p-retry) ^9.0.0 · [playwright](https://www.npmjs.com/package/playwright) ^1.65.1 · [tough-cookie](https://www.npmjs.com/package/tough-cookie) ^6.1.0 · [undici](https://www.npmjs.com/package/undici) ^7.30.2 · [node-addon-api](https://www.npmjs.com/package/node-addon-api) ^8.9.2.

**Development:** [@types/node](https://www.npmjs.com/package/@types/node) 22.16.0 · [typescript](https://www.npmjs.com/package/typescript) 7.0.2 · [@types/jsdom](https://www.npmjs.com/package/@types/jsdom) ^21.1.7 · [node-gyp](https://www.npmjs.com/package/node-gyp) ^12.1.0.

### Dashboard frontend — web/frontend/package.json

**Runtime:** [react](https://www.npmjs.com/package/react) 19.3.1 · [react-dom](https://www.npmjs.com/package/react-dom) 19.3.1 · [next](https://www.npmjs.com/package/next) 16.4.5 · [@react-three/fiber](https://www.npmjs.com/package/@react-three/fiber) 9.8.2 · [three](https://www.npmjs.com/package/three) 0.187.0 · [thinking-orbs](https://www.npmjs.com/package/thinking-orbs) 0.3.2 · [motion](https://www.npmjs.com/package/motion) ^12.23.24 · [js-cookie](https://www.npmjs.com/package/js-cookie) ^3.0.8.

**Development and test:** [@types/react](https://www.npmjs.com/package/@types/react) 19.3.0 · [@types/react-dom](https://www.npmjs.com/package/@types/react-dom) 19.3.0 · [@types/node](https://www.npmjs.com/package/@types/node) 22.16.0 · [@types/three](https://www.npmjs.com/package/@types/three) 0.187.0 · [@types/js-cookie](https://www.npmjs.com/package/@types/js-cookie) ^3.0.6 · [typescript](https://www.npmjs.com/package/typescript) 7.0.2 · [@playwright/test](https://www.npmjs.com/package/@playwright/test) 1.65.1 · [@testing-library/react](https://www.npmjs.com/package/@testing-library/react) 16.3.3 · [jsdom](https://www.npmjs.com/package/jsdom) 26.1.0 · [vitest](https://www.npmjs.com/package/vitest) 5.1.2 · [bla-agents](https://www.npmjs.com/package/bla-agents) 3.10.8.

### Dashboard backend — web/backend/Cargo.toml

[axum](https://crates.io/crates/axum) 0.8 · [base64](https://crates.io/crates/base64) 0.22 · [cookie](https://crates.io/crates/cookie) 0.18.3 · [dotenvy](https://crates.io/crates/dotenvy) 0.15 · [reqwest](https://crates.io/crates/reqwest) 0.12 · [libsql](https://crates.io/crates/libsql) 0.10 · [serde](https://crates.io/crates/serde) 1 · [serde_json](https://crates.io/crates/serde_json) 1 · [sha2](https://crates.io/crates/sha2) 0.10 · [subtle](https://crates.io/crates/subtle) 2.6 · [tokio](https://crates.io/crates/tokio) 1.54.1 · [tracing](https://crates.io/crates/tracing) 0.1 · [tracing-subscriber](https://crates.io/crates/tracing-subscriber) 0.3 · [urlencoding](https://crates.io/crates/urlencoding) 2.1 · [zeroize](https://crates.io/crates/zeroize) 1 · [uuid](https://crates.io/crates/uuid) 1.

The backend also consumes project-maintained local crates [lemegeton-storage](src/utility/database/libsql/rust/storage) and [lemegeton-cache-node](src/utility/database/Redis).

### Other Rust workspace crates

- **Redis/cache — src/utility/database/Redis/Cargo.toml:** [moka](https://crates.io/crates/moka) 0.12 · [redis](https://crates.io/crates/redis) 0.32 · [rustls](https://crates.io/crates/rustls) 0.23 · [redb](https://crates.io/crates/redb) 3 (optional) · [serde](https://crates.io/crates/serde) 1 · [serde_json](https://crates.io/crates/serde_json) 1 · [tokio](https://crates.io/crates/tokio) 1 · [napi](https://crates.io/crates/napi) 3 and [napi-derive](https://crates.io/crates/napi-derive) 3 (optional) · [uuid](https://crates.io/crates/uuid) 1 (development).
- **Encrypted libSQL storage — src/utility/database/libsql/rust/storage/Cargo.toml:** [libsql](https://crates.io/crates/libsql) 0.10 · [serde](https://crates.io/crates/serde) 1 · [serde_json](https://crates.io/crates/serde_json) 1 · [base64](https://crates.io/crates/base64) 0.22 · [chacha20poly1305](https://crates.io/crates/chacha20poly1305) 0.10 · [aws-lc-rs](https://crates.io/crates/aws-lc-rs) =1.19.0 · [zeroize](https://crates.io/crates/zeroize) 1 · [tokio](https://crates.io/crates/tokio) 1 · [uuid](https://crates.io/crates/uuid) 1 (development).
- **libSQL Node addon — src/utility/database/libsql/rust/node-addon/Cargo.toml:** local lemegeton-storage · [libsql](https://crates.io/crates/libsql) 0.10 · [napi](https://crates.io/crates/napi) 3 · [napi-derive](https://crates.io/crates/napi-derive) 3 · [serde_json](https://crates.io/crates/serde_json) 1 · [base64](https://crates.io/crates/base64) 0.22 · [zeroize](https://crates.io/crates/zeroize) 1 · [tokio](https://crates.io/crates/tokio) 1 · [uuid](https://crates.io/crates/uuid) 1.
- **Firecrawl worker — workers/Cargo.toml:** [firecrawl-local](https://crates.io/crates/firecrawl-local) =0.1.1 · [mimalloc](https://crates.io/crates/mimalloc) 0.1.52 · [tokio](https://crates.io/crates/tokio) 1.54.1.

### Python worker — workers/requirements.txt

[Botasaurus](https://pypi.org/project/botasaurus/) ==4.0.97 · [openpyxl](https://pypi.org/project/openpyxl/) >=3.1,<4 · [Playwright](https://pypi.org/project/playwright/) >=1.50,<2.

## Platforms, APIs and source websites

These platforms and websites are referenced by implemented integrations, provider clients, worker configuration or the source registry. A source appearing here does **not** mean every feature is enabled, credentials are configured, or unrestricted automated access is permitted. The per-source status and access method in the [media source registry](helpers/media/media-source-registry.ts) are authoritative.

### Platform and infrastructure

- [Discord Developer Platform](https://discord.com/developers/docs) — bot platform, interactions, Discord API and dashboard OAuth sign-in.
- [GitHub](https://github.com/) — source hosting, issue tracking and project automation.
- [Cap](https://trycap.dev/) — dashboard sign-in challenge and server-side verification.
- [Botasaurus](https://github.com/omkarcloud/botasaurus) — isolated browser automation worker.
- [Firecrawl](https://github.com/firecrawl/firecrawl) — optional locally embedded scraping engine; [firecrawl-local 0.1.1](https://crates.io/crates/firecrawl-local/0.1.1) is AGPL-3.0 and has separate distribution obligations.

### Media metadata, discovery and music

- **Anime and manga:** [AniList](https://anilist.co/) · [Kitsu](https://kitsu.app/) · [MangaDex](https://mangadex.org/) · [Shikimori](https://shikimori.one/) · [MyAnimeList](https://myanimelist.net/) · [AniDB](https://anidb.net/) · [Anime News Network Encyclopedia](https://www.animenewsnetwork.com/encyclopedia/) · [Jikan](https://github.com/jikan-me/jikan-rest) (retired hosted API; its retirement is recorded in the source registry).
- **Games:** [Steam](https://store.steampowered.com/) and [Steamworks Web API](https://steamcommunity.com/dev) · [IGDB](https://www.igdb.com/) and [IGDB API](https://api-docs.igdb.com/).
- **Film and television:** [TMDB](https://www.themoviedb.org/) · [TheTVDB](https://thetvdb.com/) · [TVmaze](https://www.tvmaze.com/api) · [Trakt](https://trakt.tv/) · [IMDb](https://www.imdb.com/).
- **Books, comics and webnovels:** [Google Books](https://books.google.com/) · [Open Library](https://openlibrary.org/) · [BookBrainz](https://bookbrainz.org/) · [Crossref](https://www.crossref.org/) · [WorldCat](https://www.worldcat.org/) · [ISFDB](https://www.isfdb.org/) · [Goodreads](https://www.goodreads.com/) · [The StoryGraph](https://thestorygraph.com/) · [Hardcover](https://hardcover.app/) · [Comic Vine](https://comicvine.gamespot.com/api/) · [Royal Road](https://www.royalroad.com/) · [Novel Updates](https://www.novelupdates.com/) · [NovelFire](https://novelfire.net/) · [Novel Archive](https://novelarchive.cc/) · [Wuxia Click](https://wuxia.click/) · [Noveli.to](https://noveli.to/).
- **Knowledge, franchises and community references:** [Wikidata](https://www.wikidata.org/) · [TV Tropes](https://tvtropes.org/) · [Reddit](https://www.reddit.com/) · [Wookieepedia](https://starwars.fandom.com/) · [Memory Alpha](https://memory-alpha.fandom.com/) · [Tardis Wiki](https://tardis.fandom.com/) · [Marvel Database](https://marvel.fandom.com/) · [DC Database](https://dc.fandom.com/) · [Tolkien Gateway](https://tolkiengateway.net/) · [Harry Potter Wiki](https://harrypotter.fandom.com/) · [A Song of Ice and Fire Wiki](https://awoiaf.westeros.org/) · [The Witcher Wiki](https://witcher.fandom.com/) · [Narutopedia](https://naruto.fandom.com/) · [Dragon Ball Wiki](https://dragonball.fandom.com/) · [One Piece Wiki](https://onepiece.fandom.com/) · [JoJo's Bizarre Encyclopedia](https://jojowiki.com/) · [Pokémon Wiki](https://pokemon.fandom.com/) · [Transformers Wiki](https://tfwiki.net/).
- **Music:** [MusicBrainz](https://musicbrainz.org/) · [Last.fm API](https://www.last.fm/api) · [setlist.fm](https://www.setlist.fm/) · [Spotify Web API](https://developer.spotify.com/documentation/web-api) · [YouTube Data API](https://developers.google.com/youtube/v3) · [SoundCloud API](https://developers.soundcloud.com/docs/api/guide).

The source registry also contains manually referenced chronology and reading-order sources, publisher sites, licensed or credential-gated providers, conditional MediaWiki endpoints and sources whose terms require review. The [registry](helpers/media/media-source-registry.ts) records these entries and their current status; do not treat research coverage as permission to scrape or redistribute content. The [media sources guide](docs/MEDIA_SOURCES.md) documents source coverage and integration boundaries.

## Design, interaction and documentation references

These sources informed the design direction or documentation approach; they are not implementation dependencies.

- [Nothing OS](https://nothing.tech/nothing-os) — restrained monochrome identity, typography, iconography and purposeful motion.
- [pqoqubbw/icons](https://github.com/pqoqubbw/icons) — carefully crafted icon motion and interaction feedback.
- [Dqnamo Kitchen](https://www.dqnamo.com/kitchen) — tactile controls and focused component experiments.
- [bencho.dev](https://bencho.dev) — interactive React components and micro-interactions.
- [ReactVibe](https://reactvibe.com/docs) — motion-oriented React components and UI patterns.
- [COSS UI](https://coss.com/ui) — composable, accessible interface patterns.
- [ShaderGradient](https://shadergradient.co/) and its [source repository](https://github.com/ruucm/shadergradient) — real-time gradient and shader treatments.
- [Vercel Labs](https://vercel.com/labs), especially [vgpu](https://github.com/vercel-labs/vgpu) — WebGPU, shader and 3D experiments.
- [Synsation UI](https://www.youtube.com/@synsation) — interface and product-design commentary.
- [Animmaster](https://www.animmasterlib.dev/) and its [documentation](https://github.com/Animmaster/docs) — animation patterns and frontend motion workflows.
- [diagram-design by Cathryn Lavery](https://github.com/cathrynlavery/diagram-design) — editorial diagram composition, hierarchy, geometry, typography and SVG craft.
- [shadcn Design](https://shadcn.io/design) · [DesignMD](https://designmd.app) · [oh-my-design](https://oh-my-design.kr) · [DesignMD Pro](https://designmdpro.app) · [Web Design Hot](https://webdesignhot.com/design.md) · [designmd.co](https://designmd.co) · [OpenDesignMD](https://opendesignmd.com) · [Inspo MCP](https://inspomcp.dev) · [FreeDesignMD](https://freedesignmd.com) — design-system research indexes catalogued in [docs/DESIGN.md](docs/DESIGN.md).
- [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/) — accessibility criteria.
- [Nielsen Norman Group usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) — usability research and evaluation principles.

## Further attribution and licence records

- [Design attribution notes](docs/ATTRIBUTION.md) — expanded context for visual and interaction references.
- [Media source inventory](docs/MEDIA_SOURCES.md) — source coverage, access modes, implementation status and integration boundaries.
- [Open-source licence register](docs/legal/OPEN_SOURCE_LICENSES.md) — dependency pointers and licence review guidance.
- [Project NOTICE](NOTICE) and [Apache-2.0 licence](LICENSE) — attribution and licensing for original Lemegeton source code.

## Rights and scope

Names, trademarks, source data, code, documentation, assets and logos remain the property of their respective owners. Provider data and third-party material remain subject to their own terms, licences, attribution and access restrictions. This file does not grant permission to reuse them. The original Lemegeton source-code licence does not relicense third-party work or user submissions.
