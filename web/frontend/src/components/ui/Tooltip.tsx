"use client";

import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

interface TooltipPosition {
  left: number;
  top: number;
  placement: "top" | "bottom";
}

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const tooltipId = useId();
  const hideTimer = useRef<number | null>(null);
  const animationFrame = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [rendered, setRendered] = useState(false);
  const [position, setPosition] = useState<TooltipPosition | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  useEffect(() => () => {
    if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
    if (animationFrame.current !== null) window.cancelAnimationFrame(animationFrame.current);
  }, []);

  useLayoutEffect(() => {
    if (!rendered || !triggerRef.current) return;

    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;

      const safeTop = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--safe-top")) || 0;
      const safeLeft = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--safe-left")) || 0;
      const safeRight = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--safe-right")) || 0;
      const maxWidth = Math.min(240, window.innerWidth - safeLeft - safeRight - 16);
      const halfWidth = maxWidth / 2 + 8;
      const center = rect.left + rect.width / 2;
      const left = Math.max(
        safeLeft + halfWidth,
        Math.min(window.innerWidth - safeRight - halfWidth, center),
      );
      const placement = rect.top >= safeTop + 56 ? "top" : "bottom";
      const top = placement === "top" ? rect.top - 8 : rect.bottom + 8;
      setPosition({ left, top, placement });
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [rendered]);

  const show = () => {
    if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
    if (animationFrame.current !== null) window.cancelAnimationFrame(animationFrame.current);
    setRendered(true);
    animationFrame.current = window.requestAnimationFrame(() => setOpen(true));
  };

  const hide = () => {
    if (animationFrame.current !== null) window.cancelAnimationFrame(animationFrame.current);
    setOpen(false);
    if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setRendered(false), 120);
  };

  const onPointerEnter = (event: PointerEvent<HTMLSpanElement>) => {
    if (
      event.pointerType === "mouse" &&
      window.matchMedia("(hover: hover) and (pointer: fine)").matches
    ) {
      show();
    }
  };

  const onFocus = (event: FocusEvent<HTMLSpanElement>) => {
    if (event.target instanceof HTMLElement && event.target.matches(":focus-visible")) {
      show();
    }
  };

  const onBlur = (event: FocusEvent<HTMLSpanElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      hide();
    }
  };

  const child = isValidElement(children)
    ? cloneElement(children as ReactElement<{ "aria-describedby"?: string }>, {
        "aria-describedby": [
          (children as ReactElement<{ "aria-describedby"?: string }>).props["aria-describedby"],
          tooltipId,
        ].filter(Boolean).join(" "),
      })
    : children;

  return (
    <span
      ref={triggerRef}
      className="ui-tooltip"
      onPointerEnter={onPointerEnter}
      onPointerLeave={event => {
        if (event.pointerType === "mouse") hide();
      }}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      {child}
      {mounted && position && rendered
        ? createPortal(
            <span
              id={tooltipId}
              role="tooltip"
              className="ui-tooltip-popup"
              data-placement={position.placement}
              data-open={open}
              style={{ left: position.left, top: position.top }}
            >
              {label}
            </span>,
            document.body,
          )
        : null}
    </span>
  );
}
