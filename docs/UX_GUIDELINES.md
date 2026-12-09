# Interaction and UX Guidelines

> **Design authority:** Visual design decisions (tokens, typography, color, spacing, grid/layout, responsive rules, component presentation and motion) are governed by [DESIGN.md](DESIGN.md). This document remains the source of truth for interaction semantics, Discord acknowledgement, state transitions, product UX and content behaviour. If a visual rule here conflicts with DESIGN.md, reconcile the documents rather than creating a third interpretation.

These guidelines define the user-facing interaction and UI/UX standards for every Lemegeton surface: Discord commands, components, scheduled deliveries, media presentations and the Next.js dashboard. The goal is a coherent, low-friction media and community experience—not more panels, copy or decorative effects.

**Scope:** This is a product UX standards document. It does not define repository-agent, coding-agent or contributor workflow instructions.

## 1. Product principles

- Make the next useful action obvious. Prefer one clear primary action over a row of competing choices.
- Keep Discord commands as focused entry points into the larger command experiences. Keep /help, /privacy and /feedback independent.
- Use concise labels and direct copy. Avoid repeated introductions, excessive metadata, filler text and decorative status language.
- Keep the interface consistent across commands, embeds and dashboard pages. A new surface must reuse existing patterns unless the current pattern cannot represent the task.
- Never imply that an unfinished, unavailable or unverified integration works. Clearly distinguish configured, reachable, degraded and unavailable states.
- Preserve the product boundary: media discovery, community archives, events and games. Do not add personal watch/read/play tracking or generic productivity/reminder features as a side effect of UX work.

## 2. Discord interaction contract

### Before work begins

1. Validate interaction context, guild setup, actor permissions and input before provider or database work.
2. Enforce authorization twice where appropriate: Discord command default permissions for discoverability, plus runtime permission checks in the handler. A command that must always exist must also be protected from dashboard toggles and command-reset operations.
3. Keep all guild-owned reads and writes scoped to the invoking guild. Re-check the guild and actor on every button, modal and select-menu interaction; never trust a component custom ID as authorization.
4. Use ephemeral replies for private settings, consent, account links, permission failures, diagnostics and actions that reveal personal or administrative data. Use public responses when the result is intended for the server.

### Acknowledgement and progress

- Acknowledge each interaction exactly once.
- Complete cheap validation before acknowledging. For operations that may exceed Discord's initial response window, use deferReply or deferUpdate promptly.
- Use deferUpdate when the current component message is the result being changed. Use deferReply when producing a separate response.
- Edit the deferred response/message for the final result. Do not create a second, unrelated response for a normal completion.
- Use loadingMessage(activity) from helpers/emoji.ts for bot loading copy. Name the real operation. Do not simulate progress, add artificial delays or leave a spinner after completion.
- Every success, failure, cancellation and timeout path must leave a useful final state. Handle expired component interactions without exposing raw Discord or provider errors.

### Components and state

- Keep interaction state transitions explicit: idle, loading, success, failed, cancelled or expired as appropriate.
- Protect mutations against duplicate submissions and rapid repeated clicks. Use database constraints, transactions, idempotency keys or a short-lived in-flight guard according to the operation.
- Re-check permission, guild ownership, target existence and current record status before destructive or privileged actions.
- Confirm irreversible or consequential operations. Make cancellation safe and visible.
- Disable controls only while the related action is in flight or when the action is genuinely unavailable. Explain the reason for a disabled action in nearby text.
- Keep navigation predictable. Edit the current message for paging, filtering, selections and votes where practical; do not flood channels with replacement messages.

## 3. Discord embeds and copy

- Use shared embed builders and semantic colors from the existing helpers. Avoid introducing one-off embed palettes.
- Use descriptive titles, short descriptions and fields for secondary facts. Respect Discord embed, field and component limits before sending.
- Keep the primary action and the subject of the response near the top. Put provider IDs, timestamps and secondary context lower in the presentation.
- Preserve provider attribution and usable source links. Do not convert recommendations or community submissions into provider-confirmed facts.
- Use plain-language status labels alongside color or symbols. Color and emoji must never be the only indication of success, warning, failure, permission or provenance.
- Sanitize provider/user text before placing it in embeds. Bound lengths, neutralize unsafe markup and restrict outbound media links to validated HTTPS URLs where required.
- Avoid long copyrighted excerpts. Prefer a short synopsis or metadata with attribution.

## 4. Shared emoji and visual language

- helpers/emoji.ts is the single source of bot emoji values and names. Command and helper files must import from it rather than embedding emoji values or Discord custom-emoji IDs.
- Preserve the established Discord custom emoji IDs already assigned in the central palette. Keep Unicode placeholders for entries without a custom emoji; replacements and aliases belong in helpers/emoji.ts only. Never scatter custom IDs across commands.
- Keep icons consistent by meaning: success, failure, loading, warning, navigation, media category and provenance should not change semantics between commands.
- Do not use emoji as a substitute for a button label, accessible name or explicit status text.
- Reuse the shared embed colors and controls. Do not add decorative visual systems or per-command theme variants.

## 5. Dashboard experience

- Keep the Next.js client responsible for presentation and local interaction state. The Rust/Axum API remains the authenticated authorization boundary; the Node bridge remains internal and secret-authenticated.
- Never let a client-only hidden button or disabled switch act as the security control. Enforce protected-command and guild permissions in the API/bridge as well as in the UI.
- Scope every server query and mutation to a guild the signed-in user can currently manage. Revalidate access on each request, not only at login or initial page load.
- Show loading, stale, unavailable and confirmed states distinctly. Use layout-matched skeletons for initial page and substantial section loads; reserve compact inline progress for small local actions. Keep confirmed data visible during background refreshes, and show an empty state only after a successful empty response. A failed request must never be presented as an empty result. Give each independently loaded section its own loading, error and retry state. Cached/last-known telemetry must never be labelled live.
- For mutations, show the pending state, require confirmation when consequential and report success only after the server confirms the change.
- Keep the selected server visible in the page context. Switching servers must clear previous server data immediately so content cannot briefly appear under the wrong guild.
- Provide responsive layouts for narrow screens. Preserve the core action and server context without horizontal page scrolling.
- Keep focus visible, labels explicit and navigation usable by keyboard. Use semantic buttons/links and accessible names for icon-only controls.

## 6. Accessibility, readability and motion

- Use the 44px minimum dashboard target from the shared design tokens and aim for 48px on coarse pointers. Discord component sizing is controlled by Discord, so use clear labels and avoid unnecessary adjacent controls.
- Use readable body text and avoid important metadata below 11 px. Do not shrink text to fit dense panels; remove or reflow lower-priority content instead.
- Maintain strong text/background contrast. Never communicate state through monochrome brightness, color or animation alone.
- Every input needs a visible or programmatic label. Every icon-only control needs an accessible name. Decorative icons and motion must be hidden from assistive technology.
- Keep keyboard focus visible and ensure tab order follows the visual reading order.
- Respect prefers-reduced-motion for all animation and transitions, not only decorative marquee effects. Do not put information exclusively in motion.
- Use touch-friendly spacing and avoid hover-only interactions. Test the dashboard at narrow/mobile widths as well as desktop.

### Required motion contract

- Do not animate an element from `scale(0)`. Entering UI uses opacity and a small directional offset; it must not appear to grow out of nothing.
- Do not animate ordinary key presses, keystrokes, every hover, or frequently refreshed UI. Input remains immediate. Routine state refreshes do not attract attention with motion.
- Use a 0.97 scale only for a brief pointer-driven button press. Keyboard activation must not move or scale the focused control.
- Keep interface motion fast: approximately 120ms for fast feedback, 160ms for standard state changes, and 220ms for deliberate exits or movement. Numeric odometers may use up to 240ms. WebGPU scene motion has its own separate rendering budget.
- Enter and exit transitions use an ease-out curve. Moving elements, reordering and direct manipulation use an ease-in-out curve. Transitions must be interruptible: a new target replaces the previous target without waiting for the old animation to finish.
- Animate transforms and opacity rather than layout dimensions whenever possible. Reserve the final layout space before an animation so content does not jump.
- Derive a popover's placement and transform origin from its trigger. Open toward the available viewport space, keep the trigger and child visually connected, and reposition on resize or scroll. A parent hover/focus state may reveal or move its child; the child must remain reachable without a gap.
- Hover feedback is pointer-only. Touch layouts must not depend on hover or leave a tapped control stuck in a hover appearance. Keyboard focus remains visible and independently usable.
- Use a 2px blur only for a brief transition between related icons. Do not blur text, whole panels or essential status information.
- Stagger related items only when their order helps explain the content. Keep the delay short and cap the number of staggered items; do not make repeated lists wait for a decorative sequence.
- Use arcs, shape morphing and mid-air scale/shadow only when a clear trajectory, semantic continuity or elevation is being communicated. Elevation must have a credible resting surface and return path.
- Use shared-element transitions only when the same object persists between views. Swap related content in place where possible; avoid changing location and identity at the same time.
- Honour `prefers-reduced-motion` across CSS, Motion components and the Three scene. Reduced motion removes nonessential travel, stagger, blur and continuous movement rather than only shortening it.

**Numeric display requirement:** every animated numeric value in the dashboard uses the shared `OdometerNumber` component. It rolls digits in place, uses tabular numerals, reserves stable digit geometry and does not count up from zero on mount. Do not add a competing count-up, fade or scale animation for numbers.

### Required type, layout and colour contract

Visual token values and layout geometry are normatively defined in [DESIGN.md](DESIGN.md); the rules below describe their interaction and usability consequences.

- Enable kerning and use deliberate tracking. Optical alignment takes precedence over mathematical centring: icons, glyphs and mixed-size text should be centred by eye against their visual mass.
- Body text must have a readable x-height and leading. Keep long-form reading around 60–70 characters per line, use readable paragraph leading, and avoid widows/orphans in headings and short labels.
- Use tabular numerals for counters, statistics, timestamps, prices and values that must align. Reserve number width where a changing value could otherwise shift adjacent content.
- Use OKLCH for design tokens so neutral lightness steps remain perceptually consistent. The dashboard's neutral surfaces use zero chroma; small semantic status colours may use restrained chroma and must never be the only state cue.
- Keep 44px as the minimum practical interactive target and aim for 48px on coarse pointers. Include safe-area insets in fixed navigation, drawers, overlays and toast regions.
- Prevent layout shift by reserving media, chart, counter and skeleton dimensions before content arrives. Preserve stable page structure while data refreshes.
- Affordances must match behavior. A control that looks clickable must work; non-interactive content must not imitate a control. Optical alignment does not justify shrinking touch targets.
- Use progressive disclosure and chunking to reveal advanced choices at the moment they become useful. Preserve user control and freedom, including clear cancel, close, undo or recovery routes where appropriate.
- Use optimistic updates only for safe, reversible actions: show the expected state immediately, reconcile with the server, and roll back visibly on failure. Never label an unconfirmed mutation as saved.
- Combo boxes must support a visible label, keyboard navigation, active option, result count/empty state and an accessible expanded state. Menus with pointer-driven submenus must implement menu aim so diagonal pointer movement does not switch the target unexpectedly; do not use hover-only menus on touch.
- Use direct manipulation when the object and consequence remain visible. Use inline validation when a field can be corrected locally. Keep native scrolling unless a specific interaction benefits from controlled inertial scrolling.
- Use a scrim and elevation only when layering makes background context or focus management necessary. Toasts must stack consistently, remain within safe areas, avoid covering the primary action and be dismissible; a long stack must not grow beyond the viewport.
- Preserve context during transitions to avoid change blindness. Shared-element movement, in-place swaps and shape morphing must reinforce object continuity, not conceal a change in content or state.
- An empty or partially loaded screen should still communicate what is present, what is loading and what the user can do next. This is the intended illusion of completeness: no fake data, success claims or decorative placeholders.

### GPU rendering boundary

Three.js and WebGPU/WebGL own the decorative visual-rendering layer and complex GPU-driven graphics. React, semantic HTML and CSS continue to own text, forms, navigation, layout, focus, selection, responsive behavior and accessible interaction. Do not render ordinary controls or text into a canvas merely to avoid CSS; doing so removes native semantics, keyboard behavior, selection and assistive-technology access.

## 7. Errors, diagnostics and privacy

- Return a short, actionable, user-safe error. When an issue reference exists, include it and direct the user to /feedback.
- Never expose credentials, tokens, environment values, SQL statements, internal bridge secrets, stack traces or raw provider payloads in Discord or the dashboard.
- Log enough structured context to diagnose failures—guild, command, issue reference and safe provider category—without logging secrets or unnecessary personal data.
- Do not swallow errors after showing success. If an audit write is intentionally best-effort, make that behavior explicit in logs and keep the primary mutation result truthful.
- Explain the scope and consequence before collecting consent or performing retention/deletion actions. Keep account unlinking and privacy controls understandable and reversible where possible.
- Do not show private Archive assets, unpublished community submissions or cross-guild data in graph nodes, previews, images, exports or deep links.

## 8. Media provenance and uncertainty

- Keep provider facts, provider recommendations, locally calculated similarities and community-submitted relationships visibly distinct.
- Preserve provider name, stable identifier, source URL and relevant source timestamp where available. When a provider does not expose a field, label it unavailable rather than guessing.
- Preserve work/edition and media-category distinctions. Do not merge different editions just because titles match.
- Mark approximate, estimated or inferred fields. Never present them as provider-confirmed facts.
- Re-check visibility for every graph traversal hop, image fetch, export and community reference—not just the selected root node.


## 9. Product and service design principles

These principles govern the experience across Discord and the dashboard. Apply them together; no single heuristic replaces understanding the task, context, platform or people using it.

### 9.1 User and service principles

- **Start with user needs** — Solve the underlying goal rather than implementing the first suggested interface.
- **Understand context** — Account for the device, environment, urgency, permissions and experience level in which the interaction happens.
- **Solve the whole journey** — Design the steps before, during and after the screen or command, including hand-offs between Discord and the dashboard.
- **Join channels deliberately** — Keep language, identity, status and next steps coherent when a journey crosses surfaces.
- **Do less** — Build only what meaningfully advances the product's purpose and reuse proven capabilities before adding another system.
- **Do the hard work to make it simple** — Absorb implementation complexity instead of transferring it to the user.
- **Be consistent, not uniform** — Preserve shared semantics while respecting the distinct capabilities of Discord, desktop and mobile.
- **Design with evidence** — Combine user feedback, usability observation and privacy-respecting product data rather than relying on aesthetic preference.
- **Iterate deliberately** — Prototype uncertain flows, test them, learn from failure and refine the smallest useful scope.
- **Make it inclusive** — Include accessibility, language, literacy, motor, sensory and cognitive needs from the first design pass.
- **Protect trust** — Make ownership, permissions, data use, source provenance and system status understandable.
- **Prefer sustainable simplicity** — Avoid unnecessary network requests, oversized media, continuous rendering, duplicated UI and wasteful background work.
- **Keep the service open to improvement** — Document patterns, make reusable components discoverable and keep decisions reviewable.

### 9.2 Interaction principles

- **Visibility of system status** — Show what is happening, what has finished and what still needs attention.
- **Match the user's mental model** — Use concepts, labels and ordering users already understand.
- **User control and freedom** — Provide clear exits, cancellation and recovery from unintended states.
- **Consistency and standards** — Preserve familiar behavior for equivalent actions across the product.
- **Error prevention** — Prevent invalid or risky input before submission whenever practical.
- **Recognition over recall** — Keep essential context, options and constraints visible.
- **Flexibility and efficiency** — Make common tasks direct while keeping advanced actions discoverable.
- **Minimalism** — Remove information that competes with the current task.
- **Error recognition and recovery** — State what failed, what remains unchanged and how to proceed.
- **Help and documentation** — Prefer self-explanatory interfaces and provide help at the point of need.
- **Affordance and signifiers** — Make possible actions and their locations understandable.
- **Natural mapping** — Make controls correspond clearly to their outcomes.
- **Immediate feedback** — Acknowledge input promptly and report the authoritative result.
- **Constraints** — Limit invalid choices without blocking legitimate recovery.
- **Discoverability** — Make important actions findable through labels, grouping and navigation.
- **Predictability** — Avoid hidden side effects and surprising automatic transitions.
- **Reversibility** — Prefer undo or cancellation when the operation permits it.
- **Progressive disclosure** — Reveal advanced options when they become relevant.
- **Direct manipulation** — Keep an object's action and consequence visible where direct interaction is appropriate.
- **Least surprise** — Preserve expected context and avoid changing meaning between similar controls.
- **Explicit commitment** — Make consequential changes clear before applying them.
- **Honest feedback** — Never display success, freshness or progress before it is confirmed.
- **Low interaction cost** — Minimize repeated entry, unnecessary navigation and avoidable decisions.
- **Forgiveness** — Preserve recoverable input and avoid punishing a correctable mistake.
- **User agency** — Do not use deceptive defaults, coercive friction or dark patterns.
- **Privacy by default** — Reveal only the data needed for the current task and only to authorized people.

### 9.3 Content and communication principles

- **Plain language** — Use direct, concrete language and explain unavoidable technical terms.
- **Action-led labels** — Describe what a control does, not an abstract category.
- **Specificity** — Prefer precise outcomes such as “Reconnect account” over vague labels such as “Continue”.
- **Conciseness with completeness** — Remove filler without omitting consequences, conditions or next steps.
- **Consistent terminology** — Use one name for one concept across commands, embeds and dashboard pages.
- **Scannable structure** — Put the subject and primary action first, then supporting details.
- **Contextual explanation** — Explain a constraint beside the control or decision it affects.
- **No blame** — Describe the condition and recovery action without blaming the user.
- **No false urgency** — Do not invent deadlines, scarcity or pressure to force an action.
- **No ambiguous confirmation** — Tell users what will change, where it will change and whether it can be undone.
- **No silent failure** — A failed action must not disappear without a usable explanation.
- **No false emptiness** — Distinguish no results from loading, permission denial, stale data and failed requests.
- **No false certainty** — Label estimates, missing fields, stale values and provider limitations honestly.
- **Respectful interruption** — Keep notifications proportionate to urgency and user expectations.
- **Accessible language** — Avoid idioms, unexplained abbreviations and unnecessarily complex sentence structures.

---

## 10. Shared interaction systems and patterns

A system is a repeatable contract across components, not merely a visual pattern. Prefer one consistent system with platform-specific adapters instead of separate, subtly different implementations.

### 10.1 Interaction lifecycle

Every action follows an explicit lifecycle:

1. **Intent** — Identify the actor, target, requested operation and relevant context.
2. **Preflight** — Validate input, current state, ownership, guild context and permission.
3. **Acknowledgement** — Confirm receipt within the platform's response deadline.
4. **Execution** — Perform the operation with bounded timeouts, concurrency and retry policy.
5. **Resolution** — Show confirmed success, a recoverable failure, cancellation or expiry.
6. **Recovery** — Preserve context and offer a safe next action where one exists.

Never skip authorization because a control was previously visible. Revalidate at the point of mutation.

### 10.2 Asynchronous data-state system

Every independently loaded section must render the correct state; do not collapse distinct conditions into a generic spinner or empty panel.

| State | Meaning | Required experience |
|---|---|---|
| Idle | No request is currently required or started | Show the stable initial context |
| Initial loading | First usable response is pending | Use a layout-matched skeleton or local progress indicator |
| Loaded | A successful response contains data | Show data with relevant freshness context |
| Empty | A successful response contains no matching data | Explain the empty condition and the next useful action |
| Refreshing | Previously confirmed data is being updated | Keep the prior data visible and indicate refresh locally |
| Stale | Data exists but is not confirmed current | Label its age or freshness limitation |
| Partial/degraded | Some independent sources or fields failed | Preserve available results and identify missing parts |
| Offline/unavailable | The required service cannot be reached | Explain the limitation and provide a retry path when appropriate |
| Forbidden | The actor is not authorized | Explain access is unavailable without disclosing protected details |
| Failed | The request did not produce a usable result | Show an actionable error and local retry/recovery path |

A request failure is never an empty result. Cached data is never labelled live. A skeleton is not data and must stop when the request resolves.

### 10.3 Mutation and confirmation system

Model writes separately from reads:

| State | Required behaviour |
|---|---|
| Ready | Explain the action and its scope |
| Submitting | Prevent accidental duplicate submissions and show local pending feedback |
| Confirmed | Report success only after the authoritative service accepts the change |
| Rejected | Explain the safe reason where disclosure is permitted |
| Failed | Preserve valid input and provide recovery |
| Cancelled | Return to a stable state without applying the mutation |
| Unknown outcome | Do not claim success; reconcile current server state before offering a retry |

- Use optimistic updates only for safe, reversible operations; reconcile or roll back visibly if the server rejects them.
- Use transactions, database constraints, idempotency keys or bounded in-flight guards to protect consequential writes.
- Do not disable unrelated controls during a local mutation.
- Keep the original context visible after the result.
- Confirm destructive, costly, externally visible or difficult-to-reverse actions.
- Confirmation must describe the actual target and consequence; generic “Are you sure?” prompts are insufficient.
- Provide an explicit cancel path and never make cancellation look like success.
- Avoid confirmation prompts for routine, reversible actions where they add friction without reducing risk.

### 10.4 Forms and input system

- Give each input a persistent visible label; placeholder text is an example or hint, never the only label.
- Explain required formats, limits and consequences before the user submits.
- Validate locally for immediate feedback and revalidate on the server before accepting the mutation.
- Place errors beside the affected field and associate them programmatically.
- Identify the invalid value and provide a concrete correction; do not rely on color or a generic banner alone.
- Preserve valid fields and user-entered content after a recoverable error.
- Do not reject input solely because it differs from an unnecessarily restrictive visual format.
- Group related fields and keep optional fields clearly optional.
- Avoid asking users to enter information already available and authorized in the current context.
- For multi-step forms, show progress, preserve completed steps and make back/cancel behaviour predictable.
- Prevent double-submit while a request is unresolved, but allow a safe retry after the outcome is known.
- Never put secrets in URLs, client logs, analytics events or visible error messages.

### 10.5 Navigation and wayfinding system

- Keep a stable information architecture and consistent names for the same destinations.
- Make current location, selected guild and active context visible.
- Use semantic navigation links for destinations and buttons for actions.
- Preserve browser back/forward behaviour on the dashboard.
- Make menus and drawers keyboard-operable, dismissible and predictable.
- Return focus to the trigger when a dialog or drawer closes.
- Keep global navigation distinct from page-local actions and filters.
- Avoid hidden hover-only navigation and ambiguous icon-only destinations.
- Do not reset a user's unrelated filters or view state when navigating between sibling pages.
- On guild changes, clear the previous guild's private data before showing the new context.
- Provide a clear recovery route for missing, expired or unavailable destinations.

### 10.6 Search, discovery, filtering and pagination

- Make the search scope and searchable content clear.
- Preserve the query when a user opens a result and returns to the results.
- Debounce or cancel unnecessary requests without making input feel delayed.
- Distinguish suggestions, submitted queries, recent searches and actual results.
- Show result counts when useful and identify the active filters.
- Make clearing one filter possible without resetting unrelated choices.
- Distinguish “no results for this query” from provider failure or access denial.
- Keep sort order and pagination stable while the result set remains unchanged.
- When the result set changes, prevent the user from being stranded on an invalid page.
- Provide an accessible alternative to drag-only or gesture-only interactions.
- Preserve provenance and category distinctions when search spans multiple media types.
- Do not fabricate a match when provider metadata is incomplete or ambiguous.

### 10.7 Notifications, alerts and toasts

- Match interruption level to consequence: reserve blocking dialogs for decisions that require attention.
- Use inline feedback for local field or section issues; use toasts for brief, non-blocking confirmations.
- Use persistent alerts for conditions that remain unresolved or require follow-up.
- Deduplicate repeated notifications for the same underlying event.
- Never use a toast as the sole record of a consequential result.
- Keep notifications readable, dismissible where appropriate and within device safe areas.
- Do not cover the active control, keyboard focus or essential page content.
- Avoid stacking repeated success messages for background refreshes.
- Discord channel messages are shared space: avoid unnecessary public messages, message floods and repeated status updates.
- Choose ephemeral delivery for private or administrative outcomes and public delivery only when the result is intended for the server.
- Do not imply a notification was delivered until the delivery result is known.

### 10.8 Onboarding, education and help

- Introduce only the information needed for the next step.
- Prefer contextual hints and examples over mandatory tours.
- Explain permissions, prerequisites and data requirements before a workflow fails.
- Let users dismiss nonessential guidance and do not repeatedly show it without a reason.
- Keep help content searchable and consistent with actual command and dashboard behaviour.
- Distinguish unavailable features from hidden features and permission-restricted features.
- Provide a useful first-run path without hiding the rest of the product behind artificial gates.
- Make recovery guidance available at the failure point, not only in a separate help page.

### 10.9 Cross-channel experience

Discord and the dashboard are different interfaces to one product, not separate products with conflicting state.

- Preserve the same terminology, permissions model, guild identity and outcome semantics across both surfaces.
- Use Discord for member-facing interactions that fit native commands, messages and components.
- Use the dashboard for supported administrative tasks that benefit from a persistent, responsive workspace.
- Do not force a browser hand-off when the task can be completed clearly and safely in Discord.
- When a hand-off is necessary, explain why, preserve a clear destination and avoid asking for the same information again.
- Keep state transitions and success/failure meaning consistent even when the UI controls differ.
- Never let dashboard visibility imply that a Discord permission check or server-side authorization has been satisfied.
- Avoid duplicating a feature simply to make both surfaces look symmetrical; use the channel that best serves the task.
- Provide a clear return path after OAuth, account linking or external provider hand-offs.

### 10.10 Media discovery and recommendation presentation

- Make the media category and format explicit when title alone is ambiguous.
- Keep separate editions, adaptations and media categories distinct unless a provider confirms the relationship.
- Present creator, date, status, rating and category fields only when supported by source data.
- Distinguish provider-generated recommendations from locally calculated similarity and community suggestions.
- Explain the useful reason a result is relevant without pretending an opaque score is a fact.
- Preserve source/provider identity and canonical source links where available.
- Mark unavailable or uncertain metadata; do not fill gaps with guessed values.
- Put spoiler-sensitive information behind deliberate disclosure and label it before reveal.
- Keep the subject and primary discovery action ahead of secondary metadata.
- Do not turn discovery interfaces into personal progress trackers or watch/read/play ledgers.

### 10.11 Accessibility and inclusive interaction system

The web dashboard should be designed and evaluated against WCAG 2.2 Level AA as its accessibility target; this statement is a product target, not a claim that every current page has been independently certified. Discord-native components must follow their platform constraints and the same inclusive interaction intent.

- **Perceivable:** provide text alternatives, semantic structure, sufficient contrast, captions/alternatives where relevant and status messages that assistive technology can identify.
- **Operable:** support keyboard operation, visible and unobscured focus, enough time, pointer alternatives and non-drag alternatives.
- **Understandable:** use readable language, predictable navigation, consistent identification and clear input guidance.
- **Robust:** use semantic names, roles and values, and announce important asynchronous status changes accessibly.
- Keep focus visible after navigation, validation and dialogs; never trap it behind an overlay.
- Do not make functionality depend on precise pointer movement, color perception, hearing, motion or a single input method.
- Support text resizing and reflow without hiding essential information or requiring horizontal page scrolling for ordinary content.
- Ensure accessible names include the visible label where one exists.
- Keep help and support locations consistent across related screens.
- Avoid asking users to repeat information already supplied in the same process unless there is a clear security or correctness reason.
- Provide a single-pointer alternative when an interaction would otherwise require dragging or a complex gesture.
- Ensure status messages can be announced without forcing focus to move.
- Keep authentication and account-linking tasks usable without unnecessary memory or cognitive tests.
- Use the sizes and focus treatments in [DESIGN.md](DESIGN.md); platform-native Discord target dimensions remain controlled by Discord.

---

## 11. Research, validation and continuous improvement

Research is an ongoing product activity, not a one-time design approval. Use the smallest method that can answer the decision at hand.

### 11.1 Understand before designing

- State the user goal, affected audience, context, platform and current failure or friction.
- Separate observed facts from assumptions and proposed solutions.
- Review existing support requests, feedback, error patterns and product behaviour before inventing a new flow.
- Map the end-to-end journey, including entry points, hand-offs, recovery and what happens after completion.
- Identify permission, privacy, accessibility, network and provider constraints before choosing an interaction.
- Do not collect sensitive information merely because it might be useful for future analysis.

### 11.2 Prototype and test

- Prototype the uncertain or high-impact part before committing to a large implementation.
- Test representative tasks, not whether a participant likes the appearance in isolation.
- Observe whether users can identify the next action, complete the task, recover from an error and understand the outcome.
- Include keyboard-only, screen-reader, zoom, touch, reduced-motion and narrow viewport checks where relevant.
- Use real content variation: long titles, missing metadata, no results, permission denial, stale responses and provider failure.
- Record where the interface caused hesitation, wrong choices, duplicate actions or abandoned tasks.
- Iterate on the cause of a problem rather than adding a hint to compensate for a confusing structure.

### 11.3 Measure outcomes responsibly

Useful outcome signals may include task completion, error frequency, repeated submissions, retry success, time to complete a task, abandonment, support requests and user-reported confidence.

- Prefer measures tied to user outcomes over raw click counts or time-on-screen.
- Use aggregated, purpose-limited operational data where it is already justified.
- Do not introduce invasive tracking, fingerprinting or unnecessary analytics to measure UX.
- Respect consent, privacy policy, data retention and guild boundaries for any feedback or telemetry.
- Interpret metrics with context; a shorter task is not always better if it sacrifices comprehension or safety.
- Combine quantitative signals with observed usability and direct feedback.
- Set a success criterion before implementing a redesign, then compare the result against that criterion.
- Remove measurements that no longer support a real product decision.

### 11.4 Continuous improvement loop

1. Identify a user problem from evidence.
2. Define the outcome and constraints.
3. Choose the smallest suitable intervention.
4. Prototype or implement the change.
5. Test the relevant success and failure paths.
6. Compare the result with the success criterion.
7. Keep, revise or remove the change.
8. Update the UX contract when a repeatable pattern or rule changes.

Do not treat shipped UI as proof of usability. Do not retain a pattern merely because it already exists; preserve it when it remains understandable, accessible and effective.

---

## 12. UX decision and quality system

When principles conflict, apply this order:

1. **Safety, privacy and authorization** — Never trade user protection or guild isolation for convenience.
2. **Accessibility and inclusion** — Do not make an interface easier for one group by excluding another.
3. **Truth and data integrity** — Never misrepresent operation state, source confidence or permission.
4. **Task completion** — Preserve the user's ability to achieve the intended outcome.
5. **Comprehension and predictability** — Make actions, consequences and recovery understandable.
6. **Consistency** — Reuse shared patterns unless the platform or task requires a justified adaptation.
7. **Efficiency and simplicity** — Remove unnecessary work without hiding essential context.
8. **Visual and sensory polish** — Add refinement only after the functional experience is sound.

Before adding a new interaction pattern, answer:
- What user need does it solve?
- Why is an existing command, component or shared pattern insufficient?
- What are its normal, loading, empty, failure, denied and recovery states?
- How does it behave across Discord, desktop and mobile where relevant?
- How does it work with keyboard, touch, assistive technology and reduced motion?
- What happens when the actor changes guild, loses permission, retries or closes the interface?
- What data is revealed, retained or transmitted?
- How will its usefulness be evaluated without unnecessary tracking?

A pattern is ready for reuse only when its behaviour, states, accessibility expectations and failure handling are clear. Keep platform-specific presentation adapters thin and preserve the same user-facing meaning.

---

## 13. UX acceptance checklist

A changed interaction is ready only when applicable checks pass:

- [ ] Permission and guild context are checked before work and re-checked on every component mutation.
- [ ] Public/private visibility is intentional and matches the data being shown.
- [ ] The interaction is acknowledged exactly once and within Discord's response window.
- [ ] Loading text describes real work; all terminal paths leave a clear state.
- [ ] Duplicate clicks/submissions cannot create duplicate writes, votes or deliveries.
- [ ] Destructive operations have explicit confirmation and a safe cancellation path.
- [ ] Errors are actionable and contain no secrets or raw stack traces.
- [ ] Provider/community provenance, source links and unavailable states are clear.
- [ ] Emoji values come from the shared Unicode palette.
- [ ] Dashboard controls have accessible labels, visible focus, reduced-motion support and a usable mobile layout.
- [ ] Skeleton layouts match the content they replace, remain stable on slow connections, and stop animating under prefers-reduced-motion.
- [ ] A background refresh preserves confirmed content; a failed request remains distinguishable from a successful empty response and offers a local retry.
- [ ] Guild isolation, privacy visibility, limits and failure cases have focused regression tests.
- [ ] Documentation and the Expansion Roadmap reflect actual behavior; planned work is not marked complete merely because a UI option exists.
