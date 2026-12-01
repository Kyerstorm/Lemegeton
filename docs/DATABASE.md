# Database Guide

This guide describes the storage architecture implemented on `lemegeton-v3`. Lemegeton uses a local libSQL database for structured application data and a separate private RocksDB store for binary media objects. These stores have different responsibilities and must be operated together.

<p align="center">
  <img src="../assets/database-storage-architecture.svg" alt="Database architecture: the Discord bot and Rust dashboard share the libSQL storage crate; the bot stores private media bytes in RocksDB while libSQL stores media metadata; both stores are included in backup bundles." width="100%" />
</p>

## 1. Storage decisions

| Store | Primary responsibility | Owner / interface |
|---|---|---|
| libSQL | Guild configuration, member/profile associations, moderation and audit records, media metadata and relationships, community features, scheduled work, and operational state | Rust `lemegeton_storage` crate with a TypeScript facade for the bot |
| RocksDB | Private media-object bytes and their chunk metadata | C++ `node-addon-api` binding with a TypeScript wrapper in the bot |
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
6. The dashboard Rust/Axum backend uses that shared Rust crate for the same database file.

The TypeScript facade is the normal bot application API. Feature commands should not load the native addon directly or create another database connection.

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

`LIBSQL_PATH` takes precedence over `DATABASE_PATH`. The configuration rejects a network URL for the local libSQL path. The default paths are relative to the process working directory, so production service units and containers must set a stable working directory or explicit absolute paths.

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
- Add a focused regression test in `tests/storage-sql.test.ts` for every new translation.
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

## 7. Backups and recovery

The existing Data & Backup Centre creates a compressed `.tar.gz` bundle containing a libSQL snapshot and a RocksDB checkpoint. A `bot_database_backups` metadata record stores the bundle key, size, SHA-256 digest, creator, verification state, and rehearsal result.

Verification covers:

- bundle existence, size, and SHA-256 digest;
- the bundled libSQL integrity result;
- required RocksDB checkpoint manifest files;
- safe extraction and a repeated component integrity check during rehearsal.

A rehearsal extracts into a temporary directory. It does **not** replace the active stores and is not a production restore or cutover test. Failed snapshot, packaging, verification, extraction, or cleanup operations are recorded. Older backups are not automatically deleted.

### Operator recovery boundary

1. Stop the bot and dashboard processes that can write to the stores.
2. Preserve the active data directory and the original backup bundle.
3. Extract the bundle to a separate, restricted path.
4. Verify the libSQL database and RocksDB checkpoint independently.
5. Follow the owner-approved restore procedure; never extract over a live data directory.
6. Start the application against the restored path and verify core interactions, guild isolation, archive access, and scheduled work before retiring the preserved copy.
7. Keep a separate off-host copy until recovery has been validated.

For deployment details, see [Data backups](DATA_BACKUPS.md) and [Security architecture](SECURITY_ARCHITECTURE.md).

## 8. Database change checklist

- [ ] The actual tables, callers, schema statements, tests, and current deployment paths were inspected.
- [ ] The canonical libSQL module remains the only bot database entry point.
- [ ] Every value is bound; dynamic identifiers come from a fixed allowlist.
- [ ] Discord IDs remain string-safe at TypeScript boundaries.
- [ ] Guild-owned rows are constrained by guild identity through reads, mutations, cleanup, and async jobs.
- [ ] New uniqueness rules and indexes match real query patterns without breaking existing rows.
- [ ] Initialization is safe for existing databases and repeated startup.
- [ ] Transaction boundaries cover related writes without wrapping network or user waits.
- [ ] Object writes are bounded, chunked, validated, and cleaned up on failure.
- [ ] Metadata deletion and RocksDB object cleanup cannot silently diverge.
- [ ] Focused translator, schema, integration, and backup tests ran where applicable.
- [ ] Backup and restore limitations are documented honestly.
