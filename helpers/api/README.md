# API fallback layer

The API layer sits above the existing integrations. Provider-specific clients retain request construction, parsing, caching and source attribution. The shared transport and scraper retain their existing HTTP, Botasaurus and local Firecrawl behaviour.

## Request flow

1. A provider client sends its request through the existing transport or scraper.
2. The registry maps known API and source-site hosts to the stable source ID already held by `MEDIA_SOURCES`.
3. Provider health tracks transient transport failures. Three consecutive transient failures open a circuit for 30 seconds; one half-open probe can close it early after recovery.
4. A declared fallback route calls its primary adapter first. Only a thrown request/adapter failure permits its alternatives to run concurrently.
5. The route merges the successful adapter outputs in configured source priority order. Records are deduplicated only by their source IDs; the generic field merger requires an explicit stable identity and reports field-level provenance.


## Failover policy

Not every failure releases the alternatives. The primary fails over only on transient or unclassified failures — network errors, timeouts, and `408`, `425` or `5xx` responses. It does **not** fail over on `401`, `403`, `404`, `410`, `429` or `451`, nor on a scraper access challenge (`ScrapeBlockedError`); those surface directly so the caller sees the real cause. A successful but empty primary result is authoritative and is returned without consulting alternatives.

Only transient failures count toward a provider's circuit breaker; denials and rate limits never open one. When every configured provider's circuit is cooling down the route throws `ProviderCircuitOpenError`; when a route has no enabled or eligible providers at all it throws a configuration error.

## Registry and approval

`API_PROVIDER_REGISTRY` derives source identity, category, methods, homepages and access status from `helpers/media/media-source-registry.ts`. That registry remains the sole source-of-truth for licensing and source review. Fallback routes are separate because only semantically compatible providers should substitute for one another.



## Reverse API Engineer workflow

Reverse API Engineer is a development-time capture and client-generation aid, not a production dependency or runtime loader.

No RAE-derived endpoint is currently approved in the runtime registry. The workflow is vendored as an agent skill at `.agents/skills/reverse-api-engineer/` (upstream: https://github.com/kalil0321/reverse-api-engineer, MIT).
