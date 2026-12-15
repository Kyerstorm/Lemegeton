# Architecture

<p align="center">
  <img src="../assets/architecture.svg" alt="Lemegeton v3 system architecture" width="100%" />
</p>

This guide describes the current `lemegeton-v3` source tree.

## Execution path

1. Discord interactions enter the single `discord.js` client owned by `bot.ts`.
2. `src/registry.ts` registers feature commands, standalone commands, and utilities.
3. Command handlers call shared domain services in `helpers/`.
4. Services use the shared libSQL module in `src/utility/database/libsql/`, provider adapters, and the private RocksDB object store in `src/utility/database/rocksdb/`.
5. Responses and scheduled deliveries return through the bot's Discord client.

The shared Rust storage crate provides ML-KEM-768 value/key wrapping, HKDF-SHA-512 derivation, ChaCha20-Poly1305 payload protection and ML-DSA-65 signatures. The N-API layer exposes the same engine to TypeScript; the Rust dashboard uses the crate directly. See [Post-quantum cryptography](POST_QUANTUM_CRYPTOGRAPHY.md).

The optional dashboard is a separate control plane: the Next.js frontend calls the Rust/Axum service, which handles OAuth, sessions, and server-side authorization before forwarding approved operations through the private bridge in the running bot. It does not create another Discord gateway.

## Module map

| Area | Responsibility |
|:--|:--|
| `bot.ts` | Discord client, lifecycle, workers, and bridge startup |
| `src/utility/database/libsql/` | Shared libSQL schema, queries, transactions, Rust native binding, and PQC engine |
| `src/utility/database/rocksdb/` | RocksDB wrapper, native binding configuration, and C++ addon |
| `src/utility/database/Redis/` | Optional Moka in-process cache, Redis tier, redb disk tier, and N-API bridge |
| `src/utility/database/build-native.mjs` | Builds the libSQL and cache Rust N-API modules and the RocksDB C++ addon |
| `src/registry.ts` | Command registration |
| `src/commands/` | 17 guild-configurable feature commands plus protected `/settings` setup |
| `src/standalone/` | Help, privacy, feedback, and restricted operator commands |
| `src/utility/` | Link conversion, invite, timestamps, and planned-feature utility |
| `src/integrations/` | Message-driven AniList and social embeds |
| `helpers/archive/` | Collections, access, curation, visibility, and moderation |
| `helpers/community/` | Daily activities, rankings, sessions, releases, and delivery |
| `helpers/custom-roles/` | Role lifecycle, validation, icons, picker, and storage |
| `helpers/integration/` | Provider clients, HTTP policy, and web discovery |
| `helpers/media/` | Search, relationships, provenance, comparisons, Atlas, and storage |
| `helpers/runtime/` | Configuration, guild retention, backups, and diagnostics |
| `helpers/dashboard/` | Private dashboard bridge, guild permissions, Archive settings and server setup |
| `helpers/security/` | SHA-512 utilities, PQC TypeScript bridge, consent, and security controls |
| `web/frontend/` · `web/backend/` | Next.js dashboard and Rust/Axum control plane |
| `tests/` · `.github/workflows/` | Bot, provider, storage, dashboard, security, and repository checks |

## Command and presentation boundaries

Feature command modules in `src/commands/` own Discord registration and interaction routing, interaction-boundary permission checks, and responses. Their adjacent `*-presenters.ts` modules own embeds, buttons, selects, modals, and response payload construction. Both pass typed context and results to shared domain services rather than implementing provider aggregation or domain rules in Discord handlers.

`helpers/` owns reusable application and domain behavior: provider aggregation, source-to-domain mapping, chronology construction, validation, persistence, and guild-scoped services. Helpers do not import command or presenter modules, and domain helpers do not depend on Discord component builders. Provider transport stays in `helpers/integration/`; capability logic stays in the corresponding `helpers/media/`, `helpers/community/`, or other domain module.

Shared interaction-session ownership, guild scoping, expiry, and bounded cleanup live in `helpers/runtime/interaction-sessions.ts`. Feature services retain their own payload types and feature-specific access rules. Community services share the common required-text and guild-permission policies through `helpers/security/security.ts`, while Council's ranked-choice calculation and Expedition's input normalization remain isolated as pure domain helpers.

## Multi-guild boundaries

- Server-owned state must be keyed by the invoking `guild_id`; shared media metadata is not shared guild configuration.
- A guild must configure its data-retention choice before normal feature commands and protected dashboard routes are available.
- Dashboard writes must re-check the authenticated Discord user, guild membership, and current server permissions. Browser-provided guild IDs and permission claims are not authority.
- Member-data cleanup continues to follow the configured retention policy.
- Private media objects stay private. Public generated output uses a separately configured destination.
- Provider-declared links, recommendations, local matches, and community-reviewed relationships remain distinct evidence types.

## Verification boundary

CI covers the bot, database-backed tests, storage integration tests, dashboard frontend, Rust service, and repository security checks. Live Discord interactions, OAuth application configuration, third-party credentials, live Discord permissions, external provider credentials, and backup recovery still require deployment-specific acceptance.
