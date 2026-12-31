import { randomUUID } from "node:crypto";
import type { AlbumLinkResult } from "@/helpers/integration/music/album-links.js";
import type { AlbumReviewsResult } from "@/helpers/integration/music/album-reviews.js";

export interface AlbumLookupSession {
  id: string;
  guildId: string;
  userId: string;
  title: string;
  artist: string | null;
  links: AlbumLinkResult;
  reviews: AlbumReviewsResult | null;
  createdAt: number;
}

const SESSION_TTL_MS = 15 * 60_000;
const MAX_SESSIONS = 200;
const sessions = new Map<string, AlbumLookupSession>();

function pruneSessions(now = Date.now()): void {
  for (const [id, session] of sessions) {
    if (now - session.createdAt >= SESSION_TTL_MS) sessions.delete(id);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }
}

export function createAlbumLookupSession(input: {
  guildId: string;
  userId: string;
  title: string;
  artist: string | null;
  links: AlbumLinkResult;
}): AlbumLookupSession {
  pruneSessions();
  const session: AlbumLookupSession = {
    ...input,
    id: randomUUID().replace(/-/g, ""),
    reviews: null,
    createdAt: Date.now(),
  };
  sessions.set(session.id, session);
  return session;
}

export function getAlbumLookupSession(
  id: string,
  guildId: string,
  userId: string,
): AlbumLookupSession | null {
  const session = sessions.get(id);
  if (!session) return null;
  if (Date.now() - session.createdAt >= SESSION_TTL_MS) {
    sessions.delete(id);
    return null;
  }
  if (session.guildId !== guildId || session.userId !== userId) return null;
  return session;
}

export function saveAlbumLookupReviews(id: string, result: AlbumReviewsResult): void {
  const session = sessions.get(id);
  if (!session || Date.now() - session.createdAt >= SESSION_TTL_MS) {
    sessions.delete(id);
    return;
  }
  session.reviews = result;
}
