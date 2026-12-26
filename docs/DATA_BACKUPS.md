# Database backups

The Data & Backup Centre is available through /settings action:data-backups only to bot moderators in the configured operations server. The bot starts its backup scheduler after libSQL initializes, before Discord login, so scheduled backups do not depend on gateway readiness.

## Storage and encryption

- LIBSQL_PATH points to the shared local libSQL database used by the bot and Rust dashboard.
- ROCKSDB_PATH points to the private RocksDB object store.
- BACKUP_DIRECTORY selects the local directory for backup bundles; the default is ./data/backups.
- DATABASE_ENCRYPTION_KEYS is a comma-separated key ring in key-id:64-hex-character-key form. Up to eight keys may be retained.
- DATABASE_ENCRYPTION_ACTIVE_KEY_ID selects the key used for new records and backups. Keep every previous key until every session or backup encrypted with it has expired or been re-encrypted.

Generate an independent 256-bit key with openssl rand -hex 32. Store the complete key ring in the bot and dashboard backend secret environments. Do not commit keys, copy them into the frontend environment, or log them. The dashboard backend refuses to start without a valid active key ring; the bot validates the same configuration at startup.

Each encrypted .tar.gz.enc bundle contains:
- a consistent libSQL snapshot;
- a RocksDB checkpoint;
- manifest.json, with the backup format/version, libSQL snapshot size, and RocksDB file count and total size.

The new LMBACK02 bundle creates a random 256-bit data key, wraps it with FIPS 203 ML-KEM-768, then encrypts/authenticates the tar stream with ChaCha20-Poly1305. HKDF-SHA-512 derives context-separated AEAD keys for the KEM envelope. The authenticated header binds the format marker, key ID, KEM ciphertext, wrapped data key and file nonce. The LMBACK01 reader remains for old backups encrypted with DATABASE_ENCRYPTION_KEYS. The metadata row records the encrypted bundle's byte size, PQC key ID and SHA-256 digest. The optional redb cache is not backed up because it is disposable.

## Schedule, off-site copies and retention

- BACKUP_INTERVAL_HOURS sets the schedule (default: 24 hours).
- BACKUP_RETENTION_DAYS sets the expiry age (default: 30 days).
- A minimum of three verified local recovery points is retained.
- Expired off-site copies are deleted before their local copies. Pending/failed uploads remain local and are not pruned.

Off-site storage is opt-in. Configure BACKUP_OFFSITE_URL and BACKUP_OFFSITE_TOKEN to an operator-managed HTTPS object endpoint. For each encrypted bundle Lemegeton sends a streaming PUT at the object key with:
- Authorization: Bearer token;
- Content-Type: application/vnd.lemegeton.encrypted-backup;
- X-Content-SHA256: the encrypted bundle digest.

The endpoint must verify the digest before returning a successful 2xx response. Retention uses DELETE at the same object key; a 404 is treated as already deleted. Redirects are rejected. The remote URL must not embed credentials or query strings. The bearer token must be at least 32 bytes.

## Verification and restore rehearsal

Create, Verify and Rehearse all work against a separate encrypted bundle; no rehearsal step writes over the active data stores.

Verification checks:
1. encrypted file existence, size and stored SHA-256;
2. authenticated decryption with the key ID in the header;
3. archive entry paths and required manifest/database/object-store members;
4. manifest file size, RocksDB file count and RocksDB total bytes;
5. the extracted libSQL integrity result and table inspection;
6. that the extracted RocksDB checkpoint can be opened and closed through a separate native handle.

Run the repository acceptance command against a real backup record with `BACKUP_ID=<backup-uuid> npm run acceptance:storage-restore`. It builds the current TypeScript runtime, opens the configured libSQL metadata store, verifies the encrypted archive, then extracts the bundle into a private temporary directory and removes it afterward. The verifier checks the restored libSQL integrity and opens/verifies the RocksDB checkpoint through a separate native handle. It records verification and rehearsal outcomes against that backup record; it does not overwrite the active database or object store. It is not a production cutover, a live Discord integration test, or a full end-to-end application restore. Keep those as deployment acceptance checks.

See [Post-quantum cryptography](POST_QUANTUM_CRYPTOGRAPHY.md) for ML-KEM key setup and rotation.

## Recovery boundary

1. Stop the bot and dashboard processes that can write to the stores.
2. Preserve the active data directory and original encrypted bundle.
3. Decrypt and extract to a separate, restricted path.
4. Verify the manifest, libSQL integrity and RocksDB checkpoint.
5. Start the application against the restored path and verify core interactions, guild isolation, Archive access and scheduled work.
6. Keep the preserved data directory and an off-host encrypted copy until the restored application is accepted.

Never extract a backup over a running data directory. A missing historical key makes the corresponding backup/session envelope unrecoverable; restore the key from the operator's secret store before attempting recovery.
