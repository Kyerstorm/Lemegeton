"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useReducedMotion } from "../Hooks/useReducedMotion";

export interface OdometerNumberProps {
  value: number;
  className?: string;
  locale?: string;
  prefix?: string;
  suffix?: string;
  /** @deprecated Odometer values are always displayed as whole numbers. */
  maximumFractionDigits?: number;
  /** @deprecated Odometer values are always displayed as whole numbers. */
  minimumFractionDigits?: number;
  duration?: number;
}

type Direction = -1 | 0 | 1;
type RenderedPart = { key: string; character: string; digit?: number };

function OdometerDigit({
  digit,
  direction,
  reducedMotion,
  duration,
}: {
  digit: number;
  direction: Direction;
  reducedMotion: boolean;
  duration: number;
}) {
  const [position, setPosition] = useState(digit + 10);
  const positionRef = useRef(digit + 10);
  const [normalizing, setNormalizing] = useState(false);

  useEffect(() => {
    if (reducedMotion || direction === 0) {
      const next = digit + 10;
      positionRef.current = next;
      setPosition(next);
      return;
    }

    const currentDigit = ((positionRef.current % 10) + 10) % 10;
    const delta = direction > 0
      ? (digit - currentDigit + 10) % 10
      : -((currentDigit - digit + 10) % 10);
    const next = positionRef.current + delta;
    positionRef.current = next;
    setPosition(next);
  }, [digit, direction, reducedMotion]);

  const normalize = () => {
    if (position >= 10 && position < 20) return;
    const next = digit + 10;
    positionRef.current = next;
    setNormalizing(true);
    setPosition(next);
    requestAnimationFrame(() => setNormalizing(false));
  };

  return (
    <span className="odometer-digit" aria-hidden="true">
      <span
        className="odometer-wheel"
        onTransitionEnd={event => {
          if (event.propertyName === "transform") normalize();
        }}
        style={{
          transform: `translate3d(0, -${(position / 30) * 100}%, 0)`,
          transitionDuration: reducedMotion || normalizing ? "0ms" : `${duration}ms`,
        }}
      >
        {Array.from({ length: 30 }, (_, index) => (
          <span key={index}>{index % 10}</span>
        ))}
      </span>
    </span>
  );
}

export function OdometerNumber({
  value,
  className = "",
  locale = "en-US",
  prefix = "",
  suffix = "",
  duration = 240,
}: OdometerNumberProps) {
  const reducedMotion = useReducedMotion();
  const wholeValue = Math.round(value);
  const previousValue = useRef(wholeValue);
  const direction: Direction = wholeValue > previousValue.current
    ? 1
    : wholeValue < previousValue.current
      ? -1
      : 0;

  useEffect(() => {
    previousValue.current = wholeValue;
  }, [wholeValue]);

  if (!Number.isFinite(value)) {
    return <span className={className} aria-label="Unavailable">—</span>;
  }

  const formatter = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  });
  const parts = formatter.formatToParts(wholeValue);
  const label = prefix + formatter.format(wholeValue) + suffix;
  const digitCountAfter = (index: number) => parts
    .slice(index + 1)
    .reduce((count, part) => count + (part.type === "integer"
      ? [...part.value].filter(character => /\d/.test(character)).length
      : 0), 0);

  const rendered: RenderedPart[] = parts.flatMap((part, partIndex) => {
    if (part.type !== "integer") {
      return [...part.value].map((character, characterIndex) => ({
        key: `${part.type}-${partIndex}-${characterIndex}`,
        character,
      }));
    }

    const after = digitCountAfter(partIndex);
    return [...part.value].map((character, characterIndex) => ({
      key: `${part.type}-${after + part.value.length - characterIndex - 1}`,
      character,
      digit: Number(character),
    }));
  });

  return (
    <span
      className={["odometer-number", "font-numeric", className].filter(Boolean).join(" ")}
      aria-label={label}
      style={{ "--odometer-duration": `${duration}ms` } as CSSProperties}
    >
      <span className="sr-only">{label}</span>
      <span aria-hidden="true">
        {prefix}
        {rendered.map(part => (
          part.digit === undefined
            ? <span className="odometer-separator" key={part.key}>{part.character}</span>
            : <OdometerDigit
                key={part.key}
                digit={part.digit}
                direction={direction}
                reducedMotion={reducedMotion}
                duration={duration}
              />
        ))}
        {suffix}
      </span>
    </span>
  );
}

export interface SlidingNumberProps extends OdometerNumberProps {}

export function SlidingNumber(props: SlidingNumberProps) {
  return <OdometerNumber {...props} />;
}
