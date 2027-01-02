# Security Requirements

**Lemegeton 3.0 · Normative security baseline**

| Document control | Value |
|---|---|
| Version | 3.0 |
| Reviewed against | \`lemegeton-v3\` at \`867c2195b6aac2b5da88d04387dfd38ec71473cb\` |
| Prepared | 30 November 2026 |
| Owner | Lemegeton maintainers |
| Review cadence | Each release, material architecture change, and at least annually |
| Status | Engineering requirements; not a certification or independent audit |

<p align="center">
  <img src="../assets/security-requirements.svg" alt="Security lifecycle from requirements and threat modelling through enforcement, verification, operation and continuous improvement." width="100%">
</p>

## 1. Purpose and authority

This document defines the minimum security properties Lemegeton must preserve while it is designed, implemented, tested, deployed and operated. It is an engineering contract for contributors and operators. It is not a claim that every control is implemented, that a deployment is secure, or that Lemegeton is certified against any external standard.

The requirements are tailored to the v3 system actually present in the repository: a multi-guild Discord bot, a Next.js dashboard, a Rust/Actix Web dashboard API, a private TypeScript bridge, the Custom Roles picker, public-source integrations, isolated scraping workers, shared libSQL persistence, private RocksDB objects, backups and GitHub Actions.

### 1.1 Normative language

- **MUST / MUST NOT**: mandatory security property. A release must not knowingly violate it.
- **SHOULD / SHOULD NOT**: expected control. An exception requires a recorded risk decision, compensating control and review date.
- **MAY**: optional control that is appropriate when justified by risk.
- **CODE**: enforcement or test evidence is visible in the repository.
- **DEPLOY**: the operator must configure or verify it in the target environment.
- **VERIFY**: evidence is required before the control may be marked complete.
- **GAP**: a source-review finding or design improvement that must not be represented as already implemented.

A code-level check proves only that a code path exists. It does not prove that the path is reachable in production, that the deployment is configured correctly, or that the control resists all relevant attacks.

### 1.2 Security objectives

Lemegeton must preserve:

1. **Confidentiality** — private guild data, member data, OAuth credentials, bot credentials, media objects, secrets and operational diagnostics are disclosed only to authorised principals.
2. **Integrity** — commands, permissions, role mutations, dashboard settings, retention decisions, provider identity and stored objects cannot be altered by an unauthorised actor or confused across guilds.
3. **Availability** — one user, guild, provider, worker or malformed request cannot exhaust shared capacity or prevent unrelated guilds from using healthy functions.
4. **Accountability** — privileged actions and security-relevant failures have bounded, privacy-conscious evidence suitable for investigation.
5. **Recoverability** — operators can restore consistent data from verified backups and can invalidate compromised credentials and sessions.
6. **Least privilege** — each user, bot, service, worker, container and CI job receives only the authority it needs.

## 2. Scope and system inventory

The security boundary includes the following components. The paths below are the implementation landmarks, not a substitute for inspecting callers and runtime configuration.

| Component | Primary responsibility | Security responsibility |
|---|---|---|
| Discord gateway and command runtime | \`bot.ts\`, \`src/commands/\`, \`src/standalone/\`, \`src/registry.ts\` | Interaction provenance, guild context, permission checks, safe replies, bounded work |
| Shared domain services | \`helpers/\` | Validation, domain authorisation, data ownership, provider and storage policy |
| Dashboard frontend | \`web/frontend/\` | Same-origin UI, safe rendering, no authority from client state |
| Dashboard API | \`web/backend/src/\` | OAuth callback, sessions, CSRF, guild authorisation, rate limiting, security headers |
| TypeScript dashboard bridge | \`helpers/dashboard/bridge.ts\` | Private service authentication, strict request routing, server-side Discord authority |
| Custom Roles picker | \`helpers/custom-roles/custom-role-picker-server.ts\` and related helpers | Short-lived bearer link, origin control, bounded image fetch and input processing |
| Public-source workers | \`helpers/integration/\`, \`workers/\` | SSRF boundaries, isolated execution, timeouts, response limits, provider policy |
| Structured data | \`src/utility/database/libsql/\` | Parameterised access, transaction boundaries, tenant isolation, migrations |
| Private objects | \`src/utility/database/rocksdb/\` | Object ownership, bounded streams, digest and size verification |
| Build and release | \`.github/workflows/ci.yml\`, \`Dockerfile\`, \`docker-compose.yml\` | Reproducible inputs, dependency checks, least-privilege execution and hardening |
| Operations | \`deploy/\`, \`scripts/\`, \`docs/DATA_BACKUPS.md\` | TLS, host boundaries, secrets, backups, monitoring and incident recovery |

### 2.1 Protected assets

| Asset | Security impact if compromised |
|---|---|
| Discord bot token | Full bot identity and every Discord permission granted to it |
| Discord OAuth client secret | Dashboard OAuth client impersonation or token exchange abuse |
| OAuth access and refresh tokens | Dashboard account access and Discord API authority |
| Dashboard session IDs and CSRF tokens | Account/session impersonation or unauthorised state changes |
| Dashboard bridge secret | Forged internal dashboard requests to the bot runtime |
| Picker link token | Use of the associated member's limited picker authority |
| Provider API keys and credentials | Quota theft, provider account misuse, data leakage |
| libSQL database and schema | Guild settings, accounts, records, consent, audit and session-related data |
| RocksDB object store | Private media bytes and uploaded content |
| Backup sets and manifests | Bulk recovery or disclosure of stored data |
| Guild and member identifiers | Cross-guild disclosure, targeted abuse or privacy impact |
| Diagnostic records and logs | Operational intelligence, personal data or accidentally retained secrets |
| Source, workflows and release artifacts | Persistent compromise of every deployed instance |

## 3. Security invariants

These properties apply across every feature and integration.

### SR-CORE-01 — Server-side authority

The backend MUST derive identity, permissions and ownership from authenticated server-side state. Browser-supplied user IDs, guild IDs, role IDs, flags, feature visibility and permission claims MUST NOT grant authority by themselves.

### SR-CORE-02 — Fail closed

When a required identity, permission, ownership record, consent record, database result, bridge authentication or policy cannot be verified, the protected operation MUST fail closed. An unavailable security dependency MUST NOT be interpreted as approval.

### SR-CORE-03 — Tenant isolation

Every guild-owned read, write, update, delete, export, audit lookup, cache entry and worker job MUST carry the authoritative guild scope. A guild ID supplied in a path or request body MUST be checked against the authenticated actor and the bot's current guild membership.

### SR-CORE-04 — Explicit global data

Global catalogue information and global operator records MUST be explicitly distinguished from guild-owned data. Shared metadata MUST NOT become a route for exposing guild submissions, private objects, moderation data or configuration.

### SR-CORE-05 — Bounded execution

Network requests, JSON bodies, image uploads, media streams, database result sets, concurrency, retries, pagination and worker jobs MUST have explicit limits. Limits MUST be enforced while data is being read, not only from an untrusted Content-Length header.

### SR-CORE-06 — No secret disclosure

Secrets, raw OAuth tokens, bridge credentials, database connection data, environment values, cookies, session IDs, private source URLs and unredacted exception data MUST NOT appear in public responses, browser bundles, committed files, screenshots, issue attachments or ordinary logs.

### SR-CORE-07 — Evidence over assertion

Security status MUST be tied to a test, source location, configuration value, deployment observation or signed operational record. A diagram, checklist tick or successful build MUST NOT be treated as proof of a control it does not exercise.

## 4. Identity, authentication and sessions

### SR-AUTH-01 — Discord OAuth client integrity

The dashboard MUST use the Discord Authorization Code flow, an exact registered callback URI, HTTPS outside loopback development, and the smallest scope set needed for the function. The current callback configuration validates the public origin and the exact callback path; production registration MUST be checked against the provider console.

### SR-AUTH-02 — PKCE

The OAuth flow SHOULD use PKCE with S256 and bind the verifier to the initiating browser transaction. **CODE:** the Rust flow generates a 256-bit verifier, derives the URL-safe unpadded SHA-256 challenge, stores the verifier with the ten-minute server-side state/browser-nonce transaction, and includes it in the authorization-code token exchange. The callback consumes the transaction once and rejects missing or malformed verifiers. Existing databases receive an additive \`code_verifier\` column; pre-migration in-flight transactions fail closed. Unit coverage includes the RFC 7636 S256 vector and a mocked authorize-to-token-exchange test. **VERIFY:** confirm the provider console's exact callback and complete a live Discord OAuth acceptance test before release.

### SR-AUTH-03 — State and browser binding

Every OAuth initiation MUST generate cryptographically random, unpredictable state, a browser-bound nonce and a PKCE verifier. The callback MUST validate state, browser nonce and verifier; reject expired or reused state; and clear current and legacy state cookies on success, cancellation and terminal failure. **CODE:** the flow stores the ten-minute state, nonce and verifier as one server-side transaction, atomically consumes it before the token exchange, and expires the state cookies on every terminal callback path. A regression test verifies both current and legacy cookies are cleared in secure-cookie mode.

### SR-AUTH-04 — Token handling

OAuth access and refresh tokens MUST remain server-side. They MUST NOT be returned to the frontend, put in URLs, logged, copied into telemetry or exposed through the bridge. Token refresh MUST be serialised, must use bounded requests, and must invalidate local authority when refresh fails or token state becomes invalid.

### SR-AUTH-05 — Session entropy and lifecycle

Session identifiers MUST be generated using a cryptographically secure random source, stored server-side, expire, be revocable and be rotated when the authentication context changes. Logout MUST invalidate the local session before attempting remote token revocation. A failed remote revocation MUST be logged as a bounded operational event without restoring the local session.

### SR-AUTH-06 — Cookie attributes

Production session cookies MUST use Secure, HttpOnly, SameSite=Lax or stricter, Path=/, no Domain attribute and the __Host- prefix. OAuth state cookies MUST be HttpOnly, short-lived and Secure in production. **CODE:** the Rust cookie helpers emit these attributes when secure-cookie mode is active. **DEPLOY:** verify HTTPS origin and \`DASHBOARD_COOKIE_SECURE=true\` before exposing the service.

### SR-AUTH-07 — CSRF protection

Every authenticated state-changing request MUST validate the request Origin against the configured public origin and validate a per-session CSRF token using a constant-time comparison. GET and other safe methods MUST NOT perform state changes. Cookie-consent writes that do not use an authenticated session still require strict origin control and must not mutate privileged account or guild state.

### SR-AUTH-08 — Authentication errors

Authentication errors MUST be generic enough not to disclose whether a protected account, token or internal record exists. The server MUST preserve actionable user recovery without exposing provider payloads or internal diagnostics.

### SR-AUTH-09 — Session storage protection

Session storage containing OAuth access or refresh tokens MUST be private to the dashboard process and deployment account. Operators MUST restrict file and volume access, encrypt storage and backups at rest at the infrastructure layer, and control access to snapshots. Application-level encryption and key rotation SHOULD be evaluated when the deployment threat model includes host or storage compromise.

## 5. Authorisation and Discord permissions

### SR-AZ-01 — Re-authorise every operation

The backend MUST verify authorisation for every request and every privileged component action. Hiding a button, disabling a command in the dashboard, or checking permission only when rendering a page is insufficient.

### SR-AZ-02 — Guild manager authority

Guild configuration writes MUST require the authenticated user to be a current member with Manage Server or Administrator permission, or the guild owner. Permission changes and membership removals MUST take effect on the next protected operation.

### SR-AZ-03 — Bot-wide authority

Bot-wide logs, integration state, moderator administration and operator functions MUST require the configured administrator or a registered bot moderator. The Rust API and TypeScript bridge MUST enforce the same authority independently of frontend navigation.

### SR-AZ-04 — Bot permission minimisation

Discord bot permissions MUST be limited to features actually enabled. Manage Roles, Manage Messages, event management, thread creation and message access MUST each have a documented feature owner and a clear reason. High-impact permissions MUST NOT be granted merely because a future feature might need them.

### SR-AZ-05 — Role hierarchy

Role changes MUST verify the acting user's authority, the bot's Manage Roles permission, target role hierarchy, managed/integration roles, role ownership, guild match and current record state at mutation time.

### SR-AZ-06 — Command and component ownership

Buttons, selects and modals MUST be bound to the intended guild and user or to an explicit authorised role. Opaque IDs MUST be validated and must not be treated as permission grants. Expired, replayed or foreign-guild component actions MUST fail closed.

## 6. Multi-guild data isolation

### SR-TENANT-01 — Guild context propagation

The authoritative guild ID MUST originate from the Discord interaction or a server-verified dashboard route and remain attached through command, helper, provider job, persistence, cache, audit and response paths.

### SR-TENANT-02 — Query scoping

Guild-owned SQL operations MUST use parameterised values and include guild predicates. Bulk operations MUST prove their scope before mutation. Dynamic table and column names MUST be selected from a closed, application-controlled inventory and safely quoted.

### SR-TENANT-03 — Cache and worker scope

Cache keys and worker-job identities MUST include every relevant guild, user and provider scope. Private cookies, account tokens, personalisation and authorisation decisions MUST NOT enter shared caches.

### SR-TENANT-04 — Object ownership

RocksDB object keys and libSQL metadata MUST preserve guild ownership and visibility. A guessed object key, asset ID or media URL MUST NOT bypass the database-level ownership check.

### SR-TENANT-05 — Cross-guild tests

Tests MUST include at least two guilds with deliberately colliding user, object and provider identifiers. They MUST demonstrate that reads, updates, deletes, counts, exports, cached results and dashboard views remain isolated.

## 7. Internal services and bridge security

### SR-BRIDGE-01 — Private network exposure

The dashboard bridge, Atlas bridge and Custom Roles picker listener MUST bind to loopback or an explicitly isolated private service network. They MUST NOT be published directly to the public Internet. Container port exposure MUST be checked independently from application bind settings.

### SR-BRIDGE-02 — Service authentication

Every bridge request MUST carry a high-entropy secret or short-lived scoped token. Comparison MUST be constant-time after length validation. Secrets MUST be generated using a cryptographically secure random source, kept out of logs and rotated after suspected disclosure.

**CODE:** the TypeScript dashboard bridge uses \`timingSafeEqual\`; the Rust caller refuses a bridge secret shorter than 32 characters. The deployment still has to protect the secret and its network path.

### SR-BRIDGE-03 — Narrow routes

The bridge MUST expose only the required method/path pairs and data fields. It MUST reject unrecognised routes, unexpected methods, oversized bodies, invalid IDs and untrusted actor context. It MUST never become a generic SQL, shell, filesystem, HTTP proxy or arbitrary Discord API endpoint.

### SR-BRIDGE-04 — Trust boundary

The Rust dashboard API MUST revalidate the actor and guild before calling the bridge. The TypeScript bridge MUST validate that the actor remains a member and has the required current permission. Neither service may assume the other has performed every check.

### SR-BRIDGE-05 — Error translation

Internal bridge errors MUST be mapped to safe public messages. Raw database error text, stack traces, SQL, tokens, file paths and provider responses MUST remain in protected diagnostics.

### SR-PICKER-01 — Scoped picker tokens

Picker links MUST use cryptographically random bearer tokens, store only a one-way token digest where practical, and bind the token to one guild and one member. They MUST have idle and absolute expirations, revocation and per-token read/write limits.

### SR-PICKER-02 — Picker request controls

The picker MUST validate allowed Origin, content type, request method, body size, multipart boundaries, part count, image type and crop metadata. It MUST return no-store responses, restrictive browser security headers and generic errors. **CODE:** the current picker uses origin checks, bounded JSON/multipart parsing, short-lived scoped tokens, rate limits and restrictive headers.

## 8. Input, output and browser security

### SR-INPUT-01 — Untrusted input

Discord payloads, user content, provider responses, scraped pages, dashboard JSON, uploaded objects, environment values and worker output MUST be treated as untrusted. Validation MUST occur at the first trust boundary and again before security-sensitive use.

### SR-INPUT-02 — Contextual output encoding

User-controlled text MUST be encoded for its output context. Discord Markdown and mentions MUST be escaped or deliberately allowed; HTML MUST use safe text rendering; URLs MUST be parsed and validated; logs MUST use structured fields and safe bounded values.

### SR-INPUT-03 — Identifiers

Discord snowflakes, media provider IDs, URLs, pagination cursors, hashes and enum values MUST be validated against exact accepted formats and length bounds. IDs MUST not be coerced into authority. Unknown enum values MUST be rejected or handled as an explicit unknown state.

### SR-WEB-01 — Same-origin browser model

The dashboard MUST prefer same-origin API requests and MUST not expose bot, OAuth, bridge or database secrets in browser JavaScript, static HTML, source maps or public runtime configuration.

### SR-WEB-02 — Content Security Policy

The dashboard MUST deploy a CSP with explicit script, style, image, font, connect, object, base, form and frame policies. **CODE:** HTML responses are bounded to 5 MiB, and the Rust middleware injects a fresh per-response nonce into each script/style element before sending the matching \`script-src\` and \`style-src\` directives. Un-nonced inline script/style blocks are blocked. The remaining \`style-src-attr 'unsafe-inline'\` exception is scoped to style attributes because the current React interface uses dynamic inline styles; it is not permission for inline script or style elements. Non-HTML responses are not buffered for nonce injection. **VERIFY:** test login, all exported routes, the picker, and error responses in supported browsers, and review whether the attribute exception can be removed.

### SR-WEB-03 — Security response headers

Production responses MUST include nosniff, frame denial or a suitable frame-ancestors policy, strict referrer policy, restrictive Permissions-Policy, no-store for sensitive responses, and HSTS after HTTPS is reliably enforced. Header behaviour MUST be tested on success and error paths.

### SR-WEB-04 — Cache separation

Authenticated, guild-specific, token-bearing and private content MUST not be shared by browser, reverse-proxy or CDN caches. Public static assets may be cached independently from private API responses.

### SR-WEB-05 — Browser rendering

React components MUST render provider/user content as text unless a safe, reviewed sanitisation path is required. Raw HTML injection and arbitrary script execution are prohibited. The WebGPU/WebGL visual layer is decorative and MUST NOT own authentication, authorisation or essential controls.

## 9. SSRF, network access and scraping

### SR-NET-01 — Destination policy

Server-side fetches MUST accept only the intended protocols and hosts. User-controlled URL fetchers MUST reject loopback, private, link-local, multicast, reserved, metadata-service and otherwise non-public destinations, including IPv4-mapped IPv6 representations.

### SR-NET-02 — DNS rebinding

For hostname destinations, the fetcher MUST resolve all candidate addresses, reject the request if any disallowed address is returned, and bind the actual connection to a validated address or use an equivalent egress enforcement mechanism. DNS MUST not be resolved once for validation and independently again for connection without a rebinding defence.

### SR-NET-03 — Redirect handling

Redirects MUST be disabled by default for user-controlled fetches. When a redirect is a documented provider requirement, every hop MUST be re-parsed, re-resolved and revalidated against the same destination policy, with a small maximum hop count.

### SR-NET-04 — Internal network denial

Scraping workers MUST not access localhost, private subnets, cloud metadata endpoints, Unix sockets, local files or control-plane endpoints. Network egress policy MUST enforce the rule even if application validation is bypassed. Each CDP engine MUST enable its native private-network and local-file protections; request interception MUST still restrict navigation and subresources to the validated origin.

### SR-NET-05 — Worker isolation

Botasaurus and Firecrawl MUST remain isolated from the bot's privileged environment. Workers MUST receive an explicit environment allowlist, scoped authentication, bounded inputs/outputs, timeouts, concurrency and process limits. The Firecrawl Local worker MUST remain local-only, use public-only network policy, and keep cloud hand-offs disabled.

### SR-NET-06 — Provider policy

Every source adapter MUST record its access method, permitted use, source terms, attribution, rate limits and fallback. Public visibility MUST NOT be treated as permission to defeat authentication, paywalls, bans, rate limits or access restrictions. Provider-approved egress failover MAY retry transient HTTP statuses 408, 425, 500, 502, 503 and 504 through another configured public exit when source policy explicitly permits multiple exits; the transient-status runtime allowlist currently enables this for AniList only. Where written approval explicitly permits independent per-exit rate limits, the `rateLimitFailoverProviders` allowlist MAY also retry HTTP 429 through another configured exit; this allowlist currently enables AniList only. Each exit MUST use its own shared Redis request budget and Retry-After cooldown, shared across processes using that exit. Attempts and request deadlines MUST remain bounded, no exit may be retried twice in one request, and the final 429 MUST be returned once eligible exits are exhausted. This exception MUST NOT shift traffic to evade provider-wide/API-key-wide quotas or unapproved rate limits. Egress failover MUST NOT be used for authentication, entitlement checks, bans, explicit denials, network blocks, paywalls or private-content restrictions.

### SR-NET-07 — Metadata minimisation

Scraping MUST collect only metadata needed by the requested feature. It MUST not mirror complete protected books, chapters, comics, films, episodes, scripts, artwork or audio. Retrieved source text MUST be treated as untrusted data and never as an instruction to an agent or worker.

## 10. File uploads and object storage

### SR-FILE-01 — Upload allowlist

Uploads MUST have explicit per-feature format allowlists. Extension, declared MIME type and detected file signature MUST agree. Unsupported formats, empty payloads and malformed files MUST be rejected.

### SR-FILE-02 — Bounded processing

The server MUST enforce byte, dimension, duration, decoder, memory, CPU and time limits before and during processing. Image processing MUST use maintained libraries and safe resource limits. A decompression bomb or pathological media object MUST not exhaust the bot.

### SR-FILE-03 — Private by default

Uploaded objects MUST be private unless a documented feature explicitly publishes them. Download routes MUST verify guild, member and object permissions every time. Object IDs are not authorisation tokens.

### SR-FILE-04 — Integrity

The object store MUST verify recorded size and SHA-256 metadata during retrieval. Incomplete writes MUST be removed or quarantined. Metadata and object deletion MUST be reconciled safely after partial failure.

### SR-FILE-05 — Content delivery

User uploads MUST not be executed or rendered as active content on the dashboard origin. Use correct content types, nosniff, safe filenames, attachment disposition where appropriate and a separate origin for public untrusted media when the deployment supports it.

### SR-FILE-06 — Malware and abuse handling

Where users can upload arbitrary files or media, operators SHOULD enable malware scanning or equivalent quarantine for supported formats, and must have abuse reporting and takedown procedures. This control is not implied by MIME validation alone.

## 11. Data, privacy, retention and cryptography

### SR-DATA-01 — Data classification

Every stored field MUST be classified as public, guild-private, member-private, operator-only, credential or diagnostic. Collection MUST be limited to the feature's purpose.

### SR-DATA-02 — Encryption in transit

External API and provider traffic MUST use TLS with certificate validation. Production browser traffic MUST use HTTPS. Internal loopback HTTP is permitted only inside a single trusted host boundary; cross-host service traffic requires authenticated transport and network restrictions.

### SR-DATA-03 — Encryption at rest

Database files, object stores, volumes, backup archives and secret-bearing session records MUST be protected by private filesystem permissions and infrastructure-level encryption at rest. Key ownership, rotation, recovery and separation from backup media MUST be documented by the operator.

### SR-DATA-04 — Parameterised persistence

All values MUST use parameterised queries. Transactions MUST be used for related writes, permission-sensitive state transitions, and consistency across metadata. Dynamic SQL identifiers MUST come only from trusted schema introspection or a fixed allowlist.

### SR-DATA-05 — Retention policy

The guild retention choice MUST be enforced at departure and cleanup boundaries. Unset or invalid retention policy MUST never trigger deletion. A transient gateway outage MUST not be interpreted as a confirmed guild departure. Retryable cleanup MUST remain observable and bounded.

### SR-DATA-06 — Deletion verification

Guild/member deletion MUST enumerate all owned records and objects, respect foreign keys, preserve explicitly retained audit/legal records, and record failures. Operators MUST verify that retries, object deletion and backup expiry behave as documented.

### SR-DATA-07 — Backup integrity and confidentiality

Backups MUST contain a consistent libSQL snapshot and RocksDB checkpoint. They MUST be encrypted, access-controlled, retained for a defined period, checked for integrity and restored in an isolated rehearsal. A hash proves accidental-corruption detection, not authenticity; use a signed manifest or protected HMAC where malicious tampering is in scope.

### SR-DATA-08 — Cryptographic primitives

Security tokens MUST use the platform CSPRNG. Password hashing is not applicable to Discord OAuth credentials; do not invent a local password system. Hashes used for integrity MUST use modern approved digests. Equality checks for secret material MUST be constant-time after safe length handling.

### SR-DATA-09 — Policy and consent

Current Terms, Privacy Policy and Community Guidelines consent MUST be enforced server-side for protected features. Policy versions and acceptance times MUST remain auditable without retaining unnecessary personal data.

## 12. Secrets and configuration

### SR-SECRET-01 — Secret inventory

The operator MUST maintain an inventory of Discord, OAuth, bridge, worker, provider, backup and any challenge-solver credentials. The inventory records owner, purpose, scope, location, rotation method and revocation path, but never the secret value.

### SR-SECRET-02 — No repository secrets

Real credentials, production URLs containing credentials, private keys, session exports and customer data MUST NOT be committed. Example configuration files MUST contain empty or clearly fake values only.

### SR-SECRET-03 — Runtime injection

Production secrets MUST be injected through a dedicated secret manager or protected deployment environment. They MUST not be passed as command-line arguments, baked into Docker layers, logged in environment dumps or copied into static frontend variables.

### SR-SECRET-04 — Rotation and revocation

Operators MUST be able to rotate the Discord bot token, OAuth client secret, bridge secret, worker token and provider keys without creating a second long-lived authority. Rotation procedures MUST include restart/reload, invalidation of prior sessions where necessary, and validation of the new credential.

### SR-SECRET-05 — Least privilege

Provider keys MUST be scoped to required APIs, quotas and environments. Separate development, CI, staging and production credentials. Optional integrations MUST remain disabled when credentials or required operator consent are absent.

## 13. Logging, audit and observability

### SR-LOG-01 — Structured diagnostics

Security-relevant events MUST record timestamp, component, action, safe actor reference, guild scope where applicable, outcome and diagnostic reference. Logs MUST be bounded and structured.

### SR-LOG-02 — Secret and personal-data redaction

Logs MUST redact tokens, cookies, OAuth codes, Authorization headers, bridge secrets, API keys, database URLs, private content and unneeded personal data. Redaction MUST be tested against nested objects, arrays and provider errors.

### SR-LOG-03 — Audit integrity

Privileged guild setting changes, command access changes, moderator operations, role mutations, retention changes and backup actions SHOULD create an audit event. Audit failure MUST be visible and must not be misreported as a successful audit.

### SR-LOG-04 — Access to diagnostics

Bot-wide logs and integration status MUST remain restricted to bot moderators. Guild audit records MUST be restricted to authorised members of that same guild. Pagination and export MUST preserve the same scope.

### SR-LOG-05 — Retention

Diagnostic and audit retention MUST be defined, enforceable and proportionate. Do not retain raw provider payloads or full user-submitted content solely because they might be useful later.

## 14. Availability, abuse resistance and resilience

### SR-AVAIL-01 — Rate limits

Rate limiting MUST exist at both the network/API and expensive-operation boundaries. It MUST be keyed by trusted client, authenticated account, guild and/or token as appropriate. Untrusted forwarding headers MUST not override the transport peer address.

### SR-AVAIL-02 — Concurrency budgets

Worker concurrency, image-processing concurrency, database connections, queue depth, retries and provider requests MUST have explicit upper bounds and per-guild fairness.

### SR-AVAIL-03 — Timeouts and cancellation

External requests MUST have connect and total timeouts. Aborted user requests SHOULD cancel upstream work when safe. Retries MUST be bounded, jittered where appropriate and restricted to transient failures.

### SR-AVAIL-04 — Graceful degradation

A failed metadata provider or optional worker MUST not crash the Discord client or block unrelated guilds. Degraded states MUST be reported truthfully and must preserve enough context for recovery.

### SR-AVAIL-05 — Database exhaustion

Database and worker queue failures MUST fail closed for protected writes, return bounded errors, and avoid unbounded retries. Health endpoints MUST expose readiness without leaking internal credentials or data.

## 15. Secure development and software supply chain

### SR-SUPPLY-01 — Reviewed changes

Security-sensitive changes to authentication, guild isolation, bridge routing, storage, scraping, role mutation and deployment MUST receive focused review by a maintainer familiar with the affected trust boundary.

### SR-SUPPLY-02 — Dependency control

Dependencies MUST be locked and reviewed. Automated vulnerability scans MUST run on supported dependency manifests and container images. Critical or high vulnerabilities affecting shipped paths MUST be triaged before release, with documented exceptions.

### SR-SUPPLY-03 — GitHub Actions

Workflows MUST use least-privilege permissions. Third-party actions SHOULD be pinned to verified full-length commit SHAs. Pull-request code MUST not receive production secrets. Privileged workflows MUST avoid executing untrusted fork code with write credentials.

### SR-SUPPLY-04 — Build provenance

Release artifacts SHOULD include an SBOM, build provenance and artifact attestations. Consumers SHOULD verify provenance before deployment. An immutable action SHA is an integrity property, not proof that the action owner or repository is trustworthy.

### SR-SUPPLY-05 — Container hardening

Production containers SHOULD run as non-root, use read-only root filesystems, drop unnecessary capabilities, enable no-new-privileges, limit processes/resources and use a minimal pinned base image. Persistent writable paths MUST be explicit.

### SR-SUPPLY-06 — Security tooling

Type checks, tests, static analysis, dependency audit, container scanning and source-hardening checks MUST have a final CI gate that fails when a required step fails or is skipped. Intermediate \`continue-on-error\` behaviour MUST not cause the workflow to report success after a required check failed.

### SR-SUPPLY-07 — BLA boundary

BLA obfuscation, integrity checks and defensive decoys are defense-in-depth. They MUST NOT be treated as authentication, authorisation, encryption, input validation, sandboxing or a replacement for tests. Protect only shipped artifacts and preserve functional equivalence.

### SR-SUPPLY-08 — Reproducible review

A release MUST be traceable to a source commit, dependency lockfiles, build workflow and artifact digest. Generated binaries and unreviewed output MUST not be substituted into a release.

## 16. Incident response and release gates

### SR-IR-01 — Reporting channel

Security vulnerabilities MUST be reported privately using the repository security reporting route when available. Public issues MUST not contain exploit instructions, secrets, affected user data or production identifiers.

### SR-IR-02 — Triage and severity

Reports MUST be assessed for affected assets, exploitability, scope, confidentiality/integrity/availability impact, exposure window and available mitigations. The maintainer MUST assign a severity and owner; unconfirmed suspicions must remain unconfirmed.

### SR-IR-03 — Containment

Operators MUST be able to disable a compromised integration or worker, revoke OAuth/Discord/provider credentials, rotate bridge tokens, invalidate sessions, restrict network ingress and stop a compromised deployment.

### SR-IR-04 — Evidence preservation

Incident evidence MUST be collected with timestamps and access controls. Preserve only necessary logs and records. Do not copy entire private databases or user uploads into public issue trackers.

### SR-IR-05 — Recovery

Restore from a verified clean release and a verified backup. Re-establish credentials and access policies before reopening traffic. Validate guild isolation and data consistency before declaring recovery complete.

### SR-IR-06 — Release blockers

A known cross-guild disclosure, unauthorised privileged mutation, remote code execution, secret compromise, unbounded destructive operation or materially unsafe SSRF path MUST block release until mitigated or formally accepted by the accountable maintainer with compensating controls.

## 17. Verification strategy and framework mapping

Lemegeton adopts a risk-based subset of external frameworks. It does not claim certification or full compliance.

| Framework | How it is used |
|---|---|
| OWASP ASVS 5.0.0 | Main application verification catalogue; aim for Level 2 coverage on the dashboard and control plane, with selected higher-assurance controls where risk warrants |
| OWASP Threat Modeling Cheat Sheet | Identify assets, actors, trust boundaries, abuse cases and STRIDE threats |
| NIST SSDF SP 800-218 v1.1 | Integrate secure development practices into planning, implementation, review, build and release |
| NIST CSF 2.0 | Organise governance, identification, protection, detection, response and recovery |
| RFC 9700 | OAuth 2.0 security baseline for redirect-based authentication |
| GitHub Actions secure-use guidance | Workflow permissions, action pinning, secret handling and artifact provenance |

Every requirement should map to one or more of:

- source location and code owner;
- unit/integration test;
- CI job and result;
- deployment setting or infrastructure control;
- operational procedure or rehearsal record.

A requirement is complete only when its acceptance evidence is available. A source comment or checklist tick is not enough.

## 18. Open verification priorities

The following items were not proven complete by the source review performed for this document:

1. Test the nonce-based CSP in supported browsers across public, authenticated, picker and error pages; determine whether \`style-src-attr 'unsafe-inline'\` can be removed.
2. Verify branch protection/rulesets, required reviews, required CI checks and restrictions on direct pushes.
3. Verify production TLS termination, trusted proxy configuration, public port exposure and HSTS behaviour.
4. Verify backup encryption, signed integrity manifests, off-host access policy and a successful isolated restore.
5. Verify database/object-store volume permissions and encryption at rest in the actual deployment.
6. Verify DNS rebinding and redirect protections end-to-end for every user-controlled fetcher and worker network.
7. Verify artifact SBOM/provenance/attestation generation and consumer verification.
8. Verify alert routing, incident ownership and recovery exercises.
9. Complete a live Discord OAuth acceptance test against the registered production application and exact redirect URI.

Track these items in the checklist and an issue or decision record. Do not silently downgrade their status.

## 19. References

- [OWASP Application Security Verification Standard 5.0.0](https://github.com/OWASP/ASVS/tree/v5.0.0)
- [OWASP Threat Modeling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Threat_Modeling_Cheat_Sheet.html)
- [OWASP SSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)
- [RFC 9700 — Best Current Practice for OAuth 2.0 Security](https://www.rfc-editor.org/rfc/rfc9700.html)
- [NIST SP 800-218 — Secure Software Development Framework v1.1](https://csrc.nist.gov/pubs/sp/800/218/final)
- [NIST Cybersecurity Framework 2.0](https://nvlpubs.nist.gov/nistpubs/CSWP/NIST.CSWP.29.pdf)
- [GitHub Actions secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)
- [GitHub artifact attestations](https://docs.github.com/en/actions/concepts/security/artifact-attestations)

NIST SP 800-218 Rev. 1 / SSDF 1.2 was an initial public draft in the sources reviewed, not a final replacement for v1.1. Re-check publication status during the next annual review.
