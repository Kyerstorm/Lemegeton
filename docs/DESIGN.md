# Lemegeton Design System

> **Normative source of truth for product UI and visual design.** This document defines the design contract for Lemegeton v3 across the Discord experience and optional web dashboard. Implementation code realizes this contract; it is not a competing source of design authority.

**Status:** Active  
**Applies to:** Discord commands, embeds, components, media presentations, scheduled deliveries, web dashboard, public web pages, responsive layouts, icons, motion and sensory feedback.  
**Implementation baseline:** `lemegeton-v3`  
**Related:** [Interaction and UX Guidelines](UX_GUIDELINES.md) · [Architecture](ARCHITECTURE.md) · [Attribution](ATTRIBUTION.md)

---

## 1. Authority and governance

### 1.1 Precedence

1. Platform requirements, security, privacy and accessibility obligations are non-negotiable.
2. This document is the normative design specification for visual language, layout, typography, spacing, color, component presentation, responsive behaviour and motion.
3. [UX_GUIDELINES.md](UX_GUIDELINES.md) is authoritative for interaction contracts, Discord acknowledgement, state transitions, content behaviour, error handling and product UX.
4. The code under `web/frontend/src/components/visual/` is the executable implementation of the web visual system.
5. Existing feature components consume shared primitives and tokens; they must not establish parallel design systems.
6. Discord's own component renderer controls platform geometry. Bot embeds and messages use the shared semantic palette and emoji registry rather than pretending Discord is a browser canvas.

If implementation and this document disagree, treat the mismatch as a defect: update the specification and implementation together in the same change. Do not silently redefine the system in a feature component or README.

### 1.2 Change protocol

- Change shared tokens centrally, then update every consumer and the diagrams.
- Record why a token or rule changes and identify affected surfaces.
- Avoid one-off values when a shared token expresses the same intent.
- A local exception must name the constraint it solves, be scoped to the smallest component, and not silently become a global token.
- Keep examples, screenshots and SVG maps synchronized with the real implementation.
- Never document a planned capability as shipped.
- Review visual changes at desktop, tablet, narrow mobile, keyboard-only, touch and reduced-motion conditions where applicable.

### 1.3 Scope boundaries

Lemegeton is a multi-guild Discord media and community bot with an optional server-management dashboard. Do not introduce personal watch/read/play tracking, generic productivity patterns, or decorative dashboards as a side effect of design work. The dashboard is not an authorization boundary: the server rechecks permissions and guild ownership for every protected operation.

---

## 2. Design direction

**Character:** restrained, precise, editorial, technical, quiet and high-contrast.  
**Web visual language:** monochrome surfaces, deliberate typography, fine borders, restrained depth, minimal decoration and purposeful motion.  
**Discord visual language:** platform-native components, consistent embed hierarchy, shared semantic colors and centrally managed emoji.  
**Experience goal:** make the next useful action obvious while keeping the product's information density understandable.

### Non-negotiables

- Purpose before decoration; every element earns its place.
- Clarity before novelty; users should not have to decode the interface.
- Consistency across related surfaces; exceptions require a concrete reason.
- Accessibility is a baseline, not a polish phase.
- State must be truthful: loading, success, failure, stale and unavailable are distinct.
- Monochrome does not mean low contrast or inaccessible.
- Motion must explain a transition, not demand attention.
- The canvas/WebGPU scene is decorative; semantic HTML owns all essential content and interaction.
- No remote font dependency, unnecessary tracking, fake progress, misleading status, or ornamental clutter.

---

## 3. Design tokens

The following values are read from the v3 implementation in `Tokens.ts`, `Typography.ts` and `Motion.ts`. They are the canonical shared web tokens unless a section explicitly identifies a component-specific layout value.

### 3.1 Color

| Token | Value | Intended role |
|---|---|---|
| Background | `oklch(0.09 0 0)` | Main page canvas |
| Surface | `oklch(0.13 0 0)` | Cards and panels |
| Raised surface | `oklch(0.18 0 0)` | Nested surfaces and controls |
| Hover surface | `oklch(0.22 0 0)` | Hovered surface |
| Border | `oklch(0.28 0 0)` | Main boundary |
| Subtle border | `oklch(0.22 0 0)` | Quiet separation |
| Primary text | `oklch(0.97 0 0)` | Headings and essential content |
| Muted text | `oklch(0.68 0 0)` | Supporting content |
| Subtle text | `oklch(0.84 0 0)` | Secondary emphasis |
| Accent | `oklch(1 0 0)` | High-emphasis monochrome accent |
| Muted accent | `oklch(0.79 0 0)` | Restrained emphasis |
| Success | `oklch(0.84 0.07 150)` | Positive semantic state |
| Warning | `oklch(0.86 0.07 90)` | Caution semantic state |
| Danger | `oklch(0.78 0.09 25)` | Destructive/error semantic state |

Color rules:
- Dashboard theme is monochrome; semantic status tokens are the deliberate exception.
- Never use status color as the only signal; pair it with text, iconography or another accessible cue.
- Do not create per-feature palettes or introduce gradients as a substitute for hierarchy.
- Discord embed colors are a separate platform-facing semantic palette in `helpers/runtime/color-palette.ts` and `helpers/embeds/core.ts`; do not mechanically force browser OKLCH tokens into Discord embeds.
- Bot emoji values and names come only from `helpers/emoji.ts`.

### 3.2 Spacing and shape

| Token | Value | Use |
|---|---:|---|
| Compact | 8px | Tight related elements |
| Control | 12px | Control internals and local grouping |
| Section | 20px | Component/section separation |
| Page | 36px | Main page spacing |
| Compact radius | 7px | Dense/compact surfaces |
| Control radius | 10px | Inputs, buttons and controls |
| Panel radius | 14px | Cards and panels |
| Pill radius | 999px | Status-like compact pills only |

- Use the shared scale as the first choice; do not add arbitrary spacing values to approximate a nearby token.
- Page gutters and grid gaps may be component-specific when the layout implementation requires it; document the context rather than pretending every dimension is a global token.
- Group related content with proximity before adding another border.
- Use whitespace to create hierarchy and readable separation, not as empty decoration.

### 3.3 Typography

| Role | Value / family | Guidance |
|---|---|---|
| UI and display | Geist | Primary interface and headings |
| Mono | Geist Mono | Technical labels, identifiers and aligned values |
| Numeric | DejaVu Sans | Numeric/fallback coverage with tabular figures |
| Pixel | Geist Pixel family | Restrained display accents only |
| Caption | 10px | Low-priority metadata; never essential instructions |
| Small | 12px | Supporting labels |
| Body | 14px | Standard dashboard body |
| Heading | `clamp(29px, 3vw, 42px)` | Responsive page heading |
| Body line length | 68ch | Comfortable reading measure |
| Body leading | 1.55 | Standard body rhythm |
| Reading leading | 1.7 | Long-form reading |
| Compact leading | 1.15 | Tight labels and compact headings |

Font assets are local and declared through `next/font/local` in `web/frontend/src/components/visual/fonts.ts`; the root layout loads them and imports `visual/styles.css`. Do not add Google Fonts or remote font fetches. Use font feature settings for kerning/ligatures and tabular/lining numerals where appropriate. Pixel faces are not body fonts. Do not shrink important text to fit dense layouts; reflow or remove lower-priority content instead.

### 3.4 Interaction and motion

| Token | Value |
|---|---:|
| Minimum target | 44px |
| Coarse-pointer target | 48px |
| Pointer press scale | 0.97 |
| Instant | 0ms |
| Fast | 120ms |
| Standard | 160ms |
| Deliberate | 220ms |
| Exit | 110ms |
| Numeric odometer | 240ms |
| Stagger step | 35ms |
| Maximum stagger items | 5 |
| Icon transition blur | 2px |
| Hover lift | 2px |
| Arc height | 8px |

Easing values from `Motion.ts`:
- Standard: `cubic-bezier(.2,.8,.2,1)`
- Enter: `cubic-bezier(.16,1,.3,1)`
- Exit: `cubic-bezier(.4,0,1,1)`
- Move: `cubic-bezier(.45,0,.2,1)`
- Arc: `cubic-bezier(.22,.68,.18,1)`

Motion rules:
- Enter/exit uses opacity and a small directional offset; never scale from zero.
- Use 0.97 only for a brief pointer-driven press, not keyboard activation.
- Do not animate ordinary key presses, typing, routine refreshes or every hover.
- Animate transforms and opacity rather than layout dimensions where possible.
- Reserve final layout space before animating to prevent layout jumps.
- Transitions must be interruptible; a new target supersedes the old one.
- Respect `prefers-reduced-motion`; remove or simplify nonessential motion.
- Touch interfaces must not depend on hover.
- Keep stagger short and capped; never delay essential content behind decorative choreography.

---

## 4. Layout system

### 4.1 Dashboard shell

Verified implementation landmarks in `visual/styles.css` (Tailwind v4 component layer):
- Desktop sidebar: 248px; at widths up to 1250px it becomes 225px.
- Main content offsets by the active desktop sidebar width.
- Desktop main horizontal padding: 36px.
- Top bar: 86px; 75px at the tablet breakpoint; 69px at the narrowest breakpoint.
- Page content maximum width: 1600px.
- Page top padding: 34px; 25px on narrow mobile.
- Page heading bottom spacing: 25px.
- Heading gap: 24px.
- Main page heading: responsive 29–42px; mobile overrides are 34px and 31px at the documented breakpoints.
- Supporting lede: 13px, line-height 1.75, max-width 660px.

These are shell/layout values, not additional universal spacing tokens. Preserve their responsive context.

### 4.2 Responsive breakpoints

The current responsive stylesheet uses these exact max-width breakpoints:

| Breakpoint | Behaviour |
|---:|---|
| 1250px | Sidebar narrows to 225px; main gutter becomes 25px; metric density and topbar gaps reduce |
| 960px | Metrics become two columns; content grid becomes one column; heading/actions stack; topbar becomes 75px |
| 760px | Sidebar becomes an off-canvas drawer; main loses sidebar offset; page gutter becomes 18px; mobile menu appears; command and status layouts reflow |
| 700px | Narrow section/error and skeleton-specific adjustments |
| 480px | Main gutter becomes 13px; topbar becomes 69px; metric and toolbar density reduce; selected panels and rows reflow |

Additional responsive principles:
- These are current implementation checkpoints, not a universal breakpoint system for every component.
- Prefer content-driven reflow and minmax/flexible tracks over fixed widths.
- Avoid horizontal page scrolling at narrow widths.
- Preserve the primary action and current guild context.
- The mobile drawer must be operable by keyboard and touch, and its scrim must not obscure focus management.
- Keep controls usable after reflow; do not solve overflow by shrinking text below readable sizes.
- Test long guild names, long media titles, empty states, errors and dense tables at narrow widths.

### 4.3 Grid and component geometry

There is no evidence of a universal 12-column grid in the current implementation. Do not invent one. Use the existing component-specific grid definitions:
- Metric overview: four equal columns at desktop, two columns at the 960px breakpoint, then compact two-column treatment at narrow widths.
- Main content: `minmax(0,1.25fr) minmax(0,1fr)`, collapsing to one column at 960px.
- Command toolbar: two columns at mobile widths, then one column at 480px.
- Command rows: flexible content plus a compact action column on mobile.
- Use `minmax(0, ...)` for shrinkable grid tracks to prevent intrinsic content overflow.
- Keep page content within the 1600px maximum and use consistent shell gutters.
- A grid exists to align and group content; do not force cards into empty cells merely to fill a layout.

### 4.4 Common geometry

- Sidebar navigation items use a 44px minimum height and 10px radius.
- Standard icon buttons are 44×44px.
- Main buttons use the shared minimum target, control radius and 15px horizontal padding.
- The metric grid and panel geometry are component-specific; reuse their existing component rules rather than copying arbitrary values into new screens.
- Optical alignment takes precedence over mechanical centring for glyphs and icons.

---

## 5. Component and state principles

Every interactive component must define the states that apply to it:

| State | Required presentation |
|---|---|
| Default | Clear affordance and readable label |
| Hover | Subtle pointer-only emphasis; no essential information appears only on hover |
| Focus-visible | Clearly visible keyboard focus ring |
| Active/pressed | Immediate, brief and predictable feedback |
| Selected | Persistent selection that is distinguishable without color alone |
| Disabled | Visibly unavailable and accompanied by a reason where it is not obvious |
| Loading | Real pending operation, scoped to the affected action |
| Success | Only after authoritative confirmation |
| Error | Actionable explanation and recovery path |
| Empty | Only after a successful response with no results |
| Stale/offline | Distinct from live or freshly confirmed data |
| Permission denied | Clear access explanation without leaking protected details |

### Component rules

- **Buttons:** one clear primary action; secondary actions are visually quieter; labels describe outcomes.
- **Inputs:** persistent visible/programmatic labels, validation near the field, preserve valid input after errors.
- **Selects:** use understandable option labels and retain current context.
- **Navigation:** clear current location, predictable back/forward behaviour and semantic links/buttons.
- **Cards and panels:** use boundaries only where they clarify grouping; avoid nesting panels without information hierarchy.
- **Dialogs and popovers:** remain connected to their trigger, respect viewport space and support Escape/focus return.
- **Tables and lists:** preserve readable labels, alignment and responsive overflow handling.
- **Icons:** use the typed first-party SVG registry in `Components/Icons/`; icon-only controls require accessible names.
- **Feedback:** keep errors, success and loading local to the affected section or operation.
- **Skeletons:** match final layout and appear only for initial/substantial loads; do not replace confirmed content during background refresh.
- **Forms:** explain constraints before submission and preserve recoverable user input.
- **Destructive actions:** explain impact and require confirmation when consequential.

### Administrator MFA surface

The global administrator MFA gate is a full-viewport page state, not a dashboard card, modal or nested settings panel.

- Keep the surface flat and monochrome, with no dashboard navigation shell, sidebar or layered card containers.
- Use the reusable `TwoFactorMenu` UI component for presentation. `AdminMfaGate` owns the enrollment, verification, recovery and server-request state; the Rust API remains authoritative for identity and verification.
- Keep the three steps explicit: authenticator setup, code verification and one-time recovery-code saving. Use the shared odometer for the step number.
- Render the QR code from the server-provided `otpauth_uri`; keep the manual setup key available as an accessible fallback.
- Reuse the existing `Particles` pointer-reactive dot field as a decorative, full-screen background. Reuse `Watcher` only in its quiet pointer-following mode; decorative elements must not intercept input or obscure content.
- When six digits are entered, roll the complete code into a single `TextRoll` processing state. The animation is feedback only: show the verified mark only after the server confirms the code. A rejected or unavailable request must never display a success mark.
- Recovery codes are shown once after confirmed enrollment. Provide copy/download actions and an explicit acknowledgement before moving into the admin dashboard.
- Respect reduced motion, keep the single real OTP input accessible for paste and browser autofill, and preserve keyboard focus and readable error states.

### Discord-specific presentation

- Discord owns the geometry and typography of native components; optimize labels, grouping and ordering within its constraints.
- Use shared embed builders and semantic palette helpers; do not create per-command palettes.
- Use `helpers/emoji.ts` as the sole emoji registry.
- Put the subject and primary action near the top; secondary metadata lower.
- Use ephemeral responses for private settings, consent, links, permission failures and administrative data.
- Keep provider provenance and source links clear.
- Never communicate status or provenance through color or emoji alone.
- Acknowledge each interaction exactly once and report success only after the operation is confirmed; detailed interaction contracts remain in [UX_GUIDELINES.md](UX_GUIDELINES.md).

---

## 6. Design principles

The following is the product's working principle catalogue. Principles are decision rules, not decorative slogans; apply the relevant ones and resolve conflicts in favour of user safety, accessibility, clarity and task completion.

### 6.1 Foundations and visual composition

- **Purpose before decoration** — Every element must support a user goal or communicate necessary information.
- **Clarity over cleverness** — Prefer immediately understandable interfaces over puzzles or visual tricks.
- **Simplicity** — Remove complexity that does not improve the task.
- **Consistency** — Reuse established visual and interaction patterns.
- **Hierarchy** — Make the most important information easiest to find.
- **Contrast** — Distinguish elements through meaningful differences in tone, size, weight or spacing.
- **Alignment** — Use shared edges and axes to create order.
- **Proximity** — Place related information together to communicate relationships.
- **Balance** — Distribute visual weight so the composition feels stable.
- **Proportion** — Size elements according to their importance and context.
- **Unity** — Make separate components feel like one coherent product.
- **Emphasis** — Reserve strong visual treatment for genuinely important content.
- **Repetition** — Repeat visual patterns to establish familiarity.
- **Rhythm** — Use repeated spacing and hierarchy to guide scanning.
- **Whitespace** — Let empty space separate, group and prioritize content.
- **Scale** — Use size differences to express hierarchy, not decoration.
- **Figure and ground** — Keep foreground content distinguishable from its background.
- **Closure** — Use grouping and partial structure only when the relationship remains clear.
- **Continuity** — Align related elements along paths that guide perception.
- **Common region** — Group related content with a shared boundary when proximity is insufficient.
- **Common fate** — Coordinate movement only when elements genuinely share a state or relationship.
- **Simplicity of form** — Prefer stable, recognizable shapes over unnecessary ornament.
- **Optical balance** — Correct visual weight when mathematical centring looks wrong.
- **Restraint** — Use effects, colors, borders and emphasis sparingly.
- **Timelessness** — Prefer durable patterns over short-lived novelty.
- **Integrity** — Visual presentation must accurately represent the underlying capability and state.
- **Purposeful variation** — Vary patterns only when the difference carries meaning.

### 6.2 Usability and interaction

- **Visibility of system status** — Keep users informed about real progress and current state.
- **Match to the real world** — Use familiar language and natural ordering.
- **User control and freedom** — Provide safe exits, cancellation and undo where practical.
- **Consistency and standards** — Follow established product and platform conventions.
- **Error prevention** — Make invalid or destructive actions difficult to trigger accidentally.
- **Recognition over recall** — Keep choices and context visible rather than requiring memory.
- **Flexibility and efficiency** — Support both discoverable basic use and efficient repeat workflows.
- **Aesthetic minimalism** — Exclude information that does not help the current task.
- **Error recovery** — Explain the issue and provide a concrete next step.
- **Help and documentation** — Provide contextual assistance when the interface cannot explain itself.
- **Affordance** — Make an element's possible action understandable from its form.
- **Signifiers** — Show where and how an interaction can happen.
- **Mapping** — Make controls correspond naturally to their effects.
- **Feedback** — Confirm input and state changes promptly.
- **Constraints** — Prevent invalid operations through appropriate limits.
- **Discoverability** — Make important features findable without guesswork.
- **Predictability** — Keep similar actions behaving similarly.
- **Reversibility** — Make actions recoverable when their consequences permit it.
- **Progressive disclosure** — Reveal advanced complexity only when it becomes relevant.
- **Direct manipulation** — Let users act on visible objects with immediate feedback.
- **Forgiveness** — Account for accidental input and recoverable mistakes.
- **Interaction cost** — Minimize unnecessary clicks, steps and repeated decisions.
- **State clarity** — Distinguish selected, pending, disabled, complete and failed states.
- **Honest loading** — Never fabricate progress or success.
- **Local feedback** — Keep status near the operation that caused it.
- **Context preservation** — Retain relevant user input and navigation context after recoverable errors.
- **Safe defaults** — Choose defaults that minimize unintended consequences.
- **Least surprise** — Avoid hidden behaviour and unexpected side effects.
- **Idempotent intent** — Prevent repeated input from accidentally duplicating consequential operations.
- **Explicit commitment** — Make consequential changes clear before they are applied.

### 6.3 Information architecture and content

- **User-centred design** — Base decisions on user goals, constraints and observed needs.
- **Task orientation** — Organize surfaces around the work users came to complete.
- **Information architecture** — Group and label content in a coherent structure.
- **Information scent** — Make labels indicate where a link or control leads.
- **Progressive complexity** — Keep the basic path simple while preserving advanced capability.
- **Content hierarchy** — Put the subject, decision and next action before secondary metadata.
- **Plain language** — Prefer concrete words and short sentences.
- **Scannability** — Use meaningful headings, grouping and concise labels.
- **Content density** — Match information volume to the task and available space.
- **Contextual relevance** — Show information that helps the current decision.
- **Provenance** — Distinguish provider facts, community submissions and inferred relationships.
- **Data integrity** — Preserve the meaning and accuracy of displayed information.
- **Freshness clarity** — Distinguish live, cached, stale and unavailable data.
- **Empty-state honesty** — Show an empty state only after a successful empty result.
- **Error-state honesty** — Never disguise a failed request as an empty result.
- **Progressive summarization** — Show essential facts first and details on demand.
- **Consistent terminology** — Use the same name for the same concept across surfaces.
- **Localization readiness** — Allow for text expansion and locale-specific formats.
- **Content-first design** — Design for real titles, long names, missing data and variable content.

### 6.4 Layout and responsive design

- **Grid discipline** — Align content to a deliberate layout system.
- **Spacing rhythm** — Reuse a coherent spacing scale.
- **Content-first layout** — Let real content determine component constraints.
- **Fluid sizing** — Use flexible dimensions with sensible bounds.
- **Responsive composition** — Recompose layouts for available space instead of merely shrinking them.
- **Mobile-first constraints** — Preserve essential tasks under the tightest viewport constraints.
- **Progressive enhancement** — Keep core functionality available when advanced capabilities are absent.
- **Intrinsic resilience** — Let content wrap and tracks shrink without overflow.
- **Reading order** — Keep DOM, visual and keyboard order coherent.
- **Density control** — Reflow or remove secondary content before making text too small.
- **Edge consistency** — Keep page gutters and component boundaries deliberate.
- **Baseline alignment** — Align text and icons to shared typographic baselines.
- **Safe-area awareness** — Respect device insets around fixed or edge-bound surfaces.
- **Viewport awareness** — Keep dialogs, menus and popovers within the visible area.
- **No forced grid fill** — Do not add empty cards merely to make columns look balanced.

### 6.5 Typography and color

- **Typographic hierarchy** — Use type size, weight and spacing to express content roles.
- **Readability** — Make continuous text comfortable at actual device sizes.
- **Legibility** — Keep glyphs distinguishable and avoid overly compressed styling.
- **Measure** — Limit line length to a comfortable reading width.
- **Line-height** — Give text enough vertical space for its size and density.
- **Font restraint** — Use a small number of purposeful font roles.
- **Numerical clarity** — Use tabular numerals for comparable values.
- **Semantic color** — Give color a stable meaning.
- **Contrast compliance** — Maintain accessible text and control contrast.
- **Color independence** — Never communicate meaning by color alone.
- **Palette restraint** — Keep decorative color subordinate to content.
- **Surface hierarchy** — Use subtle surface changes to express depth and grouping.
- **Optical correction** — Adjust apparent alignment where glyph geometry demands it.
- **Text resilience** — Support zoom, wrapping and longer translated strings.
- **No color-only focus** — Pair focus and selection with clear shape or outline changes.

### 6.6 Accessibility and inclusion

- **Perceivable** — Present information in ways users can perceive.
- **Operable** — Make controls usable with supported input methods.
- **Understandable** — Keep content and behaviour comprehensible and predictable.
- Use semantic structures that work with assistive technologies.
- **Keyboard access** — Make every essential action operable without a pointer.
- **Visible focus** — Clearly identify the active keyboard target.
- **Semantic structure** — Use appropriate elements, roles, labels and relationships.
- **Accessible names** — Give controls understandable programmatic names.
- **Alternative text** — Describe informative images and mark decorative imagery appropriately.
- **Motion sensitivity** — Respect reduced-motion preferences.
- **Target sizing** — Make interactive targets large enough and sufficiently separated.
- **Text resizing** — Preserve function when text is enlarged.
- **Input assistance** — Explain errors and how to correct them.
- **Cognitive accessibility** — Reduce avoidable memory and decision burdens.
- **Inclusive defaults** — Consider varied abilities and contexts from the start.
- **No hover dependency** — Make all essential information and actions available without hover.
- **Focus management** — Move and restore focus intentionally for dialogs and navigation drawers.
- **Status announcements** — Expose asynchronous changes to assistive technology when appropriate.
- **Flashing restraint** — Avoid content that risks triggering photosensitive reactions.
- **Accessible authentication** — Avoid unnecessary cognitive or physical barriers.

### 6.7 Motion, animation and sensory feedback

- **Purposeful motion** — Animate only to communicate a state or spatial relationship.
- **Continuity** — Preserve context as an element changes location or state.
- **Temporal hierarchy** — Give transitions enough time to be understood without slowing work.
- **Motion restraint** — Do not let animation compete with content.
- **Reduced motion** — Offer an equivalent experience with nonessential motion removed.
- **Spatial consistency** — Make motion originate from plausible positions.
- **Interruptibility** — Let new input supersede an ongoing transition.
- **Performance** — Keep motion smooth without compromising responsiveness.
- **No fake feedback** — Never imply an operation completed when it did not.
- **No layout thrash** — Prefer transform/opacity and reserve layout space.
- **Attention economy** — Avoid repeatedly animating unchanged information.
- **Sensory consent** — Sound and other sensory feedback must be optional, controllable and nonessential.
- **Predictable sound** — Use consistent sound roles and avoid surprise playback.
- **Layer discipline** — Keep decorative scene motion behind functional content.
- **Animation fallback** — Preserve meaning and task completion without animation.

### 6.8 Product, privacy, security and resilience

- **Privacy by design** — Collect and expose only the data necessary for the feature.
- **Security by design** — Treat identity, permission and trust boundaries as first-class constraints.
- **Least privilege** — Expose only the actions and data a user is authorized to access.
- **Server authority** — Never treat hidden UI controls as access control.
- **Multi-guild isolation** — Never allow one guild's private state to appear in another guild's context.
- **Data minimization** — Avoid retaining information without a defined product need.
- **Graceful degradation** — Preserve essential functionality when optional services fail.
- **Resilience** — Communicate failures and provide safe recovery.
- **Performance perception** — Make actual responsiveness and status clear.
- **Resource awareness** — Keep decorative rendering bounded and optional.
- **Failure containment** — Keep one feature or guild failure from unnecessarily disrupting unrelated work.
- **Trust transparency** — Distinguish verified facts, estimates, cached data and unavailable sources.
- **No dark patterns** — Do not manipulate users into actions through deceptive hierarchy or friction.
- **No deceptive urgency** — Do not manufacture scarcity, pressure or countdowns.
- **User agency** — Keep choices understandable and consequential actions explicit.
- **Platform respect** — Follow the constraints and conventions of Discord, browsers and operating systems.

### 6.9 Design-system and engineering principles

- **Single source of truth** — Define shared decisions once and consume them everywhere.
- **Tokenization** — Centralize repeated visual values as semantic tokens.
- **Composition** — Build complex interfaces from focused, reusable components.
- **Encapsulation** — Keep component styling and behaviour scoped to clear responsibilities.
- **Separation of concerns** — Keep content, state, presentation and authorization distinct.
- **Reuse with intent** — Share patterns when the underlying behaviour is genuinely shared.
- **Avoid premature abstraction** — Do not create generic systems for a single isolated use.
- **Minimal surface area** — Keep components and APIs as small as the task permits.
- **Predictable contracts** — Make inputs, outputs and states explicit.
- **Source alignment** — Keep documentation, tokens and implementation synchronized.
- **Traceability** — Make important design decisions and their implementation locations discoverable.
- **Testability** — Keep visual and interaction rules verifiable.
- **Maintainability** — Prefer understandable patterns over clever but fragile constructions.
- **Performance budgets** — Bound asset size, rendering work and unnecessary re-renders.
- **Progressive enhancement** — Make the basic experience work before adding optional effects.
- **No hidden coupling** — Avoid components that depend on undocumented global assumptions.

---

## 7. Rendering, imagery and iconography

### 7.1 Web rendering

- Semantic HTML and React own layout, text, focus, selection and controls.
- Three.js/WebGPU is a decorative visual layer only; it must never replace accessible HTML or carry essential information.
- Renderer selection is WebGPU-first, then WebGL2, then static SVG fallback as implemented by `Components/Three/`.
- Reduced motion and narrow viewports suppress nonessential scene rendering.
- Cap pixel ratio and pause rendering when the document is hidden.
- GPU failure must not prevent dashboard use.

### 7.2 Images and assets

- Use images only when they add information, identity or useful atmosphere.
- Preserve aspect ratio and define an intentional crop.
- Provide intrinsic dimensions or aspect-ratio space to avoid layout shifts.
- Use descriptive alt text for informative imagery; empty alt for decorative imagery.
- Do not use stock imagery as filler or text baked into images as interface copy.
- Prefer local, licensed or explicitly approved assets; record attribution where required.
- Optimize images for their actual display size and avoid shipping oversized source assets.

### 7.3 Icons

- Dashboard icons come from the first-party typed SVG registry under `web/frontend/src/Components/Icons/`.
- Use consistent stroke weight, optical size and semantic meaning.
- Icon-only controls require accessible names.
- Do not introduce emoji glyphs into the dashboard as icon replacements.
- Discord emoji come from `helpers/emoji.ts`; embed colors come from the existing semantic helpers.

---

## 8. Quality and acceptance checklist

A UI change is ready only when the applicable checks below are satisfied:

- [ ] The task and primary action are immediately understandable.
- [ ] Shared tokens and components are reused; exceptions are justified.
- [ ] Typography, contrast, line length and hierarchy remain readable.
- [ ] Layout uses deliberate alignment, spacing and responsive reflow.
- [ ] No horizontal overflow at supported narrow widths.
- [ ] Keyboard navigation, visible focus and accessible names work.
- [ ] Touch targets are usable and no essential interaction depends on hover.
- [ ] Loading, empty, stale, error, success and disabled states are truthful where applicable.
- [ ] Consequential actions have suitable confirmation and safe recovery.
- [ ] Reduced-motion preferences are respected.
- [ ] Decorative WebGPU/Three rendering has a static fallback and cannot block functionality.
- [ ] Protected operations are authorized server-side and guild-scoped.
- [ ] Discord embed colors and emoji use their central registries.
- [ ] No remote font, unnecessary tracker, fake progress or decorative clutter was introduced.
- [ ] Documentation and `assets/` diagrams match the shipped implementation.

## 9. Source map

| Concern | Implementation |
|---|---|
| Shared color, shape, spacing and target tokens | `web/frontend/src/components/visual/Tokens.ts` |
| Font roles and type scale | `web/frontend/src/components/visual/Typography.ts` |
| Motion durations and easing | `web/frontend/src/components/visual/Motion.ts` |
| Local font declarations | `web/frontend/src/components/visual/fonts.ts` (`next/font/local`) |
| Tailwind theme, global variables, component layer and shell layout | `web/frontend/src/components/visual/styles.css` |
| Responsive breakpoints and component reflow | `web/frontend/src/components/visual/styles.css` |
| Theme and provider | `web/frontend/src/components/visual/ThemeProvider.tsx` |
| Dashboard icons | `web/frontend/src/Components/Icons/` |
| Discord semantic colors | `helpers/runtime/color-palette.ts`, `helpers/embeds/core.ts` |
| Discord emoji | `helpers/emoji.ts` |
| Interaction and Discord UX contracts | `docs/UX_GUIDELINES.md` |

## 10. External research and references

These sources are research indexes and examples, not authorities that override Lemegeton's product constraints or implementation evidence. Catalogue counts and feature claims below are attributed to the supplied reference screenshot and have not been independently verified.

- [shadcn Design](https://shadcn.io/design) — brand-oriented DESIGN.md examples.
- [DesignMD](https://designmd.app) — style-file catalogue and format inspiration.
- [oh-my-design](https://oh-my-design.kr) — sourced real-world design-system values.
- [DesignMD Pro](https://designmdpro.app) — curated design systems and MCP-oriented access.
- [Web Design Hot](https://webdesignhot.com/design.md) — installable website design specifications.
- [designmd.co](https://designmd.co) — design systems, blocks and motion patterns.
- [OpenDesignMD](https://opendesignmd.com) — open design files and visual examples.
- [Inspo MCP](https://inspomcp.dev) — real desktop/mobile site references.
- [FreeDesignMD](https://freedesignmd.com) — design systems and React component examples.
- [Diagram Design](https://github.com/cathrynlavery/diagram-design) — editorial diagrams, clear hierarchy, precise geometry and self-contained SVG references.
- [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/) — accessibility requirements and success criteria.
- [Nielsen Norman Group usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) — established usability heuristics.
---

**Rule:** When in doubt, choose the option that is clearer, more accessible, more honest about state, safer for guild data, and simpler to maintain.
