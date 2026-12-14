# Command Expansions

Research and implementation review: 27 November 2026  
Target: `lemegeton-v3` only  
Status: implementation tracker and roadmap. Existing v3 behavior is documented separately from unfinished phases; a listed provider or requirement is not evidence that an integration is enabled or complete.

## Product direction

Lemegeton should grow through substantial, distinct systems rather than a large collection of small utility commands. Each system should provide a reason to use Lemegeton repeatedly: explore connected information, collaborate with other members, solve something together, preserve a community contribution, or manage a meaningful server process.

Keep the command model already used by v3:

- One top-level slash command for each system: `/timeline`, `/industry`, `/identify`, `/expedition`, `/casebook`, `/relay`, `/capsule`, `/council`, `/workshop` and `/exchange`.
- No slash-command subcommand groups. A command opens its own home panel and uses Discord buttons, selects, modals, paginated embeds and, where useful, threads for the workflows inside it.
- Do not turn every button into another public slash command. Keep the public command inventory understandable.
- A command should have a complete purpose and data model. It should not be a thin alias for another command or simply expose an external API response.
- Use Discord as the interaction surface. These are bot systems, not proposals for another web application.
- Keep the existing standalone `/help`, `/privacy` and `/feedback` commands separate.

### v3 architecture is authoritative

The v3 runtime is TypeScript on Node.js 22.9+ with discord.js. Use the shared libSQL database under `src/utility/database/libsql/` and the private RocksDB object store under `src/utility/database/rocksdb/`. Do not copy the old Python branch's PostgreSQL assumptions into this plan, add a second database, or revive the previous PostgreSQL wording from older drafts.

Relevant current boundaries:

- `src/commands/`: user-facing feature command modules.
- `src/registry.ts` and `src/deploy-commands.ts`: command registration and deployment.
- `helpers/integration/`: provider-specific API clients and response parsing.
- `helpers/runtime/` and the other existing helpers: shared application services, permissions, caching, embeds, diagnostics and media logic.
- `src/utility/database/libsql/`: persistent records and relational metadata.
- `src/utility/database/rocksdb/`: private binary/object storage where an actual attachment must be retained.
- `web/backend/` and `web/frontend/`: existing optional dashboard boundary. Do not make a dashboard necessary for these Discord commands to work.

The current v3 runtime has 17 guild-configurable feature commands, including the ten systems listed above, plus the protected `/settings` command. `/help`, `/privacy`, `/feedback` and restricted operator commands remain separate. The registry in `src/registry.ts` supplies the dashboard command inventory; `helpers/runtime/settings.ts` defines the per-guild feature gates. Any future feature must be added to both. A command class alone does not make a command deployable or configurable.

### Existing command responsibilities to preserve

| Existing system | Its responsibility | Do not duplicate it with |
|:--|:--|:--|
| Discover | Provider-backed media search, details and recommendations | Another media search wrapper |
| Archive | Server/global media archives, collections, trails and moderation | A second general archive |
| Community | Sessions, rankings, daily activity and release/community workflows | A second generic event or session engine |
| Play | Existing quick interactive games | A second collection of small minigames |
| Music | Music discovery, charts, concert setlists and guild release trackers | A listening-history or playback system |
| Profile | Provider connections, profile visibility and shared-interest features | Personal viewing/reading/playtime tracking |
| Settings | Server configuration and automation settings | Duplicate server configuration panels |
| Custom Roles | Custom role tooling | Another role picker |

### Shared engineering contract for all ten systems

1. **Guild isolation:** guild-created records, participation, content, settings and moderation actions must carry the correct `guild_id` end-to-end. Use a guild-scoped cache key for guild-owned state. A record created in one server must never appear in another server by accident.
2. **Intentional global data:** provider-sourced media facts can be cached globally when they are genuinely public and provider-owned. Keep the provider ID, source URL, retrieval time and attribution. Do not make guild annotations or private uploads global merely because the referenced media is global.
3. **Permissions:** use the project's shared permission helpers and command-access system. Recheck the actor, guild, role/permission and record ownership on every button, select and modal action. A hidden or disabled component is not an authorization boundary.
4. **Persistence:** Discord messages and in-memory maps are presentation/session state, not the source of truth. Persist anything that must survive a restart: cases, project state, submissions, ballots, event progress, revisions and scheduled releases.
5. **Attachments:** use the existing bounded attachment and RocksDB infrastructure where appropriate. Store object metadata and authorization in libSQL. Apply upload size/type limits and retention rules. Do not introduce S3 or a second object store.
6. **Interactions:** acknowledge long-running interactions promptly, defer where necessary, and edit/follow up through the correct interaction state. Paginate large results and respect Discord embed/component limits. Every expired, deleted or unauthorized workflow needs a clear response.
7. **Moderation:** provide report, hide, reject, restore or close paths appropriate to the system. Keep audit history for consequential moderator actions without logging secrets or unnecessary private content.
8. **Provider integrity:** do not invent facts, dates, credits, relationships or ratings. Distinguish provider-confirmed facts from community submissions, suggestions and unresolved claims.
9. **Retention:** follow the v3 guild retention gate and delete/retain semantics. A new system must not silently bypass member deletion, guild leave policy or user-requested deletion.
10. **Testing:** test the normal workflow, invalid input, unauthorized component actions, expiry/restart behavior, provider failure, and at least two guilds with different data. Add tests for the relevant state transitions, not only command registration.
11. **No speculative dependencies:** reuse existing clients and helpers first. Add a provider or package only after documenting the missing capability, terms, rate limits, credentials and fallback behavior.
12. **No personal progress tracking:** these systems must not add personal watching, reading, playtime or listening ledgers.

---

# New command systems

## 1. `/timeline` — Cross-Media Chronology

**Purpose:** a persistent, source-backed chronology of real-world media events. Members should be able to understand when a work was first published, when an adaptation was released, how a franchise developed, and how different releases relate to one another.

This is not a personal watch calendar, notification scheduler or simple list of upcoming releases. Its core value is connecting verified events across media types into one navigable history.

### Main experience

The command opens a Timeline home panel. Members can search for a title, franchise, creator, studio or company; choose a media category; or open a known chronology. Search results should resolve through existing media integrations wherever possible, then present a paginated event sequence.

A selected chronology should support:

- **Franchise view:** events grouped under a verified franchise or related-work identity.
- **Work view:** publication and release events for one specific work.
- **Adaptation view:** original work, adaptation announcement (only when sourced), adaptation release and later related releases.
- **Creator or studio view:** a dated catalogue of verified works and milestones.
- **Compare view:** compare two release orders without claiming that one is universally correct.
- **Source view:** inspect the provider and source record behind a date or relationship.

Each event should show its date precision, region/platform when relevant, event type and source. A year-only date must remain year-only; never convert it into an invented month or day.

### Event types

- First publication or first public release.
- Regional release or edition publication.
- Episode, season, film or game release.
- Platform/format release, port or remaster where confirmed.
- Music release, album, EP or single release.
- Book edition, translation or reprint.
- Adaptation or related-work release.
- Organization founding, rename or documented company change when viewed from an organization timeline.

Support several distinct sequence types as separate views over the same source-backed event records:

- **In-universe chronology:** when events happen inside the fictional world, including dated and relative events.
- **Publication order:** when books, manga chapters/volumes, comics, games and other works were first published.
- **Release/broadcast order:** when episodes, seasons, films, games, editions and music releases became available, with region/platform where relevant.
- **Recommended first-time order:** an editorial or official viewing/reading sequence, explicitly labelled as a recommendation rather than objective canon.
- **Adaptation order:** how original works and adaptations were published/released, while retaining the relationship and continuity each adaptation belongs to.
- **Series/continuity order:** a sequence within a named continuity, universe, reboot, edition or adaptation. Never silently merge incompatible continuities.
- **Cross-media order:** interleave novels, comics, manga, episodes, films and games only when a source establishes the order and scope.

Do not force in-universe events into calendar dates when the source gives only relative order. Keep the source's precision (exact date, month, year, season, relative interval or ordinal sequence). An absent chronological entry means the source did not establish it; it does not prove that no such event or order exists.

A timeline should show which sequence is being viewed and allow members to compare sequences without blending them. Official guides and primary material should be clearly distinguished from provider catalogue data, maintained reference wikis, community-edited timelines and individual interpretations.

### Data and provider plan

Reuse providers that already exist in v3:

| Source | Useful timeline data | Boundaries |
|:--|:--|:--|
| AniList | Anime/manga start dates, airing information, studios and related-work edges | Use AniList IDs and verified relation types. Missing dates stay unknown. |
| TMDB | Movie release dates, regional release information, TV seasons and episode air dates | Preserve region and date type. Respect TMDB attribution and terms. |
| IGDB | Game release dates, platforms and company links | Keep platform-specific release records distinct. |
| Google Books | Volume metadata, publisher, identifiers and published date | Dates may be year-only; preserve the precision returned. |
| MusicBrainz | Release groups, releases, first-release dates, labels and relationships | Group release editions correctly; follow its one-request-per-second rule. |
| Wikidata Query Service | Cross-domain discovery and enrichment for historical facts or relationships | Supplementary only. Data quality varies; query limits and the ongoing service migration must be respected. |
| Open Library | Individual book/work/edition lookups and publication details | Human-requested lookup with caching; not a bulk or high-traffic backend. |

Do not add another copy of an existing integration. Extend the relevant provider helper only when the current client lacks a required field or query.

### Resolution and conflicting dates

A timeline event must retain its source facts rather than overwrite them with a single guessed date. Store the provider identity, external ID, source URL, source date value, date precision, region/platform, event type and retrieval timestamp. If two reputable providers disagree, show the conflict or select a documented preferred source for that event type; do not silently average dates.

Resolve media relationships using provider IDs and verified relation edges. Do not connect works solely because their titles look similar. Manual relationship corrections should be explicit, source-backed and auditable.

### Permissions and ownership

- Public provider facts and their cache can be shared across guilds.
- Guild-created annotations, custom chronology collections and moderation decisions remain guild-scoped.
- A member may suggest a correction, but a suggestion must not rewrite provider data automatically.
- Only authorized moderators/editors may approve community corrections or hide abusive submissions.

### Completion criteria

- Members can search and browse a chronology without a dashboard.
- Results paginate and retain provider attribution.
- Date precision and region/platform distinctions survive normalization.
- Conflicting or missing dates are represented honestly.
- No false adaptation or franchise links are generated from title similarity.
- Provider outages do not prevent cached or independent provider results from displaying.

### Current v3 implementation (2026-12-14)

- /timeline is registered in the shared command registry and uses the existing per-guild feature toggle and command-access policy. The Discord workflow is self-contained; the dashboard exposes the existing command enablement and access controls rather than introducing a second Timeline interface.
- Members can search works and franchises through the existing AniList, TMDB, IGDB, Google Books, Open Library, Kitsu, MangaDex, MusicBrainz and Wikidata clients, plus explicitly enabled chronology sources. Separate creator and organization searches reuse AniList, TMDB and IGDB records; company and network views connect to the existing /industry directory.
- Work, creator, studio, company and network views build source-backed release or publication events. TMDB credits and IGDB company releases retain source dates and platform/region details when available. AniList creator and studio credits resolve their work dates through the existing media client.
- Date normalization preserves day, month and year precision. Relative Wikidata series edges remain continuity records and are not converted into invented calendar or in-universe dates. Missing dates remain unknown; provider events keep their own source attribution.
- Event lists are bounded and paginated, with eight events per page. Each event retains its own provider source link. Provider results are cached for the active interaction session and persisted through the shared libSQL timeline store; when a provider returns no fresh events, previously stored events remain available.
- Members can submit evidence-backed guild correction suggestions. Manage Server moderators review them with an audit note. Approved corrections appear as guild annotations and do not overwrite global provider records.
- Work views direct members to /discover for media details and /archive for community-curated references. Organization views connect with /industry; all views retain the original provider record as the source of truth.

The timeline does not infer a franchise or adaptation edge from title similarity. In-universe order is distinct from release and continuity order, and is only represented where a source establishes the relationship. Provider records are not presented as one universal canon.
---

## 4. `/expedition` — Stage-Based Guild Expeditions

**Purpose:** a persistent, stage-based guild challenge with solo, shared-team and team-versus-team progress. Creators design a route and publish it when the stages and answer paths are valid.

### Current v3 implementation (2026-12-12)

- `/expedition` is registered in the shared command registry and uses the existing per-guild feature toggle and role/channel access controls. The dashboard Commands page includes it in the registry-backed feature set, and the Rust batch-save API accepts the expanded registry without the former seven-command limit.
- Creators can create private drafts, set participant limits, add/edit/reorder up to 25 stages, preview the complete draft and publish. Draft edits and ordering changes preserve prior revisions. Published or paused expeditions also allow owners to correct stage titles, clues and hints without changing the answer hash, routes or release schedule; the previous content and choice options are retained in revision history.
- Expeditions support individual progress, one shared team, or team-versus-team with up to eight named teams. Team membership and invitations are validated against the current guild, team progress is shared consistently, and members can accept or decline pending invitations from the in-server `/expedition` invitation panel. Direct messages only notify invitees; the guild-scoped interaction still passes the normal feature, consent, role and channel checks.
- Stages support text answers and keyed choices. Choice routes can advance to a later stage or finish the expedition; publication rejects invalid or backward routes. Stage IDs remain stable when their display order changes, and joining users or teams begin at the first stage in the configured order.
- Answers are verified with a keyed hash and compared in constant time; raw answers are never stored or shown to participants. Participants can only see their own currently unlocked stage, scheduled clues and choices remain hidden until their opening time, and attempts are limited per participant and stage. Owners and authorized server moderators can review disputes; accepting a dispute advances the affected participant or shared team along the originally selected choice route.
- A shared 60-second worker releases due stages and synchronizes the saved public status post in place, including participant totals, team progress, newly unlocked stage titles and completion state. The worker starts and stops with the bot, checks the guild setup and feature toggle, and uses versioned synchronization so a restart updates the existing post instead of creating another one. A failed post update does not roll back expedition progress.
- All expedition reads, writes, invitations, disputes, stage revisions and worker synchronization are scoped by `guild_id`. State transitions that affect membership or progress run in database transactions with row locks. `EXPEDITION_ANSWER_SECRET` must be a stable secret of at least 32 bytes; creation and answer checking stay unavailable until it is configured.

Current supported stage formats are text and keyed choice. Branches only move forward to prevent loops. External media-provider puzzles, file attachments, participant withdrawal, expedition archiving and cross-guild sharing are not part of this implementation.

---

## 5. `/casebook` — Fictional Mystery Investigation System

**Purpose:** a structured mystery-solving experience where members investigate fictional cases through evidence, suspects, timelines and competing theories. Unlike `/identify`, it does not identify an existing anime, book or game. It manages a mystery designed to be solved.

### Case structure

A case may contain:

- Case introduction and premise.
- Fictional setting and known events.
- Evidence items and their discovery conditions.
- Fictional persons of interest/suspects.
- Relationships between evidence items.
- A chronological event board.
- Red herrings clearly separated from confirmed evidence.
- One or more valid solution paths.
- Optional hints and staged reveals.
- An answer key and final explanation.

The creator should be able to build a case privately, preview it, test every condition and publish it when ready.

### Investigation workflow

- Members join individually or form a team.
- The case opens with an initial briefing.
- Evidence is revealed at the start or unlocked through valid interactions.
- Members can open evidence, compare details, submit a theory and cite which evidence supports it.
- Teams can maintain a shared theory board.
- Hints can be requested under the case's configured rules.
- A final solution is submitted when the case permits it.
- Once the case closes, the bot publishes a spoiler-controlled explanation and outcome summary.

### Authoring and moderation

Provide a case builder with sections for premise, evidence, entities, clue relationships, reveal conditions and solution. Validate that every clue reference exists and that every required path can be reached before publication. Let moderators pause a case, hide unsafe content or roll back an edit.

### Clear boundary

This is strictly for fictional mysteries and invented characters. It must not be used to investigate real people, real crimes, private individuals, personal data or real-world whereabouts. Do not allow members to upload private information about someone as "evidence".

### Completion criteria

- Authors can preview a complete case before it becomes public.
- Evidence unlocks are deterministic and persisted.
- Teams cannot see another team's private theory state unless the case explicitly allows it.
- Spoiler controls are enforced on every view, not just the first embed.
- The answer key cannot be retrieved by ordinary participants before the reveal.
- Unsafe or real-person investigation content can be reported and removed.

### Current v3 implementation (2026-12-12)

- /casebook is registered in the shared command registry and uses the existing per-guild feature toggle and command-access policy. The existing dashboard Commands page discovers registered features dynamically, so /casebook is available there for the same enable/disable and role/channel controls without a separate frontend implementation.
- Authors create private drafts and must explicitly confirm that the case uses invented characters and events only. The solution key is encrypted with AES-256-GCM using the stable 32+ byte CASEBOOK_SOLUTION_SECRET. Drafts support a private structural preview that validates evidence prerequisites, graph cycles/reachability, entity relationships, timeline references and alternate-solution references before publication.
- A case supports up to 25 evidence items with manual, all-prerequisite and any-prerequisite unlock conditions. Authors can release eligible clues; members can discover conditional branches only when their required evidence is unlocked. Future clues, red-herring classifications and the encrypted answer key remain hidden from ordinary participants until the case state permits their reveal.
- Authors can create fictional suspects, locations, objects and organizations, connect them with evidence-backed relationships, and build a chronology of events that appears only after its cited evidence is discovered. Up to five staged hints and five encrypted alternate solution paths can be authored for each case. Members can request hints one at a time; each request releases the next staged hint for the case.
- Members can form or join up to 12 investigation teams (12 members per team). Each person can belong to one team per case. Theory submissions cite only unlocked evidence and are stored on a private member board or a shared team board; other teams cannot read that board before the case closes. The author can review all boards, and case closure reveals theories and red-herring classifications.
- Evidence edits preserve immutable revision snapshots. Authors can inspect the revision history and roll back to an earlier version while retaining the intervening edit history. This remains available for draft, published and paused cases.
- Members can report the case itself or individual evidence, theories, entities, relationships and timeline events. Manage Messages/Manage Server moderators can dismiss a report or hide the reported content with a required note. Hiding a case removes it from the server browser and normal member views; its author and moderators retain a review view. Hidden cases cannot publish or expose their solutions through stale controls.
- Closing a case does not automatically disclose its answer. The author explicitly publishes the primary and alternate solutions after closure; members then receive a spoiler-hidden solution control. The solution stays encrypted at rest and is not returned before that release.
- All case, team, evidence, theory, timeline, revision, report and solution operations are guild-scoped. The feature remains a fictional mystery builder and investigation game, never a tool for identifying or investigating real people, real crimes, private individuals or real-world whereabouts.

Current implementation limits: evidence, entities and timeline entries are bounded to 25 each; each case allows up to 12 teams with 12 members per team, five hints and five alternate solutions. Contributions are text-only; binary attachments, external evidence collection and cross-guild investigations are not supported.
---

## 6. `/relay` — Turn-Based Collaborative Creation Chains

**Purpose:** let multiple members create one evolving work by contributing in sequence. The next contribution depends on the shared state left by previous contributors.

This is not live document editing. It is a structured turn-based chain with a clear contribution order, branching, attribution and revision history.

### Supported creation types

- Collaborative stories and fictional universes.
- Sequential worldbuilding.
- Community-written scenes or chapters.
- Shared character/location concepts.
- Multi-part thematic collections.
- Collaborative text-based creative experiments.

Do not make every media category mandatory. The initial implementation should focus on text and permitted links; image or file contribution can be added only through existing attachment support.

### Chain lifecycle

- A creator defines the chain title, premise, contribution format, turn limit, visibility and participation rules.
- Members join or are invited.
- The chain opens a contribution slot for the next eligible member.
- The member submits a contribution through a modal.
- The contribution is reviewed according to the chain's rules: automatic acceptance, owner approval or community review.
- Accepted contributions become part of the current canonical version.
- The next turn opens.
- When a chain reaches its configured end, the bot compiles the result and offers publication into Archive.

### Branching and revision

A chain may optionally allow a member to create an alternate branch from a selected accepted contribution. Branches must retain the parent version and contribution order so readers can understand where they diverged.

Edits should create revisions rather than silently overwrite accepted work. The creator or authorized moderators may reject or request a revision with a reason. Preserve author attribution unless the contributor explicitly chooses an available privacy option.

### Anti-abuse and permissions

- Limit contribution length and frequency.
- Prevent a user from taking another member's turn.
- Avoid allowing the chain owner to rewrite another member's contribution without a visible revision event.
- Give moderators the ability to hide or remove disallowed content.
- Keep chain and branch state guild-scoped.

### Completion criteria

- Turn ownership is enforced server-side.
- Accepted contributions are immutable snapshots with revision history.
- Branches preserve their parent relationship.
- Concurrent submissions cannot both claim the same turn.
- The final compilation can be opened as an Archive submission without duplicating the underlying content record.

### Current v3 implementation (2026-12-10)

- `/relay` creates guild-scoped text chains with owner, automatic or community review, a configurable turn limit, open or invitation-only participation, and owner pause/resume/cancel controls. Every chain starts with a `Main` branch; existing linear chains are migrated into that branch without losing their contributions or turn order.
- Turn ownership is enforced inside a transaction that locks the chain and active branch. Each branch has its own sequential turns and accepted-contribution history. Members can create up to 24 alternate branches; the fork-point picker presents the 25 most recent visible accepted contributions to fit Discord's select-menu limit. The fork point and its attribution remain visible in branch views and exports.
- The owner can invite existing guild members by Discord DM. Invitations expire after seven days, are bound to their target user and guild, and only add membership when the invitee accepts. Open joining is separately controlled by the owner.
- Review can be automatic, owner-approved or community-reviewed. Community votes are restricted to chain members other than the author; a quorum of up to three eligible reviewers decides acceptance or requests a revision. Revision requests keep that branch turn open for the original contributor, and resubmission preserves the previous version and review note.
- Manage Messages/Manage Server moderators can hide accepted, pending or revision-requested contributions with a required reason. The actor and timestamp are recorded; hidden text and its revisions are excluded from branch views, voting and compilation. Hiding a pending turn also closes that turn so moderation cannot deadlock the branch.
- Completed chains remain available in the server browser so members can reopen branches after the original interaction expires. Completed branches can be exported as a private Markdown attachment containing the accepted fork context and branch turns in order. Owners can also submit a completed branch to an enabled Archive Scenes, Theories or Recommendations category. This creates one compiled Archive submission in the normal pending moderation queue; it does not bypass Archive review or create individual Archive records for each turn. Compilations above the Archive's 3,000-character description limit remain available through Markdown export.
- Focused database tests cover branch isolation and turn order, invitation ownership and guild scope, community review and revision, Archive publication reservation/idempotency, and the existing rotation, moderation and revision paths.

Remaining limits: contributions are text-only; image/file contributions are not implemented. Archive publication is limited to enabled Scenes, Theories and Recommendations categories and must fit the existing 3,000-character submission limit; longer work can still be exported as Markdown.

---

## 7. `/capsule` — Time Capsules and Scheduled Reveals

**Purpose:** preserve messages and permitted attachments from a person or group, then reveal them at a date chosen by the capsule creator. A capsule can be personal, collaborative or guild-wide.

The value is the shared reveal: members contribute now, the capsule stays sealed, and its contents become visible when the configured release condition is met.

<sub>System integration: [Time Capsule architecture map](docs/architecture/time-capsule-system.svg)</sub>

### Capsule types

- **Personal:** visible to its owner before sealing; revealed to the configured audience later.
- **Collaborative:** a group contributes to one capsule.
- **Guild capsule:** members with permission can contribute before the deadline.
- **Milestone capsule:** tied to a future date or a documented community milestone.

### Creation flow

- Choose a title, description and capsule type.
- Choose the release date/time and time zone.
- Choose who may contribute and who may view the reveal.
- Set whether contributions can be edited or withdrawn before sealing.
- Add text, supported Discord attachments or permitted external links.
- Review the reveal destination and audience.
- Seal the capsule.

After sealing, normal members must not be able to retrieve hidden contents through buttons, cached embeds, logs or another command path. The reveal should be performed by a persistent scheduled worker, not by an in-memory timer.

### Reveal behavior

- Display the title and contributor list before showing contents.
- Reveal the contents only after the configured release time has passed.
- Publish to the selected channel only if the bot still has the required permissions and the destination is still in the owning guild.
- If the channel is gone or unavailable, move the capsule to owner-only failed status and notify the capsule owner; do not retry an ambiguous delivery automatically.
- Prevent duplicate reveal posts after retries or restarts.
- Let the owner cancel an unrevealed capsule when policy allows; record the cancellation.

### Storage, privacy and retention

- Keep metadata, ownership, guild scope and reveal state in libSQL.
- Keep binary attachments in the existing RocksDB object store with size and digest checks.
- Do not expose attachment URLs or object identifiers before release.
- Support operator-mediated privacy requests and the v3 guild delete/retain policy. Contributors can withdraw while a capsule is collecting; post-reveal erasure follows the documented privacy-request procedure and includes checking Discord-delivered copies. A sealed capsule must not become an exception to delete/retain rules.
- Avoid a promise of cryptographic secrecy unless the actual implementation has a reviewed encryption and key-management design. "Sealed" means application access is blocked until reveal, not that the data is mathematically inaccessible to database operators.

### Completion criteria

- Normal reveals are sent once; ambiguous send/acknowledgement outcomes are moved to manual reconciliation rather than blindly resent. Exactly-once delivery cannot be guaranteed across the Discord API/database boundary.
- Before release, the owner can inspect all contributions while collecting and each contributor can inspect only their own entry; sealed content stays hidden until the selected audience receives the reveal.
- Time zones and daylight-saving transitions are handled correctly.
- A deleted destination channel does not lose the capsule.
- Delete/retain semantics cover both metadata and attached objects.
- User-facing confirmation clearly explains who can see the capsule and when.

### Current v3 implementation (2026-12-10)

- `/capsule` creates guild-scoped capsules with a title, optional reveal message, local release time and IANA time zone, plus an audience of owner, contributors or the guild. The UTC instant and normalized time-zone identifier are stored together; nonexistent and ambiguous daylight-saving wall times are rejected. The detail view shows the contributor roster before reveal only to the guild audience, the owner, or a member who contributes to a contributors-only capsule.
- A capsule accepts up to 50 contributors. Each person has one editable contribution containing optional text (up to 2,500 characters), one supported image/audio/video attachment (up to 8 MB), and/or one HTTPS source link (up to 500 characters). A capsule can contain up to 9 uploaded files (18 MB combined); the tenth Discord file slot is reserved for a generated, complete `.txt` transcript. Attachments must originate from Discord's CDN and match a supported filename extension and MIME type; images are re-encoded to strip embedded metadata.
- Contributors can update their own text and HTTPS link, replace or explicitly remove their own attachment, or withdraw their contribution while the capsule is collecting. A contributor can see only their own entry and identity before reveal; the owner can inspect all contributions while collecting. After reveal, contributors in a contributors-only capsule can see the complete collection. Non-participants do not receive contributor IDs, entry IDs, timestamps, text, links, attachment metadata, owner IDs or destination channel IDs from the service, and direct detail lookups are rejected for revealed contributor-only capsules. Failed and cancelled capsule details are owner-only. Contribution detail pages are paginated to stay within Discord's embed limits. Owner-only capsules remain absent from other members' browse/read results.
- Binary files are stored under the guild-scoped `time-capsules/{guild_id}` namespace in the existing authenticated-encryption RocksDB object store. The existing `media_assets` registry records guild, uploader, MIME type, size and SHA-256 digest; reads verify the asset registry, namespace, size and digest. Object keys and raw bytes are never exposed by the capsule detail query. The existing media cleanup queue protects referenced assets and retries failed deletion.
- Withdrawing a contribution removes its record and queues its file for cleanup. Cancelling an unrevealed capsule clears its reveal text, contribution text and source links, unlinks all files, and queues those files for deletion. Guild deletion includes the capsule records and linked media assets through the existing guild-retention cleanup path. Revealed capsule records have no automatic time-based expiry; their retention follows the guild policy and operator schedule.
- The contribution modal uses Discord's File Upload component. File downloads are restricted to HTTPS Discord CDN URLs, streamed with a hard 8 MB bound and a timeout; arbitrary external URLs are stored only as validated HTTPS links and are not fetched by the bot. Per-capsule uploads are capped at 9 files and 18 MB combined so the generated transcript and all user files fit one Discord message.
- Owners can move an undelivered guild-audience capsule between text or announcement channels while it is collecting or sealed. If a scheduled post fails, the owner can move it to a new channel only after confirming that no reveal was posted. The interaction and worker re-check guild membership, retention setup, destination type, and View Channel, Send Messages, Attach Files, Embed Links and Read Message History permissions; history access is needed to verify a bot-authored reveal during recovery.
- A persistent worker claims due sealed capsules from libSQL, publishes a summary embed, a complete transcript attachment and all uploaded files to the configured guild channel or DM audience. The transcript preserves every contribution, source link and attachment detail; the individual uploaded files remain separate. The summary embed contains a capsule-specific footer marker for reconciliation. Successful guild delivery records the message ID. Owners can mark a guild reveal as delivered only after the bot verifies that the supplied message is the matching bot-authored reveal in the configured channel. Revealed capsules remain in `/capsule` browsing only for the configured audience, so members can reopen their eligible detail view after the original interaction expires.
- Delivery is not exactly-once across the Discord send/database-acknowledgement boundary. Claims older than five minutes become failed with an explicit unknown-delivery warning; the worker does not blindly resend them. Owners can reconcile a guild post only after providing a bot-authored message ID whose capsule footer marker matches. DM reconciliation relies on the owner's manual confirmation because the bot cannot inspect recipients' inboxes. Contributor DMs are sent sequentially; if a send fails partway through, some recipients may already have the reveal. A retry therefore requires an explicit warning confirmation that it may duplicate DMs.
- Focused tests cover audience-scoped owner, channel and contributor identities/metadata, pre/post-reveal visibility, audience-filtered revealed-capsule browsing and direct-detail access, owner-only failed/cancelled detail access, attachment storage and integrity, Discord CDN and size limits, the 9-file/18 MB envelope, guild isolation, linked-file protection, immediate cleanup after removal, cancellation cleanup, local-time/DST handling, stale-claim owner notification data, failed-destination recovery, message-bound reconciliation and partial-DM retry safeguards.

### Remaining operational limitations

- The bot and authorised operators can process capsule text and metadata; this is not end-to-end encryption. The RocksDB media store uses authenticated encryption, but that does not make the feature E2EE.
- Discord does not provide an idempotency key spanning a message send and the subsequent database commit. Ambiguous delivery outcomes therefore require manual reconciliation and cannot be promised as exactly-once.
- Only the supported image, audio and video file extensions are accepted. There is no automatic expiry for revealed capsules; operators must apply the documented guild and backup retention schedule.
---

## 8. `/council` — Structured Community Decisions

**Purpose:** a complete proposal and decision process for server communities. It is not a basic poll and should not become a duplicate of Community's existing quick voting/session features.

### Decision lifecycle

1. A member submits a proposal with a title, description, intended outcome and optional evidence/attachments.
2. The proposal enters a configurable review state.
3. Eligible members can discuss it during a deliberation period.
4. Members may submit amendments; the proposal owner or moderators can accept, reject or combine them with a recorded reason.
5. The final proposal is frozen for voting.
6. A ballot opens with configured eligibility, options, start/end time and quorum rules.
7. Voting closes automatically or through an authorized moderator action.
8. The result is calculated and published with a clear explanation of quorum and outcome.
9. The final decision and amendment history remain available for reference.

### Ballot options

Support a small, well-defined set of voting methods only after tests demonstrate correct behavior:

- Single choice.
- Multiple choice with a maximum selection count.
- Ranked choice using instant-runoff tabulation: each ballot's highest-ranked remaining option receives its vote, a unique lowest option is eliminated per round, and the final output explains transfers, exhausted ballots and tie handling.

Do not promise anonymity without a precise data model. A private/secret ballot can hide voter identities from public result displays while retaining a restricted voter receipt for duplicate-vote prevention and eligibility checks. Explain that distinction in the UI and privacy documentation.

### Governance controls

- Configure who can propose, deliberate, amend and vote.
- Allow server administrators to set eligibility based on current membership or an approved role.
- Recheck eligibility at ballot submission.
- Prevent duplicate ballots and submissions after the closing time.
- Freeze the proposal text and ballot configuration after voting starts.
- Permit cancellation or reopening only to authorized moderators, with a visible audit reason.
- Keep one guild's proposals and ballots entirely isolated from another guild.

### Discord output

The public message should summarize the proposal, status, deadlines and current discussion link. Voting controls can be private/ephemeral while the published outcome remains public. Keep intermediate results hidden when the configured ballot requires it.

### Completion criteria

- Proposal, amendment, ballot and outcome transitions are auditable.
- The final ballot cannot be edited after voting begins.
- Duplicate or late votes are rejected server-side.
- Quorum and ties are calculated deterministically.
- Public output never reveals identities for a secret ballot.
- The system is a decision tool, not a financial, wagering or prediction service.

### Current v3 implementation (2026-12-11)

- `/council` creates guild-scoped proposals with two to ten distinct ballot options, single-choice, multiple-choice or ranked-choice voting, configurable quorum, optional evidence and an owner-controlled review → deliberation → frozen → voting lifecycle.
- Council guild settings support separate proposer, deliberator, amender and default voter roles. Role IDs are validated against the current Discord server; role membership is supplied by the interaction and checked again by the service at the point of submission. Proposal-specific voter eligibility can be configured during review and is fixed after that phase.
- Evidence accepts HTTPS links and up to five PNG, JPEG, WebP, PDF or plain-text attachments (10 MB per file, 25 MB per submission). Uploaded evidence is deliberately published to the current server text/announcement channel and stored as Discord attachment URLs; it is not presented as private material.
- Every proposal publishes a persistent public status message in its originating server channel. The post summarizes the proposal, phase, eligibility, ballot method, options, deadline and discussion link; a private button opens the full proposal controls. It is updated when the proposal advances, eligibility changes, an amendment changes the final text, voting starts or closes, a moderator cancels/reopens the proposal, and the deadline worker publishes an automatic result. Missing posts can be recreated by the owner or a server moderator. Public posts never include voter IDs or intermediate option tallies; finalized posts contain aggregate results only.
- Beginning deliberation can create a public Discord thread linked from the proposal. Formal discussion notes are stored in the guild-scoped database and mirrored into the thread when available. The thread itself follows its parent channel's Discord permissions; the configured deliberator role gates bot-recorded discussion notes, not direct messages written natively in Discord.
- Members can submit amendments during deliberation. The proposal owner or a server moderator can accept or reject an amendment with a required reason, or merge two to ten pending amendments into a complete revised proposal text with a required reason. The proposal description, amendment status, merge record and audit history are updated together.
- Ranked-choice ballots preserve ordered preferences and use instant-runoff tabulation. Each round assigns a ballot to its highest-ranked remaining option, eliminates a unique lowest option and publishes counts, active ballots and exhausted ballots. Tied lowest options stop without arbitrary elimination; a winner requires a strict majority of active ballots. Quorum is measured against all submitted ballots. Incomplete rankings may exhaust when all ranked options are eliminated.
- Public ballots store the voter ID alongside the clear ballot to enforce one vote per server account. Optional secret ballots store a separate voter/receipt ledger and AES-256-GCM-encrypted ballot choices. The encrypted rows contain no voter ID, use unique nonces and bind ciphertext to the guild and proposal. This hides the direct identity-to-choice relation in the database, but the bot operator holding `COUNCIL_BALLOT_ENCRYPTION_KEY` can decrypt the choices; it is not end-to-end encryption or a guarantee of anonymity.
- Voting submissions are serialized against closure, validated for role eligibility, allowed options, maximum choice count, duplicate ballots and deadline. Receipt verification checks the member's one-time receipt without exposing their choices. Early manual closure requires a reason; the deadline worker checks expired ballots every minute and finalizes them through the same locked tally path.
- Server moderators can cancel active proposals or reopen cancelled/finalized ones only with a reason. Reopening preserves the previous outcome and audit reason, removes the old ballots, and invalidates their receipts before returning the proposal to review.
- Proposal creation, phase changes, evidence additions, discussion notes, eligibility changes, amendment decisions/merges, announcement publication, voting closure, cancellation and reopening write guild-scoped audit events. Proposal, role, evidence, discussion, amendment, announcement, ballot and audit reads are filtered by guild and proposal. Council is included in the shared per-guild feature-toggle registry and database constraint alongside the other expansion commands.
- Focused tests cover the complete phase lifecycle, role enforcement, evidence validation, discussion/thread metadata, amendments and merges, public and secret ballots, AES-GCM persistence, receipts, early/automatic closure, reopening, cancellation, ranked transfers/exhaustion/ties and cross-guild isolation.

### Secret-ballot deployment requirements

- Configure `COUNCIL_BALLOT_ENCRYPTION_KEY` as a stable secret of at least 32 UTF-8 bytes before enabling secret ballots. The example environment file documents it; startup validation rejects shorter configured values.
- Keep this key in the deployment secret manager and include it in the encrypted backup/recovery plan. Losing the key makes previously stored secret ballots undecryptable; rotating it without re-encrypting existing ballots has the same effect. The key must never be logged, exposed to Discord or committed to source control.
- The voter ledger and encrypted ballot records are separate but remain in the same local database and under the same operator's control. Database administrators with the key can associate voters with the choices by correlating submission timing/side information; do not describe the mode as anonymous or suitable for legally secret elections.
- Secret ballots are not E2EE. The bot must decrypt them to calculate and publish results. Public result displays never publish voter IDs, but operators with database access and the encryption key can access ballot contents.

### Operational boundaries

- Evidence attachments and the native deliberation thread are public in the configured Discord channel and inherit that channel's visibility and permissions.
- Guild role gates apply to Council actions implemented by the bot. Direct thread messages use the permissions Discord grants to the parent channel; configure parent-channel access accordingly.
- The service records Council data in the local libSQL database. The operator must define retention, backups, access control and deletion procedures for proposal, audit, member and encrypted ballot records before production use.
- Council is a community governance workflow, not an election authority, legal voting system, wagering feature or prediction market.

---

## 9. `/workshop` — Collaborative Project Studio

**Purpose:** provide a structured workspace for a group to produce a substantial project through sections, tasks, reviews and versioned submissions. It is designed for parallel work, unlike Relay's sequential contribution chain.

This is not a live Google Docs replacement. Discord modals and messages are suitable for submissions, reviews and project status; they are not a real-time collaborative editor.

### Project structure

- Project overview, owner, collaborators and visibility.
- Sections or work packages.
- Tasks and assigned contributors.
- Submission/revision history.
- Reviewers and approval requirements.
- Dependencies between sections.
- Milestones and project status.
- Final compilation or publication output.

Possible uses include a community guide, a media reference document, a collaborative research summary, an event programme or a multi-author creative publication.

### Contributor workflow

- A project owner creates a draft and adds sections.
- Contributors join or are invited.
- The owner assigns tasks or opens them for volunteers.
- A contributor submits a section revision.
- A reviewer approves it, requests changes or rejects it with a reason.
- The contributor submits another revision if needed.
- Approved sections appear in the project preview.
- When required sections are approved, the project owner publishes or exports the final compilation.

### Collaboration and review controls

- Role-based permissions for owner, editor, contributor and reviewer.
- Section-level assignment and ownership.
- Version history and comparison between revisions.
- Review comments and request-changes status.
- Dependency-aware progress summary.
- Project pause, archive and cancellation.
- Moderator controls for removing harmful content or resolving disputes.

### Export and Archive connection

The initial export should be a bounded text/Markdown compilation or a set of links, using existing document/output conventions. Do not create a new file-rendering service. When the project is complete, let the owner submit it to Archive through the existing Archive flow.

### Completion criteria

- Multiple contributors can work on different sections without overwriting each other.
- Only authorized roles can approve or publish.
- Revisions preserve their previous version and author.
- Project progress survives restarts.
- A final output is generated from approved sections only.
- The feature does not imply real-time editing or store unbounded files.

### Current v3 implementation (2026-12-09)

- `/workshop` creates guild-scoped projects and supports active invitations for editor, contributor and reviewer roles. An invitee must accept before receiving that role. Owners and invited editors can manage project structure; contributors submit section revisions; reviewers can review assigned sections, while owners and editors retain oversight.
- Sections support an assigned contributor, an optional assigned reviewer and up to ten prerequisite sections. Dependency updates reject references outside the project and cycles. A contributor cannot submit a section revision until every prerequisite is approved.
- Projects support milestones with optional ISO dates. Owners/editors can complete or reopen milestones. A project cannot be completed until it has at least one section, every section is approved, and all milestones are complete.
- Revisions remain immutable history entries. The section view shows revision history and a comparison of the latest two visible versions. Reviewers can approve, request changes, or reject with a required reason; a section cannot have multiple pending revisions.
- Members can report a revision. Manage Messages/Manage Server moderators can dismiss the report or hide its revision in this guild. The report record retains reporter, reviewer, decision, note and timestamps; hidden revision text is omitted from normal section views and approved compilations.
- Owners can export a bounded Markdown compilation after completion. It contains only the latest approved, visible revision for each approved section. Owners can also submit a bounded compilation (the Archive description limit) through the existing server Archive submission path; this creates a normal pending Archive entry and does not bypass Archive moderation. Export reservation prevents duplicate submissions.
- Project status, collaborators, milestones, section assignments/dependencies, revision history and report decisions persist in guild-scoped libSQL tables.

The command remains a Discord project workspace, not a real-time collaborative editor. It does not implement cross-guild projects, live document editing, binary project attachments or automatic external document publishing.
---

## 10. `/exchange` — Community Discovery Exchange

**Purpose:** let members request a specific kind of media recommendation and receive explanations from other members. Discover remains provider-driven; Exchange is human-powered and centered on matching a request to a useful answer.

This is not a marketplace, purchase flow or media library. No trading, payment or personal progress tracking is involved.

### Request creation

A member creates a request containing:

- Media category or categories.
- What they are looking for, in natural language.
- Preferred or excluded genres, themes, format, language or era when known.
- Optional length/complexity constraints.
- Examples of works they liked or want to avoid.
- Whether the request is visible to the whole guild or a restricted audience.
- Optional closing date.

Avoid a long mandatory questionnaire. The natural-language description should be enough to create a request; optional structured fields improve matching but must not block submission.

### Recommendation submission

Members can submit a candidate through provider-backed search or a manual title with a source link. Each submission should include a short explanation of why it fits the request, which preferences it satisfies, and any caveat. The requester can:

- Save a candidate to the request shortlist.
- Ask the contributor for clarification.
- Mark a candidate as a good match.
- Mark the request solved.
- Keep it open for more ideas.
- Close it without a match.

The system should never claim that a recommendation is objectively correct. It should surface the explanation and allow the request owner to decide.

### Matching and discovery

- Search open requests by media category and available filters.
- Surface requests that have not received a useful answer.
- Detect likely duplicate requests and suggest existing ones.
- Let contributors see what kinds of requests they can help with.
- Keep the best explanations with the candidate rather than ranking only by reaction count.
- Allow moderators to remove spam, advertising or abusive submissions.

### Integration

Reuse Discover's provider search and stable media IDs. Do not create a second catalogue or recommendation engine. Exchange stores the request, candidate reference, contributor's explanation and request-owner feedback. If a candidate is not resolved to a provider ID, label it as a manual/unverified suggestion.

### Completion criteria

- Requests and submissions are guild-scoped by default.
- Candidates retain stable provider IDs and source URLs when available.
- Manual suggestions are distinguishable from verified catalogue records.
- Request owners control whether their requests are public within the guild.
- Duplicate detection assists rather than silently merges user requests.
- No purchase, payment, wagering or personal media-progress functionality is added.

### Current v3 implementation (2026-12-09)

- `/exchange` creates guild-scoped requests with a natural-language description, up to five normalized media categories, optional preferences/exclusions, length and complexity constraints, and liked/avoided examples. Requests start guild-visible; the owner can switch an open request to restricted visibility and assign up to 20 server roles. A restricted request is owner-only until roles are selected, then only the owner and current members of the selected roles can view it or contribute. Role checks run in the database for reads, recommendations, clarifications and reports; hiding a component is not the access control.
- The request browser filters by the category taxonomy and presents 15 requests per page with stable ordering and previous/next controls. A separate needs-help view prioritizes requests without an owner-confirmed good match. Similar requests are suggested after creation using a bounded title match; suggestions never merge or modify user requests.
- Contributors can search the shared Discover provider clients or submit a manual title. Provider-backed results retain provider IDs and canonical HTTPS URLs and require a fit explanation before saving. Manual submissions require an HTTPS source URL and remain labelled as unverified; provider IDs are attached only to results returned by the shared provider search. Recommendations retain the explanation, matched-preference notes and caveats.
- Request owners can shortlist recommendations, rate each as a good match or not a match, ask for clarification, solve a request, close it without a match, or reopen a solved/closed request. Candidate display prioritizes shortlists and then the owner's explicit feedback; explanatory text remains attached to each candidate rather than being reduced to a score.
- Owners can switch visibility, assign or replace the restricted role audience, set/change/remove an ISO 8601 deadline with an explicit UTC offset, and renew an expired open request. Reopening a closed or solved request clears an already expired deadline. Expired requests disappear from discovery and cannot accept recommendations or clarifications until the owner renews the deadline or reopens them.
- The helper enforces guild scope, role audience, request status and deadline checks in the persistence layer. Recommendation submissions are capped at 50 per request and clarification posts at 10 per author/request. Candidate reports are deduplicated per reporter/request/candidate; Manage Messages/Manage Server moderators have a guild-scoped review queue to remove a recommendation or dismiss a report. Moderator, decision, note and timestamp are persisted.
- Cross-server sharing remains a separate consent-gated, read-only discovery layer:
  - The source and destination guilds must each enable cross-server discovery through Manage Server. Both settings are off by default.
  - The owner must separately share an eligible guild-visible request. Restricted, closed and expired requests are never listed across guilds.
  - External views expose only the title, description, media category, preferences, exclusions and deadline. They omit owner/source-guild IDs, role audiences, optional matching constraints/examples, recommendations, fit notes and clarification messages.
  - Members can report a shared request. Destination moderators can dismiss the report or hide that request only in their own guild. The owner can withdraw sharing, and disabling source-guild discovery withdraws all that guild's request shares. Share/withdrawal and moderator actions are recorded in guild-scoped audit events.
- The Discord command is registered in the v3 command registry. Request, audience, recommendation, feedback, clarification, report and sharing records persist in libSQL. Focused tests cover guild isolation, restricted audience enforcement, matching metadata, lifecycle transitions, deadline renewal, pagination, reporting/moderation and cross-guild consent boundaries.

Exchange remains a community discovery system, not a marketplace, purchase flow, personal media library or progress tracker.
---

# Shared implementation order and dependencies

The ten systems should not be implemented as one large batch. Finish and verify one complete system at a time. These dependencies are suggested implementation order, not a requirement to build a universal framework.

| Order | Command | Why this order |
|---:|:--|:--|
| 1 | `/timeline` | Reuses existing media provider integrations and establishes cross-provider event provenance. |
| 2 | `/industry` | Reuses IGDB, TMDB, AniList and MusicBrainz; benefits from the identity/provenance decisions made for Timeline. |
| 3 | `/identify` | A focused community workflow with clear case and candidate states. |
| 4 | `/exchange` | Reuses Discover's provider search while adding request and response ownership. |
| 5 | `/relay` | Introduces persistent turn-based collaborative content and revision control. |
| 6 | `/workshop` | Builds on proven revision and approval patterns but supports parallel sections. |
| 7 | `/capsule` | Needs robust scheduled jobs, attachment handling and retention verification. |
| 8 | `/council` | Needs tested proposal/ballot transitions and careful permissions. |
| 9 | `/expedition` | Needs persistent campaign progress, stage transitions and reliable announcements. |
| 10 | `/casebook` | Benefits from the expedition state model but needs a separate fictional evidence/reveal model. |

### Before implementing a new command

1. Inspect the current command registry and neighboring command implementation.
2. Check whether a suitable helper, permission function, provider or database query already exists.
3. Write down the system's record ownership: global provider facts, guild-owned state, member-owned submissions or restricted moderator data.
4. Define the state transitions and who is allowed to perform each transition.
5. Implement the smallest complete workflow before adding optional panels.
6. Add focused tests for two different guilds, invalid transitions, unauthorized component actions, restart recovery and cleanup.
7. Update the command registry, deploy command inventory, feature-access configuration, dashboard metadata, help/category information and documentation.
8. Run the relevant TypeScript typecheck, unit/integration tests and build. Run dashboard checks only if dashboard files or contracts changed.
9. Inspect the final diff and confirm no unrelated files or generated data changed.

---

# Music Command System expansion

## Current implementation (verified in v3 source)

The existing `/music` command combines discovery and guild release tracking. It currently has:

- Artist resolution across configured Spotify, YouTube and SoundCloud identities for release tracking.
- MusicBrainz artist search and artist identity information.
- MusicBrainz release-group/discography browsing.
- Last.fm global artist and track charts.
- setlist.fm artist setlists when its optional API key is configured.
- Guild-owned release trackers, with a current limit of 25 trackers per guild.
- A selected text channel for each tracker.
- Initial seeding of known releases so adding a tracker does not announce an entire back-catalogue.
- Duplicate release detection and a bounded seen-release history.
- Pause, resume, test/preview and remove actions.
- A background polling cycle that checks guild retention and feature-enabled state before sending notifications.
- Provider error isolation so one failed source does not automatically prevent other configured sources from responding.
- Album search from the Music home panel, using the same two-field Album Cover / Album Name modal and verified album-specific platform links as Archive.
- A separate Ratings & Critics panel with source-specific RYM community ratings, AllMusic editorial ratings/reviews, AnyDecentMusic data where publicly retrievable, and Metacritic metascores plus individual publication scores and brief review excerpts.
- Last.fm similar-track discovery through `track.getSimilar`; related albums are ranked by overlapping `album.getInfo` tags and `tag.getTopAlbums` results, and are explicitly labelled tag-based rather than a provider album-similarity score.
- Album cover uploads are sanitized and attached to the ephemeral result; temporary lookup sessions are scoped to the requesting user and guild and expire after 15 minutes.

The current Music implementation uses the shared libSQL database and existing provider helpers. The MusicBrainz discovery helper has a short in-process cache, a request timeout and a serialized request queue; its current queue is set slightly above one request per second.

**Permission note:** read-only Explore, Discography, Charts and Live panels are available to guild members without Manage Server. Tracker management actions (add/list, pause/resume, test, remove and destination selection) recheck Manage Server in their interaction handlers. Keep this separation: do not weaken the mutation checks, and keep the server feature-toggle gate intact.

## Intended command experience

Keep a single top-level `/music` command. Its home panel should group the following systems without turning them into separate slash commands:

### 1. Explore

- Search an artist or band by name.
- Use MusicBrainz identity and disambiguation data to distinguish artists with similar names.
- Show known country, begin area, begin date and provider identity when available.
- Display matched Spotify, YouTube and SoundCloud links only when verified.
- Open the artist's discography, selected releases, setlists and provider profile.
- Preserve MusicBrainz IDs and provider URLs to avoid resolving the same artist again on every panel action.

### 2. Discography

- Browse release groups instead of presenting every edition as a separate album.
- Separate albums, EPs, singles, compilations, live releases, soundtracks and other provider-defined types.
- Show first release date and release type only when the provider supplies them.
- Paginate results and keep the provider link available.
- Allow a member to open a release group and inspect its known releases/editions.
- Do not infer missing tracks, track order or release dates from other editions.

### 3. Charts

- Display global top artists and tracks from Last.fm.
- Label each result with its provider and chart scope/time window.
- Show chart position and provider-supplied listener/playcount fields only when available.
- Make it clear that a global chart is not a guild listening ranking.
- Do not collect Discord members' listening history or infer their listening habits.

### 4. Live

- Search setlists by artist using a resolved MusicBrainz ID when available.
- Show concert date, venue, city/country, tour and song order when supplied.
- Link to the original setlist.fm record.
- Clearly disable or explain this panel if the API key is missing or the provider is unavailable.
- Do not imply that every concert or setlist is represented.

### 5. Release Radar

This is a planned discovery panel, not a new polling system.

- Browse recent releases by an artist or across supported provider catalogues.
- Filter by album, EP, single and other provider-supported release types.
- Show upcoming releases only when a provider returns a reliable future release date or official announcement.
- Separate confirmed release dates from tentative or incomplete metadata.
- Reuse the same artist resolution and release-group deduplication used by Discography.
- Do not invent future releases or claim a release is upcoming based only on an expected schedule.

### 6. Trackers

Preserve the current per-guild tracking model:

- Add a tracker by artist name or supported provider profile.
- Select a valid destination text channel within the current guild.
- Review the resolved provider identities before saving.
- Seed existing release IDs without sending old announcements.
- List, inspect, test, pause, resume and remove trackers.
- Show last successful check, last notification, provider availability and next scheduled check where those values can be reliably calculated.
- Keep the current 25-tracker per-guild limit until a measured need justifies changing it.
- Support release-type filters and notification modes after the baseline tracker behavior is fully tested.
- Allow an optional role mention only after validating that the role belongs to the current guild and that the acting user can configure it.
- Limit mentions through explicit allowed-mentions settings. Never allow provider-sourced text to create arbitrary mentions.

### 7. Community

- Let a member create a release discussion using the existing Community session/thread flow.
- Allow a release spotlight to link to an existing Community session rather than making a duplicate session.
- Keep event votes and discussion participation inside Community.
- Do not introduce another event scheduler, generic poll system or music-specific social feed.
- Keep this integration optional: music discovery and trackers must continue working when Community is disabled.

## Provider plan and boundaries

| Provider | Intended use | Implementation notes |
|:--|:--|:--|
| MusicBrainz | Artist identity, release groups, releases, labels, recordings, works and relationships | Public read access does not require an API key, but usage is limited to one request per second per application. Send a meaningful User-Agent, keep the global queue and cache results. Commercial use requires a separate licence/plan review. |
| Last.fm | Global charts, similar tracks (`track.getSimilar`), album tags (`album.getInfo`) and tag-ranked related albums (`tag.getTopAlbums`) | API key required. Similar album lists are based on shared tags, not an official album-similarity endpoint. Label chart scope and provider. Review current commercial/research terms before commercial deployment. |
| setlist.fm | Artist setlists, tour, venue, city, date and song order | Optional API key. Keep original setlist links and attribution. Verify current licence/usage terms before enabling in a commercial deployment. |
| Spotify Web API | Artist identity, album/release metadata and outbound links where the current app mode permits | The 2026 developer-access changes affect development-mode eligibility and endpoint availability. Re-check the official migration guide and changelog before adding endpoints. Never add playback, stream ripping or downloads. |
| YouTube Data API | Channel identity, public upload playlist and video metadata | Search is quota-sensitive. Resolve a channel once, cache its uploads playlist ID and use playlist item reads for recurring release checks. Respect the project's configured quota and never expose the API key. |
| SoundCloud | Artist/user metadata and public release links; RSS feed for supported release updates | Use documented API endpoints and supported authentication. Do not depend on undocumented internal endpoints. Respect token expiry, 429 responses and current app registration/usage terms. |

A provider's presence in the table does not mean every endpoint is configured, available in the current app mode or licensed for every deployment. Keep optional provider status explicit and let an outage in one provider degrade only that provider's panel.

## Music implementation phases

### Phase A — Music discovery (implemented)

- MusicBrainz artist search and identity resolution.
- Artist overview and discography browsing.
- Release-group grouping to avoid duplicate album entries for every edition.
- Filters for primary and secondary release types where available.
- MusicBrainz IDs and provider URLs retained for cross-provider matching.
- Shared request queue and cache for MusicBrainz.

### Phase B — Charts (implemented)

- Last.fm global top artists and tracks.
- Artist top tracks and tags where available.
- Provider attribution and chart-scope labels.
- No local listening-history collection.

### Phase C — Live setlists (implemented)

- setlist.fm artist and setlist search.
- Date, venue, city, tour and song order where provided.
- Original setlist attribution and link.
- Clean disabled/unavailable behavior without an API key.

### Phase D — Tracker reliability and controls (implemented; verified in v3 source)

The tracker workflow now includes:

- Per-guild tracker limits, transactional creation, guild-scoped reads/updates/deletes, initial provider seeding without back-catalogue announcements, provider-namespaced duplicate detection, and bounded seen-ID history.
- Manage Server controls for pause, resume, test, removal, and settings. Component handlers re-check the permission and load the tracker with the interaction's guild ID before changing it.
- Configurable release-type filters for albums, EPs, singles, compilations, tracks and videos. Stored values are normalized, deduplicated and constrained to the supported release taxonomy; an empty selection is rejected.
- Individual or combined-digest delivery. The digest includes only validated provider links and a bounded set of releases.
- Optional mentions for no target, the tracker creator, or a server role. Role selection is revalidated against the current guild; the @everyone role, managed roles and non-mentionable roles are rejected. Discord allowed-mentions is restricted to the explicitly selected user or role.
- Provider-level health, last successful check, last error code, consecutive failures and next retry time, alongside overall last-check and next-poll information in tracker details.
- Bounded exponential retry delays with a six-hour cap, rate-limit classification, provider cooldown handling, and deterministic jitter derived from guild/tracker/provider identity so polling does not synchronize across servers or restart into a new random schedule.
- Retry schedule persistence after an unexpected tracker-cycle failure. One provider's failure does not stop independent provider checks or other guild trackers.
- Auditable settings changes and guild-scoped state writes. Initial tracker creation now initializes every required persisted field.

Focused tests cover release-type normalization, provider-state parsing, retry bounds, deterministic jitter and cooldown scheduling. The Music scheduler no longer joins the removed `guild_language_settings` table; the shared guild retention gate remains in place.

### Phase E — Public discovery access (implemented for existing panels)

- Read-only Explore, Discography, Charts, Live and artist-scoped Release Radar interactions are available to normal guild members; tracker-management controls remain permission-gated. Cross-provider Release Radar remains unfinished.
- Keep tracker creation, removal, destination changes, role mentions and other guild-wide mutations behind Manage Server or the project's appropriate existing permission helper.
- Recheck permission in every button, select and modal action. A user must not gain tracker-management access through a message created by an administrator.
- Preserve the dashboard feature enable/disable behavior for the Music command.

### Phase F — Release Radar (partially implemented)

Implemented MusicBrainz artist scope:

- Artist-scoped release-group search for first-release dates in the current and previous calendar year.
- Album, EP and single filters, with the unfiltered view available.
- Provider date precision is retained (year, year-month or full day); future month/day records are omitted.
- Results are sorted locally by provider first-release date, cached through the shared MusicBrainz request cache/throttle and paged locally in groups of ten.
- Read-only navigation from the existing artist profile; no tracker mutation or personal listening data.

Remaining work:

- Additional provider catalogues and a cross-provider artist identity resolution path.
- Cross-catalogue and all-artist discovery views, with clear source attribution and deduplication.
- Region/platform filters only where the provider supplies those fields.
- Future release announcements only when the provider supplies a verifiable announcement and date; a partial date is not an exact release date.
- Explicit result-count/continuation handling beyond MusicBrainz's 100-result search page and reconciliation when providers disagree.

### Phase G — Community connection (planned)

- Add a release discussion action that creates or links to an existing Community session.
- Preserve Community as the owner of session membership, voting, discussion and event history.
- Store only the reference from the music release/artist to the Community session.
- Do not add a personal music library or user listening progress.

## Music reliability, privacy and testing

- Keep Spotify metadata/artwork attribution and provider links intact. Never download or stream-rip audio.
- Do not use provider music content to train AI or machine-learning models.
- Respect YouTube Data API quotas and cache channel/upload-playlist resolution.
- Maintain the MusicBrainz global request throttle and meaningful User-Agent.
- Avoid polling MusicBrainz for routine release change detection; use the services intended for each recurring tracker source.
- Respect provider rate limits, license terms, user consent and terms of service.
- Store only the account/provider identifiers required for a guild tracker. Music trackers are guild-owned, not a member's personal listening history.
- A provider outage must not stop other provider results or corrupt tracker state.
- Test new tracker behavior against two guilds, missing channels, bot permission changes, repeated provider results, 429 responses, timeouts, disabled features and process restart.
- Test that a failed Discord message does not incorrectly mark a release as announced.
- Test that disabling the Music feature prevents subsequent notifications for that guild.

---

# Research sources

These sources are starting points for implementation research. Re-check the current terms, endpoints, authentication model and rate limits when implementation begins; provider policies and API access can change. Do not treat the presence of a documentation URL as approval to use the service commercially.

## Timeline and Industry data

- [IGDB API documentation](https://api-docs.igdb.com/) — game and company entities; company records include developed/published works and parent-company references.
- [TMDB API getting started](https://developer.themoviedb.org/docs/getting-started) — current API authentication, supported resources and rate-limit guidance.
- [TMDB company search](https://developer.themoviedb.org/reference/search-company) — organization discovery.
- [TMDB company details](https://developer.themoviedb.org/reference/company-details) — production company records.
- [TMDB API FAQ and attribution](https://developer.themoviedb.org/docs/faq) — required attribution and branding guidance.
- [AniList GraphQL documentation](https://docs.anilist.co/guide/graphql/) — anime/manga, studio and relation queries.
- [MusicBrainz API](https://musicbrainz.org/doc/MusicBrainz_API) — artists, release groups, releases, labels and relationships.
- [MusicBrainz Release Group search](https://musicbrainz.org/doc/MusicBrainz_API/Search/ReleaseGroupSearch) — artist identifiers, first-release dates and primary release types used by the artist-scoped Release Radar.
- [MusicBrainz rate limiting](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) — one-request-per-second application limit and User-Agent requirements.
- [Wikidata Query Service API](https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service/API) — cross-domain structured-data queries. Check the current v2 migration endpoints and query limits before implementation.
- [Wikidata data access guidance](https://www.wikidata.org/wiki/Help:Data_access) — when the query service is appropriate and when it is not.
- [Google Books API](https://developers.google.com/books/docs/v1/using) — volume search, publisher, identifiers and publication dates.
- [Google Books Volume resource](https://developers.google.com/books/docs/v1/reference/volumes) — available volume metadata fields.
- [Open Library API](https://openlibrary.org/developers/api) — book/work/edition lookups. Its API guidance asks applications to cache responses and not use the service as a bulk/high-traffic backend.

## Music metadata and discovery
- [Last.fm `track.getSimilar`](https://www.last.fm/api/show/track.getSimilar) — public similar-track data, API key required.
- [Last.fm `album.getInfo`](https://www.last.fm/api/show/album.getInfo) — album metadata, tracklist and tags.
- [Last.fm `tag.getTopAlbums`](https://www.last.fm/api/show/tag.getTopAlbums) — tag-ranked albums; this is the source for related-album tag overlap, not an official album-similarity endpoint.

- [Spotify February 2026 developer-access update](https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security)
- [Spotify February 2026 migration guide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide)
- [Spotify February 2026 endpoint changelog](https://developer.spotify.com/documentation/web-api/references/changes/february-2026)
- [Spotify artist albums endpoint](https://developer.spotify.com/documentation/web-api/reference/get-an-artists-albums)
- [Spotify search endpoint](https://developer.spotify.com/documentation/web-api/reference/search)
- [YouTube Data API overview and quota](https://developers.google.com/youtube/data/getting-started)
- [YouTube channels resource](https://developers.google.com/youtube/v3/docs/channels)
- [YouTube playlistItems list](https://developers.google.com/youtube/data/reference/rest/v3/playlistItems/list)
- [SoundCloud API guide](https://developers.soundcloud.com/docs/api/guide)
- [SoundCloud API explorer](https://developers.soundcloud.com/docs/api/explorer/)
- [SoundCloud rate limits](https://developers.soundcloud.com/docs/api/rate-limits)
- [Last.fm API](https://www.last.fm/api)
- [Last.fm global artist chart](https://www.last.fm/api/show/chart.getTopArtists)
- [Last.fm global track chart](https://www.last.fm/api/show/chart.getTopTracks)
- [setlist.fm API](https://api.setlist.fm/docs/1.0/index.html)
- [setlist.fm artist setlists](https://api.setlist.fm/docs/1.0/resource__1.0_artist__mbid__setlists.html)

## Discord interaction references

- [Discord application commands](https://discord.com/developers/docs/interactions/application-commands)
- [Discord message components](https://discord.com/developers/docs/components/overview)
- [Discord modals](https://discord.com/developers/docs/interactions/modals)

These references describe platform capabilities and API contracts. They are not dependencies to copy into Lemegeton. Keep the existing Discord.js implementation, project security boundaries and interaction patterns.
