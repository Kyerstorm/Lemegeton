# Code Style Guide

This guide defines the conventions for new and changed code in Lemegeton v3. It is intentionally aligned with the current source tree, toolchain, and runtime boundaries. It does not impose a new formatter, linter, framework, or abstraction layer.

<p align="center">
  <img src="../assets/code-style-workflow.svg" alt="Lemegeton code change flow: Discord or HTTP boundary, feature handler, shared domain services, provider and persistence adapters, followed by verification and review." width="100%" />
</p>

## 1. Governing principles

1. **Read before writing.** Inspect the nearest implementation, its callers, configuration, tests, and current documentation. Prefer an established helper or adapter over a parallel implementation.
2. **Make the smallest complete change.** Every changed line should support the requested behavior. Avoid speculative features, one-use abstractions, unrelated cleanup, and cosmetic churn.
3. **Keep ownership visible.** A module should have one understandable reason to change. Commands own Discord interaction orchestration; domain helpers own reusable behavior; integration adapters own provider-specific transport and parsing; storage modules own persistence details.
4. **Preserve contracts.** Keep command names/options, event behavior, provider IDs, database semantics, public routes, and stored data compatible unless a change is explicitly required.
5. **Treat boundaries as untrusted.** Validate Discord input, browser input, provider responses, scraped content, uploaded files, and serialized native values before trusting them.
6. **Prefer explicit behavior.** Use clear names, narrow types, bounded operations, and errors that retain useful context without exposing secrets.

## 2. Toolchain and source conventions

| Area | Current project convention |
|---|---|
| Bot runtime | Node.js `>=22.9.0`, TypeScript, ES modules, discord.js 14 |
| TypeScript module mode | `NodeNext` module and resolution; ES2022 target |
| TypeScript safety | `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `verbatimModuleSyntax`, `noEmitOnError` |
| TypeScript imports | Relative runtime imports use `.js` extensions in source; use `import type` for type-only dependencies |
| Dashboard frontend | Next.js App Router, React, TypeScript under `web/frontend/` |
| Dashboard backend | Rust/Actix Web under `web/backend/`; use the crate's existing dependency and error patterns |
| Native storage | Rust + napi-rs for libSQL; C++ + node-addon-api for RocksDB |
| Tests | Node's built-in `node:test` and `node:assert/strict`; Rust tests use the crate's established test modules |

Use the existing project scripts rather than inventing local commands:

```bash
npm run typecheck
npm test
npm run build
npm run test:scripts
```

For dashboard work, use the commands documented in [Contributing](../CONTRIBUTING.md) and [CI](CI.md), including the frontend typecheck/build and Rust `cargo fmt` / `cargo test` checks where applicable. There is no root ESLint or Prettier script in the current package manifest; do not claim one is required or add a new formatting dependency as part of an unrelated change.

## 3. Naming and formatting

### TypeScript

- Use `camelCase` for variables, parameters, functions, and object properties.
- Use `PascalCase` for classes, interfaces, type aliases, and React components.
- Use `UPPER_SNAKE_CASE` for module-level constants that represent fixed configuration or protocol values; ordinary local values remain `camelCase`.
- Use descriptive kebab-case filenames, such as `provider-http.ts` and `archive-settings.ts`.
- Prefer double-quoted strings, semicolons, two-space indentation, and trailing commas in multiline structures, consistent with the dominant project style.
- Keep imports grouped by external packages, shared helpers, and local modules. Separate type-only imports with `import type` or inline `type` modifiers.
- Keep one exported public concept per module where that improves discoverability; do not create empty `index.ts` forwarding layers without a real API boundary.

```ts
import { query } from "../utility/database/libsql/database.js";

export interface GuildFeatureSettingRow {
  feature_name: string;
  enabled: boolean;
}

export async function getGuildFeatureSettings(guildId: string): Promise<GuildFeatureSettingRow[]> {
  return query<GuildFeatureSettingRow>(
    "SELECT feature_name, enabled FROM guild_feature_settings WHERE guild_id = $1",
    [guildId],
  );
}
```

The example illustrates naming, typing, `.js` import specifiers, and parameterized SQL. Adapt its query to the actual table and schema before use; it is not a new helper that must be added.

### Rust

- Follow `rustfmt` output and the existing crate edition/toolchain.
- Use `snake_case` for modules, functions, methods, and fields; `PascalCase` for types and traits; `SCREAMING_SNAKE_CASE` for constants and statics.
- Keep error conversion explicit at service boundaries. Use the existing `ApiError` / `ApiResult` conventions in Axum handlers rather than leaking arbitrary internal errors into HTTP responses.
- Use `Result` for recoverable failures and propagate context with the existing crate patterns. Do not silently discard errors except where the caller has a documented best-effort cleanup contract.
- Keep async work on the existing Tokio/Axum runtime. Avoid blocking filesystem or database work on request executor threads.

### C++ native addon

- Follow the existing `node-addon-api` style and use the addon's established worker abstraction for blocking RocksDB operations.
- Keep argument validation, bounds, key validation, and error propagation at the JS/native boundary.
- Use RAII and explicit ownership. Do not retain unsafe references to temporary N-API values.
- Do not perform potentially blocking RocksDB operations directly on the Node event loop; use the existing asynchronous worker path.

### SQL

- Use uppercase SQL keywords and readable multiline statements for non-trivial queries.
- Bind every data value. Never concatenate user-controlled values into SQL.
- Keep dynamic table/column/order fragments behind a fixed allowlist; SQL parameters bind values, not identifiers.
- Preserve the existing SQL translation boundary in `src/utility/database/libsql/sql.ts`. Do not add a second SQL dialect translator or bypass the shared libSQL client.
- Use explicit columns instead of `SELECT *` when the selected shape is part of an application contract.

## 4. Dependency direction and module ownership

Follow the existing execution path. A feature handler may depend on domain helpers and public adapter APIs; those lower-level modules must not import Discord command handlers or dashboard pages.

| Location | Owns | Should not own |
|---|---|---|
| `bot.ts` | Client setup, startup/shutdown, event routing, workers, bridge lifecycle | Feature-specific business rules |
| `src/registry.ts`, `src/deploy-commands.ts` | Command inventory and registration | Provider request logic |
| `src/commands/` | Feature command setup, Discord callbacks, validation at the interaction boundary, response composition | Provider HTTP details or large persistence implementations |
| `src/standalone/` | Top-level exceptions such as help, privacy, feedback, and restricted operations | Duplicate versions of feature commands |
| `src/utility/` | Focused bot utilities and shared storage entry points | Unrelated domain features |
| `src/integrations/` | Runtime integrations that are not slash-command modules | Command registration |
| `helpers/` | Reusable domain behavior and shared services | Discord gateway ownership |
| `helpers/integration/` | Provider-specific HTTP, authentication, parsing, and source policy | Discord interaction handling |
| `helpers/media/` | Media-domain matching, provenance, relationships, rendering, and storage orchestration | Provider transport duplicated from adapters |
| `helpers/runtime/` | Configuration, lifecycle support, diagnostics, and operational services | Feature-specific UI callbacks |
| `helpers/dashboard/` | Private bridge and dashboard domain/permission helpers | Browser-side authorization assumptions |
| `web/frontend/` | Dashboard rendering and same-origin API client | Authority decisions or secrets |
| `web/backend/` | OAuth/session enforcement, HTTP validation, guild authorization, private bridge calls | Trusting client-supplied permission claims |
| `tests/` | Observable behavior, boundary contracts, and regressions | Test-only production logic |

**Keep boundaries one-way:** Discord and HTTP handlers translate external input into domain operations; helpers do the work; adapters talk to external providers or storage. Provider adapters return typed, normalized records where useful, but do not force unrelated media categories into an artificial universal schema.

## 5. TypeScript and asynchronous behavior

- Prefer `unknown` plus validation over `any` for untrusted values. Narrow data before reading nested properties.
- Give exported functions and public interfaces meaningful parameter and return types. Avoid redundant annotations on obvious local values.
- Prefer `async` / `await` for network, disk, and database operations.
- Reuse the shared HTTP helper and existing timeout policy. Bound retries, concurrency, response size, pagination, and total work. Retry only operations that are safe to repeat; POST retry requires explicit opt-in in the current provider helper.
- Treat empty provider results, malformed payloads, rate limits, timeouts, missing credentials, and upstream schema drift as normal failure modes.
- Never use an unbounded retry loop, infinite pagination, or an unbounded in-memory result set.
- Keep process-wide state intentional. Include `guild_id`, user identity, and provider identity in cache or queue keys whenever those scopes affect the result.
- Close resources and stop workers through the existing lifecycle; do not add detached background work that outlives shutdown.

## 6. Discord interaction standards

- Derive the actor, guild, channel, and interaction context from the Discord interaction or event. Validate required guild context before guild-owned work.
- Acknowledge interactions within Discord's response deadline. Defer only when the operation needs it; edit or follow up using the correct interaction state.
- For every button, select menu, and modal, re-check the actor, guild, current permissions, feature policy, and target-record ownership when the action is executed. A generated component ID is not authorization.
- Keep server/guild settings scoped from command callback through service and database operation. Do not trust an ID copied from a prior message.
- Distinguish invalid user input and expected absence from genuine operational failures. Expected validation failures should not generate diagnostic issue records.
- Use the shared issue recorder for genuine unexpected failures. Preserve the established 40-character lowercase hexadecimal issue-reference contract; do not invent a different ID format.
- Do not expose stack traces, SQL, file paths, provider credentials, bridge secrets, or raw exception objects in Discord responses.

## 7. HTTP and dashboard standards

- Keep route handlers thin: parse, validate, authenticate/authorize, delegate, and serialize a stable response.
- Use the existing Axum extractor, `ApiError`, `ApiResult`, and middleware patterns.
- Session cookies and OAuth tokens remain server-side. The frontend may hide unavailable controls, but only the backend can authorize a request.
- For state-changing dashboard requests, require the existing same-origin/Origin and CSRF checks; preserve the bounded write rate limit.
- Resolve guild access from the authenticated Discord session and current Discord permissions. Never accept browser-supplied `administrator`, `can_manage_server`, role membership, or bot-moderator claims as authority.
- Keep bot-wide runtime status and logs restricted to registered bot moderators. Re-check the role on each request.
- Keep the bot bridge on loopback and authenticate Rust-to-Node requests with the configured high-entropy secret. Never expose the bridge listener publicly.
- Use bounded JSON bodies, pagination, and export limits. Validate outbound source URLs with the existing public HTTPS and SSRF checks before fetching.
- Return a safe, actionable error message; retain internal diagnostic context only in protected logs.

## 8. Database and storage standards

- Import the canonical database API from `src/utility/database/libsql/database.js` (source file: `database.ts`).
- Use `query`, `queryOne`, and `transaction`; do not open a second DB connection or instantiate another driver.
- Bind values with the existing parameter format. Keep multi-statement writes inside a transaction when they must succeed or fail together.
- Add or change schema statements in the canonical libSQL schema module and cover the behavior with a focused database test.
- Preserve primary keys, foreign keys, uniqueness, indexes, idempotent initialization, and compatibility with existing stored data.
- Include guild scope in guild-owned reads, writes, deletes, uniqueness, cleanup, and background delivery. Global data must be explicitly intended as global.
- Store object bytes in RocksDB and metadata/authorization in libSQL. Validate object keys and sizes; do not send private media bytes through a general SQL row or public endpoint.
- Never log raw uploaded content, tokens, SQL parameters containing personal data, or connection secrets.

The detailed data ownership, schema groups, transaction API, RocksDB object contract, and backup boundaries are in [Database Guide](DATABASE.md).

## 9. Provider and media integration standards

- Keep provider-specific URLs, authentication, query shapes, parsing, retry policy, and source-specific constraints inside `helpers/integration/`.
- Reuse existing provider clients instead of adding a duplicate HTTP implementation.
- Preserve stable provider IDs, canonical URLs, provenance, access method, and retrieval context where the media workflow needs them.
- Distinguish provider facts, provider recommendations, local title matching, and community contributions. Do not merge them into one unsupported assertion.
- Missing metadata remains missing. Do not infer editions, adaptations, credits, release dates, ratings, or chronology from title similarity.
- Treat scraped markup and provider JSON as untrusted. Sanitize output before display or storage and enforce source access, timeouts, response limits, and rate limits.
- Scraping is not automatically prohibited, but each source must be reviewed for permitted access, terms, attribution, and bounded request policy before integration. Do not claim a source is supported until the adapter exists and has tests.

## 10. Tests and verification

Write tests for observable contracts, not only private helper implementation. Prefer a focused regression test for the changed boundary.

- TypeScript tests use Node's `node:test` and strict assertions.
- Use temporary paths and isolated fixtures for local database/object-store tests; never point tests at production data.
- Add two-guild tests when a change affects guild-owned reads, writes, caching, deletion, or background processing.
- Test missing/invalid input, permission rejection, not-found cases, retry bounds, and provider failure where relevant.
- Native storage tests should exercise size/key validation, chunk boundaries, incomplete writes, integrity checks, and checkpoint behavior.
- Dashboard tests should cover session expiry, CSRF/Origin rejection, unauthorized guild access, role rechecks, and private bridge failures where relevant.

Run the narrowest applicable check first, then wider checks where practical. Report what actually ran; do not state that live Discord, OAuth, provider, or production backup behavior passed unless it was exercised.

## 11. Change review checklist

- [ ] The nearest implementation, callers, config, tests, and docs were inspected.
- [ ] The change lives in the module that owns the behavior.
- [ ] No duplicate provider client, database layer, or command registry was introduced.
- [ ] All external data is validated and all data values are parameterized.
- [ ] Guild, user, and record ownership are preserved across the complete call chain.
- [ ] Buttons/modals and HTTP mutations re-check authority at execution time.
- [ ] I/O, retries, pagination, input sizes, and memory use are bounded.
- [ ] Secrets and private content are absent from responses, logs, fixtures, and source.
- [ ] Focused tests and relevant checks ran successfully, or the limitation is recorded.
- [ ] Documentation and environment examples match the actual implementation.
- [ ] The final diff contains only intentional changes.
