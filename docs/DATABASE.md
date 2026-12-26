# Database Guide

This guide describes the storage architecture implemented on `lemegeton-v3`. Lemegeton uses a local libSQL database for authoritative structured application data, a separate private RocksDB store for binary media objects, and an explicitly disposable three-tier cache for derived data. The cache never replaces either durable store.

<p align="center">
  <img src="../assets/database-storage-architecture.svg" alt="Lemegeton data architecture: TypeScript bot and Rust dashboard use a shared three-tier Rust cache for derived data, while libSQL remains authoritative and RocksDB stores private binary media." width="100%" />
</p>

## 1. Storage decisions

| Store | Primary responsibility | Owner / interface |
|---|---|---|
| libSQL | Guild configuration, member/profile associations, moderation and audit records, media metadata and relationships, community features, scheduled work, and operational state | Rust `lemegeton_storage` crate with a TypeScript facade for the bot |
| RocksDB | Private media-object bytes and their chunk metadata | C++ `node-addon-api` binding with a TypeScript wrapper in the bot |
| Cache tiers | Rebuildable metadata and short-lived derived values; never authoritative | Rust `CacheManager`; N-API facade for the bot and direct crate integration for the dashboard |
| Backup bundle | Recoverable libSQL snapshot plus RocksDB checkpoint and verification metadata | Existing Data & Backup Centre and backup helpers |

**PostgreSQL is not the active v3 database.** The current runtime opens a local libSQL file. Some schema and query strings retain a PostgreSQL-shaped syntax for compatibility; `toLibSqlSql()` translates a supported subset before execution. It is not a general PostgreSQL compatibility layer and must not be treated as one.

The dashboard Rust service and the TypeScript bot use the same Rust storage crate for libSQL. The bot's RocksDB native addon is a separate binary-object path; do not assume the dashboard opens or manages RocksDB directly.

## 2. Runtime topology and ownership

### libSQL call path

1. Bot domain code calls the public TypeScript functions in `src/utility/database/libsql/database.ts`.
2. `database.ts` delegates to `libsql-client.ts`, which translates SQL and serializes parameters/results.
3. `libsql-client.ts` loads the compiled `lemegeton_storage.node` N-API module.
4. The Rust N-API crate calls the shared `lemegeton_storage` crate.
5. The storage crate manages local libSQL connections, transactions, integrity inspection, and snapshots.
6. The dashboard Rust/Actix Web backend uses that shared Rust crate for the same database file.

The TypeScript facade is the normal bot application API. Feature commands should not load the native addon directly or create another database connection.

### Three-tier cache path

The cache is a disposable read-through/write-through optimization. It has one Rust implementation under `src/utility/database/Redis`; the bot uses its N-API facade and the Rust dashboard uses the crate directly. The bot opens all configured tiers with `CacheManager::open()`. The dashboard currently constructs `CacheManager::new()`, so it uses process-local Moka and optional shared Redis only; it does not open the redb L3 file.

1. **L1 — Moka:** per-process memory, weighted by key and payload size and bounded by `CACHE_L1_MAX_BYTES`. Expired entries are rejected even if an eviction has not yet run.
2. **L2 — Redis RESP3:** optional shared tier for the bot and dashboard processes. A Tokio connection manager multiplexes concurrent commands and reconnects after an established connection is interrupted. Initial connection is lazy, so a Redis outage does not block application startup.
3. **L3 — redb:** optional bot-process-local disk fallback, independent of Redis, Moka, libSQL and RocksDB. It is bounded by `CACHE_L3_MAX_ENTRIES` and `CACHE_L3_MAX_BYTES`, stores expiry envelopes, and is safe to delete at any time. When a configured entry or byte limit is crossed, expired and soonest-to-expire entries are removed first. Pruning restores roughly ten percent of capacity as headroom so ordinary writes do not rescan the full table.

Reads check L1, then Redis L2, then redb L3 where configured. A lower-tier hit promotes the entry into the faster tiers. Writes populate every configured tier; a failed optional tier increments diagnostics without failing the application operation. Redis connection attempts and individual commands are time-bounded by `CACHE_REDIS_CONNECT_TIMEOUT_MS`; a timed-out command drops the affected manager and enters a short retry cooldown, while the Redis connection manager handles ordinary reconnects after established connections are interrupted. TTL is stored in the cache envelope and applied to Redis as well. Namespace invalidation selectively removes matching keys from the current process's L1, Redis and redb. It does not publish a cross-process invalidation message: other processes' Moka entries remain until their individual TTL expires, so values shared across processes must use short TTLs or be explicitly reread through an authoritative path.

The public TypeScript facade is `src/utility/database/Redis/cache.ts`: `openCache`, `cacheGet`, `cacheSet`, `cacheDelete`, `cacheInvalidateNamespace`, `cacheAllowRateLimit`, `cacheStats`, and `closeCache`. Feature code must not open Redis connections or issue Redis commands directly. The dashboard uses `CacheManager` directly for its public aggregate status snapshot.

Current integrations deliberately cache only public provider metadata and derived aggregate health:

| Data | TTL | Cache behaviour |
|---|---:|---|
| AniList public GraphQL catalogue/search/airing data | 900 s | Explicit POST read cache keyed by a SHA-256 hash of the GraphQL query and variables. |
| Spotify public catalogue reads | 900 s | GET response cache; the OAuth bearer token is never stored. |
| YouTube public catalogue reads | 600 s | GET response cache; API key parameters are excluded from the cache identity. |
| SoundCloud public catalogue reads | 900 s | GET response cache; bearer tokens are never stored. |
| IGDB game/company/genre catalogue reads | 1,800 s | Explicit read-only POST cache keyed by endpoint and a SHA-256 hash of the query body; the Twitch token is not cached. |
| TMDB public film/TV metadata | 600 s | GET response cache; bearer token is not stored. |
| Google Books volume/search results | 3,600 s / 1,800 s | GET response cache; API key parameters are excluded from the cache identity. |
| Kitsu search/category metadata | 300 s | GET response cache. |
| MangaDex search metadata / tag catalogue | 300 s / 86,400 s | GET response cache. |
| Open Library work/subject metadata | 600 s | GET response cache. |
| MusicBrainz, Last.fm and Setlist.fm public metadata | 300 s | GET response cache; API key parameters are excluded from the cache identity. |
| Royal Road public RSS metadata | 300 s | GET response cache, bounded to 512 KiB. |
| Wikidata public relationship results | 3,600 s | GET response cache, bounded to 512 KiB. |
| Dashboard public aggregate status snapshot | 10 s | Dashboard process-local/shared cache; response remains `no-store` to HTTP clients. |

The shared provider HTTP cache is opt-in per call site. Its effective lifetime is the lower of the configured TTL and an upstream `s-maxage`, `max-age` or `Expires` freshness limit, reduced by any reported `Age`. It stores only HTTP 200 responses, declines responses marked `private`, `no-store` or `no-cache`, responses with `Set-Cookie` or wildcard `Vary`, and response bodies above 512 KiB. Skipped responses are returned normally to the caller. GET cache keys are SHA-256 hashes of normalized URLs after credential-like query parameters and URL credentials/fragments are removed. Generic POST responses are never cached; AniList and IGDB opt into their specific read-only catalogue POST paths with request bodies hashed before storage. API keys and bearer tokens are not stored in cache values or raw cache keys.

Guild feature-availability settings and all other private guild configuration are always read from libSQL. Discord user/member-specific data is not placed in the shared provider cache. **Authorization is not cached.** Session records, OAuth tokens, consent state, moderator membership, command role/channel policies, Discord permissions and guild-management authorization are resolved through their existing live checks. Do not add these values to cache merely to reduce database or Discord calls. Cache writes never replace libSQL persistence, and a cache miss always falls through to the existing authoritative read path.

The cache exposes L1/L2/L3 hit counts, misses, Redis/redb failures, evictions and rate-limit fallback counts through `cacheStats()`; the internal dashboard health bridge includes these counters without exposing keys or values. Its atomic rate-limit API uses a Redis Lua script when shared Redis is available. When Redis is unavailable it falls back to a process-local Tokio mutex window, which is **not cross-process**. The dashboard request limiter remains on its existing database-backed atomic store and fails closed; it is not replaced by the local fallback. The Custom Roles picker uses the shared Redis limiter for invalid-link attempts and per-guild/member icon fetches. Its shared keys are hashed so IP addresses and Discord identifiers are not present in Redis key names; it falls back to its existing bounded process-local map only when the cache facade is unavailable. The Rust fallback itself caps active keys at 10,000 and fails closed at capacity.

### RocksDB call path

1. Media/archive code validates the object key, input bytes or stream, metadata, and maximum size.
2. `src/utility/database/rocksdb/rocksdb.ts` divides object content into 1 MiB chunks and calls the native store.
3. The C++ addon performs RocksDB operations through `Napi::AsyncWorker`, keeping blocking storage operations off the Node event loop.
4. The object is marked complete only after its chunks and metadata have been checked.
5. The relational record in libSQL remains the source for application ownership, guild association, privacy, provider, content type, size, and digest.

Keep the database metadata and object store lifecycle coordinated. An application-visible asset must not be considered available merely because a partial chunk exists.

## 3. Configuration and filesystem layout

The bot configuration resolves these local paths:

| Variable | Default | Purpose |
|---|---|---|
| `LIBSQL_PATH` | `./data/bot/lemegeton.db` | Shared local libSQL database file |
| `DATABASE_PATH` | Not set | Legacy fallback used only when `LIBSQL_PATH` is unset |
| `ROCKSDB_PATH` | `./data/objects` | Private RocksDB directory |
| `BACKUP_DIRECTORY` | `./data/backups` | Local backup bundle directory |
| `REDIS_URL` | Not set | Optional Redis endpoint; the cache client forces RESP3. Use TLS (`rediss://`) and a restricted Redis ACL in production. |
| `CACHE_L3_PATH` | `./data/cache/lemegeton.redb` | Optional local redb cache file; set it to an empty value to disable L3. |
| `CACHE_L1_MAX_BYTES` | `67108864` | Per-process Moka weighted capacity in bytes. |
| `CACHE_L3_MAX_ENTRIES` | `50000` | Maximum redb cache entries. |
| `CACHE_L3_MAX_BYTES` | `536870912` | Approximate redb key + payload size ceiling. |
| `CACHE_MAX_ENTRY_BYTES` | `1048576` | Maximum serialized entry size. |
| `CACHE_DEFAULT_TTL_SECONDS` | `300` | Default cache lifetime when a caller does not supply a TTL. |
| `CACHE_REDIS_CONNECT_TIMEOUT_MS` | `1500` | Bounded initial/reconnection connection attempt. |

`LIBSQL_PATH` takes precedence over `DATABASE_PATH`. The configuration rejects a network URL for the local libSQL path. The default paths are relative to the process working directory, so production service units and containers must set a stable working directory or explicit absolute paths. The redb cache file is rebuildable and is not included in backup bundles; libSQL and RocksDB remain the recoverable data stores.

Keep all three locations on persistent storage. Restrict filesystem access to the bot/dashboard service account and trusted operators. Do not mount the object store or backup directory into public static assets or a browser-facing web root.

## 4. libSQL application API

The bot-facing public API is in `src/utility/database/libsql/database.ts`:

| Function | Contract |
|---|---|
| `query<T>(sql, values?)` | Executes a parameterized statement and returns `T[]` rows. |
| `queryOne<T>(sql, values?)` | Returns the first row or `null` when no row matches. |
| `transaction(operation)` | Runs a callback against one native transaction; commits when it resolves and rolls back when it throws. |
| `initDatabase(config)` | Opens the configured store and applies the canonical schema/compatibility statements. |
| `backupDatabase(path)` | Writes a local libSQL snapshot using the storage API. |
| `inspectDatabase(path)` | Returns the integrity result and user-table count for a database file. |
| `closeDatabase()` | Closes the active database lifecycle. |
| `backfillAtlasProviderIdentities()` | Fills recognized provider identity fields in existing media relationship rows. |

`query()` returns only the row array. The lower-level query result and transaction client expose `rows`, `rowCount`, and `lastInsertRowid`; do not assume those metadata fields are returned by `query()` itself.

### Parameter binding

Always bind data values through the `values` argument:

```ts
const settings = await queryOne<GuildSettingsRow>(
  "SELECT guild_id, enabled FROM guild_feature_settings WHERE guild_id = $1",
  [guildId],
);
```

The SQL translator converts supported placeholders to the local libSQL parameter format. The example uses a value placeholder; it does not make arbitrary identifier concatenation safe. When a table name, sort direction, or column must vary, choose it from a fixed allowlist before composing the statement.

Do not interpolate user input, provider text, filenames, URLs, or Discord IDs directly into SQL. Treat IDs as strings at TypeScript boundaries; Discord snowflakes must not be converted to JavaScript `number` because they can exceed the safe integer range.

### Transactions

Use the shared transaction API when a logical operation contains multiple dependent writes:

```ts
await transaction(async client => {
  await client.query(
    "UPDATE guild_feature_settings SET enabled = $1, updated_at = CURRENT_TIMESTAMP, updated_by = $2 WHERE guild_id = $3 AND feature_name = $4",
    [enabled, actorId, guildId, featureName],
  );
  await client.query(
    "INSERT INTO dashboard_audit_log (guild_id, actor_id, action) VALUES ($1, $2, $3)",
    [guildId, actorId, "feature-settings-updated"],
  );
});
```

This is illustrative only: use the actual table columns and the existing audit helper for a real feature. The example uses the current `guild_feature_settings` key shape, including `feature_name`, so one change cannot accidentally toggle every feature in a guild. The callback commits on success. A thrown error triggers rollback and is rethrown to the caller. Do not catch and swallow an error inside the callback when that would allow a partial logical operation to commit.

Avoid holding transactions open while waiting for Discord, a provider API, user input, a file stream, or another slow external operation. Do network work before or after the transaction, then keep the transaction bounded to persistence work.

### SQL translation and schema initialization

`src/utility/database/libsql/sql.ts` contains the compatibility translator `toLibSqlSql()`. Current translations include selected PostgreSQL-style placeholders/casts, timestamp and interval expressions, array membership, JSON functions, selected aggregate functions, identity/serial and schema data types, and regex-like operators. This is a deliberately bounded compatibility surface.

- Add a translation only when an actual application query needs it.
- Add a focused regression test in `src/tests/storage-sql.test.ts` for every new translation.
- Prefer native libSQL-compatible SQL for new statements when it remains clear and maintainable.
- Keep canonical schema statements and idempotent compatibility changes in `database.ts`.
- Do not add a competing migration runner or a second schema source.
- Do not rely on unsupported PostgreSQL features simply because a query previously used them. Confirm the translated SQL and test it against a real temporary libSQL database.

Schema setup runs through `initDatabase()`. Preserve safe repeated initialization and existing installations when altering tables, defaults, indexes, or constraints. For a schema change, review old rows, nullability, unique constraints, indexes, background jobs, cleanup paths, and rollback/recovery implications—not only the new write path.

## 5. Data ownership and multi-guild isolation

Structured data is grouped by capability rather than by a universal media model. Current schema families include:

| Family | Representative tables | Ownership notes |
|---|---|---|
| Identity and profiles | `users`, `steam_users`, `profile_preferences` | User links and preferences are scoped by guild where the feature is server-specific. |
| Guild configuration and retention | `guild_feature_settings`, `guild_retention_settings`, `guild_archive_settings` | Guild settings are keyed by `guild_id`; retention behavior follows the configured policy. |
| Archive and shared community content | `community_archive_entries`, `archive_collections`, `archive_trails`, moderation/report/asset join tables | Preserve the creating guild, visibility, moderation state, and private asset association. |
| Community activities | `community_daily_*`, `community_rankings`, `community_tournaments`, `community_seasons`, `community_sessions`, quiz/game tables, discussions, reading nominations | Server-owned activities, votes, participants, schedules, and deliveries remain guild-scoped. |
| Council governance | `council_proposals`, `council_ballots`, `council_votes`, `council_secret_voters`, `council_secret_ballots`, `council_amendments`, `council_evidence`, `council_discussion_posts`, `council_audit_events`, `council_guild_settings` and amendment-merge tables | Proposals and related records are guild-scoped; secret ballot ciphertext is stored separately from voter/receipt metadata and encrypted with the configured deployment key. |
| Workshop collaboration | `workshop_projects`, `workshop_members`, `workshop_sections`, `workshop_revisions`, `workshop_section_dependencies`, `workshop_milestones`, `workshop_revision_reports` | Projects and all collaborators, assignments, dependencies, revisions, reports and milestones retain both project and guild scope. Invitations become active only after acceptance; role and section reviewer checks occur on every mutation. Hidden revisions are omitted from normal views and Markdown compilation. Archive export records the resulting Archive entry ID and does not bypass its moderation flow. |
| Community Exchange | `exchange_requests`, `exchange_request_audience_roles`, `exchange_candidates`, `exchange_candidate_feedback`, `exchange_clarifications`, `exchange_candidate_reports`, `exchange_guild_settings`, `exchange_external_request_hides`, `exchange_external_request_reports`, `exchange_share_audit_events` | Requests, role audiences, optional matching constraints/examples, recommendations, fit notes, feedback and clarifications are guild-scoped. Restricted requests are visible to the owner and members with an assigned server role; every read/write rechecks the role audience. Cross-guild reads require both guilds' opt-in and per-request owner consent, and expose only the bounded request summary without owner/source-guild IDs, role audience, local recommendations, clarifications or matching metadata. Destination hides/reports remain local to that destination; sharing and moderation actions retain guild scope. |
| Custom roles | `custom_role_records`, `custom_role_guild_settings`, pending-removal and archive-snooze tables | Role ownership and destructive lifecycle operations must remain tied to the correct guild. |
| Media graph and discovery | `media_relationship_graph`, `media_link_suggestions`, timeline/provider event and industry/identity tables | Keep provider identity and evidence type distinct from locally inferred matching. Guild-specific edges and suggestions must retain their scope. |
| Notifications and automation | media follow/subscription, notification, release, and automation rule/delivery tables | Due work and delivery claims must not leak across guilds. Include guild scope in queue identity and claim queries. |
| Operations and governance | `issue_logs`, `bot_feedback`, `dashboard_audit_log`, `bot_database_backups`, `planned_features`, `feature_status_history` | Apply the correct user, guild, or bot-operator access policy to each record. |

### Mandatory isolation rules

- Carry the invoking `guild_id` from the interaction or authorized dashboard route through every guild-owned query, service call, background job, and cleanup operation.
- Include guild scope in unique constraints, cache keys, queues, and deduplication identities whenever a record can exist independently in two servers.
- A query that selects by record ID alone is not sufficient for a guild-owned record. Constrain it by both record identity and authorized guild.
- Check the current actor permission before a mutation; a prior UI check or component ID does not authorize a later action.
- Treat a global archive entry, global curation record, or other cross-guild object as an explicit product-level visibility state—not as an accidental omission of `guild_id`.
- Apply retention and deletion policies to dependent records, object bytes, search/index material, and queued deliveries. A row deletion that leaves a private object orphaned is incomplete cleanup.

## 6. Media metadata and RocksDB object contract

The `media_assets` table stores relational metadata such as provider, namespace, bucket name, object key, content type, byte size, SHA-256 digest, privacy flag, uploader, and optional guild association. The corresponding bytes live in RocksDB.

The TypeScript RocksDB wrapper exposes:

| Function | Purpose |
|---|---|
| `openRocksDb(path)` | Opens the configured local directory and rejects symlinks/non-directories. |
| `putRocksObject(key, bytes, metadata)` | Writes a bounded object and finalizes chunk metadata. |
| `putRocksObjectStream(key, source, metadata, maximumBytes?)` | Streams data in 1 MiB chunks, computes SHA-256, enforces a size limit, and removes partial data on failure. |
| `getRocksObjectInfo(key)` | Reads and validates object size, chunk count, and metadata. |
| `readRocksObjectStream(key)` | Streams validated chunks and checks the final byte count. |
| `getRocksObject(key)` | Reads a complete object into memory. |
| `createRocksCheckpoint(path)` | Creates a RocksDB checkpoint. |
| `deleteRocksObject(key)` | Deletes an object's metadata and chunks. |
| `closeRocksDb()` | Closes the active store. |

Current implementation limits and invariants:

- Chunk size: **1 MiB**.
- Default maximum object size: **256 MiB**.
- Object data must be non-empty.
- Keys are limited to 512 characters and reject leading slashes, empty path segments, `.` and `..` segments.
- Stream writes compute SHA-256; metadata validation checks safe sizes, chunk count, and object structure.
- Partial stream writes are deleted when an error occurs.
- The RocksDB directory is created with restrictive permissions and is checked not to be a symlink.

Do not bypass `rocksdb.ts` to write raw keys from feature code. Do not treat metadata supplied by an uploader as trusted. Validate type, size, digest, key, privacy, guild association, and current authorization before exposing an object. Private objects must not receive public static URLs by default.

## 7. Versioned migrations and transactional events

The TypeScript bot owns the application schema through the shared libSQL facade. The ordered migration runner is in **src/utility/database/libsql/migrations.ts** and records version, name, SHA-256 checksum and application time in **database_schema_migrations**.

- Migrations run in one libSQL transaction. A failed statement or checksum mismatch aborts the transaction and leaves the version unapplied.
- Versions must be positive and unique. An application refuses to proceed when it sees a migration version it does not know, rather than silently downgrading the schema.
- The existing idempotent baseline schema remains the compatibility path for older installations; the versioned migration adds the security/reliability tables and triggers without deleting existing rows.
- The Rust dashboard store has its own ordered schema ledger for dashboard-owned tables and applies the authenticated-secret migration transactionally. The shared libSQL file remains the only active database.
- Recovery is roll-forward: restore a verified backup before deploying a binary that requires a newer schema. There is no destructive automatic down-migration.

### Transactional dashboard outbox

**database_event_outbox** records guild-scoped changes in the same SQLite transaction as the table mutation through triggers on guild feature and Archive settings. Events have claim leases, retry backoff, a bounded attempt count, terminal dead-letter state and a unique event ID. The worker claims batches transactionally and acknowledges only the claim token it owns.

Handlers must be idempotent because a process may stop after applying a side effect but before acknowledging the event. An expired processing lease is reclaimed after restart. Each event retains its **guild_id**; handlers validate it before acting. The diagnostics bridge reports pending, processing, delivered, dead-letter and recent failure counts. Unsupported event types are retried and eventually dead-lettered rather than silently discarded.

### Guild-scoped full-text search

SQLite FTS5 indexes approved Archive entries, guild-owned Workshop projects, guild discussions and provider-sourced or guild-owned media relationships. Triggers keep the index aligned with inserts, updates and deletes. Each document records a guild scope; explicitly global Archive/provider records use the reserved global scope. Queries always constrain results to the authenticated guild plus those explicitly global records, and filter by an allowlist of categories. Search results are plain text snippets rendered by React, not HTML.

The Rust dashboard API verifies the signed-in member's current guild authority before forwarding the query to the private bot bridge. The bridge independently resolves the live guild, enforces the first-run retention gate and applies the same guild predicate. Do not query the FTS table directly from feature code or treat a document ID as an authorization token.

## 8. Backups and recovery

The Data & Backup Centre and scheduled worker create an encrypted .tar.gz.enc bundle containing a consistent libSQL snapshot, a RocksDB checkpoint and a versioned manifest.json. The manifest records the libSQL file size and the RocksDB checkpoint's file count and total size. The encrypted archive uses streaming ChaCha20-Poly1305 authenticated encryption; its header records the format and key ID. The database row stores the encrypted bundle's size and SHA-256 digest.

The optional redb cache is intentionally excluded: it contains disposable derived values and is rebuilt from libSQL and provider reads after recovery.

Verification and restore rehearsal:
- checks the encrypted bundle's file type, size and SHA-256 digest;
- authenticates and decrypts the entire stream with the referenced key;
- validates the archive entry paths and requires the manifest, libSQL snapshot and RocksDB checkpoint;
- compares the manifest's component sizes/file count with the extracted components;
- opens the extracted libSQL database and runs its integrity/table inspection;
- opens the extracted RocksDB checkpoint through a separate native handle, without replacing the live store.

The rehearsal uses a disposable temporary directory and never overwrites the active stores. It verifies both storage engines can reopen and pass their component checks; it is not a production cutover or a complete Discord interaction test.

**BACKUP_INTERVAL_HOURS** controls the scheduled cadence (default 24 hours) and **BACKUP_RETENTION_DAYS** controls expiry (default 30 days). At least three verified local recovery points are retained. Expired backups with an uploaded off-site copy are removed remotely first; expired local-only copies may be pruned only while more than three verified local backups remain. Pending/failed off-site copies are not pruned.

Off-site storage is optional and operator-provided through **BACKUP_OFFSITE_URL** and **BACKUP_OFFSITE_TOKEN**. The configured HTTPS endpoint receives a streaming PUT at the bundle object key with a bearer token, encrypted content type and SHA-256 header; DELETE is used only after retention expiry. A 2xx PUT is recorded as uploaded, so the endpoint must validate the supplied digest before acknowledging the write. Keep the token and all active/previous encryption keys outside source control.

For recovery, stop both writers, preserve the current data directory, decrypt/extract to a separate restricted path, verify the manifest and both stores, and follow an owner-approved restore procedure. Never extract over a live data directory. Keep an off-host copy until the restored application has been checked.

For deployment details, see [Data backups](DATA_BACKUPS.md) and [Security architecture](SECURITY_ARCHITECTURE.md) and [Post-quantum cryptography](POST_QUANTUM_CRYPTOGRAPHY.md).

## 9. Database change checklist

- [ ] The actual tables, callers, schema statements, tests, and current deployment paths were inspected.
- [ ] The canonical libSQL module remains the only bot database entry point.
- [ ] Cache entries are derived, TTL-bounded and rebuildable; libSQL remains authoritative.
- [ ] Any guild-scoped derived cache key includes the guild ID; private guild settings, sessions and authorization decisions are never cached.
- [ ] Redis is configured with a private network path, TLS where required, and a restricted ACL; credentials never enter cache keys or logs.
- [ ] L1/L3 capacity and maximum entry size are configured; L3 is excluded from backup/restore.
- [ ] Every value is bound; dynamic identifiers come from a fixed allowlist.
- [ ] Discord IDs remain string-safe at TypeScript boundaries.
- [ ] Guild-owned rows are constrained by guild identity through reads, mutations, cleanup, and async jobs.
- [ ] New uniqueness rules and indexes match real query patterns without breaking existing rows.
- [ ] Migrations are ordered, checksummed, transactional and safe for existing installations.
- [ ] Dashboard writes that need worker effects enqueue a guild-scoped outbox event in the same transaction.
- [ ] Search indexes contain only allowed guild/global records, and every search query enforces guild scope.
- [ ] Transaction boundaries cover related writes without wrapping network or user waits.
- [ ] Object writes are bounded, chunked, validated, and cleaned up on failure.
- [ ] Metadata deletion and RocksDB object cleanup cannot silently diverge.
- [ ] Backup keys are configured and previous keys remain available until dependent backups expire.
- [ ] Backup verification checks the encrypted archive, manifest, libSQL and a separately opened RocksDB checkpoint.
- [ ] Focused translator, schema, multi-guild, outbox, search, encryption and backup tests ran where applicable.
- [ ] Backup and restore limitations are documented honestly.
