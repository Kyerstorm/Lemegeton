export interface UserGuildSession {
  ownerId: string;
  guildId: string;
  createdAt: number;
}

export const USER_GUILD_SESSION_TTL_MS = 15 * 60_000;

export function getUserGuildSession<T extends UserGuildSession>(
  sessions: Map<string, T>,
  token: string,
  ownerId: string,
  guildId: string | null,
  now = Date.now(),
): T | null {
  const session = sessions.get(token);
  if (!session) return null;

  if (
    session.ownerId !== ownerId ||
    session.guildId !== (guildId ?? "dm") ||
    now - session.createdAt > USER_GUILD_SESSION_TTL_MS
  ) {
    sessions.delete(token);
    return null;
  }

  return session;
}

export function pruneUserGuildSessions<T extends UserGuildSession>(
  sessions: Map<string, T>,
  maximum = 200,
  now = Date.now(),
): void {
  for (const [token, session] of sessions) {
    if (now - session.createdAt > USER_GUILD_SESSION_TTL_MS) {
      sessions.delete(token);
    }
  }

  while (sessions.size > maximum) {
    const oldest = sessions.keys().next().value;
    if (oldest === undefined) break;
    sessions.delete(oldest);
  }
}
