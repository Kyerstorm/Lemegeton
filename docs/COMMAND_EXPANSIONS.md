# Command Expansion Roadmap

**Branch:** `lemegeton-v3`  
**Updated:** 23 December 2026  
**Purpose:** concise record of the expanded Discord command systems, verified implementation and known boundaries. Source code and tests remain authoritative.

## Product and implementation model

Lemegeton expands through complete, distinct Discord systems rather than a collection of unrelated utility commands. Each feature has one top-level slash command; panels, buttons, selects, modals, paginated embeds and threads handle its internal workflow. These are Discord-first capabilities, not a requirement for a second web application.

The v3 runtime is TypeScript/Node.js with discord.js. Use the existing command registry and per-guild feature/access controls, shared libSQL database, private RocksDB object storage and provider helpers. Keep command handlers in `src/commands/`, provider and domain logic in `helpers/`, and tests in `src/tests/`. Do not reintroduce the old Python/PostgreSQL runtime or create duplicate providers, databases or generic frameworks.

All guild-owned records, permissions, moderation, caches and background work must remain guild-scoped. Revalidate guild, actor, permission and record ownership on every component action. Persist workflow state that must survive restarts. Preserve retention/deletion rules, provider provenance, rate limits, interaction deadlines and Discord component limits. Do not invent metadata or add personal watching, reading, playtime or listening ledgers.

## Expanded command systems

### `/timeline` — Cross-media chronology

Builds source-backed release and publication timelines for works, franchises, creators, studios, companies and networks. Uses the existing AniList, TMDB, IGDB, Google Books, Open Library, Kitsu, MangaDex, MusicBrainz, Wikidata and approved chronology-source integrations. Event dates retain their original precision; relative continuity relationships are not converted into invented calendar dates. Members can submit guild-scoped correction suggestions for manager review, while provider records remain unchanged.

**Implemented:** searchable work/organization views, paginated sourced events, provider links, guild correction review and persistence through the shared timeline store. **Boundaries:** do not infer franchises, adaptations or canon from title similarity; event coverage depends on source availability and evidence.

### `/industry` — Media industry directory

Provides source-backed profiles and typed relationships for anime studios, game companies, film/TV production companies and networks, music labels and book publishers. Sources include AniList, IGDB, TMDB, MusicBrainz, Google Books, BookBrainz and supplementary Wikidata claims.

**Implemented:** category search, profiles, source links, guild pins, correction review and approved provider-identity associations. Wikidata history retains date precision and source references. **Remaining gaps:** wider provider identity reconciliation, broader label coverage and stronger primary-source evidence for some corporate relationships. Wikidata is not treated as conclusive legal ownership evidence.

### `/identify` — Community media identification

Members open guild-scoped cases for media they cannot identify, add clues, evidence and candidate works, and ask the community to help. Candidates can come from shared provider search or manual HTTPS-linked submissions; provider identities and source URLs are retained. The owner or an authorized moderator explicitly confirms a solved result.

**Implemented:** durable cases, restricted channel grants, evidence and candidate workflows, moderation, duplicate merging, metadata-stripped CDN attachments in private storage, content removal and opt-in cross-server discovery with separate source/destination consent. **Boundaries:** cross-server sharing is off by default; reports, local hiding and source withdrawal remain enforceable. A candidate's community support is not an automatic confidence score.

### `/expedition` — Stage-based guild challenges

Creators publish a staged challenge supporting individual, shared-team or team-versus-team progress. Stages support text answers or keyed choices with forward-only routes, scheduled unlocks, hints and private progress. Answers are stored as keyed hashes, not plaintext.

**Implemented:** private drafts, up to 25 stages, up to eight teams, invitations, revisions, disputes and a worker that releases due stages and updates the saved status post. **Boundaries:** only text and keyed-choice stages are supported; provider puzzles, attachments, participant withdrawal and cross-guild expeditions are not implemented. `EXPEDITION_ANSWER_SECRET` must be a stable secret of at least 32 bytes.

### `/casebook` — Fictional mystery investigations

Authors build fictional cases with evidence, suspects, locations, objects, organizations, timelines, theories and investigation teams. Evidence unlocks progressively; teams work on separate boards, and answers remain hidden until an authorized release.

**Implemented:** encrypted answer keys, prerequisite-based evidence, staged hints, alternate solutions, immutable revisions, reports and moderator hiding. **Boundaries:** cases must use invented characters and events; this is not a tool for identifying real people or investigating real crimes/whereabouts. Evidence, entities and timeline entries are bounded; contributions are text-only, with no external evidence collection or cross-guild investigations. `CASEBOOK_SOLUTION_SECRET` must be stable and at least 32 bytes.

### `/relay` — Turn-based collaborative creation

Guild members build a text work in sequential turns. Chains have a main branch and alternate branches, controlled participation, invitation flow, configurable review and revision history.

**Implemented:** up to 24 alternate branches, automatic/owner/community review, member invitations, moderation, private Markdown export and submission of supported completed branches through Archive's normal moderation flow. **Boundaries:** contributions are text-only; Archive publication remains limited by the target category and its description-size limit.

### `/capsule` — Time capsules

Members create guild-scoped collections that reveal at a selected local time and IANA time zone, with an explicit audience of owner, contributors or the guild. Contributors can add text, a source link and supported attachments.

**Implemented:** time-zone/DST validation, contributor controls, bounded uploads, encrypted private media storage, scheduled delivery, transcript generation, cancellation/removal cleanup and owner reconciliation. **Boundaries:** not end-to-end encrypted; Discord send plus database acknowledgement cannot guarantee exactly-once delivery. Ambiguous delivery requires reconciliation; revealed capsules have no automatic expiry.

### `/council` — Structured community decisions

Manages guild proposals through review, deliberation, frozen and voting phases. Supports configurable roles, evidence, amendments, discussion notes, single/multiple/ranked ballots, quorum and moderator review.

**Implemented:** durable proposals and audits, public status posts, locked voting/closure, instant-runoff ranked counting, optional encrypted secret ballots, receipts and controlled reopening. **Important boundary:** secret ballots are not anonymous or end-to-end encrypted; the operator holding `COUNCIL_BALLOT_ENCRYPTION_KEY` can decrypt the choices. Do not describe the feature as suitable for legally secret elections.

### `/workshop` — Collaborative project studio

Guild projects organise sections, prerequisites, milestones, contributor/reviewer assignments and versioned submissions. Owners and editors manage structure; contributors submit revisions and reviewers approve or request changes.

**Implemented:** invitations, dependency/cycle validation, immutable revision history, reports/moderation, completion checks and bounded Markdown compilation. Completed compilations can enter Archive through its normal pending review. **Boundaries:** not a live collaborative document editor; no cross-guild projects, binary project attachments or external document publishing.

### `/exchange` — Community discovery exchange

Members create media recommendation requests; other members submit provider-backed or explicitly unverified manual recommendations with an explanation of fit. Owners shortlist, rate, clarify, solve, close or reopen requests.

**Implemented:** category and preference constraints, role-restricted visibility, deadlines, reports/moderation and consent-gated cross-server discovery. **Boundaries:** never a marketplace, purchase flow, media library or personal progress tracker. External views omit private identity and restricted request metadata.

## `/music` — Discovery and release tracking

Keep music under one top-level command. The current implementation includes:

- MusicBrainz artist resolution, artist identity information and release-group/discography browsing.
- Last.fm global artist/track charts, similar-track discovery and tag-ranked related albums. Tag-based related albums must be labelled as such, not as provider similarity scores.
- Optional setlist.fm artist setlists when its API key is configured.
- Guild-owned release trackers (maximum 25 per guild), destination-channel selection, safe initial seeding, duplicate detection, pause/resume/test/remove, release-type filters, individual or digest delivery, and bounded retry/health state.
- Read-only Explore, Discography, Charts, Live and artist-scoped Release Radar for normal members. Tracker-management mutations require Manage Server and recheck permission on each interaction.
- Album search using the Archive album modal, verified platform links and a separate ratings/critics panel.

**Partially implemented:** artist-scoped MusicBrainz Release Radar for the current and previous calendar year with provider date precision retained. Cross-provider identity resolution, broader all-artist/cross-catalogue discovery and additional provider coverage remain incomplete. Community discussion linking is planned and remains owned by `/community`.

Spotify, YouTube Data API and SoundCloud integrations are credential/availability dependent. Their appearance in the provider plan does not guarantee every endpoint is enabled or accessible. No playback, stream ripping, downloads or personal listening-history collection is part of this system.

## Shared completion requirements

Before extending a system:

1. Inspect the registry, neighboring command, domain helpers, schema, callers, tests and docs. Reuse an existing provider or service where it fits.
2. Define who owns each record: global provider facts, guild settings, member submissions or restricted moderator data.
3. Enforce guild scope and authorization inside the service/persistence boundary, not only in the visible UI.
4. Make transitions safe across restart, duplicate submission, expiry, partial provider failure, failed Discord delivery and deleted messages/channels.
5. Preserve source IDs, canonical URLs, date precision, licence/attribution notes and the difference between verified facts and community submissions.
6. Test normal and invalid flows, permission failures, component expiry/restart, provider errors, cleanup and at least two guilds with different data.
7. Update the shared command registry, feature/access settings, deployment inventory, help/category information and documentation where applicable.

## Research and source records

Source targets, access methods, credential/licence conditions, review status and metadata provenance belong in [Media Sources & Scraping](MEDIA_SOURCES.md). This roadmap is not a blanket grant to scrape or republish a source. Re-check current terms, endpoints and rate limits when enabling an integration. A listed source is not proof that its adapter is implemented.

Suggested delivery order from the original planning notes: Timeline → Industry → Identify → Exchange → Relay → Workshop → Capsule → Council → Expedition → Casebook. This is a planning sequence, not a runtime dependency graph.