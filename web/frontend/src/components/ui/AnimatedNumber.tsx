"use client";

import { durationOdometerMs } from "@/components/visual/Motion";
import { OdometerNumber } from "@/components/ui/SlidingNumber";

export interface AnimatedNumberProps {
  value: number | null | undefined;
  prefix?: string;
  suffix?: string;
  className?: string;
  duration?: number;
   
  maximumFractionDigits?: number;
}

export function AnimatedNumber({
  value,
  prefix = "",
  suffix = "",
  className = "",
  duration = durationOdometerMs,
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
