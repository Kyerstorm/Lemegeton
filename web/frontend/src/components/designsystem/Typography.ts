export const typography = {
  sans: "var(--font-ui)",
  display: "var(--font-display)",
  mono: "var(--font-mono)",
  numeric: "var(--font-numeric)",
  pixel: "var(--font-pixel)",
  braille: "var(--font-braille)",
  features: '"kern" 1, "liga" 1',
  numericFeatures: '"kern" 1, "tnum" 1, "lnum" 1',
  kerning: "normal",
  lineHeight: { body: 1.55, compact: 1.15, reading: 1.7 },
  size: { caption: "10px", small: "12px", body: "14px", heading: "clamp(29px, 3vw, 42px)" },
} as const;
