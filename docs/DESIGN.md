# Lemegeton 3.0 Design System

> Visual design authority for Lemegeton 3.0: tokens, typography, layout, responsive behaviour, components and motion.

**Status:** Active  
**Applies to:** Discord commands, embeds, components, media presentations, scheduled deliveries, web dashboard, public web pages, responsive layouts, icons, motion and sensory feedback.  
**Implementation baseline:** `lemegeton-v3` · **Project version:** 3.0  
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

- Design around the task. Remove decoration and complexity that do not help users complete it.
- Use clear hierarchy, restrained colour, consistent spacing and readable typography.
- Prefer the existing component, token and interaction patterns; justify exceptions.
- Keep content, metadata and source provenance accurate. Never imply an unverified capability is available.
- Preserve context and user input across navigation and recoverable errors.
- Make every essential action work with keyboard, touch and assistive technology.
- Keep layouts responsive without shrinking text or hiding primary actions.
- Use motion only when it explains a state or relationship. Respect reduced motion and never animate from zero scale.
- Show honest loading, stale, empty, unavailable, denied and error states.
- Keep Discord and dashboard behaviour consistent while respecting each platform's native controls.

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

## 8. Quality and acceptance

PR acceptance checks are maintained in the root [Contributor checklist](../CONTRIBUTOR_CHECKLIST.md).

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
