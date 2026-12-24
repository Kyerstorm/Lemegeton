"use client";

import type { CSSProperties } from "react";

const DEFAULT_SIGNATURE_EASING = "cubic-bezier(0.2, 0.2, 0.8, 0.9)";

export type SignatureProps = {
  word?: string;
  path?: string;
  viewBox?: string;
  size?: number | string;
  strokeWidth?: number;
  duration?: number | string;
  delay?: number | string;
  easing?: string;
  className?: string;
  ariaLabel?: string;
};

function toCssTime(value: number | string): string {
  return typeof value === "number" ? `${value}s` : value;
}

export function Signature({
  word = "Lemegeton",
  path,
  viewBox,
  size = "100%",
  strokeWidth = 10,
  duration = 2.8,
  delay = 0,
  easing = DEFAULT_SIGNATURE_EASING,
  className,
  ariaLabel,
}: SignatureProps) {
  const width = typeof size === "number" ? `${size}px` : size;
  const style: CSSProperties = { width, height: "auto" };
  const animationStyle: CSSProperties = {
    animationDelay: toCssTime(delay),
    animationDuration: toCssTime(duration),
    animationTimingFunction: easing,
    animationFillMode: "forwards",
  };

  return (
    <svg
      aria-hidden={ariaLabel ? undefined : true}
      aria-label={ariaLabel}
      className={["block overflow-visible", className].filter(Boolean).join(" ")}
      role={ariaLabel ? "img" : undefined}
      style={style}
      viewBox={viewBox ?? (path ? "0 0 900 460" : "0 0 820 160")}
    >
      {path ? (
        <path
          className="dqnamo-signature-stroke"
          d={path}
          pathLength={1}
          style={{ ...animationStyle, strokeWidth }}
        />
      ) : (
        <text
          className="dqnamo-signature-word"
          x="18"
          y="118"
          fontSize="110"
          textLength="780"
          lengthAdjust="spacingAndGlyphs"
          style={animationStyle}
        >
          {word}
        </text>
      )}
    </svg>
  );
}
