# Post-quantum cryptography

![Lemegeton PQC architecture](../assets/post-quantum-cryptography.svg)

This document is the implementation and operations reference for Lemegeton's post-quantum cryptographic layer.

## Scope and design decision

Lemegeton uses a shared Rust cryptographic implementation for the Discord bot and Rust dashboard. The implementation uses NIST-standardized post-quantum primitives for new key establishment and signatures, and a conventional authenticated-encryption algorithm for bulk data.

| Purpose | Primitive | Standard / construction |
|---|---|---|
| Post-quantum key encapsulation | ML-KEM-768 | NIST FIPS 203 |
| Post-quantum signatures | ML-DSA-65 | NIST FIPS 204 |
| Secret derivation | HKDF with SHA-512 | RFC 5869, HMAC-SHA-512 |
| Bulk authenticated encryption | ChaCha20-Poly1305, 256-bit key | RFC 8439 |
| Legacy recovery | V1 ChaCha20-Poly1305 envelopes | Read-only compatibility |

**RSA-2048 is not post-quantum cryptography.** RSA-2048, ECDH and classical signatures are vulnerable to a sufficiently capable cryptographically relevant quantum computer. Lemegeton does not add RSA-2048 as a supposed post-quantum replacement. ML-KEM is used for key encapsulation; ML-DSA is used for signatures. Neither should be confused with the bulk cipher.

The implementation is backed by the pinned `aws-lc-rs = 1.19.0` provider. AWS-LC supplies the maintained C/C++ implementation and its platform-optimized assembly paths behind the safe Rust API. Lemegeton does not hand-write cryptographic assembly or implement cryptographic primitives itself.

## Architecture

![PQC data and integration flow](../assets/post-quantum-cryptography.svg)

The code path is deliberately shared:

1. `src/utility/database/libsql/rust/storage/pqc.rs` implements ML-KEM-768 key rings, encapsulation/decapsulation, HKDF-SHA-512 derivation and the PQC2 envelope.
2. `src/utility/database/libsql/rust/storage/crypto.rs` composes the PQC value cipher, V1 recovery reader and ML-DSA-65 signing API.
3. `src/utility/database/libsql/rust/node-addon/lib.rs` exposes the same Rust engine through N-API.
4. `src/utility/database/libsql/libsql-client.ts` defines the typed native boundary.
5. `helpers/security/pqc.ts` is the bot's typed application facade.
6. The Rust dashboard depends directly on `lemegeton-storage`; it does not duplicate cryptography in Rust backend handlers.

The same implementation is used for dashboard session/OAuth storage, RocksDB object data, and encrypted backup data keys. New writes do not introduce a second crypto provider or a second master key system.

## Envelope construction

### 1. Key encapsulation

For an encrypted value, ML-KEM-768 encapsulates to the configured recipient public key. The operation returns:

- a KEM ciphertext to store with the envelope;
- a shared secret that the recipient can reproduce using its private key and ML-KEM decapsulation.

The configured key ring retains an active key pair and previous key pairs needed to decrypt older values. The maximum retained key-ring size is eight key pairs.

### 2. Context-specific derivation

HKDF-SHA-512 derives a 256-bit ChaCha20-Poly1305 key from the ML-KEM shared secret. The HKDF info includes a versioned domain label, key ID and the application context. Different records and purposes therefore derive independent AEAD keys even when they use the same ML-KEM recipient key.

The existing SHA-512 helper in `helpers/security/crypto-random.ts` is for unbiased random selection. It is not encryption and is not substituted for HKDF. SHA-512 is used by this layer specifically through HMAC-SHA-512 inside HKDF.

### 3. Authenticated encryption

ChaCha20-Poly1305 encrypts the payload. The associated data binds the format version, recipient key ID and stable application context. Changing the record context, key ID, nonce, KEM ciphertext or payload causes authentication to fail.

New values use the versioned format:

```text
pqc2.<key-id>.<kem-ciphertext>.<nonce>.<ciphertext-and-tag>
```

All binary fields use unpadded base64url. The format is versioned so future algorithms and migrations can be introduced without ambiguous decoding.

## Input limits

The shared Rust envelope API and N-API boundary cap plaintext secrets at 64 MiB and cryptographic contexts at 256 bytes. PQC2 and legacy envelope parsers reject oversized encoded fields before base64 decoding, then enforce the fixed ML-KEM ciphertext, ChaCha20-Poly1305 nonce and authentication-tag lengths. These bounds are input-safety limits, not recommended payload sizes; large application objects should continue using the existing chunked object-storage path.

## Post-quantum signatures

The shared Rust cipher exposes ML-DSA-65 signing and verification for application attestations. The message is domain-separated and binds the caller-supplied context and length-delimited payload. Signatures use a versioned `mldsa65.v1` envelope and verification is tied to the key ID.

The ML-DSA seed is derived from the existing 256-bit legacy key ring with a dedicated HKDF-SHA-512 salt and context. This keeps the signature key derivation separate from V1 data decryption and the ML-KEM key ring. Keep the corresponding legacy key ID while signatures or historical verification records depend on it. Do not treat ML-DSA as an encryption algorithm or use signatures as a substitute for authorization.

## Storage integrations

### Dashboard sessions and OAuth state

The Rust dashboard stores access/refresh tokens, CSRF/session data, browser nonce and PKCE verifier as context-bound encrypted payloads. Session IDs and OAuth state tokens are SHA-256 hashed for database lookup; SHA-256 is used as a one-way lookup transformation, not as the encryption key.

Dashboard schema migration version 3 upgrades existing plaintext and V1 encrypted values in one libSQL transaction. Schema migration version 4 adds unique refresh-lease tokens and a monotonically increasing credential generation so delayed refresh responses cannot commit after a lease has been released, reclaimed or superseded. This is a database schema version within the Lemegeton 3.0 application; it is not a product or software v4. The migration keeps session expiry and refresh-lease values, converts OAuth nonce/verifier fields, hashes old lookup tokens, and records the migration only after all row updates succeed. If a required historical key is missing or authentication fails, migration aborts instead of silently treating ciphertext as plaintext.

The dashboard continues to use the shared libSQL database. The bot and dashboard must receive the same active and retained key rings.

### RocksDB object storage

New RocksDB objects receive a random 256-bit data key. ML-KEM-768 wraps that per-object data key. ChaCha20-Poly1305 encrypts both metadata and chunks, binding object key, purpose and chunk index as associated data. A different object has an independent data key.

At RocksDB startup, the wrapper enumerates existing object metadata. Legacy plaintext objects are streamed through a temporary object key and encrypted with the original object identity as the cryptographic context. A single RocksDB WriteBatch promotes the staged object and removes the old record. An interrupted migration leaves the original object available; the next startup removes abandoned migration staging entries and resumes. Already encrypted objects are skipped.

### Database backup bundles

New backup archives use the LMBACK02 format. Each backup creates a random 256-bit data key; ML-KEM-768 wraps the data key, and ChaCha20-Poly1305 encrypts/authenticates the archive stream. The authenticated header includes the format marker, key ID, KEM ciphertext, wrapped data key and file nonce. A backup can be decrypted only while its referenced ML-KEM private key remains in the configured key ring.

The LMBACK01 reader remains for historical backups encrypted with `DATABASE_ENCRYPTION_KEYS`. New backup creation writes LMBACK02 only. Integrity hashes are still useful for identifying corruption and verifying an off-site upload, but SHA-256 alone is not proof of authenticity; the AEAD tag provides authenticity.

## TypeScript and native API

The N-API module exports typed operations used by `libsql-client.ts`:

| Native operation | TypeScript wrapper | Purpose |
|---|---|---|
| `generatePqcKemKeyPair` | `generatePqcKemKeyPair()` | Generate an ML-KEM-768 key pair |
| `pqcActiveKeyId` | `pqcActiveKeyId()` | Read the active recipient key ID |
| `wrapPqcSecret` | `wrapPqcSecret()` | Wrap a random data key |
| `unwrapPqcSecret` | `unwrapPqcSecret()` | Recover a wrapped data key |
| `encryptData` / `decryptData` | `encryptLibSqlValue()` / `decryptLibSqlValue()` | Encrypt/decrypt context-bound persisted text |
| `signPqcMessage` | `signPqcMessage()` | Create an ML-DSA-65 signature |
| `verifyPqcMessage` | `verifyPqcMessage()` | Verify an ML-DSA-65 signature |
| `getPqcSigningPublicKey` | `getPqcSigningPublicKey()` | Export a signing public key |

The Rust N-API layer caches its parsed key rings for process lifetime. Apply key rotations by updating the secret configuration and restarting both bot and dashboard processes.

## Environment setup

The legacy envelope ring remains necessary while V1 data and LMBACK01 backups may exist:

- `DATABASE_ENCRYPTION_KEYS`: comma-separated `key-id:64-hex-character-key` values.
- `DATABASE_ENCRYPTION_ACTIVE_KEY_ID`: active legacy/master key ID. This is also the domain-separated ML-DSA-65 seed source.

The post-quantum ring is:

- `DATABASE_PQC_KEM_KEYS`: comma-separated `key-id:private-key-base64url:public-key-base64url` entries.
- `DATABASE_PQC_ACTIVE_KEY_ID`: active ML-KEM-768 recipient key ID.

Generate a key pair after building the native addon:

```sh
npm run build:native
node scripts/generate-pqc-keys.mjs primary
```

The generator prints the two PQC environment lines. Keep this output in a secret manager or an operator-controlled environment file with restrictive permissions. Never commit it, put it in a frontend variable, include it in a support bundle, or paste it into a chat. The private key must be shared only with the bot and Rust dashboard processes that need to decrypt records. The public key is not secret, but the pair must remain associated with its key ID.

The configured ML-KEM-768 private key is 2400 bytes and the public key is 1184 bytes before base64url encoding. The Rust provider validates key-pair consistency before use. Key IDs are 1–32 ASCII letters, digits, underscores or hyphens; keep at most eight retained key pairs.

## Rotation procedure

1. Generate a new ML-KEM-768 pair with a new key ID, for example `next`.
2. Add the new `next:private:public` entry to `DATABASE_PQC_KEM_KEYS` without removing the current key.
3. Set `DATABASE_PQC_ACTIVE_KEY_ID=next`.
4. Deploy the same ring to bot and dashboard backend, then restart both processes. Their native key rings are process-cached.
5. Verify new dashboard session/OAuth writes and new backup/object writes use the new key ID.
6. Retain the previous private key while old encrypted sessions, object records, signatures, or backup bundles can still refer to it.
7. Remove the old entry only after a verified migration/retention review confirms no required artifact depends on it.

Keep the legacy `DATABASE_ENCRYPTION_KEYS` entries until all V1 records and LMBACK01 backups are no longer required. Never overwrite the only copy of a key. Losing a private key makes its dependent ciphertext unrecoverable.

## What this does not claim

- **Not every libSQL row is encrypted.** Ordinary feature data remains queryable because indexes, FTS5 and domain queries require structured values. Sensitive fields must explicitly use the encryption API. Backups protect the whole snapshot as an artifact.
- **No universal website PQ deadline exists in 2027.** NIST and national cyber agencies publish staged migration timelines, not a simultaneous switch for all sites.
- **A client cannot force remote HTTPS servers to negotiate PQ TLS.** PQ/hybrid TLS depends on the client TLS library, protocol version, server support and negotiated group. Do not label a request PQ-protected unless the connection actually negotiated the intended algorithm.
- **This is not a compliance certification.** Production assurance still requires compiled native artifacts, dependency review, key-management procedures, tests, operational monitoring and external cryptographic review.

## Verification

Run the repository checks on a real checkout after configuring keys and building the native addons:

```sh
npm run build:native
npm run typecheck
npm test
cargo test --manifest-path web/backend/Cargo.toml
cargo fmt --manifest-path web/backend/Cargo.toml -- --check
npm run typecheck --prefix web/frontend
npm run build --prefix web/frontend
```

Tests should cover ML-KEM encapsulation/decapsulation, wrong-context and tampered ciphertext rejection, ML-DSA signing and verification, V1-to-PQC2 migration, legacy backup decryption, LMBACK02 round trips, RocksDB object encryption, interrupted object migration and two-guild isolation.

## Independent security-audit integrity key

The v3 security audit ledger uses a separate HMAC-SHA-256 integrity key ring. This is a classical message-authentication mechanism and is not part of the ML-KEM/ML-DSA envelope design. It does not derive keys from the database encryption ring, ML-KEM keys, ML-DSA seeds, or backup keys.

Configure `DASHBOARD_AUDIT_INTEGRITY_KEYS` as comma-separated `key-id:64-hex-character-key` values and `DASHBOARD_AUDIT_INTEGRITY_ACTIVE_KEY_ID` as the active identifier. Generate an independent random value with `openssl rand -hex 32`. The same dedicated audit key ring must be available to the TypeScript bot and Rust dashboard. Keep previous audit key IDs until all historical ledger records and checkpoints signed by them are no longer required. To rotate, add a new key, set it active, then restart both processes; historical MACs continue to verify with retained IDs. Missing historical keys cause verification to fail rather than treating records as trusted.

Do not reuse `DATABASE_ENCRYPTION_KEYS`, `DATABASE_PQC_KEM_KEYS`, backup encryption secrets, OAuth client secrets or bridge secrets for audit integrity.
