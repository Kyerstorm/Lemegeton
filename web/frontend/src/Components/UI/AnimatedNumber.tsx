"use client";

import { motion } from "../DesignSystem/Motion";
import { OdometerNumber } from "./SlidingNumber";

export interface AnimatedNumberProps {
  value: number | null | undefined;
  prefix?: string;
  suffix?: string;
  className?: string;
  duration?: number;
  /** @deprecated Animated number values are always rounded to whole numbers. */
  maximumFractionDigits?: number;
}

export function AnimatedNumber({
  value,
  prefix = "",
  suffix = "",
  className = "",
  duration = motion.durationMs.count,
  maximumFractionDigits = 0,
}: AnimatedNumberProps) {
  if (value == null || !Number.isFinite(value)) {
    return <span className={["font-numeric", className].filter(Boolean).join(" ")}>—</span>;
  }

  return (
    <OdometerNumber
      value={value}
      prefix={prefix}
      suffix={suffix}
      className={className}
      duration={duration}
      maximumFractionDigits={maximumFractionDigits}
    />
  );
}
