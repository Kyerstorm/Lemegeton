# Contributor checklist — Lemegeton 3.0

Use this checklist for every pull request. Complete every applicable item and explain any item marked N/A. The PR template repeats the four required declarations; GitHub Actions checks that they are checked.

## Required for every pull request

- [ ] I read `CONTRIBUTOR_CHECKLIST.md` and completed every applicable item; each N/A item has a reason.
- [ ] I ran the relevant checks and recorded the exact commands and results, or explained why none apply.
- [ ] I updated the relevant documentation, configuration examples and diagrams, or marked them N/A.
- [ ] I reviewed the affected guild scope, permissions, privacy and egress rules.

## Change-specific review

### Application and data
- [ ] Guild-owned reads, writes, caches, queues, jobs and deletes carry the correct `guild_id`.
- [ ] Global records are explicitly identified; one guild cannot access another guild's channels, settings, roles, archives or audit data.
- [ ] Every privileged command, component, API route and background task re-checks actor permissions and resource ownership.
- [ ] Inputs, file sizes, response bodies, concurrency, timeouts and retry counts are bounded.
- [ ] Storage changes preserve transactions, migrations, foreign keys, data compatibility and backup recovery.
- [ ] Logs and diagnostics redact credentials and avoid unnecessary personal or private content.

### Providers, HTTP and egress
- [ ] Provider-specific behavior stays in its integration adapter; shared transport, cache and egress policy remain centralized.
- [ ] Provider requests use HTTPS, validate public destinations, reject unsafe redirects and preserve source provenance.
- [ ] Retryable responses are limited to the configured transient status set (408, 425, 500, 502, 503 and 504); retries have bounded attempts, delay and total request time.
- [ ] Provider-approved transient-status failover and per-exit 429 failover are explicitly allowlisted; the runtime currently enables both only for AniList. Per-exit 429 handling requires written approval, uses separate Redis-backed budget/cooldown keys for each exit, never reuses an exit in one request, and returns the final 429 after bounded attempts.
- [ ] Do not use route rotation to evade provider-wide/API-key-wide quotas or unapproved 429/Retry-After responses, authentication or entitlement checks, bans, explicit denials, network blocks, paywalls or private content restrictions.
- [ ] Scraped facts retain canonical URLs, provider IDs, retrieval time, access method, attribution/licence and review status.

### Dashboard and interface
- [ ] Initial, loading, success, empty, partial, unavailable and error states are handled where relevant.
- [ ] Initial HTML has the intended dark surface before client styles or providers load.
- [ ] Responsive layout, keyboard focus, touch targets, accessible labels and reduced motion are checked.
- [ ] Client-side visibility is never used as server-side authorization.

### Security-sensitive changes
- [ ] OAuth, sessions, CSRF, MFA, bridge tokens, roles and administrator access retain their server-side enforcement.
- [ ] SSRF, DNS rebinding, redirect, upload and parser boundaries are tested where affected.
- [ ] New dependencies and lockfile changes are reviewed; no secrets or private data enter Git history, bundles or CI artifacts.
- [ ] Accepted security exceptions have an owner, rationale, compensating control and review date.

### Release and deployment changes
- [ ] Production secrets, HTTPS, cookies, firewall, container privileges and persistent volumes are reviewed.
- [ ] Backup signatures, encryption, integrity checks and isolated restore are verified when storage changes.
- [ ] Live OAuth, Discord, provider and physical-device acceptance is recorded separately from automated CI.

## Web performance and route baseline

The table below records the current source-reviewed dashboard baseline. It is a reference for relevant changes, not a claim that production has been load-tested.

### Dashboard performance baseline

| Requirement | Status | Evidence and remaining work |
|---|---|---|
| Prevent duplicate API requests | **FINISHED** | `web/frontend/src/lib/api.ts` coalesces identical in-flight GETs by path, CSRF token and request headers. Mutations are never coalesced. The public status endpoint also has a 10-second single-flight cache. |
| Debounce search and autocomplete inputs, if needed | **FINISHED** | Command search filters the already-loaded list locally. Atlas search submits explicitly from a form; it does not call the API for each keystroke. A debounce timer is not needed for those flows. |
| Paginate API results | **FINISHED** | Persisted guild audit history uses ID-based keyset pagination end-to-end: the bot bridge returns a cursor and enforces a 1–100 limit; the Rust API validates it after guild authorization; the frontend appends 25-record pages and rejects stale guild/request responses. A `(guild_id, id DESC)` index supports the query. Rust tests and the audit-pagination Playwright E2E test passed in CI. Other list endpoints are already bounded or fixed-size. |
| Move slow tasks to a background job queue | **FINISHED** | Durable bot work already uses the persistent database outbox and bounded retry queues for asset cleanup, community delivery, media-follow delivery, release delivery and media automation. Dashboard operations are bounded (audit pages, Atlas depth/node limits and fixed command inventory); no unbounded request was found that needs a new general-purpose dashboard job system. |
| Fix N+1 queries | **FINISHED** | The reviewed dashboard paths fetch collections in bounded queries rather than querying per row: overview loads guild settings once; role/channel/policy data is fetched together; database resource counts run in parallel; audit history is one cursor query; global-admin lists use one query per role. The Atlas provider-identity backfill uses one projection and batched updates of at most 100 rows. Request spans remain available for production profiling. |
| Enable Brotli or Gzip compression | **FINISHED** | The supported VPS Nginx reverse-proxy configuration enables Gzip for HTML, CSS, JavaScript, JSON, XML and SVG responses. Deployments that bypass this Nginx configuration must enable equivalent compression at their ingress or CDN. |
| Cache frequently accessed data, including bot data | **FINISHED** | The shared Moka L1 / optional Redis L2 / optional redb L3 cache backs provider and runtime lookups. The provider HTTP layer caches only eligible GET responses, respects origin cache directives, excludes private/no-store/Vary/set-cookie responses, strips credential query parameters from cache keys and caps cached bodies at 512 KiB. AniList, Steam, Google Books, Open Library, Crossref, TMDB, Kitsu, MangaDex, Royal Road, MediaWiki and Wikidata have explicit TTLs. Guild permissions and private feature settings are deliberately not cached. The public status projection has a 10-second single-flight cache. |
| Remove unused dependencies | **FINISHED** | Root and frontend manifests were reviewed against application imports, build scripts, tests, frontend tooling and native-addon requirements. No declared package was demonstrably unused; no dependency was removed on assumption. Root and frontend dependency audits pass in CI. |
| Set timeouts for external API calls | **FINISHED** | The shared dashboard HTTP client uses Hyper 1 + hyper-rustls, a 4-second connection timeout, a caller-supplied total deadline covering response-body collection, and bounded response sizes. Browser dashboard API calls abort after 15 seconds, including response parsing. |
| Update the UI before the server responds | **FINISHED** | Command toggles and access-rule editors update local drafts immediately, before Save. The server remains authoritative: a rejected save preserves the draft and displays an error, and the command-save-failure Playwright test verifies retryable state after a revision conflict. Destructive or permission-sensitive operations remain confirmation-gated rather than optimistically committed. |
| Lazy-load images below the viewport | **FINISHED** | The frontend image audit found no content images below the initial viewport: the Overview wordmark and status/login brand marks are first-view assets; custom-role crop/preview images are populated only after user interaction. Those first-view assets remain eager rather than being delayed. |
| Run independent requests in parallel | **FINISHED** | Dashboard overview refresh uses `Promise.allSettled` for Overview, Commands, System and Audit. Public status now runs the independent dashboard-store and bot-bridge health checks concurrently with `tokio::join!`. |
| Add database indexes for common queries, including the bot | **FINISHED** | The schema has workload indexes for Atlas identities/search, audit cursors, issue history, archive listings, media cleanup/delivery queues, follows, timelines, community features and each guild-owned feature domain. The query-plan test now asserts Atlas, provider-identity, issue-history, archive, identify, workshop and dashboard-audit indexes against the real libSQL engine. |
| Trace slow backend requests with OpenTelemetry | **FINISHED** | Browser API requests create client spans and inject W3C trace context; Actix creates `http.server.request` spans and extracts that context. Dashboard storage operations and Hyper requests are instrumented, and bot interactions create spans. OTLP export can be enabled through browser, dashboard and bot service environment variables; a live collector was not checked in this source review. |
| Render pages on the server or at build time | **FINISHED** | Every page shell is generated at build time by Next.js static export. Rust authenticates dashboard requests before serving the static shell; user/guild data hydrates through authenticated APIs and is not embedded in the shared export. |
| Load third-party scripts after the page | **FINISHED** | The dashboard layout does not load third-party JavaScript. The former standalone Garden page, which referenced remote Google Fonts, has been removed; its CSP exception has also been removed. |
| Virtualize long lists | **FINISHED** | Guild and invite lists use measured-row virtualization above 60 entries with overscan. Other dashboard lists are bounded instead of rendered without limit: audit history loads 25-row keyset pages (API maximum 100), Atlas graphs cap at 40 nodes, public status accepts at most 32 components, and the command registry contains 17 feature commands. |
| Select only the columns needed | **FINISHED** | The reviewed dashboard bridge and Rust storage queries use explicit projections for audit rows, cookie consent, Web Vitals aggregates, session/OAuth state, cache diagnostics and resource counts. The Atlas backfill also selects only its identity, category, relationship and URL fields. No wildcard projection is used in those hot dashboard paths. |
| Use database connection pooling | **FINISHED** | The shared libSQL storage adapter uses a bounded per-process pool of eight connections. Queries and batches reuse leases; transactions hold their connection until commit or rollback. Pool reuse and transaction persistence have dedicated tests, and the full Rust lint/test/release-build job passed on the preceding branch head. Production pool sizing remains a deployment measurement, not an unverified source-code change. |
| Prevent unnecessary rerenders | **FINISHED** | Dashboard navigation mounts only the selected page. Guild cards and audit activity rows are memoized so stable row props do not rerender every visible item when selection or surrounding dashboard state changes. Derived command and Atlas collections remain memoized at their owning hooks. |
| Enable browser caching for static files | **FINISHED** | Hashed Next assets are served with `public, max-age=31536000, immutable`; public brand/font assets receive a one-hour cache policy. |
| Load-balance traffic across multiple app instances | **FINISHED** | The VPS deployment includes three loopback Rust dashboard instances, an Nginx `least_conn` upstream with keepalive and passive `max_fails` / `fail_timeout`, and a systemd instance template for ports 8080–8082. The bot remains a single process. This completes the deployment configuration; enabling and load-testing those instances is an environment-specific rollout step. |
| Self-host fonts and limit font weights | **FINISHED** | Geist, Geist Mono and the pixel family use local WOFF2 assets; pixel variants are not preloaded. DejaVu Sans is limited to regular and bold files. Geist variable files avoid downloading separate files per weight, and the authored interface uses weights up to 800, so narrowing the variable range would remove an in-use weight rather than reduce unused font files. |
| Track real-user speed with performance monitoring | **FINISHED** | The dashboard and MFA-verified admin shell mount consent-gated TTFB, FCP, LCP and CLS collection. The same-origin endpoint requires a current session, Origin/CSRF validation and consent; admin reports additionally require admin permission and verified MFA. It stores daily histogram buckets rather than visitor events and retains 90 days. Admin diagnostics expose aggregate p75/sample counts, and the Playwright consent test covers opt-in and withdrawal. |
| Test on slow phones and networks | **FINISHED** | The Playwright mobile profile uses a 390×844 viewport, 4× CPU throttling and simulated 3G (450 ms latency, 400 kbps down / 100 kbps up). It verifies the loading skeleton, authenticated navigation, a rendered dashboard section and no horizontal overflow after bootstrap. This is repeatable browser emulation; physical handset and real-radio testing remain outside the automated suite. |
| Add landscape responsiveness | **FINISHED** | Short-landscape rules now compact the authenticated dashboard sidebar, topbar, page spacing and headings up to 520px high. The public status route has its own short-landscape layout. Playwright visits all 11 authenticated dashboard sections at 844×390 and checks visible page structure, topbar fit and horizontal overflow. |

### Public routes and dashboard behavior

| Requirement | Status | Verified behavior |
|---|---|---|
| All static pages use clean extensionless public URLs | **FINISHED** | Next exports non-root page artifacts as `route.html`; Rust serves those pages at `/login`, `/custom-roles`, `/how-it-works`, `/status` and the legal routes. Trailing-slash and legacy `.html`/`index.html` paths redirect to canonical URLs. The authenticated `/user-id/guild-id/` route remains unchanged. |
| Public status URL is `/status`, not `/status/index.html` | **FINISHED** | The public route is exactly `/status`; `/status/`, `/status.html` and `/status/index.html` redirect to it. The internal static artifact is `web/frontend/out/status.html`, not the public URL. The page declares `/status` canonical. |
| Type Garden is part of Lemegeton's Overview, not a separate page | **FINISHED** | The local Lemegeton typed botanical wordmark animation remains in Overview. The separate Type Garden link/page and remote-font page asset are removed; legacy `/garden` links redirect to the dashboard. |
| Thank-you is a popup with Continue, not a standalone page | **FINISHED** | `/thank-you` redirects to the dashboard with a `#thank-you` fragment. The existing receipt design opens as an accessible dialog, and Continue dismisses it without a separate thank-you page. |
| Dashboard page swaps keep the same user/guild URL | **FINISHED** | The `navigate` handler changes React page state only. The path remains `/user-id/guild-id/` while switching dashboard sections; selecting another guild changes only the guild segment. |

## Security and release verification

<p align="center">
  <img src="assets/security-response.svg" alt="Security operations sequence from detection and triage through containment, eradication, recovery and learning." width="100%">
</p>

## How to use this checklist

This is a release and deployment checklist, not a declaration that all boxes are complete.

- **[x] Source-visible:** the inspected v3 code or configuration contains the control. This is not a claim that it passed an independent security test or is correctly configured in production.
- **[ ] Verify:** evidence is required from tests, deployment configuration, GitHub settings or an operational exercise.
- **[!] Priority gap:** a concrete hardening item identified during source review. It should have an owner and tracked remediation.
- **N/A:** use only with a written reason.

The checklist is reviewed for each release and after material changes to authentication, permissions, guild scoping, persistence, scraping, containers or CI.

## 1. Source-visible controls

These source-visible controls reflect the implementation after the 30 November 2026 hardening changes; the pre-hardening audit baseline is recorded above.

### Identity and dashboard

- [x] OAuth state is generated randomly, stored server-side with a short expiry and consumed once.
- [x] OAuth Authorization Code flow uses PKCE S256; the verifier is stored with the one-use server-side transaction and sent only during token exchange.
- [x] OAuth callback is bound to a distinct browser nonce and uses constant-time equality for the nonce comparison.
- [x] OAuth callback code and state inputs have length bounds.
- [x] Dashboard sessions are stored server-side and support invalidation.
- [x] Sliding session expiry is capped by a 30-day absolute lifetime stored separately from the encrypted session payload.
- [x] Existing session tables are migrated idempotently; legacy sessions receive a bounded absolute lifetime on first read.
- [x] Session refresh uses a database-backed lease to avoid concurrent refresh races.
- [x] Logout removes the local session before attempting remote Discord token revocation.
- [x] Authenticated write requests validate Origin and a per-session CSRF token in constant time.
- [x] Secure-cookie mode emits HttpOnly, SameSite=Lax, Path=/ and the __Host- prefix; Secure is conditional on configuration.
- [x] OAuth public-origin/callback configuration is validated in Rust.
- [x] Dashboard API middleware applies rate limits and consent requirements to protected routes.
- [x] HTML responses receive per-response script/style element nonces; CSP blocks un-nonced script and style blocks.
- [x] CSP keeps the remaining inline-style exception scoped to style attributes only; removal of that exception remains a browser-compatibility follow-up.

### Authorisation and bridges

- [x] Dashboard guild access is resolved against current Discord membership and guild permission data.
- [x] First-run server-setup routes independently verify current guild membership and bot installation in Rust while preserving the recorded-inviter exception.
- [x] Global owner, developer and administrator roles are resolved server-side; the owner is protected from registry mutation and the bot bridge independently enforces who may change each registry.
- [x] TypeScript bridge bearer authentication uses constant-time comparison.
- [x] The shared Rust HTTP client refuses automatic redirects for Discord and private bridge requests, preventing bearer credential forwarding.
- [x] Rust refuses to call the bridge when its configured bridge secret is shorter than 32 characters.
- [x] Bridge URLs are restricted to loopback by the Rust configuration helper.
- [x] Bridge routes perform additional actor/guild checks before protected operations.
- [x] Global admin writes use the normal session, Origin, CSRF and write-rate-limit guard; operational reads and registry operations require a verified MFA grant.
- [x] Administrator TOTP enrollment, replay-counter consumption, recovery-code use and verified-session grants are committed atomically.
- [x] MFA secrets are encrypted at rest; recovery codes are one-use hashes; logout, MFA disable and principal removal revoke verified grants.
- [x] Bridge JSON body parsing has a fixed upper bound.

### Picker, network and workers

- [x] Custom Roles picker tokens are random, scoped to guild/member and hashed for lookup.
- [x] Picker links have idle and maximum expiry, revocation and per-token read/write rate limits.
- [x] Picker requests check Origin and set restrictive security headers.
- [x] Picker JSON and multipart input are bounded.
- [x] Custom Roles image fetch resolves DNS answers and rejects non-public addresses.
- [x] Firecrawl Node bridge rejects private/reserved literal IP addresses, bounds timeouts and response bytes, and restricts batch size.
- [x] Firecrawl worker connection uses loopback and a generated bearer token.
- [x] Worker environment is constructed from an explicit allowlist; Firecrawl Cloud is disabled in that environment.
- [x] Worker architecture specifies public-only network policy; verify this against the pinned worker binary during deployment.

### Storage and containers

- [x] libSQL operations use the shared database module and parameterised values.
- [x] RocksDB stream operations impose byte/chunk bounds and verify stored object size.
- [x] The Docker runtime uses a non-root UID/GID (10001).
- [x] Compose config uses read-only root filesystems, dropped capabilities, no-new-privileges and bounded noexec/nosuid temporary filesystems.
- [x] Compose limits process counts and exposes the dashboard host port on loopback in the supplied example.

### Build and CI

- [x] The inspected workflow pins visible GitHub Actions to full commit SHAs.
- [x] Workflow permissions are explicitly restricted at the top level.
- [x] CI includes npm audit, Bandit, pip-audit, Trivy, TypeScript checks, Rust checks and browser tests.
- [x] CI includes a source audit and BLA lint/weave verification steps.
- [x] Docker build includes hardening/verification stages for shipped artifacts.

## 2. High-priority hardening and verification

- [!] Verify the nonce-based CSP in real browsers across login, dashboard, picker, and error pages; review whether the remaining \`style-src-attr 'unsafe-inline'\` allowance can be removed.
- [x] Shared provider API transport pins production API requests to validated public DNS answers, rejects mixed public/private results, requires HTTPS on the standard port, caps streamed responses at 16 MiB and disables automatic redirects.
- [x] The public-page scraper validates each redirect destination before issuing another request.
- [ ] Custom fetch adapters remain trusted code; they must not be used for user-controlled destinations. Test DNS rebinding and mixed public/private DNS answers against the actual socket connection.
- [x] New backup manifests use ML-DSA-65 signatures over canonical component metadata; verification checks the signature before extraction and retains v1 manifest compatibility for existing encrypted backups.
- [ ] Complete an isolated restore rehearsal and record the result for each production environment.
- [!] Verify the final CI result fails closed when any required job fails, is cancelled or is skipped.
- [!] Verify no test, workflow or deployment path exposes production secrets to untrusted pull-request code.

## 3. Per-release engineering gate

### Repository and review

- [ ] Correct branch and commit confirmed; no unrelated files or generated secrets included.
- [ ] Threat model reviewed for new routes, data types, provider endpoints and trust-boundary changes.
- [ ] Security-sensitive changes reviewed by a maintainer with relevant component context.
- [ ] Lockfiles and dependency changes reviewed; no unexpected dependency or lifecycle script introduced.
- [ ] Static analysis, tests and required CI jobs completed successfully.
- [ ] Any accepted exception has an owner, rationale, compensating control, expiry and review date.
- [ ] No known Critical/High exploitable issue is left without an explicit release decision.

### Authentication and sessions

- [x] PKCE S256 is implemented and covered by the RFC 7636 test vector plus a mocked authorization/token-exchange integration test.
- [x] The admin step-up flow uses six-digit RFC 6238 TOTP, a bounded clock-skew window, replay prevention, per-account attempt limits and one-use recovery codes.
- [ ] Run the new TOTP and atomic-store unit tests through a completed CI run; exercise enrollment, recovery, disable and role revocation against the built dashboard.
- [x] Implement the protected `/admin` Next.js route and administrator UI using the existing dashboard session, policy-consent and CSRF helpers.
- [ ] Run the frontend static export and browser acceptance for one-time-code autofill/paste, responsive behaviour, role-specific navigation and administrative mutations.
- [ ] Verify the registered Discord OAuth client and exact production callback in the provider console and a live acceptance environment.
- [ ] Redirect URI exactly matches the provider registration; no wildcard callback.
- [x] OAuth state is single-use, time-bounded and bound to the initiating browser; callback failure paths clear current and legacy state cookies.
- [ ] Session IDs are random, server-side, expiring, revocable and rotated when required.
- [ ] Refresh-token rotation/revocation behaviour is verified, including failure and race paths.
- [ ] Production cookies are Secure, HttpOnly, SameSite, Path=/, no Domain and __Host-prefixed.
- [ ] Logout and administrative session revocation are tested.
- [ ] CSRF and Origin checks cover every state-changing route.
- [ ] CSP is tested in a browser with no unexpected script/style allowances.

### Authorisation and multi-guild isolation

- [ ] Every dashboard API route has an explicit authentication and authorisation decision.
- [ ] Guild membership and Manage Server/Administrator permissions are re-fetched before sensitive actions.
- [ ] Bot-wide moderator/operator checks are enforced server-side on every route.
- [ ] Every command, button, select, modal and scheduled task preserves guild context.
- [ ] Two-guild tests cover read, write, delete, search, cache, object and audit paths.
- [ ] Former managers lose access immediately after permission removal.
- [ ] Bot role hierarchy and target-role constraints are checked before mutation.
- [ ] Client-side command visibility is not used as an access control.

### Network and workers

- [ ] Bridge and picker ports are not reachable from untrusted networks.
- [ ] Reverse proxy trusts forwarded headers only from configured proxy addresses.
- [ ] SSRF tests cover IPv4/IPv6 private/reserved ranges, metadata addresses, DNS rebinding and redirects.
- [ ] Worker network policy blocks loopback, private subnets, metadata services and local files.
- [ ] Workers receive only approved environment variables and credentials.
- [ ] Timeouts, concurrency, response size, retries and job lifetime are bounded.
- [ ] Provider/source terms and access methods are reviewed before an adapter is enabled.
- [ ] Scraped content is treated as untrusted data and stored with provenance.

### Files, storage and data

- [ ] Uploads validate signature, content type, extension and per-feature allowlist.
- [ ] File size, image dimensions, duration, decoder resources and processing time are bounded.
- [ ] Private objects require an ownership check for every read and delete.
- [ ] Object writes are cleaned up after partial failure and retrieval validates size/digest.
- [ ] SQL values are parameterised and multi-step writes are transactional.
- [ ] Guild deletion is tested with foreign-key blockers, transient Discord failures and pending objects.
- [ ] Unset/invalid retention settings cannot trigger deletion.
- [ ] Database, RocksDB, session store, backup and log volumes have restrictive permissions.
- [ ] At-rest encryption and key recovery are documented for the deployment.
- [ ] Backup includes consistent libSQL and RocksDB snapshots, an integrity manifest and encryption.
- [ ] Backup restore is rehearsed in an isolated environment and does not overwrite live stores.

### Secrets, logging and privacy

- [ ] Production secrets are injected through protected deployment configuration or a secret manager.
- [ ] Secret inventory, owner, scope, rotation and revocation procedures are current.
- [ ] No credentials appear in Git history, Docker layers, browser bundles, source maps or CI artifacts.
- [ ] Log redaction tests cover nested objects, arrays, headers and provider exceptions.
- [ ] Logs and audit records do not store private content without a defined purpose.
- [ ] Operator diagnostics and guild audit histories are separately access-controlled.
- [ ] Retention periods and deletion paths are documented and tested.
- [ ] Security reporting route and response ownership are current.

### Deployment and operations

- [ ] Production uses HTTPS and valid certificates; HSTS is enabled only after proxy/TLS verification.
- [ ] Container runs as non-root with read-only filesystem and least Linux capabilities.
- [ ] Container image and base-image digests/provenance are recorded.
- [ ] Host firewall permits only required inbound and outbound traffic.
- [ ] Persistent data, backups, logs and runtime-home paths are private and monitored for capacity.
- [ ] Health checks do not expose secrets or internal diagnostics.
- [ ] Alerts cover repeated authentication failures, rate-limit spikes, worker crash loops, DB failures and suspicious privileged actions.
- [ ] Incident response and credential rotation are rehearsed.
- [ ] Recovery from an isolated known-good backup is tested before a release that changes storage.

## Supply-chain and adversarial regression

- [x] The scraper enforces a 5 MiB response ceiling even when a caller requests a larger value; smaller per-request limits remain supported.
- [x] The focused regression job exercises URL canonicalisation, IPv4/IPv6 restricted ranges, bounded redirect handling and oversized responses through the scraper entry point.
- [x] The production-image CycloneDX SBOM is uploaded with a SHA-256 checksum sidecar, and trusted branch pushes publish GitHub build provenance for the SBOM.
- [ ] Commit reviewed root/frontend npm lockfiles and the workspace Cargo lockfile, then enforce them with `npm ci` and `cargo --locked`. Temporary lock graphs do not make dependency resolution reproducible between runs.
- [ ] Record and verify immutable production image and base-image digests in the deployment environment.
- [ ] Verify the GitHub attestation from a clean environment and retain its subject digest alongside the release record.

A checksum is useful for detecting a changed file when compared with a trusted value. It is not a signature. The current provenance attestation identifies the SBOM and its workflow; it does not prove the image was rebuilt byte-for-byte or that the listed software is free of vulnerabilities.

## 4. Deployment acceptance record

Use one record per production environment.

| Field | Required value |
|---|---|
| Environment | Production / staging / other |
| Source commit | Full 40-character commit SHA |
| Image digest | Immutable image digest |
| Public origin | HTTPS origin |
| OAuth callback | Exact registered callback |
| Secret manager / operator | Name and accountable owner (never secret values) |
| Backup location | Restricted location and retention period |
| Last restore rehearsal | Date and result |
| Network review | Date and reviewer |
| CI run | Workflow URL and conclusion |
| Open exceptions | IDs, owners and expiry |
| Approval | Maintainer/operator and date |

Do not publish this deployment record if it contains private hostnames, user identifiers, secret locations or other operationally sensitive information.

## 5. Incident response quick sequence

1. **Detect:** preserve a timestamped alert and identify affected assets, tenants and components.
2. **Triage:** assign severity, determine whether exploitation is confirmed and establish affected time range.
3. **Contain:** disable the affected route/worker/provider, block the network path, revoke credentials and invalidate sessions as appropriate.
4. **Eradicate:** remove the root cause, rotate secrets, patch dependencies and rebuild from reviewed source.
5. **Recover:** restore only from verified data, recheck guild isolation and permissions, then reopen traffic incrementally.
6. **Learn:** document impact, root cause, detection gap and preventive tests. Update the requirements and threat model.

Do not perform destructive or high-load security testing on systems without explicit permission. Follow the private reporting instructions in [the Security Policy](docs/legal/SECURITY.md).

## 6. Related documents

- [Security Requirements](docs/SECURITY_REQUIREMENTS.md)
- [Threat Model](docs/THREAT_MODEL.md)
- [Security Architecture](docs/SECURITY_ARCHITECTURE.md)
- [Private vulnerability reporting](docs/legal/SECURITY.md)

## Tamper-evident security audit ledger

- [ ] Both bot and dashboard use the same dedicated `DASHBOARD_AUDIT_INTEGRITY_KEYS` ring; no other cryptographic key material is reused.
- [ ] Concurrent writes, duplicate event retries, invalid HMACs, tampered payloads, sequence gaps/reordering, missing historical keys, key rotation and checkpoint inconsistency are covered by Rust tests.
- [ ] Startup, 15-minute scheduled, on-demand and restored-database verification run against the shared ledger.
- [ ] Moderator-only diagnostics are checked against server-side moderator authorization; ordinary sessions and guild managers cannot inspect the bot-wide ledger.
- [ ] Off-host checkpoint anchoring and alert delivery are configured before claiming tamper resistance against an operator or host compromise.
- [ ] The database-local checkpoint limitation is understood: a local ledger cannot protect itself if an attacker controls both its records and its integrity key.

## Browser/API hardening regression checks

- [ ] All CSP variants retain nonce-based script/style blocks and deny inline style attributes.
- [ ] Same-origin write requests reject absent/mismatched Origin values; authenticated mutations still require per-session CSRF.
- [ ] The picker proxy strips untrusted forwarded-IP headers and bounds request and upstream response bodies.
- [ ] Successful, error, redirect, authentication and picker responses carry the common security headers and a generated correlation ID.
- [ ] Rate-limit and storage failures fail safely; no public CORS allow-origin policy is introduced.


## Visual design acceptance

### Visual design

A UI change is ready only when the applicable checks below are satisfied:

- [ ] The task and primary action are immediately understandable.
- [ ] Shared tokens and components are reused; exceptions are justified.
- [ ] Typography, contrast, line length and hierarchy remain readable.
- [ ] Layout uses deliberate alignment, spacing and responsive reflow.
- [ ] No horizontal overflow at supported narrow widths.
- [ ] Keyboard navigation, visible focus and accessible names work.
- [ ] Touch targets are usable and no essential interaction depends on hover.
- [ ] Loading, empty, stale, error, success and disabled states are truthful where applicable.
- [ ] Consequential actions have suitable confirmation and safe recovery.
- [ ] Reduced-motion preferences are respected.
- [ ] Decorative WebGPU/Three rendering has a static fallback and cannot block functionality.
- [ ] Protected operations are authorized server-side and guild-scoped.
- [ ] Discord embed colors and emoji use their central registries.
- [ ] No remote font, unnecessary tracker, fake progress or decorative clutter was introduced.
- [ ] Documentation and `assets/` diagrams match the shipped implementation.

## UX acceptance

### UX acceptance

A changed interaction is ready only when applicable checks pass:

- [ ] Permission and guild context are checked before work and re-checked on every component mutation.
- [ ] Public/private visibility is intentional and matches the data being shown.
- [ ] The interaction is acknowledged exactly once and within Discord's response window.
- [ ] Loading text describes real work; all terminal paths leave a clear state.
- [ ] Duplicate clicks/submissions cannot create duplicate writes, votes or deliveries.
- [ ] Destructive operations have explicit confirmation and a safe cancellation path.
- [ ] Errors are actionable and contain no secrets or raw stack traces.
- [ ] Provider/community provenance, source links and unavailable states are clear.
- [ ] Emoji values come from the shared Unicode palette.
- [ ] Dashboard controls have accessible labels, visible focus, reduced-motion support and a usable mobile layout.
- [ ] Skeleton layouts match the content they replace, remain stable on slow connections, and stop animating under prefers-reduced-motion.
- [ ] A background refresh preserves confirmed content; a failed request remains distinguishable from a successful empty response and offers a local retry.
- [ ] Guild isolation, privacy visibility, limits and failure cases have focused regression tests.
- [ ] Documentation and the Expansion Roadmap reflect actual behavior; planned work is not marked complete merely because a UI option exists.

## API change review

## 8. API verification checklist

- [ ] The actual route registry and handler implementation were checked.
- [ ] The endpoint is documented under the correct API surface.
- [ ] Every state-changing route validates Origin/CSRF or documents its narrowly scoped exception.
- [ ] Session expiry and missing/invalid session paths fail closed.
- [ ] Guild routes re-check the live user's Manage Server/Administrator permission and bot installation.
- [ ] Bot-wide endpoints re-check bot-moderator authority.
- [ ] The Node bridge is loopback-only and bearer-secret authenticated.
- [ ] Input and output size, pagination, retries, and execution time are bounded.
- [ ] Provider terms, rate limits, credentials, and attribution are respected.
- [ ] Error responses do not leak internal data; private responses are not publicly cached.
- [ ] Rust, frontend, bridge, and integration tests cover the changed contract.
- [ ] Documentation, route tables, and tests agree with the code.

## Database change review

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

## Code change review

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

## Issue-reference change review

## Change checklist

When touching issue references, update and test all of these together:

- `helpers/runtime/issue-logs.ts`: generator, validator, bounded secret redaction, error/cause serialization, and diagnostic export.
- `src/utility/database/libsql/database.ts`: `issue_logs.issue_hash` check constraint.
- `src/standalone/feedback.ts`: modal max length, placeholder, validation text, and originating-guild check.
- `src/standalone/log.ts`: required option length, help text, moderator authorization, full sanitized JSON attachment, and source-message link when the failed event originated from a Discord message.
- `src/tests/issue-logs.test.ts`: exact length, hex format, per-occurrence uniqueness, and invalid-length cases.

Never make only the generator change. The schema, both command surfaces, and tests must keep the same 40-character contract.


## Agent completion checks

- [ ] Only the requested branch and files were changed.
- [ ] Guild/global data scope and authorization were checked.
- [ ] Failure, retry, and deletion behavior are safe and bounded.
- [ ] Relevant checks were actually executed and results recorded accurately.
- [ ] Docs and setup instructions match the v3 runtime.
- [ ] No secrets, generated files, stale Python entry points, or accidental formatting changes were added.
- [ ] The final diff and remaining limitations are clearly reported.
