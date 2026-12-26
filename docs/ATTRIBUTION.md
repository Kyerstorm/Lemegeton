# Design References and Attribution

This page credits the external design, interface, interaction, motion, and documentation references that inform the project's creative direction. These acknowledgements describe inspiration, not a claim that the referenced organisations or creators contributed to Lemegeton's implementation or endorse the project.

## Visual identity and interface systems

- [Nothing OS](https://nothing.tech/nothing-os) — restrained monochromatic visual language, typography, iconography, hierarchy, and purposeful motion.
- [COSS UI](https://coss.com/ui) — accessible, composable interface components and cohesive design-system structure.
- [pqoqubbw/icons](https://github.com/pqoqubbw/icons) — carefully crafted animated icons and meaningful motion feedback.

## Interaction and component craft

- [Dqnamo Kitchen](https://www.dqnamo.com/kitchen) — tactile button studies, physical-feeling controls, receipt-style feedback, and focused component experiments.
- [bencho.dev](https://bencho.dev) — interactive React components, micro-interactions, and detail-oriented interface behaviour.
- [ReactVibe](https://reactvibe.com/docs) — motion-first React components, UI blocks, and expressive interaction patterns.
- [Synsation UI](https://www.youtube.com/@synsation) — UX/UI and product-design commentary used as a design reference.

## Authentication and number motion

- [Ignix UI](https://github.com/mindfiredigital/ignix-ui) — the three-stage authenticator setup progression and restrained step transitions, adapted from its MIT-licensed two-factor setup template.
- [input-otp](https://github.com/guilhermerodz/input-otp) — MIT-licensed React OTP input engine for accessible single-field semantics, native keyboard and selection handling, paste support and platform autofill; Lemegeton renders its own visual slots.
- [devl COSS UI Code Entry](https://devl.dev/components/code-entry) — the six-slot OTP interaction, moving focus indicator, invalid-code feedback and verified-state transition, adapted from its MIT-licensed copy-paste component.
- [Magic UI Number Ticker](https://magicui.design/docs/components/number-ticker) — the spring-driven, reduced-motion-aware number animation adapted for Lemegeton's shared odometer.

The referenced visual patterns are implemented locally. The `input-otp` package is the MFA screen's only external OTP input primitive; its MIT licence applies to the package.

## Motion and real-time graphics

- [ShaderGradient](https://shadergradient.co) · [source repository](https://github.com/ruucm/shadergradient) — moving 3D gradients and shader-based visual treatments.
- [Vercel Labs](https://vercel.com/labs), especially [vgpu](https://github.com/vercel-labs/vgpu) — experimental graphics, WebGPU, shader, and 3D scene work.
- [Animmaster](https://www.animmasterlib.dev/) · [documentation repository](https://github.com/Animmaster/docs) — reusable animation patterns, motion components, and frontend animation workflows.

## Documentation and diagrams

- [diagram-design by Cathryn Lavery](https://github.com/cathrynlavery/diagram-design) — editorial architecture diagrams, workflow and data-flow composition, typography, spacing, hierarchy, and SVG craft.

## Additional research and accessibility references

- [shadcn Design](https://shadcn.io/design), [DesignMD](https://designmd.app), [oh-my-design](https://oh-my-design.kr), [DesignMD Pro](https://designmdpro.app), [Web Design Hot](https://webdesignhot.com/design.md), [designmd.co](https://designmd.co), [OpenDesignMD](https://opendesignmd.com), [Inspo MCP](https://inspomcp.dev) and [FreeDesignMD](https://freedesignmd.com) — design-system examples, catalogues and implementation research.
- [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/) — accessibility requirements and success criteria.
- [Nielsen Norman Group](https://www.nngroup.com/articles/ten-usability-heuristics/) — usability heuristics and evaluation methods.

## Third-party rights

All names, marks, code, assets, and other materials remain the property of their respective owners. This acknowledgement does not change any source project's licence or terms, grant permission to reuse third-party material, or imply endorsement, sponsorship, or affiliation. Any direct reuse must follow the original source's applicable licence and attribution requirements.

Lemegeton's own implementation, branding, and original assets remain governed by this repository's licence and notices.
