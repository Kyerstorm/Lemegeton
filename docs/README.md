# Lemegeton documentation

Lemegeton v3 is a TypeScript/Node.js Discord bot with shared local libSQL persistence, private RocksDB media storage and an optional Next.js + Rust/Actix Web dashboard.

Start with the repository [README](../README.md) for the product overview and quick setup. Use the architecture guide when navigating code.

## Product and architecture

- [Design references and attribution](ATTRIBUTION.md) — external design, interaction, motion, and documentation references.
- [Architecture](ARCHITECTURE.md) — current runtime diagram, source map, data flow, and multi-guild boundaries.
- [Database Guide](DATABASE.md) — libSQL ownership, native storage path, RocksDB object contract, guild isolation, and recovery boundary.
- [API Guide](API_GUIDE.md) — dashboard routes, OAuth/session boundaries, private bot bridge, and provider API conventions.
- [Media Discovery](MEDIA_DISCOVERY.md) — providers, browsing, relationships, and source attribution.
- [Media Sources & Scraping](MEDIA_SOURCES.md) — source targets, access methods, licence/credential conditions and integration status.
- [Command Expansion Roadmap](COMMAND_EXPANSIONS.md) — concise scope, shipped behavior and known limits for expanded commands.
- [Custom Roles](CUSTOM_ROLES_SPEC.md) — v3 role eligibility, administration, lifecycle, persistence and browser picker contract.
- [Botasaurus browser worker](../workers/botasaurus.py) — isolated optional browser worker; see its [container definition](../workers/Dockerfile) and [dependencies](../workers/requirements.txt).
- [Firecrawl Local integration](MEDIA_SOURCES.md#optional-local-firecrawl-engine) — embedded Rust worker, local v2 endpoints, browser/document support and cloud-off security boundary.
- [Dashboard](DASHBOARD.md) — Next.js frontend, Rust API, Discord OAuth, private bridge, and deployment.
- [Dependency integration](DEPENDENCY_INTEGRATION.md) — HTTP transport, cross-language contracts, runtime validation, distributed tracing and test infrastructure.
- [Cap CAPTCHA](CAP.md) — capd deployment, dashboard at `https://cap.url.com`, widget integration, server verification and operational settings.
- [Data backups](DATA_BACKUPS.md) — backup verification, PQC wrapping and recovery boundaries.
- [Design System](DESIGN.md) — normative visual source of truth, design tokens, responsive layouts, accessibility, motion and the complete UI/design-principles catalogue.
- [Interaction and UX guidelines](UX_GUIDELINES.md) — Discord components, loading states, embeds, errors, accessibility, and interaction contracts.

## Security engineering

- [Security Requirements](SECURITY_REQUIREMENTS.md) — normative security baseline and acceptance criteria for the v3 application and deployment.
- [Threat Model](THREAT_MODEL.md) — assets, actors, trust boundaries, STRIDE analysis, abuse cases and prioritised risks.
- [Security Architecture](SECURITY_ARCHITECTURE.md) — trust zones, authentication/authorisation paths, private services, workers and storage boundaries.
- [Post-quantum cryptography](POST_QUANTUM_CRYPTOGRAPHY.md) — FIPS 203/204 primitives, Rust/AWS-LC engine, storage formats, key setup and rotation.
- [Security Checklist](SECURITY_CHECKLIST.md) — source-visible controls, hardening priorities and per-release/deployment verification.
- [Security Policy](legal/SECURITY.md) — private vulnerability reporting and researcher expectations.

## Legal, privacy, and security

- [Apache License 2.0](../LICENSE) and [project NOTICE](../NOTICE) — licence and attribution for original Lemegeton source code.
- [Legal & Privacy index](legal/README.md) — public policies and internal procedures.
- [Privacy Policy](legal/PRIVACY_POLICY.md) — data processing, storage, and privacy rights.
- [Terms of Service](legal/TERMS_OF_SERVICE.md) — service conditions.
- [Community Guidelines](legal/COMMUNITY_GUIDELINES.md) — submissions, attribution, spoilers, and moderation.
- [DMCA & Copyright Policy](legal/DMCA.md) — permitted community uploads, copyright notices, counter-notifications, and operator requirements.
- [Copyright complaints](legal/COPYRIGHT_AND_CONTENT_COMPLAINTS.md) — rights-holder reporting process.
- [Security Policy](legal/SECURITY.md) — private vulnerability reporting.

## Development and operations

- [Code Style Guide](CODE_STYLE_GUIDE.md) — TypeScript, Rust, native addon, SQL, module boundaries, and review standards.
- [Contributing](../CONTRIBUTING.md) — setup, engineering expectations, tests, and review checklist.
- [CI and verification](CI.md) — automated quality gates and manual live acceptance.
- [VPS deployment](../deploy/vps/README.md) — systemd, Nginx, TLS, and runtime configuration.
- [GitHub Activity Tracker](GITHUB_TRACKER.md) — moderator-only activity command, grouped commit summaries and announcement configuration.
- [Issue reference format](ISSUE_REFERENCE_FORMAT.md) — SHA-512-derived diagnostic reference contract.

The supported runtime entry point for the combined bot and dashboard is `scripts/start.sh`. The bot source is in `bot.ts`, `src/`, and `helpers/`; dashboard sources are in `web/frontend/` and `web/backend/`; bot tests are in `src/tests/` and dashboard tests are in `web/frontend/tests/`.
