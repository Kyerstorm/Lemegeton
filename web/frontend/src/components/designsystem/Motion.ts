export const motion = {
  duration: {
    instant: "0ms",
    fast: "120ms",
    normal: "160ms",
    slow: "220ms",
    exit: "110ms",
    odometer: "240ms",
  },
  durationMs: { count: 240 },
  easing: {
    standard: "cubic-bezier(.2,.8,.2,1)",
    enter: "cubic-bezier(.16,1,.3,1)",
    exit: "cubic-bezier(.4,0,1,1)",
    move: "cubic-bezier(.45,0,.2,1)",
    arc: "cubic-bezier(.22,.68,.18,1)",
  },
  stagger: { step: "35ms", maximum: 5 },
  blur: { iconTransition: "2px" },
  interaction: { pressedScale: 0.97, hoverLift: "2px", arcHeight: "8px" },
} as const;
