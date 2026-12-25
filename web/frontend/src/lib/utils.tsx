import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import React from "react";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatChapterNumber(value: string | number | null | undefined): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const m = /^(\d+)(?:\.(\d*))?$/.exec(raw);
  if (!m) return raw;
  const int = m[1].replace(/^0+(?=\d)/, "");
  const frac = m[2];
  if (frac === undefined || frac === "" || /^0+$/.test(frac)) return int;
  return `${int}.${frac}`;
}

export function formatVolumeDisplay(
  volume: number | string | null | undefined,
  volumeDisplay?: string | null,
): string {
  if (volumeDisplay && volumeDisplay.trim()) {
    const trimmed = volumeDisplay.trim();
    if (!/^\d{4,}$/.test(trimmed)) {
      return trimmed;
    }
  }
  if (volume == null || volume === "") return "";
  const num = typeof volume === "number" ? volume : parseFloat(String(volume));
  if (isNaN(num)) return String(volume);
  if (num >= 1000) {
    const val = num / 1000;
    return parseFloat(val.toFixed(4)).toString();
  }
  return num.toString();
}

/**
 * Extract a 4-digit publication year from a value that may be a bare year
 * ("2023"), an ISO date ("2018-12-03"), a number, or a Date-like string.
 *
 * Why not `new Date(value).getFullYear()`? Passing a bare year or a date-only
 * string to `new Date()` parses it as UTC midnight, and `getFullYear()` then
 * reads it in the LOCAL timezone. For anyone west of UTC (all of the Americas)
 * `new Date("2023").getFullYear()` returns 2022 — the "year is off by one" bug.
 * Pulling the first 4-digit run out of the string is timezone-proof and handles
 * every format we store.
 */
export function extractYear(
  value: string | number | null | undefined,
): number | null {
  if (value == null) return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? Math.trunc(value) : null;
  }
  const match = String(value).match(/\d{4}/);
  return match ? parseInt(match[0], 10) : null;
}

// Only Next.js App Router pages belong here. Backend redirect endpoints such as
// /invite, /github and /issues are actions, not frontend pages.
const PAGE_ROUTES =
  "community-guidelines|copyright-complaints|custom-roles|dashboard|dmca|how-it-works|login|privacy-policy|status|terms-of-service";

export const PAGE_LINK_PATTERN = `(^|[\\s(\\[{<>"'=:,;|])(\\/(?:${PAGE_ROUTES})(?![\\w-])(?:[/?#][^\\s<>"{}|\\\\^\`[\\]]*[^\\s<>"{}|\\\\^\`[\\].,!?;:)']|\\/)?)`;

const PAGE_LINK_RE = new RegExp(PAGE_LINK_PATTERN, "g");

export const withPageLinks = (parts: string[]): string[] =>
  parts.flatMap((part, i) => {
    if (i % 2) return part;
    const out: string[] = [];
    let last = 0;
    for (const m of part.matchAll(PAGE_LINK_RE)) {
      const at = m.index + m[1].length;
      out.push(part.slice(last, at), m[2]);
      last = at + m[2].length;
    }
    out.push(part.slice(last));
    return out;
  });

export const absolutePageLinks = (parts: string[], origin: string) =>
  withPageLinks(parts)
    .map((part, i) => (i % 2 && part[0] === "/" ? origin + part : part))
    .join("");

/**
 * Renders lock description text with support for markdown-style images and links
 * - [image](url) renders as an image
 * - [text](url) renders as a clickable link
 */
export function renderLockDescription(text: string): React.ReactNode {
  if (!text) return null;
  // Split by markdown images, markdown links, and bare URLs
  const parts = withPageLinks(
    text.split(/(\[image\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s<>)"]+)/g),
  );
  return parts.map((part, i) => {
    if (!part) return null;
    const imageMatch = part.match(/^\[image\]\(([^)]+)\)$/);
    if (imageMatch) {
      return (
        <img
          key={i}
          src={imageMatch[1]}
          alt=""
          className="max-w-full rounded-lg mt-2 mb-2 border border-border/20"
        />
      );
    }
    const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      return (
        <a
          key={i}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-indigo-400 hover:text-indigo-300 hover:underline cursor-pointer"
        >
          {linkMatch[1]}
        </a>
      );
    }
    // Auto-linkify bare URLs
    if (i % 2) {
      return (
        <a
          key={i}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="text-indigo-400 hover:text-indigo-300 hover:underline cursor-pointer break-all"
        >
          {part}
        </a>
      );
    }
    return <span key={i}>{part}</span>;
  });
}
