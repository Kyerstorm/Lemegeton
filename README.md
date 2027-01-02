<p align="center">
  <a href="web/frontend/public/brand/lemegeton-garden.gif">
    <img src="web/frontend/public/brand/lemegeton-garden.gif" alt="Lemegeton wordmark" width="560">
  </a>
</p>
<p align="center"><strong>DISCOVER · CONNECT · CREATE</strong></p>
<p align="center">A multi-guild Discord bot for media discovery and community.</p>

<p align="center">
  <a href="docs/README.md">DOCUMENTATION</a> ·
  <a href="docs/ARCHITECTURE.md">ARCHITECTURE</a> ·
  <a href="web/README.md">DASHBOARD</a> ·
  <a href="CONTRIBUTING.md">CONTRIBUTE</a> ·
  <a href="CREDITS.md">CREDITS</a> ·
  <a href="LICENSE">LICENSE</a>
</p>

<p align="center">
  <img src="https://img.shields.io/github/actions/workflow/status/Kyerstorm/Lemegeton/ci.yml?branch=lemegeton-v3&label=quality&style=flat-square" alt="CI status">
  <img src="https://img.shields.io/badge/Lemegeton-3.0-111111?style=flat-square" alt="Lemegeton 3.0">
  <img src="https://img.shields.io/badge/Node.js-22.9%2B-111111?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 22.9 or newer">
  <img src="https://img.shields.io/badge/Rust-111111?style=flat-square&logo=rust&logoColor=white" alt="Rust">
  <img src="https://img.shields.io/badge/License-MITNC--1.1-111111?style=flat-square" alt="MITNC 1.1">
</p>

# Lemegeton 3.0

Lemegeton brings media discovery, recommendations, shared archives and community activities into Discord. It supports anime, manga, light novels, books, webnovels, television, films, games and music. Each guild keeps its own configuration and community data. An optional dashboard gives authorised server managers a browser-based control plane.

## What it does

| Discover | Share | Participate |
|---|---|---|
| Search supported providers, compare records and explore related works. | Build shared archives, submit entries and preserve source links. | Join recurring activities, rankings, sessions, tournaments and media games. |

Feature commands group related work: `/discover`, `/archive`, `/community`, `/play`, `/profile`, `/custom-role`, `/music`, `/market`, `/timeline`, `/industry`, `/identify`, `/exchange`, `/relay`, `/workshop`, `/capsule`, `/council`, `/expedition` and `/casebook`. `/market` provides global exchange status, read-only quotes, charts, company information and economic data. Server configuration uses `/settings`; `/help`, `/privacy` and `/feedback` remain separate.

## Architecture

<p align="center">
  <img src="assets/architecture.svg" alt="Lemegeton 3.0 architecture: Discord runtime, shared services, providers, storage and optional dashboard" width="100%">
</p>

The Discord bot runs as one TypeScript process. Domain logic and provider adapters live in `helpers/`; shared data uses libSQL, private RocksDB object storage and the Moka/optional Redis/redb cache. The dashboard is a Next.js static frontend with an Actix Web API. The Rust API owns browser sessions, CSRF, guild authorization and the private bot bridge.

<p align="center">
  <img src="assets/runtime-lifecycle.svg" alt="Runtime startup, ready-state workers and graceful shutdown sequence" width="100%">
</p>

The repository also includes an isolated Botasaurus worker with Lightpanda, Obscura and Moli CDP engines, plus a local Firecrawl worker. They run separately from the Discord process and receive only the configuration each requires.

## Repository map

| Path | Purpose |
|---|---|
| `bot.ts` | Discord client and runtime lifecycle |
| `src/commands/` | Member-facing feature commands |
| `src/standalone/` | Help, privacy, feedback and operator commands |
| `helpers/` | Domain logic, integrations, permissions and shared services |
| `src/utility/database/` | libSQL, RocksDB and cache bindings |
| `web/frontend/` | Next.js dashboard interface and browser tests |
| `web/backend/` | Rust/Actix API and outbound HTTP |
| `workers/` | Isolated source and browser workers |
| `docs/` | Architecture, API, security, design and operations guides |

## Development

Requirements: Node.js 22.9+, Rust toolchain, native build prerequisites for RocksDB and the configured storage addon.

```bash
npm install --no-audit --no-fund
cp .env.example .env
npm run typecheck
npm test
```

For dashboard work, see [Contributing](CONTRIBUTING.md) and [Dashboard](docs/DASHBOARD.md). Complete the root [Contributor checklist](CONTRIBUTOR_CHECKLIST.md) for every pull request. Never use production storage paths in local tests.

## Documentation and policy

Start at the [documentation index](docs/README.md). Read [Architecture](docs/ARCHITECTURE.md), [Database](docs/DATABASE.md), [API](docs/API_GUIDE.md), [Media Sources](docs/MEDIA_SOURCES.md), [Security Requirements](docs/SECURITY_REQUIREMENTS.md) and [Design](docs/DESIGN.md) for the relevant area.

Public policies: [Privacy](docs/legal/PRIVACY_POLICY.md) · [Terms](docs/legal/TERMS_OF_SERVICE.md) · [Community Guidelines](docs/legal/COMMUNITY_GUIDELINES.md) · [Security reporting](docs/legal/SECURITY.md).

## License and credits

Original Lemegeton material is distributed under [MITNC-1.1](LICENSE). See [CREDITS.md](CREDITS.md) for software dependencies and source attribution, and [Design Attribution](docs/ATTRIBUTION.md) for interface references.
