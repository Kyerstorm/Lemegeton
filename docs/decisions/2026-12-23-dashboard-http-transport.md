# Dashboard server and HTTP transport

The dashboard backend uses Actix Web 4 for inbound HTTP handling and one outbound HTTP transport: Hyper 1 with hyper-rustls and Rustls 0.23 backed by AWS-LC.

## Server boundary

Actix owns listener lifecycle, routing, request extraction, body limits, and middleware. The existing dashboard handlers retain their business authorization logic through thin Actix extractors for state, headers, path, query, JSON, and form data. The security middleware continues to enforce:

- Request correlation IDs and security headers.
- Request-size limits, trusted-origin checks, and endpoint rate limits.
- Policy-consent gating and audit events.
- CSP generation, per-response HTML script/style nonces, and session-cookie refresh.
- The private Custom Roles picker proxy boundary.

HTML handlers read the nonce from the current request context and apply it to the exported page. The middleware does not buffer all response bodies.

## Outbound transport

The shared client is responsible for:

- HTTP/1.1 and HTTP/2 pooling.
- A four-second connection timeout and explicit per-request overall timeouts.
- Bounded response bodies before handlers parse them.
- No automatic redirect following.
- HTTPS for external destinations, with HTTP allowed only for loopback bridge services.

The bot, Atlas, and Custom Roles picker bridges remain loopback-only HTTP endpoints. They are intentionally not forced to HTTPS because they are private local services; configuration already constrains these URLs to loopback addresses. External Discord and CAP endpoints remain HTTPS.

The shared transport uses bytes, http, http-body-util, hyper, hyper-rustls, hyper-util, rustls, and url. Tokio continues to own async execution; no extra futures or once_cell dependency is needed.

## Observability

Rust OpenTelemetry OTLP export is not included in this migration. The HTTP exporter currently defaults to a Reqwest client, while the async Hyper exporter has constraints with standard batch span processors. Adding it without an explicitly supported exporter/processor/collector configuration would undermine the single-client requirement. Existing tracing remains the backend's diagnostic API until a compatible exporter path is selected.

## Dashboard validation and shared contracts

Zod 4 schemas validate untrusted Node bridge payloads for command toggles, command-setting batches, command-access policies, diagnostic reports, and explicit policy acceptance. The frontend also validates the issue-reference response before treating it as a valid report reference.

The Rust issue DTO uses Garde validation at the dashboard API boundary with the same byte limits and path/component constraints. The TypeScript user and guild payloads are exported from their Rust-owned DTOs with ts-rs to `web/frontend/src/Types/generated/`. Only public user and guild response DTOs are exported; session and OAuth token structures are deliberately excluded.

Run the Rust dashboard tests to regenerate and verify the checked-in TypeScript declarations. The root Cargo configuration pins large integer output to TypeScript `number`, matching the dashboard's existing member-count contract.
