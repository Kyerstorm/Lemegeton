import { queryOne } from "../../src/utility/database/libsql/database.js";

export type BotOperatorRole = "owner" | "developer" | "administrator";

export async function isBotDeveloper(userId: string): Promise<boolean> {
  const developer = await queryOne<{ discord_id: string }>(
    "SELECT discord_id FROM bot_developers WHERE discord_id = $1",
    [userId],
  );
  return developer !== null;
}

export async function isBotAdministrator(userId: string): Promise<boolean> {
  const administrator = await queryOne<{ discord_id: string }>(
    "SELECT discord_id FROM bot_administrators WHERE discord_id = $1",
    [userId],
  );
  return administrator !== null;
}

/** Compatibility alias for existing developer-only Discord and dashboard checks. */
export const isBotModerator = isBotDeveloper;

export function isModeratorCommandGuild(guildId: string | null, configuredGuildId: string | null): boolean {
  return Boolean(guildId && configuredGuildId && guildId === configuredGuildId);
}
