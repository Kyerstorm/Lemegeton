# Cap CAPTCHA

Lemegeton uses [Cap](https://trycap.dev/) for anonymous, abuse-sensitive dashboard sign-in. The Next.js login form renders the pinned `cap-widget@0.1.66`; the Rust/Axum backend verifies the resulting token with capd before it creates OAuth state or redirects to Discord.

Cap protects actions, not page views. The current route audit found one anonymous security-sensitive operation: `POST /oauth/start`. Dashboard API writes are already protected by a Discord session, trusted-origin and CSRF validation, rate limits, and current guild/actor authorization. The Custom Roles proxy uses its own short-lived bearer token. Read-only pages, health checks, the OAuth callback's single-use state validation and the lightweight anonymous cookie-preference write do not receive a repeated CAPTCHA. This avoids adding a challenge to every authenticated settings action while retaining the existing authorization boundary.

![Cap sign-in flow from the login form through capd verification and into Discord OAuth](assets/cap-auth-flow.svg)

## Deployment

The web application is a Next.js static export served by Rust. Cap is a separate service, so capd with Docker and Valkey is the appropriate deployment: it provides token replay protection, rate limiting, analytics, site-key rules and an administration panel. The Compose file lives under `web/cap/` and does not change the root application stack.

### 1. Start capd

Copy the Cap environment template and generate a dedicated administration key:

```bash
cp web/cap/.env.example web/cap/.env
openssl rand -hex 24
```

Paste the generated value into `ADMIN_KEY` in `web/cap/.env`. It must be at least 12 characters; use a long random value and keep it separate from Discord OAuth, bot and bridge secrets.

Start the Cap service from the repository root:

```bash
docker compose --env-file web/cap/.env -f web/cap/docker-compose.yml up -d
```

The service listens on loopback at port 3000 by default. Put it behind the existing reverse proxy and expose it publicly over HTTPS, for example `https://cap.example.com`. Do not expose port 3000 directly to the internet. Configure the Cap dashboard's visitor-IP source for the proxy/CDN in front of it; without that setting every visitor can share the proxy's rate-limit bucket. Preserve WebSocket upgrade headers for the Cap live Events view at `/server/live`.

### 2. Create a site key

Open the Cap dashboard at the public Cap origin, sign in with `ADMIN_KEY`, and create a site key for the Lemegeton dashboard. Cap uses three distinct values:

| Value | Example | Where it belongs |
|---|---|---|
| Admin key | Generated random value | capd administration only |
| Site key | `a1b2c3d4e5` | Public widget configuration |
| Secret key | `sk-…` | Rust backend runtime only; never browser or source control |

Use the **Balanced** site-key preset as the starting point. Keep the default HashWX proof-of-work and instrumentation checks on. The login page sets `CAP_ISOLATE` because the dashboard uses nonce-based CSP; the instrumentation frame therefore cannot read page interaction traces, behavior history or AI-agent markers. Do not enable rules that require those isolated signals, including behavior-score enforcement or AI-agent blocking. Under **Access**, restrict the key's allowed website origins (`corsOrigins`) to the exact dashboard origin, including separate staging/local origins only when those environments use this key.

Use separate site keys for production and staging so their events and rules are isolated.

### 3. Configure the Rust dashboard

Add the following variables to the environment of the Rust dashboard process (the same process that reads `DASHBOARD_CLIENT_ID` and `DASHBOARD_CLIENT_SECRET`):

```dotenv
CAP_URL=https://cap.example.com
CAP_SITE_KEY=a1b2c3d4e5
CAP_SECRET=sk-replace-with-the-secret-from-capd
```

`CAP_URL` is the Cap origin only; do not add a site-key path or trailing route. The backend builds the widget endpoint with the required trailing slash and the server-side `/siteverify` endpoint. `CAP_SITE_KEY` must be the 10-character hexadecimal site key. `CAP_SECRET` is the paired `sk-` secret. Do not add `CAP_SECRET` to `NEXT_PUBLIC_*`, frontend build arguments, client bundles, logs or source control.

Restart the Rust dashboard after adding all three variables. An entirely unconfigured Cap integration leaves other public pages available but disables sign-in. A partial or malformed configuration prevents the backend from starting, rather than silently permitting unverified sign-in.

## Request boundary

1. The login page requests `GET /api/security/cap`. The response contains only `enabled` and `apiEndpoint`; it never includes the secret.
2. The standard Cap widget runs inside the existing `/oauth/start` form and inserts the hidden `cap-token` field after a solve.
3. Rust checks the trusted `Origin`, applies the existing sign-in rate limit, checks the form token and sends exactly one server-to-server verification request to `/<site-key>/siteverify` with `{ "secret": "…", "response": "…" }`.
4. Only a response with `success: true` allows the handler to create OAuth state and redirect to Discord. Missing, malformed, expired, replayed and rejected tokens are denied. A capd outage, timeout or malformed response fails closed as a service error.

The verifier has a five-second timeout, an 8 KiB request-token limit and a 16 KiB response limit. The `/oauth/start` form body is capped at 16 KiB. Verification occurs once, in the OAuth handler; it is not duplicated in middleware.

## Content Security Policy

The login page alone extends the dashboard's nonce-based CSP with the pinned jsDelivr widget host, `'wasm-unsafe-eval'`, `worker-src blob:` and the configured Cap origin in `connect-src`. The page nonce is passed to `CAP_SCRIPT_NONCE` and `CAP_CSS_NONCE`, and `CAP_ISOLATE` is set before the widget script is loaded. This keeps Cap instrumentation outside the dashboard's page origin and nonce. Other pages retain their existing policy; the application does not add `'unsafe-eval'` or relax script/style rules globally.

## Operational notes

- Review the capd Events view before tightening rules. HashWX difficulty and supported pre-solve request rules remain site-key settings; page interaction traces and AI-agent markers are unavailable while the isolated instrumentation frame is enabled.
- Cap tokens are single-use and expire; the form must be solved again after an expired or rejected token.
- Align event retention and IP anonymization in capd with the dashboard's published privacy/retention policy before changing their defaults.
- Keep the Cap instance HTTPS endpoint reachable from the visitor's browser and the Rust backend. The backend does not need the admin dashboard credential.
- No files under `workers/` are used or changed by this integration.

References: [Cap integration prompt](https://trycap.dev/prompt.md) · [Widget guide](https://trycap.dev/guide/widget) · [capd guide](https://trycap.dev/guide/capd/).
