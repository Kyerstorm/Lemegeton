# API fallback layer

The API layer sits above the existing integrations. Provider-specific clients retain request construction, parsing, caching and source attribution. The shared transport and scraper retain their existing HTTP, Botasaurus and local Firecrawl behaviour.

## Request flow

1. A provider client sends its request through the existing transport or scraper.
2. The registry maps known API and source-site hosts to the stable source ID already held by `MEDIA_SOURCES`.
3. Provider health tracks transient transport failures. Three consecutive transient failures open a circuit for 30 seconds; one half-open probe can close it early after recovery.
4. A declared fallback route calls its primary adapter first. Only a thrown request/adapter failure permits its alternatives to run concurrently.
5. The route merges the successful adapter outputs in configured source priority order. Records are deduplicated only by their source IDs; the generic field merger requires an explicit stable identity and reports field-level provenance.

A successful empty response is authoritative and does not trigger failover. HTTP 401, 403, 404, 410, 429 and 451 responses, scraper blocks and access challenges do not trigger failover. A rate limit or access denial is not a reason to try another route to reach the same restricted source.

## Registry and approval

`API_PROVIDER_REGISTRY` derives source identity, category, methods, homepages and access status from `helpers/media/media-source-registry.ts`. That registry remains the sole source-of-truth for licensing and source review. Fallback routes are separate because only semantically compatible providers should substitute for one another.

Automatic adapters are limited to reviewed route entries whose source is marked implemented, credential-required or explicitly licensed-access. Credentials are only used when the existing configuration enables that adapter. Sources marked needs-review, terms-review, license-review, restricted-noncommercial, manual-reference, mediawiki-conditional or retired are not silently promoted into fallback providers.

Current routes cover anime, manga, books, publisher lookup and screen search. Music platforms and webnovel sites remain independent discovery catalogues because they provide distinct inventories, not interchangeable replicas. The TVmaze adapter is not used as a fallback while its source remains under license review.

## Reverse API Engineer workflow

Reverse API Engineer is a development-time capture and client-generation aid, not a production dependency or runtime loader.

- Capture only public browser traffic for sources whose access terms permit automated metadata use.
- Do not capture or commit private HAR data, login cookies, bearer tokens, API keys or other credentials.
- Review endpoint ownership, terms, licence, attribution, rate limits, permitted fields and robots/source guidance before approval.
- Generate a TypeScript adapter and focused parser tests, then inspect every request, response shape, bound, error path and source identifier.
- Add an adapter to the runtime only after a maintainer manually approves it and registers its exact source ID, endpoint and fallback order.
- Never execute generated code dynamically and never use reverse-engineered requests to evade login, paywalls, rate limits, explicit denial, IP/network blocks or user entitlements.

No RAE-derived endpoint is currently approved in the runtime registry. The external workflow is documented at https://github.com/kalil0321/reverse-api-engineer.
