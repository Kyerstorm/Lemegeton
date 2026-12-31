# LEMEGETON / WEB

<p align="center">
  <img src="frontend/public/brand/lemegeton.svg" alt="Lemegeton" width="92" />
</p>

<p align="center">
  <strong>THE OPTIONAL CONTROL PLANE</strong>
</p>

<p align="center">
  <sub>NEXT.JS · REACT · TYPESCRIPT · THREE.JS · WEBGPU · WGSL · RUST · ACTIX WEB · HYPER</sub>
</p>

<p align="center">
  <a href="../README.md">Repository</a> ·
  <a href="../docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="../docs/DASHBOARD.md">Deployment</a> ·
  <a href="../docs/PERFORMANCE_TESTING.md">Performance testing</a> ·
  <a href="../CONTRIBUTING.md">Contributing</a>
</p>

---

## 01 / ROLE IN THE SYSTEM

The web application is Lemegeton's optional server-management surface. It gives authorised users a browser interface for supported guild settings, command access, archives, diagnostics and the Knowledge Atlas. Public routes provide the How It Works guide, service status and policy pages.

Discord remains the primary member interface. The dashboard is not a second Discord client, does not create another gateway connection and cannot replace bot-side permission checks. Its optional first-party Web Vitals collector is disabled until a visitor explicitly enables it in Cookie settings.

<p align="center">
  <img src="../assets/dashboard-architecture.svg" alt="Dashboard request path from browser and Next.js through Actix Web, the private bot bridge and the shared libSQL database" width="100%" />
</p>

### Request and trust flow

1. **Browser:** the Next.js frontend is statically exported. It contains presentation code and public assets, not bot credentials or database access.
2. **Actix Web:** serves the static export from the same origin and handles Discord OAuth, sessions, CSRF/origin validation, rate limits and guild authorization.
3. **Private bridge:** Rust forwards only approved operations through the bot's loopback bridge. The bot checks the current guild, caller and command/record permissions again.
4. **Shared storage:** the bot and Rust service use the same libSQL database and Rust storage crate. RocksDB holds private object bytes; the browser never accesses either store directly.

Next.js exports non-root pages as internal `route.html` files because `trailingSlash` is disabled. Rust maps those build artifacts to extensionless public paths and handles legacy `.html`, trailing-slash and `route/index.html` variants. Each authenticated dashboard section has its own `/dashboard/{user-id}/{guild-id}/{section}` URL. Rust verifies the session and guild permission on every section request; the client updates browser history when switching sections without reloading the dashboard.

---

## 02 / VISUAL DESIGN SYSTEM

The web interface follows one deliberately restrained visual language: monochrome surfaces, clear type hierarchy, fine borders, compact metadata and purposeful motion. The normative design authority is [docs/DESIGN.md](../docs/DESIGN.md); `frontend/src/components/visual/` is its executable implementation.

<p align="center">
  <img src="../assets/design-system-map.svg" alt="Lemegeton design system authority map showing the canonical specification, web implementation, Discord expression and quality gates" width="100%" />
</p>

The design contract covers the complete product; this section is a quick implementation map. If any value here conflicts with [DESIGN.md](../docs/DESIGN.md), the normative document and source tokens must be reconciled in the same change.

### Colour and theme

The `ThemeProvider` currently exposes **monochrome only**. Components consume the shared CSS variables generated from `Tokens.ts`; new feature styles should reuse those variables instead of introducing one-off palettes.

| Token | Value | Use |
|:--|:--|:--|
| Background | `oklch(0.09 0 0)` | Page canvas |
| Surface | `oklch(0.13 0 0)` | Cards and panels |
| Raised surface | `oklch(0.18 0 0)` | Raised controls and nested surfaces |
| Hover surface | `oklch(0.22 0 0)` | Hovered surfaces |
| Border | `oklch(0.28 0 0)` | Main boundaries |
| Primary text | `oklch(0.97 0 0)` | Headings and primary content |
| Muted text | `oklch(0.68 0 0)` | Supporting copy |
| Status | Tokenised success, warning and danger | State communication; never colour alone |

### Typography and local assets

Fonts are served from `frontend/public/fonts/`; the dashboard does not need a remote font request.

- **Geist** is the main interface and display face.
- **Geist Mono** is used for technical labels and tabular values.
- **DejaVu Sans** provides numeric and fallback coverage.
- **Geist Pixel** supplies restrained pixel/Braille-adjacent accents, not long-form body text.

The shared scale is caption 10px, small 12px, body 14px and responsive headings from 29px to 42px. Typography tokens enable kerning, preserve deliberate tracking and leading, constrain long reading lines to roughly 68 characters, and use tabular numerals for values. Align icons and glyphs by optical centre rather than blindly centring their bounding boxes. Use the typography exports and CSS variables rather than hard-coding a new type scale.

### Layout, icons and controls

The token set defines 8px compact spacing, 12px control spacing, 20px section spacing and 36px page spacing. Standard corner radii are 7px, 10px and 14px, with a pill shape reserved for status-like elements. The minimum interactive target is 44px and coarse-pointer controls expand to 48px. Fixed surfaces account for safe-area insets.

Icons are first-party inline SVGs from `components/icons/`. Use the typed `Icon` component and its registry; do not introduce emoji glyphs or unrelated icon packs into dashboard UI.

### Motion, responsive behavior and WebGPU

Shared motion uses 120ms fast, 160ms standard and 220ms deliberate transitions, with a 240ms whole-number odometer that rounds incoming values and never renders decimal places. Enter/exit uses ease-out; moving UI uses ease-in-out. Buttons press to 0.97 without moving on keyboard activation. Routine UI and key presses do not animate, touch has no hover states, and related entry groups may use short capped stagger. The interface respects `prefers-reduced-motion`.

The responsive system has explicit layouts for desktop, tablet and narrow mobile widths. The sidebar becomes a mobile navigation drawer, content grids collapse, and controls retain usable touch targets. Verify at narrow widths rather than assuming desktop layout will scale down correctly.

The Three scene runtime is WebGPU-first. React Three Fiber creates Three's `WebGPURenderer`; project-owned WGSL source modules are loaded by the small local `wgsl-loader.cjs` and passed directly to Three TSL's built-in `wgslFn`. No Vercel vgpu package or external shader-transpilation framework is used. Three retains ownership of geometry, scene state, lighting, material composition and render lifecycle. The shader module and loader stay under `components/three/` with the renderer and scene code.

The renderer is selected after checking for a secure WebGPU context and a usable adapter. When WebGPU is unavailable or renderer initialisation fails, the scene switches to a regular Three.js material on WebGL2. When WebGL2 is unavailable or reduced motion is requested, the static SVG fallback is used; on narrow viewports, the nonessential scene is hidden. Pixel ratio is capped, and rendering pauses while the document is hidden. The GPU scene is also mounted as a restrained, pointer-transparent visual layer behind the authenticated dashboard. CSS and semantic HTML continue to own layout, text, controls, focus, selection and accessibility; the canvas is decorative and never replaces an interactive surface.

### Practical design rules

- Use the existing tokens for colour, spacing, radii, type and motion.
- Keep the interface monochrome; status colours are semantic, not decorative accents.
- Keep content hierarchy clear and use monospace only for technical values.
- Provide visible focus, disabled, pressed, loading, empty, success and error states where they apply.
- Prefer local feedback over page-wide blocking states.
- Keep every protected action server-authorised; hiding a control is never a permission check.
- Avoid remote fonts, analytics trackers and unnecessary third-party browser requests.

---

The [design principles map](../assets/design-principles-map.svg) provides a compact overview of the principles catalogue; the complete explanations and acceptance criteria live in [DESIGN.md](../docs/DESIGN.md).

## 03 / INTERFACE AND SOURCE MAP

The interface is separated by responsibility. Routes own page entry points; the dashboard shell owns navigation and selected-guild context; feature components own their screens; shared design primitives remain in `components/visual/` and `components/ui/`.

<p align="center">
  <img src="../assets/web-interface-map.svg" alt="Frontend source map linking App Router pages, App.tsx, dashboard components, shared design system and Rust service" width="100%" />
</p>

| Location | Responsibility |
|:--|:--|
| `frontend/app/` | Next.js route entry points: dashboard, login, Custom Roles, How It Works, status and policy pages. |
| `frontend/src/App.tsx` | Thin client entry point for the dashboard view. |
| `components/dashboard/DashboardView.tsx` | Composes the dashboard providers, shell, pages, navigation and overlays. |
| `hooks/dashboard/useDashboardController.ts` | Coordinates route state and delegates bootstrap, runtime, consent, data, Atlas and command behavior to focused hooks. |
| `components/features/` | Overview, guilds, commands, archives, activity/audit, integrations, diagnostics, Atlas, status and settings. |
| `components/layout/` | Dashboard shell, sidebar, topbar, mobile navigation and guild switcher. |
| `components/visual/` | Tailwind theme and component layer, individual tokens, typography, local fonts, theme provider and motion. |
| `components/ui/` · `components/forms/` | Shared controls, fields, save/reset flows and form sections. |
| `components/icons/` | Typed icon component, registry and SVG glyphs. |
| `components/feedback/` | Loading, empty, error, success and offline states. |
| `components/three/` | WebGPU-first Three.js visual engine, project-owned WGSL modules, native TSL `wgslFn` materials, renderer selection, geometry, scene disposal and WebGL2/static fallbacks. |
| `frontend/src/hooks/` | Shared React hooks for dialog focus, drafts, reduced motion, session, consent, sensory controls and command filtering. Dashboard-specific state lives in `hooks/dashboard/`. |
| `frontend/src/lib/` · `types/` | API client, route helpers, formatting, validation and dashboard contracts. `base-url.ts` owns the website origin; `api-url.ts` exports `API_URL` and builds the frontend's API request URLs. |
| `frontend/tests/` | Component, unit and Playwright browser tests. |
| `backend/src/` | Actix routes, API handlers, auth/session lifecycle, security, shared store and static UI serving. |

Bot-side dashboard services remain under `helpers/dashboard/`; the private bridge is started by `bot.ts`. It is not a separate command runtime.

---

## 04 / PAGES AND POLICY ROUTES

| Public path | Purpose |
|:--|:--|
| `/` | Public visitor landing page with a one-sentence overview and Invite bot / Dashboard actions |
| `/dashboard` | Authenticated dashboard entry; Discord sign-in returns to the requested dashboard path |
| `/dashboard/{user_id}/{guild_id}/{section}` | Dedicated, server-validated URL for each dashboard section |
| `/login` | Discord sign-in |
| `/custom-roles` | Custom Role Studio |
| `/how-it-works` | Public system and data-flow guide |
| `/status` | Safe aggregate service health |
| `/privacy-policy` | Privacy Policy |
| `/terms-of-service` | Terms of Service |
| `/community-guidelines` | Community Guidelines |
| `/copyright-complaints` | Copyright and content complaints |
| `/dmca` | DMCA and Copyright Policy |
| `/thank-you` | Opens the appreciation dialog through the dashboard redirect |

Backend action routes are intentionally separate from Next.js pages: `/invite` redirects to Discord's bot authorization page, `/github` opens the repository and `/issues` opens its issue tracker. Short policy URLs permanently redirect to their canonical extensionless routes: `/privacy`, `/terms`, `/tos`, `/community`, `/guidelines` and `/copyright`. Legacy trailing-slash, `.html` and `/index.html` paths redirect to canonical paths. The generated `status.html` is a build artifact, not the public status URL.

The hosted policy pages use the Markdown sources in `docs/legal/`; do not maintain a second copy of policy text in the frontend.

---

## 05 / DASHBOARD CAPABILITIES

| Area | What it provides |
|:--|:--|
| Guild overview | Select an accessible server and view its supported summary. |
| Command configuration | Inspect registered feature commands and configure supported per-guild settings. |
| Command access | Manage role/channel rules; the bot rechecks those rules when commands and existing interactive controls run. |
| Knowledge Atlas | Explore bounded media relationships, provenance and supported graph exports. |
| Activity and audit | View available activity summaries and guild-scoped audit history. |
| Integrations and diagnostics | Inspect supported integration state and protected runtime diagnostics. |
| Public status | Safe aggregate component health without guild data, private logs or credentials. |
| Legal and consent | Review policy pages and manage supported consent preferences. |

Overview, Commands, Archive and every other dashboard section have a dedicated `/dashboard/{user_id}/{guild_id}/{section}` URL. Switching sections updates browser history without a full-page reload; opening or refreshing a section URL restores that section after the backend rechecks the signed-in user and server permissions. Selecting another server moves to that server's settings URL.

---

## 06 / SECURITY AND DATA BOUNDARIES

**Authentication.** Discord OAuth2 is handled by Rust using Authorization Code + PKCE S256. The short-lived state, browser nonce and verifier are stored server-side as one single-use transaction; only the challenge is sent to Discord, and the verifier is included in the server-to-server token exchange. Session cookies contain an opaque identifier; Discord tokens remain server-side. Cap protects the anonymous sign-in initiation form, and Rust verifies its single-use token with capd before creating OAuth state.

**Request protection.** Mutations require trusted same-origin requests and CSRF validation. HTTPS deployments use host-only secure cookies with `HttpOnly` and `SameSite=Lax`.

**Browser policy.** Rust attaches a fresh nonce to script/style elements on HTML responses and uses that nonce in CSP. Un-nonced inline script and style blocks are blocked. `style-src-attr 'unsafe-inline'` remains a narrowly scoped allowance for current dynamic React style attributes and must be reviewed during real-browser acceptance testing.

**Guild authorization.** Protected actions re-check the signed-in member's current guild membership and Manage Server or Administrator permission. Bot-wide diagnostics and runtime logs are restricted to bot moderators. Browser-supplied guild IDs and permission claims are not authority.

**Private bridge.** Rust forwards only allowed operations through a loopback-only bot bridge. Requests use server-side credentials, and the bot repeats guild, command and record-level validation.

**Storage.** The bot and Rust service share `LIBSQL_PATH` through the common Rust storage crate. RocksDB stores private media and Custom Role object bytes; ownership and authorization metadata remain in libSQL. The browser has no direct database or object-store access.

**Browser privacy.** The dashboard uses essential authentication/consent cookies and an optional remember-selected-server preference. Anonymous first-party Web Vitals reporting is a separate opt-in, disabled by default; it records only daily aggregate metric buckets for coarse dashboard/admin route groups. It does not store raw page URLs, user/guild IDs, referrers or IP addresses in the performance dataset. Aggregates expire after 90 days. The dashboard does not use advertising trackers or third-party analytics. Cookie preferences are distinct from required policy acceptance.

The dashboard does not expose arbitrary SQL, shell access, unrestricted extension execution or bot-token management.

---

## 07 / RUN AND VERIFY

Run commands from the repository root.

~~~bash
npm install --prefix web/frontend
npm run typecheck --prefix web/frontend
npm run test:unit --prefix web/frontend
npm run build --prefix web/frontend
npm run test:e2e --prefix web/frontend

cargo fmt --manifest-path web/backend/Cargo.toml -- --check
cargo test --manifest-path web/backend/Cargo.toml
cargo clippy --manifest-path web/backend/Cargo.toml --all-targets --all-features -- -D warnings
~~~

The frontend build exports static files to `web/frontend/out/`; Rust serves those assets. Do not start a separate production Next.js server alongside the Rust dashboard service.

Unit tests and local builds do not verify the registered Discord OAuth application, live guild permissions, provider credentials, production storage paths, backup/restore or reverse-proxy configuration. Those require acceptance in the target environment. Browser E2E tests should be run and reported separately from unit tests.

---

## 08 / RELATED DOCUMENTATION

- [Cap CAPTCHA setup and operation](../docs/CAP.md)
- [Performance testing and benchmark methodology](../docs/PERFORMANCE_TESTING.md)
- [Dashboard & deployment](../docs/DASHBOARD.md)
- [Architecture](../docs/ARCHITECTURE.md)
- [Data backups](../docs/DATA_BACKUPS.md)
- [Privacy requests](../docs/legal/DATA_DELETION_AND_PRIVACY_REQUESTS.md)
- [Data retention schedule](../docs/legal/DATA_RETENTION_SCHEDULE.md)
- [Security policy](../docs/legal/SECURITY.md)
- [Legal and policy index](../docs/legal/README.md)
- [Contributing](../CONTRIBUTING.md)
