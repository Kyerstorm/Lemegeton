# Cap CAPTCHA

Lemegeton uses [Cap](https://trycap.dev/) for anonymous, abuse-sensitive dashboard sign-in. The Next.js login form renders the pinned `cap-widget@0.1.66`; the Rust/Actix Web backend verifies the resulting token with capd before it creates OAuth state or redirects to Discord.

Cap protects actions, not page views. The current route audit found one anonymous security-sensitive operation: `POST /oauth/start`. Dashboard API writes are already protected by a Discord session, trusted-origin and CSRF validation, rate limits, and current guild/actor authorization. The Custom Roles proxy uses its own short-lived bearer token. Read-only pages, health checks, the OAuth callback's single-use state validation and the lightweight anonymous cookie-preference write do not receive a repeated CAPTCHA. This avoids adding a challenge to every authenticated settings action while retaining the existing authorization boundary.

![Cap sign-in flow from the login form through capd verification and into Discord OAuth](../assets/cap-auth-flow.svg)

## Deployment

The Lemegeton web application remains a Next.js static export served by Rust. Cap runs as a separate `capd` service with Valkey and DuckDB. Its upstream administration dashboard is published at **[https://cap.url.com](https://cap.url.com)**; it is separate from the Lemegeton control plane and does not need a second frontend implementation. The Compose definition is kept at `web/docker-compose.yml`, while this guide and the shared environment template live under `docs/` and the repository root.

### 1. Start capd

Use the repository's main environment template and generate a dedicated administration key:

```bash
cp .env.example .env
openssl rand -hex 24
```

Put the generated value in the root `.env` as `ADMIN_KEY`. It must be at least 12 characters; keep it private and distinct from Discord OAuth, bot and bridge credentials. The Cap Compose service deliberately has no broad `env_file`: it receives only `ADMIN_KEY` and its Valkey connection string, not the rest of the root environment.

Start Cap from the repository root:

```bash
docker compose --env-file .env --file web/docker-compose.yml up -d
```

The service listens on loopback at port 3000 by default. The VPS Nginx configuration publishes the built-in Cap dashboard and API at `https://cap.url.com`; create DNS for that hostname and install its TLS certificate before enabling the vhost. Port 3000 must remain private. In **Instance settings → Visitor location**, select the Nginx proxy preset so capd reads the address supplied by the reverse proxy; the proxy overwrites forwarded-address headers rather than trusting visitor-supplied values. The Nginx route also forwards WebSocket upgrades for live Events at `/server/live`. Cap's `/health` and `/health/live` endpoints are available for readiness and liveness checks.

### 2. Create a site key

Open [https://cap.url.com](https://cap.url.com), sign in with `ADMIN_KEY`, and create a site key for the Lemegeton dashboard. Cap uses three distinct values:

| Value | Example | Where it belongs |
|---|---|---|
| Admin key | Generated random value | capd administration only |
| Site key | `a1b2c3d4e5` | Public widget configuration |
| Secret key | `sk-…` | Rust backend runtime only; never browser or source control |

Use the **Balanced** site-key preset as the starting point. Keep HashWX proof-of-work and instrumentation enabled. The login page sets `CAP_ISOLATE=true` to keep instrumentation isolated under the nonce-based CSP; the frame therefore cannot inspect page interaction traces, behavior history or automated-client markers. Do not enable behavior or automated-client rules that depend on those signals. Under **Access → Only allow these websites**, set `corsOrigins` to the exact browser-facing Lemegeton dashboard origin (for example `https://dashboard.example.com`), adding staging or local origins only when those environments share this key. Keep separate site keys for production and staging.

### 3. Configure the Rust dashboard

Add the following variables to the environment of the Rust dashboard process (the same process that reads `DASHBOARD_CLIENT_ID` and `DASHBOARD_CLIENT_SECRET`):

```dotenv
CAP_URL=https://cap.url.com
CAP_SITE_KEY=a1b2c3d4e5
CAP_SECRET=sk-replace-with-the-secret-from-capd
```

`CAP_URL` is the Cap origin only; do not add a site-key path or trailing route. The backend builds the widget endpoint with the required trailing slash and the server-side `/siteverify` endpoint. `CAP_SITE_KEY` must be the 10-character hexadecimal site key. `CAP_SECRET` is the paired `sk-` secret. Do not add `CAP_SECRET` to `NEXT_PUBLIC_*`, frontend build arguments, client bundles, logs or source control.

Restart the Rust dashboard after adding all three variables. An entirely unconfigured Cap integration leaves public pages available but disables sign-in. A partial or malformed configuration prevents the backend from starting, rather than silently permitting unverified sign-in. For a split VPS deployment, put these three values in `/etc/lemegeton/dashboard.env`; keep `ADMIN_KEY` in a separate Cap-only environment file.

## Request boundary

1. The login page requests `GET /api/security/cap`. The response contains only `enabled` and `apiEndpoint`; it never includes the secret.
2. The standard Cap widget runs inside the existing `/oauth/start` form and inserts the hidden `cap-token` field after a solve.
3. Rust checks the trusted `Origin`, applies the existing sign-in rate limit, checks the form token and sends exactly one server-to-server verification request to `/<site-key>/siteverify` with `{ "secret": "…", "response": "…" }`.
4. Only a response with `success: true` allows the handler to create OAuth state and redirect to Discord. Missing, malformed, expired, replayed and rejected tokens are denied. A capd outage, timeout or malformed response fails closed as a service error.

The verifier has a five-second timeout, an 8 KiB request-token limit and a 16 KiB response limit. The `/oauth/start` form body is capped at 16 KiB. Verification occurs once, in the OAuth handler; it is not duplicated in middleware.

## Content Security Policy

The login page alone extends the dashboard's nonce-based CSP with the pinned jsDelivr widget host, `'wasm-unsafe-eval'`, `worker-src blob:` and the configured Cap origin in `connect-src`. The page nonce is passed to `CAP_SCRIPT_NONCE` and `CAP_CSS_NONCE`, and `CAP_ISOLATE` is set before the widget script is loaded. This keeps Cap instrumentation outside the dashboard's page origin and nonce. Other pages retain their existing policy; the application does not add `'unsafe-eval'` or relax script/style rules globally.

## Operational notes

- Review the capd Events view before tightening rules. HashWX difficulty and request rules are site-key settings. Page interaction traces and automated-client markers are unavailable while the instrumentation frame runs in isolation. Set headless-client, interaction and automated-client blocking for the audience you expect; strict rules may also block people using browser assistance to complete a form.
- Cap tokens are single-use and expire. Verify each token exactly once, in the OAuth handler, before creating state or performing any other side effect.
- If you add a rule for fast repeat visitors, start with Cap's **Harder puzzles for fast repeat visitors** template and preview it against recorded events before saving. Rules support request/result conditions and block, allow, flag or harder actions. Do not enable behaviour-based or automated-client conditions while the widget runs in isolation.
- Cap supports shared IP, CIDR, ASN, country, user-agent and visitor lists. Treat these as instance-level controls and limit who can change them.
- Webhooks are optional (up to 10 per key). Cap signs each request with `cap-signature: t=<unix seconds>,v1=<hex>`; verify HMAC-SHA256 over `<t>.<raw body>` and compare signatures in constant time before trusting an event. Failed deliveries retry after 1, 5 and 30 seconds; Cap refuses private webhook destinations by default.
- Match event retention (`retentionDays`), IP anonymisation (`anonymizeDays`) and visitor IP storage (`ipMode`) to the published privacy policy. Cap defaults to retaining events indefinitely, anonymising IP addresses after 60 days and recording full visitor IPs; review `logChallenges` as well. These choices affect investigations and privacy, so do not change them casually.
- Keep `https://cap.url.com` reachable over HTTPS from both the visitor's browser and the Rust backend. The backend needs only the paired site secret, never `ADMIN_KEY`.
- There is no older browser CAPTCHA provider to keep in parallel or revoke for this login route. The separate optional Turnstile solver settings used by the scraping worker are unrelated and must not be removed as part of this migration.
- This project uses capd, not capjs-core: challenge issuance, token storage, one-time redemption, rate limits and the administration dashboard stay in the Cap service.
- No files under `workers/` are used or changed by this integration.

## Verification

The backend tests exercise successful verification, rejection of a forged token, configuration validation and a capd outage. Run the focused checks from the repository root:

```bash
cargo fmt --manifest-path web/backend/Cargo.toml -- --check
cargo test --manifest-path web/backend/Cargo.toml
npm run typecheck --prefix web/frontend
npm run build --prefix web/frontend
```

For deployment acceptance, use a real browser and a staging site key: solve the widget, complete sign-in, then submit `/oauth/start` without a token and with a junk token (both must be rejected). Verify that a valid token cannot be redeemed twice. Temporarily point a staging backend at an unavailable Cap origin to confirm that the request fails closed. Disable headless blocking in tests that use a headless browser.

References: [Cap integration prompt](https://trycap.dev/prompt.md) · [Widget guide](https://trycap.dev/guide/widget) · [capd guide](https://trycap.dev/guide/capd/) · [Lemegeton VPS deployment](../deploy/vps/README.md).
