# API Guide

This guide documents the API boundaries implemented by Lemegeton v3. It distinguishes Discord interactions, the browser-facing dashboard API, the private bot bridge, and outbound provider APIs. These are separate contracts with different trust and compatibility rules.

<p align="center">
  <img src="../assets/api-surface-map.svg" alt="API topology showing Discord clients connecting through the Discord gateway to the bot, browsers connecting to the Actix Web dashboard, the dashboard calling a private loopback bot bridge, and provider adapters making outbound requests." width="100%" />
</p>

<p align="center">
  <img src="../assets/api-request-lifecycle.svg" alt="Authenticated dashboard write lifecycle: browser request, session validation, Origin and CSRF checks, guild permission verification, private bridge authentication, bot-side authorization, storage mutation, and safe response." width="100%" />
</p>

## 1. API surface and intended consumers

| Surface | Consumer | Purpose | Public contract? |
|---|---|---|---|
| Discord Gateway interactions | Discord clients and Discord | Slash commands, autocomplete, buttons, selects, modals, and gateway events | Discord platform contract; Lemegeton command UX is documented through its commands and help surfaces |
| Dashboard HTTP API | Same-origin dashboard frontend | Login/session bootstrap, consent, guild settings, command configuration, audit and status views | Browser-facing application API; not a general third-party API |
| Bot management bridge | Rust/Actix Web dashboard service | Server-to-server operations against the running Discord bot | Private internal contract; loopback-bound and secret-authenticated |
| Provider APIs | Lemegeton integration adapters | Media metadata, search, music, game and other source lookups | External provider contracts, each subject to that provider's terms and limits |
| Optional picker proxy | Dashboard browser and picker worker | Custom-role picker pages and API requests | Separate feature boundary; do not treat it as a general dashboard JSON API |

**There is no documented, unrestricted public REST API for third-party bot control.** The `/api/*` routes below belong to the dashboard's authenticated control plane. The bot bridge is not a public integration surface and must not be exposed as one.

## 2. Dashboard HTTP API

The HTTP router is registered in `web/backend/src/routes.rs`; request handling lives in `web/backend/src/auth.rs`, `web/backend/src/api.rs`, `web/backend/src/api/commands.rs`, and `web/backend/src/api/atlas.rs`.

### 2.1 Readiness and public pages

| Method | Path | Access / behavior |
|---|---|---|
| `GET` | `/health/ready` | Service readiness response for the deployment health check. |
| `GET` | `/api/status` | Public dashboard status payload. |
| `GET` | `/` | Dashboard home page. |
| `GET` | `/login` | Discord sign-in page; the public URL is extensionless even though the static export file is `login.html`. |
| `GET` | `/admin` | Protected global admin page for the configured owner, bot developers and bot administrators. The Next.js route exports the page internally as `admin.html`; the public URL stays extensionless. |
| `GET` | `/how-it-works` | Public product explanation page. |
| `GET` | `/status` | Public status page. |
| `GET` | `/terms-of-service`, `/privacy-policy`, `/community-guidelines`, `/copyright-complaints`, `/dmca` | Public policy pages. |
| `GET` | `/{user_id}/{guild_id}` | Dashboard guild page; the subsequent API operations still perform their own authorization checks. |
| `GET` | `/robots.txt`, `/sitemap.xml` | Crawler metadata. |

The router redirects legacy static-export filenames to extensionless public paths (for example, `/login.html` → `/login` and `/admin.html` → `/admin`). These aliases are navigation conveniences, not separate API resources.

### 2.2 OAuth, session, and consent

| Method | Path | Access / behavior |
|---|---|---|
| `POST` | `/oauth/start` | Starts Discord OAuth; stores one-use state, browser nonce and PKCE verifier, then sends the S256 challenge. |
| `GET` | `/oauth/callback` | Consumes and validates state/nonce, verifies the stored PKCE verifier, exchanges the code with the verifier, and establishes the dashboard session. |
| `GET` | `/api/bootstrap` | Requires a valid dashboard session; returns the frontend's authenticated bootstrap context. |
| `GET` | `/api/consent` | Requires a valid session; reads the current user's policy-consent state. |
| `POST` | `/api/consent` | Requires a valid session, trusted Origin, CSRF token, and write rate-limit allowance; accepts only explicit acceptance. |
| `GET` | `/api/cookies` | Reads the cookie-preference record associated with the preference cookie. |
| `POST` | `/api/cookies` | Saves the `remember_server` preference; requires the configured public Origin and updates the preference cookie. |
| `POST` | `/api/logout` | Ends the authenticated dashboard session. Treat it as a state-changing request and send the normal same-origin CSRF header. |

The session cookie name depends on secure-cookie configuration. Production uses the secure `__Host-` cookie form. Access and refresh tokens are stored server-side; the frontend should not persist OAuth tokens in local storage, session storage, or application state that survives the request.

### 2.3 Authenticated account and operator endpoints

| Method | Path | Access / behavior |
|---|---|---|
| `GET` | `/api/system` | Requires a valid dashboard session. |
| `GET` | `/api/integrations` | Requires a valid session and configured-owner or registered bot-developer authority; exposes bot-wide integration status. |
| `GET` | `/api/logs` | Requires a valid session and configured-owner or registered bot-developer authority; only the supported `bot.log` and `dashboard.log` files are selectable. |

Operator access is checked by the backend against the configured owner identity or current `bot_developers` registry. The legacy Rust `is_bot_moderator` helper grants owner/developer operator access; `bot_moderators` is no longer a distinct authority registry. Administrators do not inherit developer-only logs/integration access. Authority is never inferred from a frontend toggle or guild role claim.

#### 2.3.1 Global admin control plane

The admin backend recognises three global principals: the configured owner, registered developers in `bot_developers`, and registered administrators in `bot_administrators`. The owner is configured through `DASHBOARD_OWNER_IDS` and the existing `ADMIN_DISCORD_ID` owner setting; the configured owner cannot be changed through the registry. Developers can manage administrators, while only the owner can grant or revoke developer access. Admin registry reads and writes are checked by both Rust and the TypeScript bridge.

| Method | Path | Access / behavior |
|---|---|---|
| `GET` | `/api/admin/bootstrap` | Requires a valid session and global admin role; returns role, permissions, CSRF token, session expiry and MFA state. It is exempt from the policy-consent gate so the UI can present that gate. |
| `GET` | `/api/admin/2fa/status` | Requires a valid session and global admin role; returns MFA state and remaining recovery-code count. |
| `POST` | `/api/admin/2fa/enroll` | Requires admin role, current consent, Origin and CSRF validation; starts a time-limited enrollment and returns the authenticator secret/URI. |
| `POST` | `/api/admin/2fa/confirm` | Confirms enrollment with a TOTP code; enables MFA and returns one-use recovery codes once. |
| `POST` | `/api/admin/2fa/verify` | Verifies a TOTP code and grants the current session an MFA step-up window. Replayed counters are rejected. |
| `POST` | `/api/admin/2fa/recover` | Consumes one recovery code and grants the current session an MFA step-up window. |
| `DELETE` | `/api/admin/2fa` | Disables MFA only from a session with a current verified MFA grant. |
| `GET` | `/api/admin/overview`, `/api/admin/guilds`, `/api/admin/runtime`, `/api/admin/security`, `/api/admin/storage`, `/api/admin/settings` | Require an owner, developer or administrator session with verified MFA; return bounded operational information. |
| `GET` | `/api/admin/principals` | Requires owner or developer authority and verified MFA; returns the developer and administrator registries. |
| `POST`, `DELETE` | `/api/admin/principals` | Require owner or developer authority, verified MFA, Origin and CSRF; the bridge restricts developer registry changes to the owner. |
| `POST` | `/api/admin/audit/checkpoint` | Requires owner or developer authority and verified MFA; verifies the ledger before creating a checkpoint. |

Authenticator codes use RFC 6238 TOTP (six digits, 30-second period, one-step clock-skew allowance). Enrollment secrets are encrypted through the shared storage cipher; recovery codes are stored as SHA-256 hashes and consumed once. MFA grants are capped at eight hours or the dashboard session expiry, whichever comes first. Logout, MFA disable and principal removal revoke the relevant grants. State-changing admin endpoints use the normal Origin/CSRF/write-rate-limit guard; the MFA endpoints also apply per-account attempt limits.

### 2.4 Guild-scoped endpoints

Every endpoint in this table is bound to the `guild_id` in its path. Most guild handlers call `authorized_guild`, which resolves the current session's manageable guilds from Discord and requires **Manage Server or Administrator** plus an installed bot. The two `/settings` handlers are a deliberate first-run exception for the guild-retention choice: the current bot inviter may complete that choice while still a guild member, and a member with Manage Server or Administrator may also complete it. The bot-side helper enforces the inviter/manager distinction before saving the retention policy.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/guilds/{guild_id}/overview` | Guild dashboard overview. |
| `GET` | `/api/guilds/{guild_id}/settings` | Read server settings. |
| `PUT` | `/api/guilds/{guild_id}/settings` | Save server settings. |
| `GET` | `/api/guilds/{guild_id}/archive-settings` | Read Archive configuration. |
| `PUT` | `/api/guilds/{guild_id}/archive-settings` | Save Archive configuration. |
| `GET` | `/api/guilds/{guild_id}/commands` | Read command availability/configuration. |
| `PUT` | `/api/guilds/{guild_id}/commands` | Save the validated command update set. |
| `GET` | `/api/guilds/{guild_id}/command-access` | Read command role/channel access rules. |
| `PUT` | `/api/guilds/{guild_id}/command-access/{command}` | Update one command's role/channel access rules. |
| `PUT` | `/api/guilds/{guild_id}/commands/{fullname}` | Toggle/update one command by its registered full name. |
| `POST` | `/api/guilds/{guild_id}/sync` | Synchronize the target guild's command state. |
| `POST` | `/api/guilds/{guild_id}/reset` | Reset supported guild settings to their defined defaults. |
| `GET` | `/api/guilds/{guild_id}/audit` | Read paginated guild audit records. |
| `GET` | `/api/guilds/{guild_id}/database` | Read the authorized guild's database/status summary. |
| `GET` | `/api/guilds/{guild_id}/atlas` | Query the Knowledge Atlas graph for the authorized guild. |
| `POST` | `/api/guilds/{guild_id}/issues` | Submit a bounded dashboard diagnostic report for the authorized guild. |

A user who invited the bot may see a server setup entry in the guild list, but that does not grant general management access. The `/settings` first-run route only permits the retention-choice flow for the current guild member who invited the bot or a member with Manage Server or Administrator permission. It does not expose general server configuration to the inviter. All other protected guild configuration endpoints require Manage Server or Administrator and an installed bot. System commands marked protected cannot be changed through command-management endpoints.

#### Audit pagination

The audit endpoint accepts `limit` and `cursor` query parameters. The page size defaults to 25 and must be from 1 through 100. The cursor must be a positive decimal database identifier within the signed 64-bit range; malformed, zero, negative, fractional, oversized, or overflow values are rejected.

#### Knowledge Atlas bounds

The Atlas endpoint validates the media title and category, provider namespace/ID pairs, optional target identity, category/provenance filters, and source URLs before calling the bridge. Source URLs must be public HTTPS URLs without embedded credentials. Graph depth is limited to 3 and graph size to 40 nodes. Export formats are `json`, `svg`, and `png`. These are current implementation bounds, not values clients should override or work around.

### 2.5 Picker routes and static assets

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/custom-roles` | Serves the custom-role picker page. |
| Any | `/custom-roles/api/{path}` | Proxies picker API traffic to the configured picker service after applying the path and request-size boundary. |
| `GET` | `/_next/{path}`, `/brand/{path}`, `/fonts/{path}` | Serves built frontend, brand, and font assets. |

The picker proxy forwards a deliberately small header allowlist. It does not forward the dashboard session cookie; the picker uses its own short-lived bearer tokens. The current proxy caps the request body at 12 MiB and restricts forwarded response headers. Do not route arbitrary upstream paths through this proxy.

## 3. Authentication and authorization model

### 3.1 Session establishment

1. Browser begins OAuth through `/oauth/start`.
2. Backend creates state, browser nonce and PKCE verifier; it stores the transaction server-side and binds the browser nonce to an HttpOnly cookie.
3. Backend sends only the S256 challenge to Discord; Discord returns an authorization code and state to `/oauth/callback`.
4. Backend consumes the transaction once, validates state and browser nonce, and exchanges the code with the stored verifier before validating the Discord identity.
5. The backend persists the dashboard session and issues a session cookie.
6. Subsequent requests resolve the session from the server-side store and may refresh the Discord access token server-side.

OAuth state and its PKCE verifier are single-use and time-bounded by the backend store. The verifier never enters browser storage or a URL. Do not implement a frontend-managed access token or rely solely on a successful OAuth redirect as proof that a later API request is authorized.

### 3.2 Read versus write requests

Authenticated reads use the session cookie. State-changing dashboard requests use the `write_session` guard, which:

- resolves a valid session;
- requires the request `Origin` to match the configured public origin;
- requires `X-CSRF-Token` to match the session token using a constant-time comparison;
- applies the existing per-session write rate limit (30 accepted write events in a 60-second window).

The cookie-preference endpoint is a special unauthenticated preference flow: it checks the configured Origin and stores a separate consent cookie; it does not use a dashboard session or the normal session CSRF token.

### 3.3 Guild authority

For protected guild routes the backend does not trust a `guild_id`, role list, or permission boolean supplied only by the browser. It fetches the authenticated user's guild list from Discord, reads the bot's current guild list through the private bridge, and resolves the manageable guild set. Configuration requests require Manage Server or Administrator and the bot must be present in the guild.

The bot bridge re-resolves the target guild from its live Discord client, validates the actor identifier, and applies operation-specific member/manager checks in the bot-side helpers (including the first-run server-settings exception). Keep the Actix authorization gate and the bot-side checks aligned; a bridge secret authenticates the service caller, but it is not a substitute for end-user permission checks.

### 3.4 Bot-wide moderator authority

`/api/integrations` and `/api/logs` are not ordinary guild-manager endpoints. They require a registered bot moderator. Check moderator status at request time; do not cache a frontend-issued moderator claim as authority.

### 3.5 Protected commands

Command-management handlers reject protected system commands, validate the command name against the current registered command set, and validate role/channel rules before forwarding changes. The fact that a command appears in the UI is not permission to change it.

## 4. Private bot bridge

The private bridge is the server-to-server boundary between the Rust/Actix Web dashboard backend and the Node.js bot. It is not an external public API.

Current defaults and constraints in bot configuration:

- Host defaults to `127.0.0.1`; configuration accepts loopback addresses only.
- The bridge uses `DASHBOARD_BRIDGE_PORT` (default `8091`) and an independent Atlas bridge port (default `8093`).
- Requests are authenticated with `DASHBOARD_BRIDGE_SECRET`; the secret must be high entropy (at least 32 bytes where configured/validated).
- The Rust service constructs bridge requests from validated route data and rejects invalid internal paths.
- Bridge secrets are server-side configuration only. Never return them from `/api/system`, logs, diagnostics, or frontend bootstrap payloads.

Do not bind the bridge to `0.0.0.0`, publish it through a reverse proxy, expose it in browser JavaScript, or make it accept arbitrary URLs/paths from an external caller. Keep the frontend talking to the Actix Web service, not directly to the bot bridge.

## 5. Outbound provider APIs

Provider request logic belongs in `helpers/integration/`. Feature commands and dashboard handlers should call adapter interfaces, not implement their own provider HTTP requests.

Current integrations include clients for AniList, Steam, TMDB, IGDB, Kitsu, MangaDex, Google Books, Open Library, Crossref, Royal Road, Wikidata/MediaWiki, and music-related discovery sources. Exact availability depends on configured credentials, source policy, and the adapter's implemented operations; the presence of a name in a configuration file does not imply every endpoint or metadata field is supported.

The shared provider request helper `fetchProviderResponse()` currently:

- considers HTTP 408, 425, 429, 500, 502, 503, and 504 retryable;
- retries GET and HEAD by default;
- retries POST only when the caller explicitly opts in;
- clamps the number of attempts to 1–3 and retry delay to at most 10 seconds;
- honors a valid `Retry-After` delay only when it remains within the configured maximum;
- surfaces network errors and timeouts to the caller rather than retrying them automatically.

Use timeouts and bounded response/pagination limits appropriate to the provider. Respect provider-specific quotas, authentication, attribution, data licensing, and terms. Never assume that one provider's API policy applies to another.

## 6. Request and response conventions

- Dashboard JSON success responses are serialized from the handler's typed data or `serde_json::Value` result.
- API errors are returned as JSON with a single `error` string and an HTTP status code through `ApiError`.
- Do not expose raw stack traces, SQL, native errors, filesystem paths, bearer tokens, or provider credentials to clients.
- Use standard HTTP status semantics: unauthenticated requests are `401`; authorization failures are `403`; invalid input is `400`; missing resources may be `404`; rate limits are `429`; unavailable dependencies use `503`; upstream failures may use `502`.
- The frontend API helper uses same-origin credentials, `cache: "no-store"`, a 15-second request timeout, a `X-CSRF-Token` header for state-changing requests, explicit 401/403/429 handling, and in-flight GET deduplication.
- Unexpected server failures may trigger a protected diagnostic submission. Issue references must pass the established 40-character lowercase hexadecimal format before being displayed.
- Use `Cache-Control: no-store` for authenticated/private responses where the route requires it. Never cache session-dependent data in a shared public cache.

Example safe error response:

```json
{
  "error": "You do not have permission to manage this server."
}
```

The example describes the error envelope; it is not a promise that every failure returns that exact sentence.

## 7. Adding or changing an endpoint

1. Identify the owning surface. A public page, dashboard API route, bot bridge operation, Discord interaction, and provider client are not interchangeable.
2. Add the route in the existing Actix route configuration only when it belongs to the dashboard HTTP API. Put handler logic in the owning `api/` module.
3. Define the request shape with typed Serde structures. Use `deny_unknown_fields` for strict request payloads where the existing API uses that pattern.
4. Validate path identifiers, lengths, enum values, pagination, URLs, export size, and body size before making a downstream call.
5. Apply session authentication, CSRF/Origin for writes, role checks, and guild authorization appropriate to the operation. Do not rely on frontend visibility.
6. Call the existing private bridge or domain helper; never duplicate command behavior in the Actix handler.
7. Keep request/response data bounded and safe. Return `ApiError` messages that are useful but do not disclose internals.
8. Add Rust tests for validation and authorization helpers and TypeScript tests for the corresponding bot bridge behavior.
9. Update this API guide and relevant dashboard/security documentation when a route, permission, request shape, or user-visible behavior changes.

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
