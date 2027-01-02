# Browser automation engines and CDP lifecycle

**Status:** Accepted  
**Date:** 2027-01-02

## Context

The browser worker previously preferred Obscura but launched a managed Chromium fallback. The TypeScript scraper also launched a local Playwright browser, and market chart rendering used that same local launch path. Firecrawl Local could independently start a Chrome-backed renderer. These paths duplicated process ownership and made the deployed browser runtime different from the preferred worker.

## Decision

- The isolated Botasaurus worker owns browser process discovery, startup, CDP connections, bounded request contexts, fallback ordering and shutdown.
- Lightpanda, Obscura and Moli are independent engine executables. The worker starts them lazily and connects to their CDP endpoints. Playwright remains a protocol client only; no Playwright browser installation or launch path is used.
- Automatic selection uses Obscura for challenge-enabled requests, Lightpanda for fast non-challenge extraction, and Moli for layout/rendering. Obscura is the next rendering fallback. Explicit engine selection is a preference, not permission to bypass required capabilities.
- Every engine runs with its native private-network protection enabled. Request interception remains same-origin, WebSockets are blocked, and the worker validates the requested public URL before navigation. Challenge denials and other blocked responses are terminal; they are not retried through another engine.
- Market uPlot and Lightweight Charts rendering uses a bounded authenticated worker endpoint. Chart.js and ECharts remain the local non-browser paths and the chart fallback.
- Firecrawl Local uses `BrowserMode::Never`. It keeps its local HTTP/document functionality but does not start a separate browser.
- Dashboard E2E tests connect to a dedicated Obscura CDP endpoint through a Playwright fixture. CI grants loopback access only to that isolated test process; production browser workers continue to deny private destinations.

## Runtime versions

The worker image pins and verifies release checksums for Lightpanda 1.0.12, Obscura 0.3.0 and Moli 1.1.39. Updates must change both the pinned version and its asset SHA-256 digest.

## Consequences

The bot no longer downloads or launches a Chromium browser. Browser startup is shared across requests, contexts remain isolated, and all engine processes are stopped when the worker shuts down. When no compatible engine is available, browser-only operations fail clearly; batch page retrieval may use the existing bounded HTTP path.
