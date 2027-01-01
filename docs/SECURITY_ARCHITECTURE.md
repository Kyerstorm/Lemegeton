# Lemegeton 3.0 — Security Architecture

**Version:** 3.0 · **Reviewed against:** Database Security & Reliability expansion on `lemegeton-v3` · **Date:** 9 December 2026

<p align="center">
  <img src="../assets/security-architecture.svg" alt="Security architecture showing public Discord and browser ingress, server-side enforcement, private bridges, isolated workers, libSQL, RocksDB and backups." width="100%">
</p>

## 1. Architectural intent

Lemegeton's security model is based on explicit trust boundaries and server-side authority. The dashboard is a control plane for the bot, not an independent source of truth. The TypeScript runtime remains the Discord application authority; the Rust dashboard backend validates the browser session and policy before calling the private bot bridge. The bot and dashboard use the shared v3 data architecture.

The architecture favours:

- one authoritative identity and permission decision at the server boundary;
- separate service credentials for internal service-to-service calls;
- guild-scoped data and operations;
- public network access only where a feature requires it;
- isolated workers with narrow inputs and outputs;
- private structured and binary storage;
- bounded resource consumption and fail-closed behaviour;
- observable changes without leaking secrets or private content.

## 2. Security zones and boundaries

<p align="center">
  <img src="../assets/threat-model.svg" alt="Trust zones and threat entry points across external users, the application plane, workers and private data." width="100%">
</p>

### Z0 — External actors and content

Discord users and guild administrators, dashboard browsers, public source sites, provider APIs and GitHub contributors are external to the runtime. Their messages, content, identifiers, URLs and permission claims are untrusted. Discord's authenticated gateway context is useful identity evidence, but authorisation still belongs in the application.

### Z1 — Public delivery

The dashboard is served as a static Next.js export through the Actix Web service or a configured reverse proxy. The public delivery layer may serve login, policy and other public pages. It must not publish the bridge, database, object-store filesystem, worker administration API or raw operational logs.

**Deployment rule:** HTTPS must terminate at a trusted proxy or the service. In production, the public origin, callback URI and secure-cookie configuration must agree. Only the intended public port may be reachable from the Internet. The Compose example binds the dashboard to host loopback and uses an internal worker service; operators must preserve this boundary when adapting the file.

### Z2 — Authentication and policy enforcement

The Actix Web backend is the browser-facing security boundary:

<p align="center">
  <img src="../assets/dashboard-oauth-security.svg" alt="Five-stage Discord OAuth sequence showing browser initiation, a server-stored PKCE verifier, Discord S256 authorization, verified token exchange, and a server-side session." width="100%">
</p>

- receives the OAuth start and callback;
- derives PKCE S256 and stores the verifier with the single-use state and browser-bound nonce;
- stores dashboard sessions server-side with a sliding idle timeout capped by a 30-day absolute lifetime;
- rejects and removes sessions after either expiry boundary, even when active requests continually renew the idle timeout;
- checks session validity and refreshes Discord tokens server-side;
- validates Origin and CSRF for state-changing requests;
- applies request rate limits;
- resolves manageable guilds from Discord;
- checks configured-owner, bot-developer and bot-administrator authority for global routes, with stronger developer/owner checks for operator-only endpoints;
- applies security headers and consent policy;
- calls only the configured private bridge.

The TypeScript dashboard bridge is a second enforcement boundary. It authenticates the Rust service using a high-entropy bearer secret, resolves the guild from the live Discord client and rechecks the member's current guild authority before changing settings. Rust additionally verifies current Discord guild membership and the bot installation before forwarding server-setup requests; the original inviter remains an explicit setup exception, checked against the recorded inviter identity by the bridge. The frontend's visibility rules are not an authorisation control.

### Z3 — Discord application authority

The Node.js bot owns the Discord client, command registry, interactions, scheduled work and domain helpers. Permission checks belong close to the action they protect. A command permission check does not automatically authorise a later button, modal, scheduled task or dashboard mutation.

The command/component path should be understood as:

1. accept interaction from Discord;
2. derive actor and guild context from the interaction;
3. require applicable consent and feature state;
4. check command/role/channel policy;
5. validate inputs and target records;
6. re-check current permission and ownership before mutation;
7. execute parameterised persistence operations;
8. create a safe response and a bounded diagnostic/audit event.

Any new command or component must preserve this path rather than inventing a parallel permission model.

### Z4 — Restricted service execution

The Custom Roles picker, Botasaurus worker and Firecrawl Local worker are restricted execution zones.

- The picker accepts only the configured public origin, uses short-lived tokens scoped to a guild/member, limits requests and fetches only approved public image addresses.
- Botasaurus is an optional browser worker. It must remain isolated from the bot's privileged environment and receive only the environment values required for its job.
- Firecrawl Local is embedded in the dedicated Rust worker and accessed through a loopback API protected by a generated bearer token. The intended configuration disables Firecrawl Cloud and uses public-only network policy.
- Workers must never receive the bot token, dashboard OAuth secret, database credential, general bridge secret or unrelated provider API keys.
- Worker output is untrusted. It must be validated before entering domain services or persistence.

Worker isolation reduces impact; it does not make scraped content trustworthy.

### Z5 — Private data plane

The v3 data plane separates structured records from binary objects:

| Store | Data | Required boundary |
|---|---|---|
| Shared libSQL | Guild settings, profiles, archive/community records, sessions and metadata | Parameterised queries, transaction boundaries, guild predicates, private file/volume access |
| RocksDB | Private media bytes and object chunks | Private local path, controlled key access, size/chunk/digest validation |
| Backup directory | Consistent libSQL snapshot plus RocksDB checkpoint | Operator-only access, encryption, integrity manifest, retention and restore verification |
| Security audit ledger | Versioned security events, actor/resource context, sequence and HMAC chain | Dedicated HMAC key ring, immutable events/checkpoints, retained-key verification and moderator-only diagnostics |

The Rust dashboard service and TypeScript bot are intended to share the v3 storage architecture. A legacy session database path is an import source only; it must not become a second independently writable active database.

### Z6 — Build and release plane

GitHub Actions, package registries, build scripts, Docker base images and artifact storage form a separate high-value trust zone. A malicious change here can bypass runtime checks.

The workflow pins third-party GitHub Actions to full commit SHAs and starts with read-only permissions. It runs TypeScript, Rust, browser, dependency, secret, filesystem, workflow and container checks. The production container runs as UID 10001; the Compose services use read-only roots, drop Linux capabilities and enable no-new-privileges.

The image build also produces a CycloneDX SBOM and a SHA-256 sidecar. On trusted branch pushes, a separate job verifies the sidecar and publishes GitHub build provenance for that SBOM. This gives reviewers a verifiable link between the inventory file and the workflow that produced it. It does not attest the image binary itself or prove that rebuilding the same commit produces identical bytes. The repository still generates temporary npm and Cargo lock graphs during CI; dependency resolution is not yet repeatable across separate runs.

<p align="center">
  <img src="../assets/security-release-integrity.svg" alt="Security flow from Discord and browser identity checks through the private bot bridge, bounded public-source workers, encrypted stores, the tamper-evident audit ledger, and the signed SBOM build-provenance path." width="100%">
</p>

The diagram follows one request from the edge to private storage, then shows the separate route used to build and identify release inventory.

## 3. Identity and authorisation flow

### 3.1 Dashboard sign-in

1. Browser initiates a same-origin POST to the OAuth start route.
2. Rust confirms the Origin matches the configured public origin and checks sign-in rate limits.
3. Rust creates random state, a distinct browser nonce and a PKCE verifier; it stores all three server-side with a short expiry and sets an HttpOnly browser-state cookie.
4. Rust derives the S256 challenge and redirects the browser to Discord with the configured callback URI, minimum requested scopes and challenge. The verifier never enters the browser.
5. Discord redirects to the callback with an authorisation code and state.
6. Rust consumes the stored state exactly once, validates expiry and compares the browser nonce in constant time.
7. Rust exchanges the code with Discord, fetches the authenticated user and creates a server-side session.
8. Rust enumerates current manageable guilds and checks bot-moderator/owner authority where applicable.
9. Rust verifies the current policy-consent state through the private bridge.
10. Rust sets the session cookie and redirects to the dashboard.

**Implemented:** the authorization request now carries a PKCE S256 challenge, and the callback sends the matching server-stored verifier to the token endpoint after consuming and validating the browser-bound transaction. The verifier is never returned to the frontend. The exact Discord application redirect and live provider exchange remain deployment acceptance checks.

### 3.2 Authenticated dashboard request

1. Browser sends the HttpOnly session cookie; the session ID is not a client-side authority claim.
2. Rust loads the server-side session and checks expiry.
3. The middleware applies rate limits and, for protected API routes, current consent.
4. Reads verify authenticated session and required guild access.
5. Writes additionally verify exact Origin and a per-session CSRF token using a constant-time comparison.
6. Rust refreshes the Discord access token when needed using a database-backed refresh lease.
7. Rust resolves current guild membership and Manage Server/Administrator authority.
8. Rust forwards a narrow request to the loopback TypeScript bridge using the bridge secret.
9. The bridge checks its bearer secret, resolves the guild and actor, and rechecks current Discord authority.
10. The bot persists the mutation and returns a bounded result. Rust maps internal errors to safe public responses.

### 3.3 Privilege separation

| Principal | Allowed authority | Must not receive |
|---|---|---|
| Ordinary guild member | Member-facing features and records permitted by guild policy | Guild manager writes, bot-wide logs, other guild data |
| Guild manager/admin | Configuration and management for their current guild | Bot-wide operator authority, other guilds |
| Configured bot owner | Global administration, developer/administrator registry management, operator diagnostics and security-audit checkpoints | Host shell, CI secrets, database filesystem by default |
| Bot developer | Global administration, administrator registry management, operator logs/integration diagnostics and security-audit checkpoints | Developer-registry mutation, host shell, CI secrets, database filesystem by default |
| Bot administrator | MFA-protected global operational, guild, runtime, storage and security-audit read views | Developer/admin registry mutation, developer-only log/integration APIs, audit checkpoint creation |
| Browser | Authenticated API requests with CSRF | Discord bot token, OAuth client secret, bridge secret, DB credentials |
| Rust API | OAuth/session authority and allowed bridge calls | Arbitrary SQL or unrestricted worker execution |
| TypeScript bridge | Narrow bot operations after secret and actor checks | Public listener, generic shell/DB/HTTP proxy |
| Scraping worker | Bounded public-source extraction task | Bot credentials, full database, arbitrary private network access |
| Database process | Structured records and private objects through approved APIs | Public network listeners or unrestricted browser access |

### 3.4 Global administrator step-up authentication

The global role registry is separate from Discord guild permissions. The configured owner is resolved from the server-side owner configuration and cannot be changed through the registry. Developers are read from `bot_developers`; administrators are read from `bot_administrators`. Rust resolves the current role on every privileged request and the private TypeScript bridge independently enforces registry-management rules. The legacy `is_bot_moderator` helper is a compatibility operator check for the configured owner or a developer; it is not a fourth role and does not grant administrator users developer-only operations.

Administrative page access is not equivalent to an MFA-verified API session. The bootstrap and MFA setup/recovery endpoints establish the step-up flow; global operational reads, registry access and privileged writes require an active verified grant. TOTP follows RFC 6238 with six-digit SHA-1 codes, a 30-second time step and a one-step clock-skew window. The monotonic counter is updated transactionally so the same accepted code cannot be replayed. Enrollment activation consumes the pending enrollment in the same transaction that installs the encrypted secret, writes recovery-code hashes, clears previous grants and grants the current session. TOTP counter consumption and recovery-code deletion are each atomic with the resulting session grant.

Authenticator secrets use the shared encrypted storage envelope. Recovery codes are high-entropy one-use values stored only as SHA-256 hashes and returned at activation; they cannot be retrieved later. MFA verification grants last at most eight hours and never extend the dashboard session. Login session revocation, MFA disable and global-principal removal invalidate the associated verified grants. Write operations retain the normal exact-Origin, per-session CSRF and rate-limit requirements, with additional per-account MFA attempt limits.

The owner can grant/revoke developers and administrators. Developers can grant/revoke administrators but cannot alter the developer registry. Administrators can use the global operational/read views after MFA but cannot change either registry or invoke developer-only log/integration operations. These boundaries are enforced by Rust handlers and again by the bot bridge where the data mutation occurs; browser visibility is not an authorization boundary.

## 4. Network and SSRF architecture

### 4.1 Ingress

Only the dashboard's intended public HTTPS listener should be exposed. Bridge and picker listeners remain private. Container-internal service names are not public API contracts. Operators must inspect effective firewall and Compose port mappings after deployment changes.

### 4.2 External fetch

Every server-side URL fetch creates an SSRF boundary:

1. parse and canonicalise the URL;
2. require allowed protocol and acceptable hostname/port;
3. resolve the hostname and inspect all answers;
4. reject non-public, local and reserved destinations;
5. connect using the validated address or an equivalent egress policy;
6. disable redirects or validate each redirect hop;
7. apply connection and total timeouts;
8. stream under a hard response-size limit;
9. validate the returned content type and payload;
10. retain provenance and a safe canonical source URL.

DNS validation without binding the connection to the validated answer is vulnerable to rebinding. Application checks must be backed by worker/network egress policy. The Custom Roles image fetcher performs DNS answer checks; the Firecrawl bridge rejects private/reserved literal addresses and the isolated worker is configured for public-only network policy. The shared provider API transport requires HTTPS on the standard port, resolves provider hostnames, rejects private/reserved or mixed DNS answers, pins production connections to the validated IPv4/IPv6 addresses, caps response streams at 16 MiB before consumers can buffer them, and disables automatic redirects so credentials are not silently replayed to a redirect destination. The public-page scraper validates each redirect destination before issuing another request. Custom fetch adapters are trusted integrations and bypass the production transport's socket pinning; they must never be supplied with user-controlled destinations. These controls should be exercised end-to-end with adversarial DNS and redirect tests.

### 4.3 Scraping worker

The worker receives a narrowly scoped job and returns a bounded result. Its environment must be constructed from an explicit allowlist. It must not inherit the entire bot environment. Public-only policy and disabled cloud integration must be verified against the pinned worker version and at runtime. A worker crash or timeout must be isolated from unrelated Discord commands and guilds.

## 5. Storage and data lifecycle architecture

### 5.1 Structured data

All structured application data flows through the shared libSQL API. Use parameterised values and transactions for related changes. Guild-owned tables must include their guild key or a documented ownership relation. Introspective cleanup must use a closed list of safe identifiers and preserve global records and retention settings deliberately.

### 5.2 Binary objects

The application resolves the caller's authority from libSQL metadata before retrieving or mutating a RocksDB object. An object key is an identifier, not a capability. Stream reads must verify declared size and chunk integrity. Incomplete uploads must not leave an apparently complete metadata record.

### 5.3 Retention and deletion

The first-run guild retention decision is an explicit policy gate. Unset/invalid choice is not consent to delete. Confirmed guild departure drives the selected delete/retain path. Data deletion must preserve the retention policy needed for retries and rejoin behaviour. Asset cleanup can be asynchronous, but pending work must be observable and retried safely.

### 5.4 Encrypted backups and recovery

Backups contain a consistent libSQL snapshot, a RocksDB checkpoint and a versioned manifest describing component sizes and the RocksDB file count. New version-2 manifests are signed with ML-DSA-65 over canonical metadata, and the signature is verified before any archive member is extracted. Historical version-1 manifests remain readable inside their authenticated encrypted bundles. Archive validation rejects duplicate members, unsafe paths, symlinks, hard links and unexpected entry types. The complete archive is streamed through ChaCha20-Poly1305 authenticated encryption. Its header records a format marker, key ID and random nonce; the authentication tag covers the header and encrypted stream. A SHA-256 digest and byte size for the encrypted bundle are stored in the shared database.

The configured HTTPS off-site endpoint receives only the encrypted artifact. Its PUT contract includes a bearer token, encrypted content type and SHA-256 header; the endpoint must validate the digest before acknowledging the upload. Redirects are rejected. Retention deletes a remote object before deleting its local counterpart and retains at least three verified local recovery points. A pending or failed remote upload is not eligible for pruning.

Rehearsal authenticates and validates the manifest before extraction, then decrypts into a temporary directory, validates the manifest against the extracted components, opens the extracted libSQL database for integrity inspection and opens the RocksDB checkpoint through a separate native handle. It never replaces a live store. This is a component restore rehearsal, not proof of a production cutover or end-to-end Discord operation.

### 5.5 Post-quantum persisted encryption and key lifecycle

The shared Rust storage crate now uses a post-quantum envelope for new persisted values. FIPS 203 **ML-KEM-768** establishes per-value/shared data keys, HKDF-SHA-512 derives context-separated 256-bit AEAD keys, and ChaCha20-Poly1305 encrypts/authenticates the payload. The authenticated context binds the envelope to its record, field, object, or backup purpose. New records use the versioned `pqc2` envelope; V1 ChaCha20-Poly1305 values remain readable only for migration and recovery.

FIPS 204 **ML-DSA-65** is exposed for domain-separated application attestations. It is not an encryption primitive. Its deterministic seed is derived from the retained legacy key ring with a dedicated HKDF-SHA-512 context. RSA-2048 is not a post-quantum algorithm and is not used as a replacement.

The provider is pinned to AWS-LC through `aws-lc-rs = 1.19.0`. It builds the maintained C/C++ and platform-optimized assembly implementation behind the Rust API. The project does not hand-roll cryptographic assembly.

The dashboard stores OAuth session payloads (including access/refresh tokens), browser nonce and PKCE verifier as authenticated PQC2 ciphertext. Session IDs and OAuth state tokens are SHA-256 hashed before storage. Dashboard schema migration version 3 upgrades plaintext and V1 records transactionally; a missing previous key or authentication failure aborts migration rather than falling back to plaintext.

New RocksDB objects use a per-object random data key wrapped by ML-KEM-768; both metadata and chunks are encrypted and authenticated. Existing plaintext objects are migrated at store startup through a temporary object key and an atomic RocksDB WriteBatch replacement. The backup writer creates a random per-backup data key, wraps it with ML-KEM-768, and streams the bundle through ChaCha20-Poly1305 in the LMBACK02 format. The LMBACK01 reader remains for historical recovery only.

The TypeScript bot and Rust dashboard share the same Rust engine: the native N-API boundary exposes it through `libsql-client.ts`, and the Rust dashboard links to `lemegeton-storage` directly. Native key rings are process-cached, so rotations require restarting both processes.

The legacy `DATABASE_ENCRYPTION_KEYS` ring remains required to decrypt V1 values and old backups, and to derive ML-DSA signing seeds. `DATABASE_PQC_KEM_KEYS` and `DATABASE_PQC_ACTIVE_KEY_ID` configure the active and retained ML-KEM-768 pairs. Retain all key IDs while dependent sessions, objects, signatures and backups remain necessary.

Do not assume all application columns or the live database file are transparently encrypted: only values explicitly routed through the envelope API, newly written RocksDB objects and encrypted backup artifacts receive this protection. This cannot force arbitrary websites to negotiate post-quantum TLS; that depends on both endpoints and the negotiated TLS protocol. See [Post-quantum cryptography](POST_QUANTUM_CRYPTOGRAPHY.md) for the formats, setup, rotation and compatibility contract.

### 5.6 Transactional events and search isolation

Dashboard-originated guild feature and Archive-setting mutations emit outbox rows through database triggers inside the same libSQL transaction as the change. The bot worker uses expiring claim leases, bounded retries, idempotent handlers and a dead-letter state. Every event retains its guild ID; unsupported events fail closed and remain observable.

FTS5 indexes store an explicit guild scope. Search results are constrained to the authenticated guild plus documents deliberately marked global; the Rust API and private bot bridge both validate guild membership/authority, and the bridge additionally checks the first-run retention gate. FTS snippets are returned as text and rendered by React without HTML interpretation.

### 5.7 Tamper-evident security audit ledger

Security events are distinct from diagnostic logs and guild activity history. The shared Rust/libSQL storage crate owns the single append-only ledger used by the TypeScript bot and Rust dashboard. Each version-1 event has a stable event ID, millisecond timestamp, taxonomy type, severity, actor/resource context, outcome, correlation ID and bounded attributes. The event schema rejects unknown event types, control characters, oversized values and credential-like attributes; token, cookie, password, authorization-code, private-key and session-credential fields are not permitted.

The event payload is serialized from a fixed Rust structure with sorted attribute keys. Every event MAC uses HMAC-SHA-256 over a versioned structure containing the key ID, sequence, previous MAC and canonical event payload. The sequence and MAC are inserted in a single immediate libSQL transaction. Event IDs are unique and retries with the same ID/content are idempotent; reusing an ID for different contents fails. Update and delete triggers protect both event and checkpoint tables. These application/database constraints are not a defence against an attacker able to replace the entire database and its schema.

The audit integrity key ring is dedicated to this purpose. Configure `DASHBOARD_AUDIT_INTEGRITY_KEYS` and `DASHBOARD_AUDIT_INTEGRITY_ACTIVE_KEY_ID` in both the bot and dashboard environments. Generate independent random 256-bit values; do not reuse database encryption, ML-KEM, ML-DSA, backup, OAuth, bridge or other secrets. During rotation, add the new key while retaining every historical key ID, switch the active ID, and restart both processes. Events retain the key ID that signed them, so historical verification continues to work while the old key remains available. A missing historical key makes verification fail closed.

The ledger automatically creates a checkpoint every 100 records; configured owners and developers may also create one through the MFA-protected admin endpoint after the chain verifies successfully. Both processes verify the chain at startup and on a 15-minute schedule. The admin security read endpoint is available to owners, developers and administrators with verified MFA; it exposes verification status, the bounded recent-event window and the latest integrity-key identifier. Checkpoint creation remains owner/developer-only. Startup refuses to serve if the ledger cannot be verified. Restoration verification is repeated when a restored database is opened by the services.

Verification detects invalid HMACs, changed payloads, broken links, sequence gaps/reordering, missing checkpoint targets, invalid checkpoint MACs, and a tail shorter than a persisted checkpoint. A checkpoint stored only in the same local database is not an independent trust anchor. Truncation after the most recent checkpoint may therefore be undetectable until a later checkpoint, and a local ledger cannot guarantee protection when an attacker controls both its records and the integrity key. Stronger truncation guarantees require an independently controlled, off-host checkpoint destination and operational alerting.

Correlation IDs are generated by the Rust HTTP middleware, returned in `X-Correlation-ID`, and used by dashboard audit events. Discord interactions use the Discord interaction ID; outbox failures use the durable outbox event ID. Event attributes contain only bounded operational identifiers and outcomes, never raw request bodies or secrets.

## 6. Browser security policy

The dashboard API must set security headers on normal, error, redirect and static response paths:

- Content-Security-Policy with explicit sources and no unnecessary inline execution;
- X-Content-Type-Options: nosniff;
- frame-ancestors 'none' or an equivalent frame denial;
- strict Referrer-Policy;
- restrictive Permissions-Policy;
- Cache-Control: no-store for authenticated data;
- HSTS only after HTTPS is reliably configured.

The Rust middleware sets nosniff, X-Frame-Options: DENY, Referrer-Policy, Permissions-Policy, cross-origin isolation headers and no-store by default. HTML responses receive a fresh nonce on script/style elements, and CSP requires that nonce for script and style blocks. \`style-src-attr 'unsafe-inline'\` remains as a narrowly scoped compatibility exception for dynamic React style attributes. Test login, all dashboard routes, the picker proxy and browser console/network behaviour before production enforcement.

The frontend must not make a client-side permission flag authoritative. A route guard improves user experience only; every API endpoint must verify identity, current guild access and specific permissions.

## 7. Runtime and container boundaries

The supplied Dockerfile runs the final application as UID/GID 10001. The Compose example enables read-only root filesystems, drops all Linux capabilities, sets no-new-privileges, places temporary files on bounded noexec/nosuid tmpfs, and limits process counts. Persistent data and logs are mounted explicitly.

Operators must additionally verify:

- production image digest and base image provenance;
- host kernel and container runtime patch level;
- outbound network rules, especially from workers;
- no public port for internal bridge/worker APIs;
- filesystem owner/mode of data, backup and log volumes;
- CPU, memory, disk and process quotas;
- service restart, health-check and shutdown behaviour;
- no secrets in image history or build arguments;
- reverse-proxy trust and forwarded-header configuration.

## 8. Security decisions and trade-offs

| Decision | Rationale | Constraint |
|---|---|---|
| Rust API owns browser security | Centralises OAuth, CSRF, sessions and web authorisation | The bridge must recheck actor and guild authority |
| TypeScript bot remains Discord authority | Avoids duplicating Discord state and command execution | Rust cannot authorise from frontend state |
| Shared libSQL architecture | One authoritative application database | Session and guild records require strict storage access |
| RocksDB for private binary objects | Separates object bytes from structured metadata | Object keys cannot bypass metadata authorisation |
| Separate workers | Limits blast radius of browser/scraping libraries | Workers receive minimal secrets and public-only network access |
| BLA for shipped-artifact defence-in-depth | Raises reverse-engineering cost | Does not replace runtime security controls |
| Static dashboard frontend | Reduces server-side frontend execution surface | API and browser XSS/CSRF boundaries still matter |

## 9. Operational invariants

A production deployment must never:

- expose the dashboard bridge, Atlas bridge, picker listener or worker administration API publicly;
- accept HTTP outside an explicitly isolated loopback development setup;
- trust a browser-supplied guild ID or role/permission flag;
- use a shared cache for private cookies, user data or authorization decisions;
- fetch arbitrary internal URLs from a scraper or image fetcher;
- pass bot/OAuth/database secrets to a browser worker;
- treat an unverified backup hash as proof of authenticity;
- mark security checks passed because a workflow started or a build completed;
- claim ASVS/NIST compliance solely because the documents map to those frameworks.

## 10. Related documents

- [Security Requirements](SECURITY_REQUIREMENTS.md)
- [Threat Model](THREAT_MODEL.md)
- [Security Checklist](SECURITY_CHECKLIST.md)
- [Data backups](DATA_BACKUPS.md)
- [Post-quantum cryptography](POST_QUANTUM_CRYPTOGRAPHY.md)
- [Dashboard architecture](DASHBOARD.md)
- [Main architecture](ARCHITECTURE.md)
- [Security policy and vulnerability reporting](legal/SECURITY.md)

## 11. Normative references

- [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html)
- [OWASP ASVS 5.0.0](https://github.com/OWASP/ASVS/tree/v5.0.0)
- [OWASP SSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
- [NIST SSDF](https://csrc.nist.gov/pubs/sp/800/218/final)
- [GitHub Actions secure use](https://docs.github.com/en/actions/reference/security/secure-use)
