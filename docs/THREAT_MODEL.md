# Lemegeton 3.0 — Threat Model

**Version:** 3.0 · **Reviewed against:** \`lemegeton-v3\` at \`867c2195b6aac2b5da88d04387dfd38ec71473cb\` · **Date:** 30 November 2026

<p align="center">
  <img src="../assets/threat-model.svg" alt="Threat model with untrusted Discord, browser, provider and repository actors crossing public ingress, application, worker and private data trust boundaries." width="100%">
</p>

## 1. Executive summary

Lemegeton is a multi-tenant Discord bot with an optional web dashboard. Its most consequential security risks are not limited to a conventional web login: a successful attack can cross guild boundaries, mutate Discord roles or server settings, use a bot-wide operator capability, retrieve private media objects, compromise OAuth sessions, reach internal services through a fetcher, or alter the software delivered to every guild.

This model treats the Discord platform, browser, metadata providers, source websites, CI system and deployment host as separate trust domains. It assumes that requests and content arriving from outside a component are untrusted even when they arrive through a provider API or an authenticated Discord interaction.

The model is specific to the source topology and currently visible controls. It is not a penetration test and does not prove that every threat is exploitable or fully mitigated.

## 2. System boundary and trust zones

| Zone | Components | Trust assumption |
|---|---|---|
| Z0 — External principals | Discord users, guild administrators, browser clients, internet clients | Untrusted; identity claims must be verified |
| Z1 — External platforms | Discord API/gateway, metadata APIs, public source sites, GitHub | Third-party availability and responses are not under application control |
| Z2 — Public delivery | HTTPS reverse proxy, static dashboard export, public dashboard routes | Internet reachable; every request and payload is hostile until validated |
| Z3 — Application authority | Rust/Actix Web API, Node.js Discord bot, command handlers, TypeScript bridge | Trusted only after local authentication and authorisation checks |
| Z4 — Isolated execution | Custom Roles picker, Botasaurus worker, Firecrawl Local worker | Restricted capability; never inherit bot or database authority unnecessarily |
| Z5 — Private persistence | libSQL, RocksDB, backups, local logs | Sensitive state; access must be limited to approved services and operators |
| Z6 — Build and control plane | GitHub repository, Actions, dependency registries, release artifacts, operator secrets | High-value supply-chain boundary; compromise can become production compromise |

A trust boundary exists wherever data or authority crosses zones. Examples include Discord → bot, browser → Rust API, Rust API → TypeScript bridge, picker → image fetcher, source page → scraper, application → libSQL/RocksDB, and GitHub Actions → release artifact.

### 2.1 Data-flow overview

1. Discord sends an interaction to the Node.js bot. The bot obtains guild and actor context, checks consent and feature/command policy, dispatches the command and uses shared helpers.
2. The browser loads the static Next.js dashboard and sends same-origin requests to the Rust/Actix Web API. The API validates the session, CSRF/origin for writes, rate limits, guild access and bot-moderator authority before proxying an approved operation.
3. Rust calls the TypeScript bridge over loopback using a bearer secret. The bridge independently checks that secret and resolves current guild/member permissions before performing a mutation.
4. The Custom Roles picker uses a scoped, expiring link token and a separate HTTP service. External image fetches are a second untrusted network boundary.
5. Provider adapters and isolated scraping workers fetch third-party content. Responses are parsed as untrusted data and normalised before entering application logic.
6. libSQL stores structured records and ownership metadata. RocksDB stores private object bytes. Backup processes must preserve a consistent snapshot of both stores.
7. GitHub Actions checks code, dependencies, worker configuration, builds and container artifacts. Only approved source and build outputs should reach production.

## 3. Threat actors and capabilities

| Actor | Capability | Motivation / likely outcome |
|---|---|---|
| Anonymous internet attacker | Sends arbitrary HTTP requests, scans routes, probes OAuth and public surfaces | Account takeover, service disruption, SSRF, exploit discovery |
| Malicious guild member | Controls Discord input, component IDs, uploaded content and feature interactions in a guild | Abuse moderation, reveal private data, exhaust capacity or affect other tenants |
| Compromised guild manager | Has valid Manage Server or Administrator authority in one guild | Abuse permitted controls; attempt to cross the guild boundary |
| Stolen dashboard user | Possesses a valid browser session or OAuth refresh token | Access guild controls, audit data or linked Discord account |
| Malicious provider/source | Returns malformed JSON/HTML, hostile links, enormous results or misleading metadata | Parser exploitation, SSRF pivot, poisoned records, availability loss |
| Compromised provider credential | Uses an operator API key outside its intended scope | Quota theft, data disclosure, cost exhaustion |
| Malicious or compromised dependency/action | Runs code during install/build/CI | Credential theft, artifact substitution, persistent backdoor |
| Compromised operator host | Reads process memory, files, volumes and environment | Broad compromise of bot, database, OAuth and backup data |
| Insider with excessive authority | Uses legitimate shell, GitHub or moderator permissions outside intended purpose | Exfiltration, tampering, concealment or destructive deletion |

Assume attackers can replay requests, guess identifiers, race concurrent operations, send unexpected encodings, control provider content, exploit weak deployment defaults and use public information about the project. Do not assume an authenticated user is benevolent.

## 4. Assets and security impact

The highest-impact assets are the Discord bot token, OAuth client secret and bearer tokens, dashboard session and refresh-token records, dashboard bridge secret, private database and object-store contents, backup sets, provider credentials, registered bot-moderator authority, and the integrity of source/build artifacts.

A compromise of the bot token can affect every guild in which the bot is installed. A cross-guild authorization failure can expose one guild's private records to another. A compromise of the build pipeline can bypass otherwise-correct runtime controls. These are high-impact scenarios even when the initial weakness is a small validation or configuration defect.

## 5. STRIDE analysis

STRIDE is used as a systematic prompt, not as a claim that every threat class is equally likely.

| Threat class | Lemegeton attack path | Impact | Required controls and evidence |
|---|---|---|---|
| Spoofing | Forged OAuth callback, reused state, stolen session cookie, forged bridge bearer token, forged picker token | Account or service impersonation | Browser-bound single-use OAuth state; PKCE; secure cookies; session revocation; constant-time bridge comparison; scoped picker tokens |
| Tampering | Alter guild ID, actor ID, command setting, retention choice, archive record, provider identity or object metadata | Unauthorised configuration, corrupted data or cross-guild mutation | Server-side identity; permission recheck; parameterised SQL; object digest/size checks; audit events; two-guild tests |
| Repudiation | Privileged change has no trustworthy audit record, or an operator can alter local logs | Inability to investigate or attribute changes | Structured audit records; append-oriented access; protected logs; timestamps; restricted log access; backup and retention policy |
| Information disclosure | IDOR, public bridge, exposed session token, debug error, shared cache, object-key guessing, backup theft | Guild/member privacy breach and credential compromise | Authorisation at every request; private bridge; safe errors; scoped caches; private object storage; encryption and restricted backup access |
| Denial of service | Large body, decompression bomb, image decode loop, repeated provider call, expensive Atlas/search request, queue saturation | Bot or dashboard unavailable across guilds | Streaming limits; body limits; timeouts; per-IP/account/guild limits; concurrency budgets; cancellation; graceful degradation |
| Elevation of privilege | Client-side manager flag, stale guild role, component replay, bot moderator UI flag, bridge confused deputy | Role mutation or bot-wide authority without valid permission | Server-side revalidation; guild/member/role hierarchy checks; protected moderator routes; separate bridge auth and actor auth |

## 6. Prioritised threat register

The following ratings are qualitative planning priorities. They are not incident findings or measured likelihoods.

### T-01 — Cross-guild data disclosure or mutation

- **Priority:** Critical
- **Entry points:** Discord commands/components, dashboard route IDs, bridge payloads, caches, scheduled jobs and object lookup.
- **Abuse case:** An actor authorised in Guild A changes a path or identifier and reads or mutates a record belonging to Guild B.
- **Impact:** Private archive/media exposure, settings tampering, member privacy breach, data destruction.
- **Controls:** Carry authoritative guild scope end to end; re-fetch current member permissions; scope SQL, objects, caches and audit; add negative two-guild tests.
- **Verification:** Use identical test user and asset identifiers in two guilds. Attempt cross-guild read, update, delete, export and pagination through both Discord and dashboard flows.
- **Residual risk:** High if any helper or worker drops guild context. Treat any confirmed cross-guild access as a release blocker.

### T-02 — Dashboard OAuth callback/session compromise

- **Priority:** High
- **Entry points:** \`/oauth/start\`, \`/oauth/callback\`, cookies, token refresh and public API routes.
- **Abuse case:** An attacker injects or replays an OAuth response, abuses a redirect mismatch, steals a session, or exploits browser script execution.
- **Impact:** Dashboard account takeover, guild setting changes or access to operator-visible information.
- **Controls:** Exact callback registration; browser-bound single-use state; PKCE S256; HttpOnly/Secure/SameSite cookies; per-session CSRF; token isolation; session expiry and revocation; CSP.
- **Current source observations:** State and browser nonce binding, single-use state retrieval, CSRF/origin validation and secure-cookie helpers are present. PKCE parameters were not present in the inspected authorization URL. CSP currently permits inline script and style.
- **Verification:** Test callback replay, wrong browser nonce, wrong Origin, code substitution, redirect mismatch, token refresh races, logout and session fixation. Add PKCE tests before declaring alignment with RFC 9700.

### T-03 — Internal bridge exposure or confused deputy

- **Priority:** Critical
- **Entry points:** Dashboard bridge, Atlas bridge, picker service, Docker networking, reverse-proxy rules.
- **Abuse case:** An attacker reaches an internal HTTP port or persuades Rust to proxy a mutation under the wrong actor/guild context.
- **Impact:** Bot-wide diagnostics disclosure, guild mutation, privileged command setting changes.
- **Controls:** Loopback/private binding, high-entropy bridge bearer secret, constant-time comparison, narrow routes and methods, bounded JSON, independent guild/member permission checks.
- **Verification:** External port scan; invalid/short secret tests; route and method fuzzing; actor/guild mismatch tests; confirm that browser requests cannot reach service ports directly.

### T-04 — SSRF through URL or image fetch

- **Priority:** High
- **Entry points:** Custom Roles image fetch, Firecrawl URL input, source adapters and any user-influenced server-side HTTP request.
- **Abuse case:** A public hostname resolves to a private address, a redirect reaches an internal endpoint, or a parser changes the destination after validation.
- **Impact:** Cloud metadata or local service access, credential disclosure, internal port scanning.
- **Controls:** Protocol/host policy, DNS validation of all answers, connection pinning or egress enforcement, redirect revalidation, private/reserved IP rejection, worker network isolation and request caps.
- **Current source observations:** The Custom Roles image fetcher resolves all DNS answers and rejects non-public addresses. The Firecrawl bridge rejects private/reserved literal IPs; the isolated Firecrawl worker is specified to use public-only network policy.
- **Verification:** Test IPv4 and IPv6 private/reserved addresses, IPv4-mapped IPv6, DNS rebinding, mixed public/private answers, redirects, encoded IPs, alternate ports and cloud metadata ranges against the real connection path.

### T-05 — Malicious uploaded content or media parser exhaustion

- **Priority:** High
- **Entry points:** Archive uploads, Custom Roles images, media storage and image/audio/video parsers.
- **Abuse case:** Uploads mismatch extensions and signatures, contain decompression bombs, exploit a decoder, or exhaust memory/CPU.
- **Impact:** Worker compromise, service denial, malicious content delivery or private object exposure.
- **Controls:** Format allowlists, size/dimension/duration bounds, safe decoding, separate worker limits, private object metadata, size/digest checks, no active rendering on the dashboard origin.
- **Verification:** Fuzz parsers; test malformed images, animated media, oversized dimensions, truncated streams, invalid MIME, polyglots, duplicate multipart parts and cancellation.

### T-06 — Provider response poisoning or parser injection

- **Priority:** High
- **Entry points:** AniList and other provider clients, metadata sources, public web pages, feed parsers and scraper output.
- **Abuse case:** A provider returns malicious markup, misleading links, enormous arrays or values designed to be interpreted as trusted metadata or instructions.
- **Impact:** Stored metadata corruption, unsafe link rendering, SSRF pivot, downstream parser failure or resource exhaustion.
- **Controls:** Strict typed validation; canonical URLs; bounded payloads; text rendering; no execution of provider content; provenance per fact; preserve conflicting data rather than guessing.
- **Verification:** Fixture-based malformed provider responses, hostile markup, nested objects, invalid Unicode, extreme arrays and conflicting identifiers.

### T-07 — Credential leakage and token replay

- **Priority:** Critical
- **Entry points:** Environment files, logs, Git history, CI, source maps, container layers, backups and error attachments.
- **Abuse case:** An attacker finds a bot token, OAuth refresh token, bridge secret or provider API key and reuses it.
- **Impact:** Bot takeover, user account access, internal service impersonation or third-party abuse.
- **Controls:** Secret manager, restricted runtime injection, redaction tests, repository scanning, scoped keys, rotation/revocation procedures and minimal token lifetime.
- **Verification:** Canary secrets in test fixtures; assert they never appear in logs, API responses, built browser assets or uploaded artifacts.

### T-08 — Dependency or CI pipeline compromise

- **Priority:** Critical
- **Entry points:** npm/pip/Cargo dependencies, GitHub Actions, build scripts, Docker base images and artifact publication.
- **Abuse case:** A compromised package or action executes during install/build and steals a secret or substitutes a binary.
- **Impact:** Persistent production compromise across all guilds.
- **Controls:** lockfiles; dependency review; full-SHA action pinning; read-only workflow permissions; isolated fork builds; security scans; SBOM and provenance; signed artifacts; protected branch rules.
- **Current source observations:** The v3 workflow pins its visible GitHub Actions by full commit SHA, uses limited workflow permissions, runs package audits, Bandit/pip-audit, Trivy and Rust/TypeScript checks. Container configuration includes non-root and read-only hardening.
- **Verification:** Confirm branch protections and required checks in GitHub settings; verify artifact attestations and provenance; review the final gate rather than only intermediate job results.

### T-09 — Retention/deletion abuse or incomplete cleanup

- **Priority:** High
- **Entry points:** Guild retention setting, guild leave event, cleanup worker, object deletion and backup expiry.
- **Abuse case:** An unavailable guild is mistaken for a departed guild, an unset policy causes deletion, or a partial cleanup silently leaves private objects behind.
- **Impact:** Irrecoverable data loss or indefinite retention of data expected to be deleted.
- **Controls:** Explicit delete/retain decision, fail-closed policy, confirmed departure, transactionally scoped record deletion, bounded retry and reconciliation of object cleanup.
- **Verification:** Test transient Discord outage, invalid policy, rejoin, foreign-key blockers, object deletion failure, retries and backup expiry.

### T-10 — Denial of service through expensive work

- **Priority:** High
- **Entry points:** Search, Atlas, scraping, image processing, dashboard writes, custom picker and Discord interaction concurrency.
- **Abuse case:** Repeated requests create unbounded jobs, saturate the database or hold worker slots.
- **Impact:** Shared service outage and cross-guild collateral damage.
- **Controls:** Per-IP/account/guild/token limits; worker concurrency; response size and timeout bounds; cancellation; request coalescing for public metadata; fair scheduling.
- **Verification:** Load tests with one abusive guild and one healthy guild; assert bounded memory, request duration and queue depth.

### T-11 — Audit/log disclosure or repudiation

- **Priority:** Medium–High
- **Entry points:** Logs, audit history, diagnostic issue references and support attachments.
- **Abuse case:** A user reads another guild's audit trail or a diagnostic stores credentials and private content.
- **Impact:** Privacy breach, reduced incident response quality and credential exposure.
- **Controls:** Actor/guild permission checks, safe bounded details, recursive redaction, controlled retention and restricted operator endpoints.
- **Verification:** Cross-guild audit IDOR tests, log-redaction fixtures and access-policy tests for operator-only logs.

### T-12 — Backup theft or tampering

- **Priority:** High
- **Entry points:** Backup directory, host volume, object-store checkpoint, exported archive and restore tooling.
- **Abuse case:** An attacker copies backup media or replaces files/manifests before restore.
- **Impact:** Bulk disclosure or restoration of attacker-controlled data.
- **Controls:** Encryption at rest and in transit, least privilege, off-host storage, retention policy, authenticated manifest, digest verification and isolated restore rehearsal.
- **Verification:** Test missing/altered component, wrong digest, wrong signing key, partial snapshot and recovery without overwriting live data.

## 7. Abuse cases

The following scenarios must be part of design review and regression tests:

1. A member of Guild A changes a route, query parameter, object ID or component payload to target Guild B.
2. A former manager retains a browser tab and tries to write after their Manage Server permission is removed.
3. A user replays a picker token after expiry, revocation or guild removal.
4. An OAuth callback is submitted from a different browser or is replayed after its state has been consumed.
5. A user makes an attacker-controlled hostname resolve to both public and private IP addresses.
6. A trusted public URL redirects to localhost or a link-local metadata endpoint.
7. A provider returns HTML containing script-like content or a URL that points to an internal resource.
8. An upload lies about its MIME type, has extreme dimensions or stops mid-stream.
9. A malformed dashboard body exceeds the accepted limit or contains unexpected nested properties.
10. A bridge request uses a valid service secret but a forged actor ID or an unauthorised guild ID.
11. One guild floods worker requests while a second guild attempts a routine command.
12. A CI pull request attempts to access a production secret or modify workflow permissions.
13. A backup is copied or replaced outside the intended retention and access boundary.
14. A transient gateway/API outage is mistaken for a permanent guild departure.
15. A diagnostic path includes an Authorization header, OAuth code, cookie or private provider payload.

## 8. Risk ownership and review triggers

The maintainer owns application controls and release decisions. The deployment operator owns host security, network exposure, TLS, secrets, volume encryption, backups and alerting. Provider operators own their own availability and security; Lemegeton must still validate their outputs.

Revisit this model whenever:

- a new command, dashboard route, bridge endpoint or worker is added;
- a new third-party provider or URL-fetch path is introduced;
- a new type of user content or file is stored;
- the database schema, retention logic or object key model changes;
- OAuth scopes, callback URLs, session handling or cookie policy changes;
- the bot receives a new Discord permission;
- deployment moves to a different host, proxy, container platform or network topology;
- a serious vulnerability, dependency compromise or cross-guild incident is reported.

A threat is closed only when its mitigation is implemented and independently verified. A planned control, diagram or checklist status is not closure.

## 9. References

- [OWASP Threat Modeling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Threat_Modeling_Cheat_Sheet.html)
- [OWASP ASVS 5.0.0](https://github.com/OWASP/ASVS/tree/v5.0.0)
- [RFC 9700 — OAuth 2.0 Security BCP](https://www.rfc-editor.org/rfc/rfc9700.html)
- [OWASP SSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [NIST CSF 2.0](https://nvlpubs.nist.gov/nistpubs/CSWP/NIST.CSWP.29.pdf)
- [NIST SSDF SP 800-218](https://csrc.nist.gov/pubs/sp/800/218/final)
