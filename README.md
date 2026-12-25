<p align="center">
  &nbsp;&nbsp;
  <a href="web/frontend/public/brand/lemegeton-garden.gif"><img src="web/frontend/public/brand/lemegeton-garden.gif" alt="Animated Lemegeton wordmark" width="68%" /></a>
</p>
<p align="center"><strong>DISCOVER · CONNECT · CREATE</strong></p>
<p>Lemegeton is a multi-guild Discord bot for discovering anime, manga, books, webnovels, films, television, games and music. It brings media search, recommendations, shared archives and community activities into Discord, with an optional web dashboard.</p>

<p>
  <a href="docs/README.md">DOCUMENTATION</a> ·
  <a href="docs/ARCHITECTURE.md">ARCHITECTURE</a> ·
  <a href="docs/ATTRIBUTION.md">DESIGN CREDITS</a> ·
  <a href="web/README.md">DASHBOARD</a> ·
  <a href="docs/legal/PRIVACY_POLICY.md">PRIVACY</a> ·
  <a href="docs/legal/TERMS_OF_SERVICE.md">TERMS</a> ·
  <a href="docs/legal/README.md">POLICY CENTRE</a> ·
  <a href="CONTRIBUTING.md">CONTRIBUTE</a> ·
  <a href="Credits.md#major-credit-and-support-for-the-shop">THE SHOP / LICENSE</a>
</p>
</div>

<div align="center">
  <p>
    <a href="https://github.com/Kyerstorm/Lemegeton/actions/workflows/ci.yml">
      <img src="https://img.shields.io/github/actions/workflow/status/Kyerstorm/Lemegeton/ci.yml?branch=lemegeton-v3&label=quality&style=flat-square" alt="Quality">
    </a>
    <a href="https://nodejs.org/">
      <img src="https://img.shields.io/badge/Node.js-22.9%2B-111111?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js">
    </a>
    <a href="https://discord.js.org/">
      <img src="https://img.shields.io/badge/discord.js-14-111111?style=flat-square&logo=discord&logoColor=white" alt="discord.js">
    </a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/TypeScript-111111?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
    <img src="https://img.shields.io/badge/JavaScript-111111?style=flat-square&logo=javascript&logoColor=white" alt="JavaScript">
    <img src="https://img.shields.io/badge/WGSL-111111?style=flat-square" alt="WGSL">
    <img src="https://img.shields.io/badge/Rust-111111?style=flat-square&logo=rust&logoColor=white" alt="Rust">
    <img src="https://img.shields.io/badge/C%2B%2B-111111?style=flat-square&logo=cplusplus&logoColor=white" alt="C++">
    <img src="https://img.shields.io/badge/Python-111111?style=flat-square&logo=python&logoColor=white" alt="Python">
    <img src="https://img.shields.io/badge/SQL-111111?style=flat-square" alt="SQL">
    <img src="https://img.shields.io/badge/CSS-111111?style=flat-square&logo=css3&logoColor=white" alt="CSS">
    <img src="https://img.shields.io/badge/HTML-111111?style=flat-square&logo=html5&logoColor=white" alt="HTML">
    <img src="https://img.shields.io/badge/Shell-111111?style=flat-square&logo=gnubash&logoColor=white" alt="Shell">
    <img src="https://img.shields.io/badge/Next.js-111111?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js">
    <img src="https://img.shields.io/badge/React-111111?style=flat-square&logo=react&logoColor=white" alt="React">
    <img src="https://img.shields.io/badge/Three.js-111111?style=flat-square&logo=threedotjs&logoColor=white" alt="Three.js">
    <img src="https://img.shields.io/badge/WebGPU-111111?style=flat-square" alt="WebGPU">
    <img src="https://img.shields.io/badge/Actix_Web-111111?style=flat-square" alt="Actix Web">
    <img src="https://img.shields.io/badge/Hyper%20%2B%20Rustls-111111?style=flat-square" alt="Hyper and Rustls">
    <img src="https://img.shields.io/badge/Docker-111111?style=flat-square&logo=docker&logoColor=white" alt="Docker">
    <img src="https://img.shields.io/badge/GitHub_Actions-111111?style=flat-square&logo=githubactions&logoColor=white" alt="GitHub Actions">

  <p>
    <img src="https://img.shields.io/badge/libSQL-Database-111111?style=flat-square" alt="libSQL">
    <img src="https://img.shields.io/badge/RocksDB-Object_Storage-111111?style=flat-square" alt="RocksDB">
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MITNC--1.1-111111?style=flat-square" alt="MIT + No Capture License 1.1">
    </a>
  </p>
</div>

---

## WHAT IS LEMEGETON?

Lemegeton is a community-focused Discord bot built around media discovery and shared participation. Members can look up works across supported providers, explore related titles, compare metadata, contribute to community archives, take part in recurring activities and play media-themed games — without leaving their server.

It supports multiple Discord guilds in one runtime. Each server keeps its own configuration and community data, while shared provider metadata can support discovery across categories. The optional dashboard gives authorised server managers a browser-based control plane; the Discord bot remains the primary member interface and the authority for command execution.

The project is organised around three connected activities:

| Discover | Share | Participate |
|:--|:--|:--|
| Search media across supported providers, compare records and explore source-backed relationships. | Build community archives, submit and curate entries, and contribute links or media with clear provenance. | Join daily activities, rankings, sessions, tournaments and group games. |

## REQUIRED LANGUAGE STACK

The complete Lemegeton v3 codebase has one required language stack across its runtime, storage, browser and automation boundaries. These are implemented parts of the repository, not optional language alternatives.

| Language | Required responsibility |
|:--|:--|
| **TypeScript** | Discord.js runtime, shared application services, Next.js/React frontend and dashboard bridge. |
| **JavaScript** | Browser-side picker assets and Node.js build/operations scripts. |
| **Rust** | Actix Web dashboard server with Hyper/Rustls outbound HTTP, shared native libSQL storage layer and the isolated Firecrawl Local worker. |
| **C++** | RocksDB object-store addon. |
| **Python** | Isolated Botasaurus browser worker used by supported browser-based source adapters. |
| **WGSL** | Project-owned WGSL modules consumed by Three.js TSL through its native wgslFn function helper. |
| **SQL** | libSQL schema, migrations and parameterised data operations. |
| **HTML and CSS** | Browser document assets, accessible dashboard layout, responsive styling and design-system presentation. |
| **Shell** | CI, build, deployment and operational scripts. |

The dashboard uses React and semantic HTML for controls and CSS for layout, typography, responsive behavior and accessibility. Three.js/WebGPU renders its decorative visual layer; it does not replace the browser interface or its accessibility semantics.

## COMMANDS

Lemegeton's feature commands are grouped by purpose rather than exposing every operation as a separate top-level command.

| Command | What it covers |
|:--|:--|
| **/discover** | Search and browse supported media; compare records, find similar works, inspect franchises and explore the Knowledge Atlas. |
| **/archive** | Build and curate shared media archives, collections, entries and submissions. |
| **/community** | Coordinate recurring activities, rankings, sessions, discussions, tournaments and community events. |
| **/play** | Create and play source-backed quizzes and media games. |
| **/profile** | View profile information, link supported providers and manage profile-related privacy controls. |
| **/custom-role** | Create, customise and manage eligible member roles and role-picker settings. |
| **/music** | Discover artists, discographies, releases, charts and setlists; configure supported music notifications. |
| **/timeline** | Build source-backed media timelines and inspect release, publication, adaptation and continuity order. |
| **/industry** | Browse media organisations and industry records with provider identity and source evidence. |
| **/identify** | Open community media-identification cases, add evidence and candidates, and review solutions. |
| **/exchange** | Request media recommendations, submit candidate works, discuss matches and manage shortlists. |
| **/relay** | Create branching collaborative works with invitations, contributions, review and Archive publication. |
| **/workshop** | Manage collaborative projects, invited roles, reviewed sections, revisions and milestones. |
| **/capsule** | Create time capsules, collect member contributions and manage scheduled reveals. |
| **/council** | Run proposals, amendments, discussions and structured server voting. |
| **/expedition** | Create collaborative expeditions with stages, team participation, answers and review. |
| **/casebook** | Run fictional investigation cases with evidence, hints, theories and solution review. |
| **/settings** | Configure server-level options and the required data-retention choice. |

A few commands deliberately remain separate:

- **/help** explains the bot and its command groups.
- **/privacy** provides the privacy and data-control entry point.
- **/feedback** sends feedback through the diagnostic and feedback workflow.
- Restricted operator commands remain separate from the member-facing feature groups.

Command availability is enforced by the bot for the current guild. Hiding a command or control in the dashboard is not treated as an authorization check.

## HOW THE SYSTEM FITS TOGETHER

<p align="center">
  <img src="assets/architecture.svg" alt="Current Lemegeton v3 architecture, showing Discord, bot runtime, shared services, integrations, storage and the optional dashboard" width="100%" />
</p>

The entry point's ordered setup and shutdown sequence is documented separately in [Runtime lifecycle](docs/ARCHITECTURE.md#runtime-startup-and-shutdown):

<p align="center">
  <img src="assets/runtime-lifecycle.svg" alt="Lemegeton runtime startup gates, ready-state workers, graceful shutdown, and storage closure in their execution order" width="100%" />
</p>

A Discord interaction enters the single **discord.js** client in **bot.ts**. The command registry in **src/registry.ts** dispatches it to a command module in **src/commands/** or **src/standalone/**. Command modules keep Discord-specific interaction handling close to the platform; reusable domain operations live in **helpers/**.

The helpers layer connects discovery, archives, community systems, Custom Roles, provider adapters, runtime operations, Discord presentation and persistence. Provider clients are grouped by media category under **helpers/integration/{anime,manga,books,gaming,metadata,music,webnovels}**; shared HTTP, scraping and worker bridges stay at the integration root. Media and community domain logic stays in **helpers/media/** and **helpers/community/**; reusable Discord presentation belongs in **helpers/embeds/**; linked profiles and account services live in **helpers/profiles/**; command identifiers and deployment scopes live in **helpers/commands/metadata.ts**; outbox, search and cross-feature object storage live in **helpers/storage/**, while backup encryption and lifecycle services live in **helpers/storage/backup/**.

The web dashboard is a separate control plane, not a second bot. Its Next.js frontend is statically exported, and the Actix Web service using a shared Hyper/Rustls client handles OAuth, sessions, CSRF checks, guild authorization and approved API requests. Where a dashboard action needs the bot, Rust uses the bot's private bridge. Both processes use the same authoritative libSQL store.

## REPOSITORY STRUCTURE

The map below is a responsibility guide to the current v3 tree. It shows the important entry points and the boundaries between Discord runtime code, domain services, storage, the optional dashboard, and project operations. It is not intended to list every source file.

<p align="center">
  <img src="assets/repository-map.svg" alt="Detailed Lemegeton v3 repository map covering runtime, helpers, storage, dashboard, documentation, tests and deployment" width="100%" />
</p>

| Location | Responsibility |
|:--|:--|
| **`bot.ts`** | Single Discord client, gateway lifecycle, scheduled workers and private dashboard bridge startup. |
| **`src/commands/`** | Consolidated feature commands and protected server setup. |
| **`src/standalone/`** | Help, privacy, feedback, logging, utility commands and restricted operator commands. |
| **`src/utility/`** | Database and native storage packages plus their build tooling; top-level utility command handlers live in `src/standalone/`. |
| **`src/integrations/`** | Message-driven integrations that are not slash-command modules. |
| **`helpers/commands/`** | Command contracts, access policies, permissions, interaction state, loading and static command metadata. |
| **`helpers/embeds/`** | Reusable Discord embeds, presenters, modals, buttons, selects and presentation colours. |
| **`helpers/integration/`** | Media-category provider clients, shared HTTP policy, web scraping and worker bridges. |
| **`helpers/profiles/`** | Linked profile services, provider account connections and AniList leaderboard calculations. |
| **`helpers/storage/`** | Outbox delivery, persisted search and shared media/object storage. |
| **`helpers/storage/backup/`** | Backup encryption, database backup operations and scheduling. |
| **`helpers/`** | Archive, community, Custom Roles, provider, media, runtime, dashboard and security services. |
| **`workers/`** | Isolated Botasaurus browser worker and the one-source Rust Firecrawl Local package; neither is a second bot runtime. |
| **`web/frontend/`** | Next.js App Router, React interface, local assets, design system and browser tests. |
| **`web/backend/`** | Rust/Actix Web dashboard server with Hyper/Rustls outbound HTTP, sessions, API and authorization boundary. |
| **`src/tests/`** · **`web/frontend/tests/`** | Bot, provider, storage, UI, component and browser-level test suites. |
| **`docs/`** · **`assets/`** | Architecture, feature and policy documentation; diagrams and brand artwork. |
| **`.github/`**, **`deploy/`**, **`scripts/`** | CI/security automation, deployment definitions and build/acceptance tooling. |

For runtime flow, guild boundaries and storage ownership, see [Architecture](docs/ARCHITECTURE.md). For the web code map and interface design, see the [Web README](web/README.md).

## WEB EXPERIENCE AND VISUAL SYSTEM

The dashboard uses a single monochrome theme, local typography, a first-party SVG icon registry and a token-based layout system. The diagram shows the implemented design language—not a proposed theme or component library.

<p align="center">
  <img src="assets/web-visual-system.svg" alt="Lemegeton web visual system showing monochrome design tokens, local typefaces, spacing, radii, controls, responsive behavior and motion rules" width="100%" />
</p>

The frontend is organised around the App Router, a dashboard shell and feature-owned screens. Its component map separates layout, design tokens, forms, iconography, reusable UI and feedback states from the Three.js WebGPU visual engine. The `Three/` directory owns scene construction, geometry, materials, WGSL modules, renderer selection, resource disposal and fallback; `visual/` owns Tailwind styling, typography, individual tokens, local fonts, responsive rules and motion.

<p align="center">
  <img src="assets/web-interface-map.svg" alt="Lemegeton web interface map showing route entry points, dashboard shell, feature components, design system, browser API client and Rust backend" width="100%" />
</p>

See [web/README.md](web/README.md) for the visual-system rules, source map, public routes, security boundary and local verification commands.

## DATA AND MULTI-GUILD DESIGN

Lemegeton separates application records from private binary objects:

- **Shared libSQL database:** guild configuration, command settings, profiles, archive and community records, consent, dashboard sessions, OAuth state, rate limits and related metadata.
- **Private RocksDB object store:** media objects and Custom Role image bytes. Object metadata, guild ownership and authorization remain in libSQL.
- **Provider services:** supply their own media metadata. A provider response is not silently converted into a confirmed relationship or a community-approved fact.

Guild-owned data is scoped through the invoking **guild_id** across command, helper, database, cache, dashboard and scheduled-worker paths. Shared catalogue information is distinct from private guild settings and submissions. Permission checks are repeated at the point of a protected action; a client-supplied guild ID alone is never authority.

During first-time server setup, an authorised inviter or a member with Manage Server chooses the guild's retention policy. Normal guild functionality remains gated until that choice is recorded. If the bot later leaves a server, the selected retention policy determines whether guild data is deleted or retained.

The dashboard and bot do not create separate active databases. The Rust dashboard uses the same shared Rust storage crate and **LIBSQL_PATH** as the bot. RocksDB remains the private object store. PostgreSQL and S3 are not part of the current v3 storage architecture.

## MEDIA AND SERVICE INTEGRATIONS

Lemegeton keeps source identity, access method, readiness and provenance separate. Its Timeline and Industry research inventory contains **64 unique source targets across eight categories**; those entries are not a claim that every source is currently enabled or automatically scraped.

<p align="center">
  <img src="assets/media-source-atlas.svg" alt="Complete Lemegeton source atlas with all 64 targets, their access routes and current registry states" width="100%" />
</p>

| Area | Current v3 integrations |
|:--|:--|
| Anime and manga | AniList, Kitsu, MangaDex and Shikimori; other catalogue targets have separate credential or review requirements. |
| Books and novels | Google Books, Open Library, BookBrainz and Crossref ISBN matching. |
| Webnovels | Novel Updates metadata search is always included, with a targeted Botasaurus Cloudflare-challenge retry; four additional parsers remain `MEDIA_SOURCE_SCRAPE_ALLOWLIST`-gated. Mature-labelled entries are filtered. Royal Road provides story-specific RSS metadata; ScribbleHub remains inactive. |
| Film and television | TMDB, with additional TV/database sources explicitly marked as credential, licence or review dependent. |
| Video games | IGDB and Steam. |
| Music | MusicBrainz, plus credentialed Last.fm, setlist.fm, Spotify, YouTube Data API and SoundCloud integrations. |
| Chronology and industry | 64-source inventory, 15 conditional MediaWiki endpoints, source-backed Timeline events and typed Industry records. |

The registry and integration-mode map identify whether a source is API-backed, credentialed, licensed, MediaWiki, feed, manual or scraping-based, and whether it is implemented, gated, under review, restricted or retired.

**The scraper is not a universal “fetch any URL” layer.** It validates public destinations, pins DNS, revalidates redirects, and bounds response size/time/concurrency. The optional Firecrawl Local engine is selected explicitly and runs as an embedded Rust library with public-only networking, a token-protected loopback API and all cloud hand-offs disabled. It adds local scrape, map, crawl, batch and job-control operations; optional Chrome enables Firecrawl's own JavaScript rendering and screenshots. Botasaurus remains the separate browser/challenge worker; its Cloudflare handling can be disabled per request, and optional Turnstile solving stays disabled until an operator configures a supported provider and API key. Generic access denials, login/paywall gates, IP blocks, and rate limits remain blocked. Source-specific access permissions and reuse terms still govern each source.

See the [Media Sources & Scraping guide](docs/MEDIA_SOURCES.md) for all 64 targets, the scraping pipeline, webnovel provider states, Timeline order types and Industry provider map.

## SOURCE ACCESS AND SCRAPING

<p align="center">
  <img src="assets/scraping-pipeline.svg" alt="Safe source-access pipeline with DNS-pinned transports, isolated Botasaurus browser support, the embedded local Firecrawl scrape and crawl engine, and metadata provenance" width="100%" />
</p>

<p align="center">
  <img src="assets/webnovel-discovery.svg" alt="Novel Updates always-on metadata discovery with Cloudflare retry, four allowlist-gated webnovel parsers, and inactive ScribbleHub helper" width="100%" />
</p>

<p align="center">
  <img src="assets/feed-integrations.svg" alt="Comic Book Herald, Royal Road and SoundCloud feed integration paths and their separate permissions" width="100%" />
</p>

## TIMELINE, INDUSTRY AND MUSIC PROVIDERS

<p align="center">
  <img src="assets/timeline-evidence.svg" alt="Timeline event order types and source evidence boundaries" width="100%" />
</p>

<p align="center">
  <img src="assets/industry-directory.svg" alt="Industry organization data from AniList, IGDB, TMDB, MusicBrainz, Wikidata, Google Books and BookBrainz" width="100%" />
</p>

<p align="center">
  <img src="assets/music-provider-flow.svg" alt="Music providers and per-guild release tracker integrations" width="100%" />
</p>

See [Media Sources & Scraping](docs/MEDIA_SOURCES.md) for detailed provider states, boundaries and implementation references.

Lemegeton distinguishes provider-generated recommendations, source-declared relationships, local metadata-overlap matches, exact-title matches and community-reviewed links. Similar titles are not automatically treated as adaptations, sequels or part of the same franchise. Missing provider fields remain missing rather than being guessed.

See [Media Discovery](docs/MEDIA_DISCOVERY.md) and the [Third-Party Services Disclosure](docs/legal/THIRD_PARTY_DISCLOSURE.md) for current provider details and request boundaries.

## OPTIONAL WEB DASHBOARD

The dashboard is intended for authorised server managers and operators. It provides browser-based access to supported guild configuration, command/access settings, activity and audit views, integrations, diagnostics, status and the Knowledge Atlas.

It uses:

- **Next.js and React** for the static-export frontend and interactive screens.
- **Rust and Actix Web** for Discord OAuth, sessions, API requests, CSRF/origin validation and authorization.
- **The private TypeScript bot bridge** for approved operations that must be applied by the running bot.
- **The same libSQL database** used by the bot for configuration, sessions and related state.

The public status page exposes a limited health summary; it does not expose private sessions, guild configuration, raw logs or bridge credentials. The dashboard is optional and does not replace Discord-side permissions or the bot's own authorization checks.

See the [Web README](web/README.md) and [Dashboard & Deployment Guide](docs/DASHBOARD.md).

## QUICK START

### Requirements

- Node.js 22.9 or later and npm.
- Rust stable and Cargo.
- A C/C++ build toolchain and RocksDB development headers for the native storage addon.
- Python 3.12 for the isolated Botasaurus browser worker.
- A Discord application with a bot token and the required application settings.
- Provider credentials only for integrations that require them.
- Dashboard OAuth configuration only when deploying the optional dashboard.

### Install

~~~bash
git clone https://github.com/Kyerstorm/Lemegeton.git
cd Lemegeton
npm install --no-audit --no-fund
cp .env.example .env
~~~

Configure the environment in **.env**. At minimum, provide the Discord bot credentials and persistent paths for **LIBSQL_PATH** and **ROCKSDB_PATH**. Configure OAuth values and provider credentials only for the features you intend to enable. Never commit **.env** or production secrets. Secret Council ballots additionally require **COUNCIL_BALLOT_ENCRYPTION_KEY** (at least 32 UTF-8 bytes); without it, secret-ballot proposals cannot be created. Keep the key stable and protected because rotating or losing it makes existing secret ballots unreadable.

### Optional local Firecrawl engine

The Docker image builds and bundles the separate Firecrawl worker automatically. For local development, build its isolated Cargo package from the repository root:

~~~bash
cargo build --release --package lemegeton-firecrawl-worker
~~~

The Node bridge starts the worker lazily and gives it only the environment values it needs. It exposes a bearer-token-protected v2 API on an ephemeral loopback port. The Rust engine is constructed with public-only networking; Firecrawl Cloud fallback, search, Alexandria, saved logins and cloud-backed MCP functions remain disabled.

The shared scraper selects this engine explicitly with `fetchPublicPage(url, { engine: "firecrawl" })`. `fetchMany` uses Firecrawl's batch job API when request-scoped credentials are not present. The lower-level Firecrawl functions are also exported through `helpers/integration/web-scraper.ts`:

~~~ts
import {
  scrapeWithFirecrawl,
  mapWithFirecrawl,
  startCrawlWithFirecrawl,
  startBatchScrapeWithFirecrawl,
  getFirecrawlJob,
  cancelFirecrawlJob,
  waitForFirecrawlJob,
} from "./helpers/integration/web-scraper.js";
~~~

The local engine supports Markdown, cleaned HTML, raw HTML, links, screenshots when Chrome/Chromium is available, and local parsing of supported PDF and Office URLs. Map and crawl use sitemap discovery, path filters, crawl depth and concurrency controls, and robots.txt rules. Crawl and batch jobs are in-memory and expire after one hour. Firecrawl Local's JSON/summary formats and browser action sequences are not implemented locally.

Set `FIRECRAWL_LOCAL_BROWSER=never` to disable its browser integration, or `auto` / `always` to control local Chrome rendering. Install Chrome/Chromium separately and set `FIRECRAWL_CHROME_PATH` when it is not discoverable on `PATH`. Without Chrome, static fetch, map, crawl and document parsing still work; JavaScript rendering and screenshots may return a warning. The default HTTP and Botasaurus/Playwright engines are unchanged.

Firecrawl Local is pinned to **0.1.1** and licensed under **AGPL-3.0**. Embedding this library into the worker creates a combined binary, so review AGPL source and distribution obligations before distributing it. See the [upstream source](https://github.com/firecrawl/firecrawl), the [pinned crate](https://crates.io/crates/firecrawl-local/0.1.1) and the [third-party disclosure](docs/legal/THIRD_PARTY_DISCLOSURE.md).

### Build and run

~~~bash
npm run typecheck
npm test
npm run build
npm start
~~~

Register the slash-command inventory with:

~~~bash
npm run deploy:commands
~~~

For the combined bot/dashboard deployment, Docker, Railway and VPS options, see [deployment documentation](docs/DASHBOARD.md) and [VPS setup](deploy/vps/README.md). The supported combined runtime entry point is **scripts/start.sh**.

## DEVELOPMENT AND VERIFICATION

Use the checks relevant to the part of the system being changed.

| Area | Checks |
|:--|:--|
| Bot | **npm run typecheck**, **npm test**, **npm run build** |
| Dashboard frontend | **npm run typecheck --prefix web/frontend**, **npm run build --prefix web/frontend** |
| Dashboard backend | **cargo fmt --manifest-path web/backend/Cargo.toml -- --check**, **cargo test --manifest-path web/backend/Cargo.toml** |
| Startup and deployment | **bash -n scripts/start.sh**, **docker compose config --quiet**, **docker build --tag lemegeton:local .** |

Tests use isolated local storage where appropriate. CI does not replace live acceptance of Discord permissions, OAuth application settings, provider credentials, production storage and backup/restore behavior.

Contributors should read [AGENTS.md](AGENTS.md), [Contributing](CONTRIBUTING.md) and the [CI guide](docs/CI.md) before making changes.

## LICENSING AND ATTRIBUTION

Original Lemegeton project source code is licensed under the [MIT + No Capture License 1.1 (MITNC-1.1)](LICENSE), published by [The Shop](https://github.com/the-shop/mitnc). This is a **source-available licence, not an OSI-approved open-source licence**. Despite the word “MIT” in its name, it is not the standard MIT License. Its exclusions and reserved-use terms are materially different from permissive MIT or Apache terms; read the complete licence before using, copying, modifying or redistributing covered project material.

We reproduce The Shop's MITNC-1.1 text without modification. Lemegeton gives The Shop and the MITNC project substantial credit and supports their work. See [Credits.md](Credits.md) and [NOTICE](NOTICE).

The project licence applies only to original Lemegeton material within its scope. Third-party dependencies, fonts, icons, media, trademarks, provider data and user submissions remain subject to their own rights and terms; consult the [Project & Third-Party Licences register](docs/legal/OPEN_SOURCE_LICENSES.md).

Earlier revisions and releases distributed under Apache-2.0 remain subject to the terms granted with those versions. This change does not purport to retroactively withdraw rights already granted.

## PRIVACY, TERMS AND POLICIES

These documents describe the project's current policy set. Hosted operators must still provide deployment-specific contact details, configure their providers and retention practices, and verify their own legal and operational responsibilities.

| Document | Purpose |
|:--|:--|
| [Privacy Policy](docs/legal/PRIVACY_POLICY.md) | Information processed, purposes, storage, retention and privacy requests. |
| [Terms of Service](docs/legal/TERMS_OF_SERVICE.md) | Conditions for using the bot and optional dashboard. |
| [Community Guidelines](docs/legal/COMMUNITY_GUIDELINES.md) | Member conduct, submissions, moderation and spoilers. |
| [Third-Party Disclosure](docs/legal/THIRD_PARTY_DISCLOSURE.md) | External providers and data sent for selected features. |
| [Data deletion and privacy requests](docs/legal/DATA_DELETION_AND_PRIVACY_REQUESTS.md) | Internal procedure for handling privacy requests. |
| [DMCA & Copyright Policy](docs/legal/DMCA.md) | Copyright notices and removal procedure. |
| [Copyright & Content Complaints](docs/legal/COPYRIGHT_AND_CONTENT_COMPLAINTS.md) | Rights-holder reporting route. |
| [Intellectual Property Notice](docs/legal/INTELLECTUAL_PROPERTY.md) | Software, user submissions and third-party rights. |
| [Project & Third-Party Licences](docs/legal/OPEN_SOURCE_LICENSES.md) | Project and dependency licence information. |
| [Security Policy](docs/legal/SECURITY.md) | Private vulnerability reporting. |
| [Legal & Privacy Index](docs/legal/README.md) | Public policies and internal operational procedures. |

Lemegeton does not sell personal data. The privacy notice explains that information and retention practices depend on enabled features and the specific deployment. The legal index also distinguishes public-facing policies from internal readiness and response documents.

## DOCUMENTATION

| Guide | What it covers |
|:--|:--|
| [Documentation index](docs/README.md) | Current project guides and specifications. |
| [Architecture](docs/ARCHITECTURE.md) | Execution flow, module responsibilities and guild boundaries. |
| [Dependency Integration](docs/DEPENDENCY_INTEGRATION.md) | Cross-language contracts, runtime validation, observability and dependency responsibilities. |
| [Media Discovery](docs/MEDIA_DISCOVERY.md) | Providers, browsing, recommendations and relationship provenance. |
| [Dashboard](docs/DASHBOARD.md) | Frontend, Rust API, OAuth, private bridge and deployment. |
| [Database Guide](docs/DATABASE.md) | Shared libSQL, migrations, encrypted sessions, outbox, search and storage observability. |
| [Security Architecture](docs/SECURITY_ARCHITECTURE.md) | Trust boundaries, key management, at-rest encryption and backup security. |
| [Post-quantum Cryptography](docs/POST_QUANTUM_CRYPTOGRAPHY.md) | ML-KEM-768, ML-DSA-65, shared Rust/N-API implementation, key setup and rotation. |
| [Data Backups](docs/DATA_BACKUPS.md) | Backup creation, verification and recovery boundaries. |
| [Custom Roles Specification](docs/CUSTOM_ROLES_SPEC.md) | Role lifecycle and configuration requirements. |
| [CI and Verification](docs/CI.md) | Automated checks and live acceptance. |
| [Issue Reference Format](docs/ISSUE_REFERENCE_FORMAT.md) | Diagnostic issue-reference contract. |
| [Contributing](CONTRIBUTING.md) | Development setup and change expectations. |
| [MITNC-1.1 License](LICENSE) | Project source-code licence. |

<div align="center">
  <a href="https://github.com/Kyerstorm/Lemegeton"><img src="https://img.shields.io/github/stars/Kyerstorm/Lemegeton?style=flat-square&label=stars&color=111111" alt="GitHub stars" /></a>
  <a href="https://github.com/Kyerstorm/Lemegeton/forks"><img src="https://img.shields.io/github/forks/Kyerstorm/Lemegeton?style=flat-square&label=forks&color=111111" alt="GitHub forks" /></a>
  <a href="https://github.com/Kyerstorm/Lemegeton/graphs/contributors"><img src="https://img.shields.io/github/contributors/Kyerstorm/Lemegeton?style=flat-square&label=contributors&color=111111" alt="Contributors" /></a>
  <img src="https://img.shields.io/github/last-commit/Kyerstorm/Lemegeton/lemegeton-v3?style=flat-square&label=last%20commit&color=111111" alt="Last commit" />
  <sub>LEMEGETON / V3</sub>
</div>
