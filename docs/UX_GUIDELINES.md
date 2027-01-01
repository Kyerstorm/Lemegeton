# Lemegeton 3.0 — Interaction and UX Guidelines

> Visual rules are defined in [DESIGN.md](DESIGN.md). This guide covers interaction behaviour, Discord acknowledgement, state, errors and content.

Use the root [Contributor checklist](../CONTRIBUTOR_CHECKLIST.md) for pull-request checks.

**Scope:** This document covers product behaviour. Repository setup and contribution procedures are documented separately.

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

- Keep the Next.js client responsible for presentation and local interaction state. The Rust/Actix Web API remains the authenticated authorization boundary; the Node bridge remains internal and secret-authenticated.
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


## 9. Product and service principles

- Make the next useful action clear. Use familiar language and predictable behaviour.
- Preserve the Discord-first product boundary: discovery, shared archives, community events and games. Do not add personal media-progress tracking.
- Use the smallest workflow that completes the task. Avoid unnecessary pages, prompts, confirmations and repeated data entry.
- Keep permissions, guild context and privacy consistent across Discord and the dashboard.
- Distinguish provider facts, local matching, community suggestions and uncertain metadata.
- Show only information supported by a source. Keep provenance, canonical links and spoiler boundaries clear.
- Prefer contextual help over mandatory tours. Explain prerequisites before a user reaches a blocked step.
- Notifications must be relevant, dismissible where appropriate and tied to a real event. Never use a toast as the only record of a consequential result.
- Treat Discord and the dashboard as two interfaces to one product; do not duplicate a feature solely for visual symmetry.

## 10. Research and quality

Start with the user goal, current evidence and constraints. Separate observed facts from assumptions. Review existing support feedback and current behaviour before proposing a new flow.

Test the smallest uncertain part. Use representative content and check normal, loading, empty, failed, denied and recovery states. Include keyboard, touch, screen-reader, zoom, reduced-motion and narrow-screen checks where relevant.

Measure task completion, errors and recovery only when those signals support a real decision. Use aggregated, purpose-limited data; do not add invasive tracking or collect sensitive information without a defined need.

When principles conflict, prioritise:

1. Safety, privacy, authorization and guild isolation.
2. Accessibility and inclusion.
3. Truthful data and operation states.
4. Task completion and recovery.
5. Predictability and consistency.
6. Simplicity and visual polish.

Before introducing a new pattern, explain the user need, why existing patterns are insufficient, its failure/recovery states, accessibility and privacy implications, and how its usefulness will be evaluated. Update the shared guidance when a reusable contract changes.
