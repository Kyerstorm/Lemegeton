# Lemegeton 3.0 Architecture

<p align="center">
  <img src="../assets/architecture.svg" alt="Lemegeton 3.0 system architecture" width="100%" />
</p>

This guide describes the current `lemegeton-v3` source tree.

## Runtime startup and shutdown

`bot.ts` owns the process lifecycle. Startup initializes telemetry and validates backup-key configuration, opens libSQL, verifies the security-audit ledger and records an audit-key transition when required, then opens the cache and starts the backup scheduler. Consent and command-access schemas are initialized before the private Atlas bridge is bound and the Discord client logs in.

The `ClientReady` listener starts the guild-scoped outbox and scheduled feature workers, restores retention and Custom Roles state, checks unfinished guild-deletion work, and starts the private dashboard and Custom Roles bridges. Daily delivery work is serialized and scheduled independently of gateway event dispatch.

Shutdown first stops recurring timers and drains active daily work. It then stops the outbox and backup scheduler, feature schedulers, browser workers and private bridges, destroys the Discord client, and closes the Atlas bridge, cache, RocksDB, libSQL and telemetry. Cleanup errors are logged without skipping later resource closures.

The diagram records this order; it is a lifecycle overview rather than a substitute for the concrete `bot.ts` implementation.

<p align="center">
  <img src="../assets/runtime-lifecycle.svg" alt="Runtime startup and shutdown sequence showing initialization gates, ready-state workers, timer draining, worker termination, and storage closure" width="100%" />
</p>

## Market-data path

`/market` is a guild-configurable, read-only feature command that reads global market information through provider adapters. Price providers supply quotes and historical candles; SEC EDGAR supplies filings and reported facts; FRED, ECB and World Bank supply macroeconomic observations. yfinance and OpenBB run behind a private Python worker for historical-price fallback. Responses are normalized with source, currency, timestamp and freshness metadata, then reused through the shared provider cache.

Indicator calculations are separate from Discord presentation. Chart.js and ECharts render directly; uPlot and TradingView Lightweight Charts render through the isolated Moli/Obscura CDP worker and fall back to Chart.js when that worker is unavailable. Lightpanda handles fast non-rendering page extraction. Market facts and cache entries are shared across guilds. The command does not create per-guild portfolios, place trades, or turn indicator values into recommendations.

<p align="center">
  <img src="../assets/market-data-flow.svg" alt="Market data flows from price and public-information providers through normalization, shared caching, technical analysis and chart rendering into the Discord market command" width="100%" />
</p>

## Discord interaction lifecycle

The single `Events.InteractionCreate` listener opens a telemetry span and delegates to `routeInteraction` in `bot.ts`. Guild interactions pass the global consent, channel/role access, feature-availability and retention gates before the command registry dispatches to a feature handler. Direct messages use a narrow exception for Relay invitations; ordinary commands and controls remain server-only.

The handler preserves Discord's acknowledgement contract: autocomplete responds with choices, chat-input actions either open a modal directly or use the reply loading path, and components retain their reply-versus-update behavior. Errors are sanitized, security-audited, linked to a guild-scoped issue reference when possible, and answered according to the interaction's current acknowledgement state.

<p align="center">
  <img src="../assets/discord-interaction-lifecycle.svg" alt="Discord interaction lifecycle showing gateway ingress, telemetry routing, guild policy gates, command registry resolution, acknowledgement modes, the Relay direct-message exception and the central error path" width="100%" />
</p>

## Execution path

1. Discord interactions enter the single `discord.js` client owned by `bot.ts`.
2. `src/registry.ts` registers feature commands, standalone commands, and utilities.
3. Command handlers call shared domain services in `helpers/`.
4. Services use the shared libSQL module in `src/utility/database/libsql/`, provider adapters, and the private RocksDB object store in `src/utility/database/rocksdb/`.
5. Responses and scheduled deliveries return through the bot's Discord client.

The shared Rust storage crate provides ML-KEM-768 value/key wrapping, HKDF-SHA-512 derivation, ChaCha20-Poly1305 payload protection and ML-DSA-65 signatures. The N-API layer exposes the same engine to TypeScript; the Rust dashboard uses the crate directly. See [Post-quantum cryptography](POST_QUANTUM_CRYPTOGRAPHY.md).

The optional dashboard is a separate control plane: the Next.js frontend calls the Actix Web service with a shared Hyper/Rustls outbound client, which handles OAuth, sessions, and server-side authorization before forwarding approved operations through the private bridge in the running bot. It does not create another Discord gateway.

## Module map

| Area | Responsibility |
|:--|:--|
| `bot.ts` | Discord client, lifecycle, workers, and bridge startup |
| `src/utility/database/libsql/` | Shared libSQL schema, queries, transactions, Rust native binding, and PQC engine |
| `src/utility/database/rocksdb/` | RocksDB wrapper, native binding configuration, and C++ addon |
| `src/utility/database/Redis/` | Optional Moka in-process cache, Redis tier, redb disk tier, and N-API bridge |
| `src/utility/database/build-native.mjs` | Builds the libSQL and cache Rust N-API modules and the RocksDB C++ addon |
| `src/registry.ts` | Command registration |
| `src/commands/` | 18 guild-configurable feature commands plus protected `/settings` setup |
| `src/utility/` | Native database/cache packages and their build tooling |
| `src/standalone/` | Help, privacy, feedback, operator commands, invite, link conversion, planned features and timestamps |
| `src/integrations/` | Message-driven AniList and social embeds |
| `helpers/archive/` | Collections, access, curation, visibility, and moderation |
| `helpers/community/` | Daily activities, rankings, sessions, releases, and delivery |
| `helpers/custom-roles/` | Role lifecycle, validation, icons, picker, and storage |
| `helpers/integration/` | Media-category providers in `anime/`, `manga/`, `books/`, `gaming/`, `metadata/`, `music/`, `webnovels/` and `market/`; shared HTTP, scraping, and worker bridges |
| `helpers/media/` | Media search, relationships, provenance, comparisons, Atlas, industry, and chronology |
| `helpers/commands/` | Command contracts, access policy, permissions, loading/session helpers, and command metadata |
| `helpers/embeds/` | Reusable Discord embeds, presenters, modal/button/select payloads, and presentation colours |
| `helpers/profiles/` | Linked profile services and AniList leaderboard calculations |
| `helpers/storage/` | Outbox delivery, persisted search, and cross-feature object storage |
| `helpers/storage/backup/` | Backup encryption, database backup operations, and scheduling |
| `helpers/runtime/` | Configuration, lifecycle, guild retention, logging, and diagnostics |
| `helpers/dashboard/` | Private dashboard bridge, guild permissions, Archive settings and server setup |
| `helpers/security/` | SHA-512 utilities, PQC TypeScript bridge, consent, and security controls |
| `workers/market_data.py` · `workers/` | Private yfinance/OpenBB market-history worker and existing isolated workers |\n| `web/frontend/` · `web/backend/` | Next.js dashboard and Actix Web control plane |
| `src/tests/` · `.github/workflows/` | Bot, provider, storage, dashboard, security, and repository checks |

## Command and presentation boundaries

Feature command modules in `src/commands/` own Discord registration, interaction routing, interaction-boundary permission checks, and response lifecycle. Reusable presentation modules in `helpers/embeds/` own embeds, buttons, selects, modals, and response payload construction; command handlers compose them with typed domain services rather than implementing provider aggregation or domain rules in Discord handlers.

`helpers/` owns reusable application and domain behavior. `helpers/embeds/` is the Discord presentation boundary; domain services do not import command handlers or embed presenters and do not depend on Discord component builders. Command identifiers and deployment scopes are pure data in `helpers/commands/metadata.ts`. Provider clients are grouped by media category under `helpers/integration/`; shared transport and scraping bridges remain at its root. Profile and linked-account operations live in `helpers/profiles/`, and backup lifecycle services live in `helpers/storage/backup/`. Capability logic stays in the corresponding `helpers/media/`, `helpers/community/`, or other domain module.

Shared interaction-session ownership, guild scoping, expiry, and bounded cleanup live in `helpers/commands/interaction-sessions.ts`. Feature services retain their own payload types and feature-specific access rules. Community services share the common required-text and guild-permission policies through `helpers/security/security.ts`, while Council's ranked-choice calculation and Expedition's input normalization remain isolated as pure domain helpers.

## Multi-guild boundaries

- Server-owned state must be keyed by the invoking `guild_id`; shared media metadata is not shared guild configuration.
- A guild must configure its data-retention choice before normal feature commands and protected dashboard routes are available.
- Dashboard writes must re-check the authenticated Discord user, guild membership, and current server permissions. Browser-provided guild IDs and permission claims are not authority.
- Member-data cleanup continues to follow the configured retention policy.
- Private media objects stay private. Public generated output uses a separately configured destination.
- Provider-declared links, recommendations, local matches, and community-reviewed relationships remain distinct evidence types.

## Verification boundary

CI covers the bot, database-backed tests, storage integration tests, dashboard frontend, Rust service, and repository security checks. Live Discord interactions, OAuth application configuration, third-party credentials, live Discord permissions, external provider credentials, and backup recovery still require deployment-specific acceptance.
