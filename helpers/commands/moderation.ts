import { queryOne } from "../../src/utility/database/libsql/database.js";

 
export function isModeratorCommandGuild(guildId: string | null, configuredGuildId: string | null): boolean {
  return Boolean(guildId && configuredGuildId && guildId === configuredGuildId);
}

 
export async function isBotModerator(userId: string, administratorId: string | null = null): Promise<boolean> {
  if (administratorId && administratorId === userId) return true;
  const moderator = await queryOne<{ discord_id: string }>(
    "SELECT discord_id FROM bot_moderators WHERE discord_id = $1",
    [userId],
  );
  return moderator !== null;
}
