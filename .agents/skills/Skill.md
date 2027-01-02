---
name: lemegeton-v3-engineering
description: Apply Lemegeton's architecture, repository rules, implementation standards, security boundaries, documentation style and design requirements to changes in the Lemegeton 3.0 repository.
---

# Lemegeton 3.0 Engineering Skill

Use this skill for every change in the Lemegeton repository. The repository's `AGENTS.md` is the project entry point; this skill preserves its full engineering contract in an installable form.

# AGENTS.md — Lemegeton Engineering Guide

This file describes the current Lemegeton 3.0 architecture and engineering rules. Verify the branch, source and callers before relying on any feature or path.

## Required reading for every task

1. Read this file and `.agents/skills/Skill.md`.
2. Read `docs/README.md` before using or changing documentation.
3. Read the relevant feature, API, storage, security, provider, deployment and design documents before editing that area. Read the source and callers as well; documentation does not replace code inspection.
4. For interface work, read `docs/DESIGN.md` and `docs/UX_GUIDELINES.md`. For provider access, read `docs/MEDIA_SOURCES.md` and `docs/SECURITY_REQUIREMENTS.md`.
5. Check every linked document that a change makes inaccurate and update it in the same change.

## 1. Project Context and Branch Discipline

Lemegeton is a multi-guild Discord bot for media discovery, information, recommendations, archives, and community features. Lemegeton 3.0 uses Node.js 22.9+, TypeScript, discord.js, one shared local libSQL database, and a private RocksDB object store. The optional dashboard uses a Next.js frontend and an Actix Web server with a shared Hyper/Rustls outbound client.

The `multi_guild` branch is the earlier Python implementation and is a source-reference branch when reviewing the Lemegeton 3.0 migration. Do not treat its Python files or docs as the current Lemegeton 3.0 runtime. The `lemegeton-v3` branch is the head of Draft PR #17. When working on that PR, make changes only on `lemegeton-v3`; do not modify or synchronize `multi_guild` unless the user explicitly requests it.

Respect the branch and PR explicitly selected by the user. Do not create another branch or PR as a routine step. Keep commits focused; when a task changes multiple independent files and the repository workflow expects commits, use one coherent commit per file rather than repeatedly committing the same file.

## 2. Current Architectural Landmarks

Confirm each path and its contents before editing; the architecture may evolve.

- `bot.ts`: Discord.js client setup, runtime lifecycle, event routing, background workers, and shutdown.
- `src/utility/database/libsql/`: shared libSQL schema, queries, SQL translation and Rust storage binding. `src/utility/database/rocksdb/` contains the private RocksDB wrapper and C++ addon; the root `database.ts` compatibility file is removed.
- `helpers/runtime/`: typed configuration, lifecycle, logging, diagnostics, issue references and retention policy.
- `helpers/dashboard/`: private dashboard bridge, guild permissions and dashboard configuration services.
- `helpers/profiles/`: linked profile services and AniList leaderboard calculations.
- `helpers/storage/`: cross-feature outbox, database search and object-storage services; `helpers/storage/backup/` owns backup encryption, backup operations and scheduling.
- `helpers/integration/`: provider clients grouped under `anime/`, `manga/`, `books/`, `gaming/`, `metadata/`, `music/`, and `webnovels/`; shared HTTP, web scraping, and Botasaurus/Firecrawl bridges remain at the integration root.
- `workers/`: the isolated optional Botasaurus Python browser worker and the single-source Rust package that embeds Firecrawl Local.
- `helpers/`: shared domain services, security, embeds, archive/community/custom-role/media helpers.
- `helpers/embeds/`: reusable Discord presentation modules; `helpers/commands/metadata.ts` owns command identifiers and deployment scope metadata.
- `src/commands/`: Discord interaction handlers for 18 guild-configurable feature commands (`discover`, `archive`, `community`, `play`, `profile`, `custom-role`, `music`, `market`, `timeline`, `industry`, `identify`, `exchange`, `relay`, `workshop`, `capsule`, `council`, `expedition`, and `casebook`) plus the protected server-setup command `settings`.
- `src/standalone/`: standalone top-level commands such as `help`, `privacy`, `feedback`, utility commands, and restricted operations commands. Do not fold the documented standalone exceptions into feature commands.
- `src/utility/`: database/native storage packages and their build tooling.
- `src/integrations/`: non-command runtime integrations such as message-based embeds; these are not slash-command modules.
- `src/registry.ts` and `src/deploy-commands.ts`: command inventory and registration.
- `src/tests/`: TypeScript/Node tests, including isolated local libSQL and RocksDB integration tests.
- `web/frontend/`: Next.js App Router frontend and React/TypeScript UI.
- `web/backend/`: Actix Web dashboard server, shared Hyper/Rustls outbound client and authorization boundary.
- `web/picker.html`, `web/picker.js`, `web/picker.css`, `web/theme.css`: browser assets served by the TypeScript Custom Roles picker. The JavaScript file is a browser asset, not a Python/runtime entry point.
- `.env.example`, `package.json`, `tsconfig.json`, `Cargo.toml`, `Dockerfile`, `docker-compose.yml`, `deploy/railway.json`, `deploy/railway.toml`, `deploy/railpack.json`, and `scripts/start.sh`: configuration, builds, and deployment. Legacy Railway Config-as-Code files are retained under `deploy/` for reference.
- `docs/`: current specifications, operation, security, and migration documentation.

The primary Lemegeton 3.0 bot runtime remains Node.js/TypeScript. One isolated optional Python worker is permitted under `workers/`: `botasaurus.py`, `config.py`, `requirements.txt`, and its dedicated Dockerfile. This worker is an external browser service, not a second Discord bot runtime. `workers/firecrawl.rs` is the only project-owned Rust source for the separate `workers` Cargo package. It links the pinned `firecrawl-local` 0.1.1 library directly, exposes its local v2 API only to `helpers/integration/firecrawl-bridge.ts`, binds to loopback with a generated bearer token, forces `FIRECRAWL_CLOUD=off`, and uses `NetworkPolicy::PublicOnly`. The Node bridge passes only a small environment allowlist to the worker. Keep the Firecrawl dependency isolated from the dashboard package; do not restore the external CLI launcher, enable cloud hand-offs, or add another Rust source file. Do not reintroduce `bot.py`, unrelated Python modules, Python virtual-environment launchers, or old Python-only maintenance scripts. Preserve the `web/picker.js` browser asset unless its TypeScript server integration is deliberately replaced.

## 3. Required Engineering Workflow

For every meaningful task:

1. **Understand:** inspect the relevant modules, callers, schemas, config, tests, docs, and git diff before editing.
2. **Scope:** identify the smallest change that satisfies the request. State material assumptions and trade-offs; ask only when ambiguity prevents a reliable implementation.
3. **Plan:** identify the intended files and observable success criteria.
4. **Implement:** make surgical changes. Every changed line must directly support the task.
5. **Verify:** run the narrowest relevant checks, then broader checks where feasible; inspect the final diff.
6. **Report:** name changed files, actual verification results, and remaining limitations.

Do not claim that tests, deployment, live Discord checks, provider calls, or production database operations succeeded unless they were actually executed and the result was observed.

## 4. Scope Control and Repository Hygiene

- Prefer existing helpers, providers, schema patterns, and command implementations over duplicate code.
- Do not add unrequested features, speculative abstractions, dependencies, placeholders, or unrelated refactors.
- Preserve public command names/options, response behavior, configuration compatibility, and stored data unless explicitly asked to change them.
- Remove imports and variables made unused by your own edits; leave unrelated dead code alone.
- Do not commit generated output, local databases, logs, caches, credentials, IDE state, or temporary inspection scripts.
- Keep user-facing text and documentation concise. Do not describe planned functionality as operational.
- Inspect the final diff and ensure only requested files changed.

## 5. Multi-Guild Isolation — Critical

A cross-guild data leak is a serious regression. Every command, database operation, cache, event handler, scheduled worker, and dashboard action must preserve the intended scope.

- Obtain guild context from the Discord interaction or event and validate it before guild-specific work.
- Carry `guild_id` through the full call chain: command/component → service/helper → database operation.
- Scope guild-owned reads, writes, deletes, uniqueness constraints, counts, and scheduled work by guild. Parameterize SQL values.
- Distinguish guild-owned settings/history from deliberately global records and linked external identities. Do not add or remove guild scope mechanically.
- Never expose a guild's channels, role IDs, moderator settings, feature toggles, audit data, or private archive records to another guild.
- Include the relevant guild/user/provider identifiers in cache keys. The Botasaurus worker's jobs and scrape cache must carry their guild/user scope. The Firecrawl Local bridge must not add shared content or cookie caches; keep caller-supplied cookies scoped to each request. Do not globally cache authorization decisions or private settings.
- Ensure one guild's worker failure does not stop processing for other guilds.
- Re-check permissions and record ownership on every privileged component/action, not only when rendering the UI.
- Add focused two-guild tests where practical.

The 3.0 first-run guild retention choice is a required gate: normal guild functionality stays locked until the authorized inviter or a member with Manage Server selects `delete` or `retain`. An unavailable-guild event must not be treated as a confirmed departure. Unset or invalid policy must never cause deletion. Preserve the configured retention semantics, retry behavior, and policy record across rejoin.

## 6. libSQL, RocksDB, and Data Access

Use the shared libSQL implementation under `src/utility/database/libsql/`; import its API from `src/utility/database/libsql/database.js`. Do not reintroduce the root `database.ts`, create a second database client, or create a separate dashboard database.

- Keep libSQL schema, SQL translation, the Rust storage crate, and the napi-rs binding under `src/utility/database/libsql/`. Keep the RocksDB wrapper, binding, and C++ addon under `src/utility/database/rocksdb/`.
- The Actix Web dashboard backend must use the same shared Rust storage crate and the same `LIBSQL_PATH` as the bot. `DASHBOARD_SESSION_DB_PATH` is only an optional legacy SQLite import source; do not make it a second active store.
- Keep SQL parameterized and use the shared transaction API for related writes. Do not bypass the translator/native layer with ad hoc database drivers.
- Preserve existing schema, stable IDs, foreign-key relationships, JSON/array fields, uniqueness, guild isolation, and idempotent initialization.
- Keep media object bytes in the RocksDB addon under `src/utility/database/rocksdb/`; keep object metadata, guild scope and authorization in libSQL.
- RocksDB operations must remain asynchronous/non-blocking, bounded, chunked where necessary, and verify object size and SHA-256 metadata before returning private data.
- Keep local database, RocksDB and backup paths persistent and private. Never put credentials or object bytes in source control or logs.
- Backups must bundle a libSQL snapshot and RocksDB checkpoint, verify size/digest and component integrity, and never overwrite live stores as part of verification.
- Keep database-specific code directly inside `src/utility/database/{database-name}/`. Do not create a nested `src/` directory inside a database package; Rust crates must point their library root directly to `lib.rs` in `Cargo.toml`.
- Preserve compatibility for legacy Discord attachment storage where it is still explicitly configured. Do not add S3, PostgreSQL or a separate active SQLite store back into the Lemegeton 3.0 runtime.
- Add focused tests for repeatable schema setup, transaction rollback, multi-guild scoping, object read/write/delete, chunking, cleanup and backup integrity.


## 7. TypeScript, Discord.js, and Runtime Behavior

- Follow the installed TypeScript and discord.js versions and neighboring code conventions. Check current types and APIs rather than relying on discord.py-era patterns.
- Use `async`/`await` for network and database I/O. Reuse existing provider clients, timeouts, and lifecycle management.
- Handle provider timeouts, malformed/empty results, rate limits, Discord permission failures, expired interactions, and deleted channels/messages.
- Acknowledge interactions before Discord's deadline; use the correct reply/defer/edit/follow-up state.
- For buttons, selects, modals, and autocomplete, validate guild, user, permission, and current record ownership server-side.
- Keep command logic in the appropriate `src/` command module; provider logic belongs in helpers. Keep `src/integrations/` for runtime integrations that are not slash commands.
- Preserve the 18 guild-configurable feature commands, keep `/settings` as the protected server-setup command, and retain separate `/help`, `/privacy`, and `/feedback` command modules.
- Use the shared diagnostic issue recorder for genuine command/component/runtime failures. Expected validation failures and intentional fallbacks are not errors.
- Preserve the 40-character lowercase hexadecimal SHA-512-derived issue-reference contract documented in `docs/ISSUE_REFERENCE_FORMAT.md`. Keep the generator, database constraint, /log and /feedback flows, and tests aligned. Do not replace it with a sequential ID, timestamp, UUID, or a different-length hash.
- Do not expose stack traces, SQL internals, tokens, or unredacted exception context to Discord users.

## 8. Media Providers and Recommendations

- Reuse existing AniList and Steam integrations and the current IGDB, TMDB, and Google Books helpers.
- Keep provider-specific parsing and request logic in provider helpers, not slash-command modules.
- Preserve stable provider IDs, source URLs, and provenance. Clearly distinguish provider data, community-sourced links, recommendations, and unverified exact-title matches.
- Never infer an adaptation, sequel, rating, release date, creator credit, or story chronology from title similarity alone.
- Missing metadata must remain missing or be labelled unknown; do not fabricate it.
- Do not add personal watching/reading/playtime tracking or progress ledgers.
- There is no API-only rule. For sources explicitly requested by the user or required by a feature, investigate the best available integration path: official or licensed APIs, documented feeds, public datasets/exports, MediaWiki APIs, permitted public-page extraction/scraping, and manual/source-link verification.
- Scraping is a permitted implementation option when the source's terms allow automated retrieval. Do not reject a source solely because it lacks an official API; assess a documented access method and record it in the source registry.
- Never describe an unverified source as scrapeable or an API as available. Source-specific permission, access method, attribution, licence, rate limits and fallback must be checked before enabling an adapter.

## 9. Dashboard and Browser Security

- The frontend is Next.js/React/TypeScript under `web/frontend/`; the backend is Actix Web under `web/backend/`, with Hyper 1 + hyper-rustls/Rustls 0.23 for outbound requests.
- Keep Discord OAuth, session validation, CSRF/origin checks, guild authorization, and privileged mutations on the server side. Never trust client-supplied guild IDs or permission claims.
- Runtime logs and bot-wide integration status are restricted to the configured bot owner or a registered developer in `bot_developers` (the legacy Rust `isBotModerator` helper is a compatibility check for those privileges). Administrators do not inherit developer-only diagnostics access. Recheck that authority in the Rust API on every request; a frontend bootstrap flag may only hide navigation and must never authorize access.
- Never expose bot tokens, OAuth secrets, bridge secrets, database credentials, raw environment values, or unbounded logs to the browser.
- Keep bridge and picker listeners private/loopback; preserve the Rust authorization boundary and proxy contract.
- Validate external URLs before server-side fetches; reject private/local destinations and unsafe redirects.
- The Custom Roles picker static assets are served by the TypeScript picker server and proxied through Rust. Keep their route, content types, CSP, and asset paths aligned when changing them.

## 10. Security, Privacy, and Scraping

- Treat Discord input, provider responses, dashboard input, uploaded files, and scraped content as untrusted.
- Validate and authorize role changes, moderation, linking, exports, configuration writes, and deletion on the server.
- Limit file size, image dimensions, image formats, request duration, concurrency, and retry counts according to existing helpers.
- Select the best available source-access method for each integration: official API, licensed API, documented feed, public dataset/export, MediaWiki API, permitted public-page extraction or scraping, or manual/citation-only verification. Do not impose a blanket API-first/API-only restriction. When an API is absent or materially incomplete, evaluate public-page extraction and other source methods instead of silently abandoning the source.
- Public-page extraction and scraping are permitted options when the source's access terms allow automated retrieval.
- Cloudflare challenge handling defaults to enabled for requests routed through the isolated Botasaurus worker (`cfBypass` defaults to `true`); a request may explicitly set `cfBypass: false` to disable it. Keep Botasaurus stealth/fingerprint mode confined to this worker path, never as a generic HTTP or Chromium fallback. Use this only for public metadata sources whose access terms permit automated retrieval.
- The optional Firecrawl engine is explicitly selected through `ScrapeOptions.engine`; it must remain local-only. The native Rust worker embeds the pinned Firecrawl Local library, forces `FIRECRAWL_CLOUD=off`, drops inherited cloud credentials, and constructs the engine with `NetworkPolicy::PublicOnly`. The loopback v2 API requires its generated bearer token. Never use Firecrawl Cloud fallback, search, Alexandria, saved logins, or private-target overrides through this integration.
- Optional Cloudflare Turnstile solving is disabled unless `CAPTCHA_SOLVER_PROVIDER` is `twocaptcha` or `capsolver` and `CAPTCHA_SOLVER_API_KEY` is configured. Keep challenge wait, poll, and solver timeouts within the validated worker bounds. Other CAPTCHA types, disabled solving, failed challenges, and unresolved challenges must return structured blocked results.
- Provider-approved egress failover MAY retry transient HTTP statuses 408, 425, 500, 502, 503 and 504 through another configured public exit when the provider's published policy or written approval permits it. The transient-status runtime allowlist currently enables this for AniList only. Where written approval explicitly permits independent per-exit rate limits, `rateLimitFailoverProviders` MAY also retry HTTP 429 through another configured exit; this allowlist currently enables AniList only. Each exit uses its own shared Redis request budget and Retry-After cooldown, shared across processes using that exit. Cap attempts at the configured retry limit and number of exits, never revisit an exit during one request, and return the final 429 once eligible exits are exhausted.
- Egress failover MUST NOT shift traffic to evade provider-wide/API-key-wide quotas or unapproved 429/Retry-After and other rate limits. It MUST NOT be used for authentication or login failures, paywalls, private or paid content, user/age/entitlement checks, explicit denials or bans, IP/network blocks, or any other source restriction. Never use leaked credentials or stolen sessions.
- Scrape only the minimum factual metadata needed: names, identifiers, dates, edition/episode/issue references, typed relationships, concise factual attributes and canonical source links. Do not mirror complete articles or reproduce books, chapters, comics, scripts, episodes, artwork, audio or other protected media. Public visibility is not permission to republish protected content.
- Keep scrapers asynchronous and source-specific but bounded: descriptive User-Agent/contact details where appropriate, per-host concurrency limits, request throttles, timeouts, response-size limits, caching, and conditional requests when supported. Do not retry generic access-denied or provider-wide rate-limit responses. The explicitly approved per-exit 429 path above applies only to its provider allowlist and does not change scraper or webnovel blocked-result handling; the Cloudflare challenge path above remains the only scraper challenge-handling exception.
- Validate and sanitize scraped HTML, wiki markup, API data and source URLs as untrusted input. Use existing SSRF protections and reject private/local destinations and unsafe redirects before fetching user-supplied URLs.
- Store provenance per fact: source name, canonical URL, source/provider ID, retrieval timestamp, access method, source revision/version where available, licence/attribution note and review status. Preserve conflicting assertions rather than silently merging or guessing.
- Keep data collection minimal and honor guild/member deletion rules. Do not delete historical community contributions, feedback, or diagnostics as a side effect of unrelated member cleanup.
- Use bounded structured diagnostics and recursive secret redaction; never include secrets in logs or issue attachments.

## 11. Tests and Verification

Discover the actual tests and workflows before changing verification infrastructure. Current 3.0 checks include:

- `npm run typecheck`
- `npm test` (builds TypeScript and runs `dist/src/tests/*.test.js`)
- `npm run build`
- `npm run typecheck --prefix web/frontend`
- `npm run build --prefix web/frontend`
- `cargo test --manifest-path web/backend/Cargo.toml`
- `cargo fmt --manifest-path web/backend/Cargo.toml -- --check`
- `bash -n scripts/start.sh`
- `docker compose config --quiet`
- `docker build --tag lemegeton:local .`

Run only the checks relevant to the patch, then broaden when practical. TypeScript integration tests use isolated local libSQL and RocksDB directories. For changes to the isolated worker only, validate Python syntax with `python -m compileall workers` and verify its container configuration; do not reintroduce Python tests or runtimes for the bot itself. State when live Discord credentials, external provider access, live storage data or a real deployment environment are unavailable.

## 12. Documentation and Completion

Update docs when behavior, setup, commands, dependencies, environment variables, permissions, schema, retention, or deployment changes. Keep `README.md`, `docs/README.md`, dashboard/deployment guides, and the migration audit consistent with the actual source and CI workflows.

Before reporting completion, complete the applicable checks in the root `CONTRIBUTOR_CHECKLIST.md` and report any remaining limitations.

When current code, docs, and source-branch behavior disagree, trace the implementation and callers. Do not silently assume the old Python behavior is still intended or that every old feature belongs in Lemegeton 3.0.


## 13. Artifact protection

Use the repository's configured build-time protection for high-value code and shipped artifacts.

- Before changing security-sensitive logic, inspect its entry points, callers, mutable state, authorization checks and data formats.
- Apply protection only to real, reachable code paths. Prioritize Discord entitlements and moderation, guild data ownership, retention and deletion, archive storage, dashboard OAuth/session/CSRF/guild authorization, bridge and picker token authority, and provider access control.
- Do not apply transformations indiscriminately to UI components, formatters, static data, test fixtures, generated files or unrelated helpers. Do not add fake security APIs, unused folders or decorative code. Keep application behaviour and multi-guild isolation unchanged.
- Run the configured protection checks and affected project tests after changing protected code. If a required tool is unavailable, report that rather than claiming the check ran.
- Protect only shipped artifacts. The Docker build hardens the Next.js export and Rust dashboard binary, adds native Rust protection to the shared libSQL storage layer, adds C/C++ protection to the RocksDB addon, and seals the compiled Discord bot output before packaging. Never harden or overwrite source files.
- Keep secrets out of browser bundles and binaries. Obfuscation and integrity checks are defence in depth, not encryption or a replacement for server-side authorization. Review readable secrets, skipped artifacts, self-seal coverage and runtime overhead before shipping.
- A failed equivalence test, missing artifact, failed hardening report, or failed project test is a release blocker; do not silently package a partially protected build.

## 14. Design System Authority

- Read `docs/DESIGN.md` before creating or materially changing any user-facing interface, component, embed, dashboard page, responsive layout, icon treatment, motion or visual asset.
- `docs/DESIGN.md` is the normative source of truth for visual design: principles, color roles, typography, spacing, geometry, responsive behaviour, component presentation, motion and accessibility requirements.
- The executable web implementation lives under `web/frontend/src/components/visual/` (`Tokens.ts`, `Typography.ts`, `Motion.ts`, `fonts.ts`, `styles.css`, and `ThemeProvider.tsx`). Shared Tailwind theme, global component styles and responsive rules belong in `styles.css`; font declarations use `next/font/local`. Export individual tokens and keep the design specification authoritative.
- Discord is a separate platform expression: use `helpers/embeds/color-palette.ts`, `helpers/embeds/core.ts`, and `helpers/emoji.ts` for the established embed palette, builders and emoji registry. Do not apply browser-only styling rules mechanically to Discord-native components.
- `docs/UX_GUIDELINES.md` remains authoritative for interaction contracts and product behaviour. Resolve overlap by using `docs/DESIGN.md` for visual rules and UX_GUIDELINES for interaction semantics.
- Do not invent a universal grid or token value that is absent from the implementation. Document component-specific geometry as component-specific.
- When design code and `docs/DESIGN.md` disagree, update both in the same change and keep `docs/README.md`, `web/README.md`, and `assets/design-system-map.svg` / `assets/design-principles-map.svg` synchronized.
- Treat decorative Three.js/WebGPU output as nonessential; semantic HTML owns all content, interaction, focus and accessibility. Preserve WebGL2/static fallbacks and reduced-motion behaviour.
- Before completion, verify relevant responsive breakpoints, keyboard/focus behaviour, touch targets, reduced motion, truthful loading/error/empty states and server-side authorization. A visual treatment never substitutes for a security check.

## 15. Documentation quality and versioning

- Keep prose direct, human and concise. Use plain English, active voice, short paragraphs and descriptive headings. Remove repeated introductions, filler, generic claims and copy that does not help someone use, maintain or review the system.
- Keep one authoritative explanation for each contract and link to it from other documents instead of copying it. Keep the docs index and links current.
- Never shorten away security requirements, data boundaries, commands, configuration keys, recovery steps, legal obligations, provider attribution or evidence needed to operate the system.
- Read the relevant docs before changing code; update those docs when behaviour, setup, APIs, architecture, deployment or security contracts change.
- Use the existing design system and local fonts. Do not add Google Fonts, visual clutter, decorative cards or unnecessary animation. Keep the interface restrained, responsive, accessible and consistent with the monochrome Lemegeton direction.
- For architecture diagrams and SVGs, follow the editorial hierarchy, clear geometry, meaningful spacing, accessible labels and no-shadow approach in https://github.com/cathrynlavery/diagram-design. Prefer a concise diagram only when it explains more than prose or a table.
- Lemegeton-owned package and project version metadata must be 3.0.0 (displayed as 3.0). Do not change third-party dependency versions to match the project version.
- Put contributor and release checkboxes in the root `CONTRIBUTOR_CHECKLIST.md`; do not recreate standalone checklists in individual docs.


## Additional user-level requirements

- Inspect the repository, branch, root and nested `AGENTS.md` files, relevant docs, source files, callers, manifests and tests before editing.
- Work directly on `lemegeton-v3`. Do not create a branch, a parallel pull request or changes to `multi_guild`; the existing migration PR is the only PR for this work.
- Make the smallest complete change. Avoid speculative features, placeholder integrations, generic frameworks and unnecessary dependencies. Preserve existing behaviour and multi-guild isolation.
- Keep source ownership clear: provider adapters own provider details; shared egress/HTTP/cache policy stays in the shared integration layer; Discord callbacks stay thin; reusable domain work stays in helpers.
- Maintain the existing TypeScript/Discord.js, Rust/Actix Web, Hyper/Rustls, libSQL, RocksDB, Moka, Redis and redb architecture. Do not replace or duplicate these systems without an explicit request.
- Lemegeton is a Discord community and media-discovery bot, not a personal watch/read/play tracker. Do not add private libraries, progress tracking or speculative media categories.
- Use a restrained, premium, mostly monochrome visual language inspired by Nothing OS. Use local fonts only, strong typography, meaningful spacing, minimal surfaces, accessible controls and purposeful motion.
- Use documented sources and user-approved access methods. Retryable egress failover is permitted only for source-approved transient statuses or explicitly approved per-exit 429 handling, remains provider-allowlisted and uses shared per-exit quotas/cooldowns with bounded retries.
- Keep documentation accurate and human. Preserve technical facts, legal terms, provider provenance and security detail; remove repetition and filler, not necessary constraints.
- Use the root `CONTRIBUTOR_CHECKLIST.md` for every PR and update it when a new cross-cutting check is introduced.
- Before reporting completion, inspect the final diff, run relevant tests and checks, inspect CI, and state what did and did not run. Never claim an unexecuted check passed.
