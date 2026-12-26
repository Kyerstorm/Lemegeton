"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  useInView,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from "motion/react";

export interface OdometerNumberProps {
  value: number;
  className?: string;
  locale?: string;
  prefix?: string;
  suffix?: string;
  maximumFractionDigits?: number;
  minimumFractionDigits?: number;
  decimalPlaces?: number;
  startValue?: number;
  direction?: "up" | "down";
  delay?: number;
  duration?: number;
}

/**
 * Adapted from Magic UI Number Ticker (MIT).
 * Uses a spring-backed text update instead of rendering a React tree per frame.
 */
function NumberTicker({
  value,
  className = "",
  locale = "en-US",
  prefix = "",
  suffix = "",
  decimalPlaces = 0,
  startValue = 0,
  direction = "up",
  delay = 0,
  duration = 240,
}: OdometerNumberProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduceMotion = useReducedMotion();
  const safeValue = Number.isFinite(value) ? value : 0;
  const safeStart = Number.isFinite(startValue) ? startValue : 0;
  const from = direction === "down" ? safeValue : safeStart;
  const to = direction === "down" ? safeStart : safeValue;
  const motionValue = useMotionValue(from);
  const spring = useSpring(motionValue, {
    damping: 60,
    stiffness: Math.max(40, 100 * (240 / Math.max(80, duration))),
  });
  const inView = useInView(ref, { once: true, margin: "0px" });
  const formatter = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        minimumFractionDigits: decimalPlaces,
        maximumFractionDigits: decimalPlaces,
      }),
    [locale, decimalPlaces],
  );
  const format = useCallback(
    (number: number) =>
      prefix +
      formatter.format(Number(number.toFixed(decimalPlaces))) +
      suffix,
    [decimalPlaces, formatter, prefix, suffix],
  );

  useEffect(() => {
    if (reduceMotion) {
      motionValue.jump(to);
      spring.jump(to);
      if (ref.current) ref.current.textContent = format(to);
      return;
    }

    if (!inView) return;

    const timer = window.setTimeout(() => motionValue.set(to), delay * 1000);
    return () => window.clearTimeout(timer);
  }, [reduceMotion, inView, delay, to, motionValue, spring, format]);

  useEffect(
    () =>
      spring.on("change", latest => {
        if (ref.current) ref.current.textContent = format(latest);
      }),
    [spring, format],
  );

  if (!Number.isFinite(value)) {
    return (
      <span className={className} aria-label="Unavailable">
        —
      </span>
    );
  }

  return (
    <span
      ref={ref}
      data-slot="number-ticker"
      className={["odometer-number", "font-numeric", "tabular-nums", className]
        .filter(Boolean)
        .join(" ")}
      aria-label={format(to)}
    >
      {format(from)}
    </span>
  );
}

export function OdometerNumber(props: OdometerNumberProps) {
  return <NumberTicker {...props} />;
}

export interface SlidingNumberProps extends OdometerNumberProps {}

export function SlidingNumber(props: SlidingNumberProps) {
  return <NumberTicker {...props} />;
}
