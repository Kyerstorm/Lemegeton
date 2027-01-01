# CREDITS

Lemegeton 3.0 is maintained by Kyerstorm. This file credits its software dependencies, platforms and source websites. Design references are listed in [Design Attribution](docs/ATTRIBUTION.md).

These credits do not imply contribution, endorsement, sponsorship or affiliation.

## Major Credit and Support for The Shop

Lemegeton gives special and substantial credit to **[The Shop](https://github.com/the-shop)** for publishing and maintaining the [MIT + No Capture License (MITNC-1.1)](https://github.com/the-shop/mitnc). We have chosen this licence for original Lemegeton project material, and we want to make the source of that licence unmistakable.

<p align="center">
  <a href="https://github.com/the-shop/mitnc">
    <img src="assets/mitnc-license.svg" alt="MITNC-1.1 — MIT + No Capture License, published by The Shop" width="360" />
  </a>
</p>

We support The Shop's work to protect open-source contributions and encourage developers to review the [MITNC licence](https://github.com/the-shop/mitnc) for their own projects. The full upstream licence is included in this repository's [LICENSE](LICENSE). This is an independent expression of support, not a claim of partnership, sponsorship or affiliation.

**Contents:** [The Shop credit](#major-credit-and-support-for-the-shop) · [Dependencies](#software-dependencies) · [External sources](#external-platforms-and-sources) · [Design references](docs/ATTRIBUTION.md) · [Rights](#attribution-and-rights)

---

## Software dependencies

The inventories below cover the project's primary software dependencies, native build components, external platforms and integration sources. Version values are declared versions or ranges, not a resolved transitive dependency report. Each package retains its own licence and required notices.

### Bot runtime

**Manifest:** [package.json](package.json)

**Runtime dependencies**

- [discord.js](https://www.npmjs.com/package/discord.js) `14.27.0` · [sharp](https://www.npmjs.com/package/sharp) `0.35.5` · [@extractus/article-extractor](https://www.npmjs.com/package/@extractus/article-extractor) `^9.0.1` · [cheerio](https://www.npmjs.com/package/cheerio) `^1.2.0` · [fast-xml-parser](https://www.npmjs.com/package/fast-xml-parser) `^5.12.1`
- [axios](https://www.npmjs.com/package/axios) `^1.21.1` · [jsdom](https://www.npmjs.com/package/jsdom) `^26.1.0` · [node-html-parser](https://www.npmjs.com/package/node-html-parser) `^9.0.7` · [p-limit](https://www.npmjs.com/package/p-limit) `^7.3.3` · [p-retry](https://www.npmjs.com/package/p-retry) `^9.0.0`
- [playwright](https://www.npmjs.com/package/playwright) `^1.65.1` · [tough-cookie](https://www.npmjs.com/package/tough-cookie) `^6.1.0` · [undici](https://www.npmjs.com/package/undici) `^7.30.2` · [node-addon-api](https://www.npmjs.com/package/node-addon-api) `^8.9.2` · [zod](https://www.npmjs.com/package/zod) `4.6.7`
- [file-type](https://www.npmjs.com/package/file-type) `22.4.0` · [pino](https://www.npmjs.com/package/pino) `10.4.0` · [@opentelemetry/api](https://www.npmjs.com/package/@opentelemetry/api) `1.10.0` · [@opentelemetry/exporter-trace-otlp-http](https://www.npmjs.com/package/@opentelemetry/exporter-trace-otlp-http) `0.303.0` · [@opentelemetry/sdk-node](https://www.npmjs.com/package/@opentelemetry/sdk-node) `0.303.0`
- [@opentelemetry/core](https://www.npmjs.com/package/@opentelemetry/core) `3.2.0` · [ts-results-es](https://www.npmjs.com/package/ts-results-es) `7.1.0` · [ts-pattern](https://www.npmjs.com/package/ts-pattern) `5.9.2` · [zod-validation-error](https://www.npmjs.com/package/zod-validation-error) `5.0.1` · [p-queue](https://www.npmjs.com/package/p-queue) `10.0.0`
- [@napi-rs/canvas](https://www.npmjs.com/package/@napi-rs/canvas) `^1.2.1` · [chart.js](https://www.npmjs.com/package/chart.js) `^4.6.4` · [chartjs-adapter-date-fns](https://www.npmjs.com/package/chartjs-adapter-date-fns) `^3.0.0` · [chartjs-chart-financial](https://www.npmjs.com/package/chartjs-chart-financial) `^0.2.1` · [date-fns](https://www.npmjs.com/package/date-fns) `^4.4.0`
- [decimal.js](https://www.npmjs.com/package/decimal.js) `^10.6.0` · [echarts](https://www.npmjs.com/package/echarts) `^6.1.0` · [gifenc](https://www.npmjs.com/package/gifenc) `^1.0.3` · [lightweight-charts](https://www.npmjs.com/package/lightweight-charts) `^5.4.0` · [mathjs](https://www.npmjs.com/package/mathjs) `^15.3.0`
- [simple-statistics](https://www.npmjs.com/package/simple-statistics) `^7.8.8` · [technicalindicators](https://www.npmjs.com/package/technicalindicators) `^3.1.0` · [trading-signals](https://www.npmjs.com/package/trading-signals) `^8.4.1` · [uplot](https://www.npmjs.com/package/uplot) `^1.6.32` · [yahoo-finance2](https://www.npmjs.com/package/yahoo-finance2) `^4.1.0`

**Development dependencies**

- [@types/node](https://www.npmjs.com/package/@types/node) `22.16.0` · [typescript](https://www.npmjs.com/package/typescript) `7.0.2` · [@types/jsdom](https://www.npmjs.com/package/@types/jsdom) `^21.1.7` · [node-gyp](https://www.npmjs.com/package/node-gyp) `^12.1.0` · [fast-check](https://www.npmjs.com/package/fast-check) `5.0.1`
- [@biomejs/biome](https://www.npmjs.com/package/@biomejs/biome) `2.6.12` · [recheck](https://www.npmjs.com/package/recheck) `4.6.2` · [type-fest](https://www.npmjs.com/package/type-fest) `6.0.3`

### Dashboard frontend

**Manifest:** [web/frontend/package.json](web/frontend/package.json)

**Runtime dependencies**

- [react](https://www.npmjs.com/package/react) `19.3.1` · [react-dom](https://www.npmjs.com/package/react-dom) `19.3.1` · [next](https://www.npmjs.com/package/next) `16.4.5` · [@react-three/fiber](https://www.npmjs.com/package/@react-three/fiber) `9.8.2` · [three](https://www.npmjs.com/package/three) `0.187.0`
- [thinking-orbs](https://www.npmjs.com/package/thinking-orbs) `0.3.2` · [motion](https://www.npmjs.com/package/motion) `^12.23.24` · [gsap](https://www.npmjs.com/package/gsap) `^3.15.1` · [input-otp](https://www.npmjs.com/package/input-otp) `1.5.0` · [js-cookie](https://www.npmjs.com/package/js-cookie) `^3.0.8`
- [zod](https://www.npmjs.com/package/zod) `4.6.7` · [@hookform/resolvers](https://www.npmjs.com/package/@hookform/resolvers) `7.0.24` · [@opentelemetry/api](https://www.npmjs.com/package/@opentelemetry/api) `1.10.0` · [@opentelemetry/core](https://www.npmjs.com/package/@opentelemetry/core) `3.2.0` · [@opentelemetry/exporter-trace-otlp-http](https://www.npmjs.com/package/@opentelemetry/exporter-trace-otlp-http) `0.303.0`
- [@opentelemetry/sdk-trace](https://www.npmjs.com/package/@opentelemetry/sdk-trace) `3.2.0` · [@tanstack/react-query](https://www.npmjs.com/package/@tanstack/react-query) `5.108.9` · [@tanstack/react-virtual](https://www.npmjs.com/package/@tanstack/react-virtual) `^3.15.4` · [nuqs](https://www.npmjs.com/package/nuqs) `2.10.3` · [react-hook-form](https://www.npmjs.com/package/react-hook-form) `7.94.0`
- [clsx](https://www.npmjs.com/package/clsx) `2.1.1` · [tailwind-merge](https://www.npmjs.com/package/tailwind-merge) `3.7.3` · [qrcode.react](https://www.npmjs.com/package/qrcode.react) `4.2.0` · [zustand](https://www.npmjs.com/package/zustand) `5.1.1`

**Development dependencies**

- [@types/react](https://www.npmjs.com/package/@types/react) `19.3.0` · [@types/react-dom](https://www.npmjs.com/package/@types/react-dom) `19.3.0` · [@types/node](https://www.npmjs.com/package/@types/node) `22.16.0` · [@types/three](https://www.npmjs.com/package/@types/three) `0.187.0` · [typescript](https://www.npmjs.com/package/typescript) `7.0.2`
- [@playwright/test](https://www.npmjs.com/package/@playwright/test) `1.65.1` · [@testing-library/react](https://www.npmjs.com/package/@testing-library/react) `16.3.3` · [jsdom](https://www.npmjs.com/package/jsdom) `26.1.0` · [vitest](https://www.npmjs.com/package/vitest) `5.1.2` · [bla-agents](https://www.npmjs.com/package/bla-agents) `3.10.8`
- [@types/js-cookie](https://www.npmjs.com/package/@types/js-cookie) `^3.0.6` · [@axe-core/playwright](https://www.npmjs.com/package/@axe-core/playwright) `4.14.1` · [@testing-library/user-event](https://www.npmjs.com/package/@testing-library/user-event) `14.6.15` · [fast-check](https://www.npmjs.com/package/fast-check) `5.0.1` · [@tailwindcss/postcss](https://www.npmjs.com/package/@tailwindcss/postcss) `4.3.0`
- [tailwindcss](https://www.npmjs.com/package/tailwindcss) `4.3.0` · [postcss](https://www.npmjs.com/package/postcss) `^8.5.6`

### Dashboard backend

**Manifest:** [web/backend/Cargo.toml](web/backend/Cargo.toml)

**Runtime dependencies**

- [actix-web](https://crates.io/crates/actix-web) `4.24.2` · [anyhow](https://crates.io/crates/anyhow) `1.0.105` · [base64](https://crates.io/crates/base64) `0.22` · [bytes](https://crates.io/crates/bytes) `1` · [cookie](https://crates.io/crates/cookie) `0.18.3`
- [dotenvy](https://crates.io/crates/dotenvy) `0.15` · [futures-util](https://crates.io/crates/futures-util) `0.3` · [http-body](https://crates.io/crates/http-body) `=1.0.1` · [percent-encoding](https://crates.io/crates/percent-encoding) `=2.3.2` · [tokio-util](https://crates.io/crates/tokio-util) `=0.7.20`
- [arc-swap](https://crates.io/crates/arc-swap) `=1.9.2` · [garde](https://crates.io/crates/garde) `0.23` · [opentelemetry](https://crates.io/crates/opentelemetry) `=0.33.1` · [opentelemetry_sdk](https://crates.io/crates/opentelemetry_sdk) `=0.33.1` · [opentelemetry-otlp](https://crates.io/crates/opentelemetry-otlp) `=0.33.1`
- [tracing-opentelemetry](https://crates.io/crates/tracing-opentelemetry) `=0.34.0` · [http](https://crates.io/crates/http) `1` · [http-body-util](https://crates.io/crates/http-body-util) `0.1` · [hyper](https://crates.io/crates/hyper) `1` · [hyper-rustls](https://crates.io/crates/hyper-rustls) `0.27`
- [hyper-util](https://crates.io/crates/hyper-util) `0.1` · [libsql](https://crates.io/crates/libsql) `0.10` · [serde](https://crates.io/crates/serde) `1` · [serde_json](https://crates.io/crates/serde_json) `1` · [serde_path_to_error](https://crates.io/crates/serde_path_to_error) `0.1.20`
- [secrecy](https://crates.io/crates/secrecy) `0.10.3` · [sha2](https://crates.io/crates/sha2) `0.10` · [hmac](https://crates.io/crates/hmac) `0.12` · [sha1](https://crates.io/crates/sha1) `0.10` · [subtle](https://crates.io/crates/subtle) `2.6`
- [thiserror](https://crates.io/crates/thiserror) `2.0.28` · [ts-rs](https://crates.io/crates/ts-rs) `12.0.1` · [tokio](https://crates.io/crates/tokio) `1.54.1` · [tracing](https://crates.io/crates/tracing) `0.1` · [tracing-subscriber](https://crates.io/crates/tracing-subscriber) `0.3`
- [rustls](https://crates.io/crates/rustls) `0.23` · [url](https://crates.io/crates/url) `2.5` · [urlencoding](https://crates.io/crates/urlencoding) `2.1` · [zeroize](https://crates.io/crates/zeroize) `1` · [uuid](https://crates.io/crates/uuid) `1`

**Development dependencies**

- [insta](https://crates.io/crates/insta) `1.49.0` · [proptest](https://crates.io/crates/proptest) `1.12.0`

The backend also uses the project-maintained local crates [lemegeton-storage](src/utility/database/libsql/rust/storage) and [lemegeton-cache-node](src/utility/database/Redis).

### Other Rust workspace crates

The following dependencies are declared by the supporting workspace manifests.

- **Redis/cache:** [moka](https://crates.io/crates/moka) `0.12` · [redis](https://crates.io/crates/redis) `0.32` · [rustls](https://crates.io/crates/rustls) `0.23` · [redb](https://crates.io/crates/redb) *(optional)* `3` · [serde](https://crates.io/crates/serde) `1`
  [serde_json](https://crates.io/crates/serde_json) `1` · [tokio](https://crates.io/crates/tokio) `1` · [napi](https://crates.io/crates/napi) *(optional)* `3` · [napi-derive](https://crates.io/crates/napi-derive) *(optional)* `3` · [uuid](https://crates.io/crates/uuid) *(development)* `1`
- **Encrypted libSQL storage:** [libsql](https://crates.io/crates/libsql) `0.10` · [serde](https://crates.io/crates/serde) `1` · [serde_json](https://crates.io/crates/serde_json) `1` · [base64](https://crates.io/crates/base64) `0.22` · [chacha20poly1305](https://crates.io/crates/chacha20poly1305) `0.10`
  [aws-lc-rs](https://crates.io/crates/aws-lc-rs) `=1.19.0` · [zeroize](https://crates.io/crates/zeroize) `1` · [tokio](https://crates.io/crates/tokio) `1` · [uuid](https://crates.io/crates/uuid) *(development)* `1`
- **libSQL Node addon:** [libsql](https://crates.io/crates/libsql) `0.10` · [napi](https://crates.io/crates/napi) `3` · [napi-derive](https://crates.io/crates/napi-derive) `3` · [serde_json](https://crates.io/crates/serde_json) `1` · [base64](https://crates.io/crates/base64) `0.22`
  [zeroize](https://crates.io/crates/zeroize) `1` · [tokio](https://crates.io/crates/tokio) `1` · [uuid](https://crates.io/crates/uuid) `1`
- **Firecrawl worker:** [firecrawl-local](https://crates.io/crates/firecrawl-local) `=0.1.1` · [mimalloc](https://crates.io/crates/mimalloc) `0.1.52` · [tokio](https://crates.io/crates/tokio) `1.54.1`

### Python worker

**Manifests:** [workers/requirements.txt](workers/requirements.txt) · [workers/requirements-market.txt](workers/requirements-market.txt)

- [Botasaurus](https://pypi.org/project/botasaurus/) `==4.0.97` · [openpyxl](https://pypi.org/project/openpyxl/) `>=3.1,<4` · [Playwright](https://pypi.org/project/playwright/) `>=1.50,<2`
- [yfinance](https://pypi.org/project/yfinance/) `==1.9.0` · [OpenBB](https://pypi.org/project/openbb/) `==5.0.0` · [openbb-core](https://pypi.org/project/openbb-core/) `==2.0.1` · [openbb-cboe](https://pypi.org/project/openbb-cboe/) `==2.0.0`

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

### Financial markets and economic data

[Finnhub](https://finnhub.io/) · [Twelve Data](https://twelvedata.com/) · [Financial Modeling Prep](https://site.financialmodelingprep.com/) · [Yahoo Finance](https://finance.yahoo.com/) via [Yahoo Finance2](https://github.com/gadicc/node-yahoo-finance2) and yfinance · [SEC EDGAR](https://www.sec.gov/edgar) · [FRED](https://fred.stlouisfed.org/) · [European Central Bank Data API](https://data-api.ecb.europa.eu/) · [World Bank Indicators API](https://datahelpdesk.worldbank.org/knowledgebase/articles/889392-about-the-indicators-api) · [Cboe](https://www.cboe.com/).

These services provide market or economic source data. Provider access, exchange coverage, redistribution rights and freshness are controlled by each source's terms and configured account. Yahoo-based wrappers do not provide a separate licence to redistribute Yahoo data.

The source registry also tracks manually referenced chronology and reading-order sources, publisher websites, licensed or credential-gated providers, conditional MediaWiki endpoints, and sources requiring terms review. These are not blanket permission to scrape or redistribute material. See [Media Sources & Scraping](docs/MEDIA_SOURCES.md) for the full source inventory and integration boundaries.

---

## Attribution and rights

For deeper context and the applicable legal records, see:

- [Design attribution notes](docs/ATTRIBUTION.md)
- [Media source inventory](docs/MEDIA_SOURCES.md)
- [Project & third-party licence register](docs/legal/OPEN_SOURCE_LICENSES.md)
- [Third-party service disclosure](docs/legal/THIRD_PARTY_DISCLOSURE.md)
- [Project NOTICE](NOTICE)
- [MITNC-1.1 License](LICENSE)

Third-party names, trademarks, source data, code, documentation, assets and logos remain the property of their respective owners. Provider data and other third-party material remain subject to their own terms, licences, attribution and access restrictions. These credits do not grant permission to reuse such material or imply endorsement.

The MITNC-1.1 licence applies only to original Lemegeton source code within its scope; it does not relicense third-party work or user submissions.
