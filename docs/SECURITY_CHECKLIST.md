# Lemegeton v3 — Security Checklist

**Version:** 1.1 · **Date:** 20 December 2026 · **Source baseline:** \`d49e820099022300ca26557a42411b8562038a09\` (pre-hardening audit)

<p align="center">
  <img src="../assets/security-response.svg" alt="Security operations sequence from detection and triage through containment, eradication, recovery and learning." width="100%">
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

Do not perform destructive or high-load security testing on systems without explicit permission. Follow the private reporting instructions in [the Security Policy](legal/SECURITY.md).

## 6. Related documents

- [Security Requirements](SECURITY_REQUIREMENTS.md)
- [Threat Model](THREAT_MODEL.md)
- [Security Architecture](SECURITY_ARCHITECTURE.md)
- [Private vulnerability reporting](legal/SECURITY.md)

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
