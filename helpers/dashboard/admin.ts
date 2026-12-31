import type { Client } from "discord.js";
import { query } from "@/src/utility/database/libsql/database.js";
import { isBotAdministrator, isBotDeveloper } from "@/helpers/commands/moderation.js";
import { DashboardBridgeError } from "@/helpers/dashboard/permissions.js";

export interface GlobalAdminPrincipal {
  discord_id: string;
  username: string;
  added_by: string;
  created_at: string | Date;
}

export async function getGlobalAdminAccess(userId: string, ownerId: string | null): Promise<{
  owner: boolean;
  developer: boolean;
  administrator: boolean;
}> {
  const [developer, administrator] = await Promise.all([
    isBotDeveloper(userId),
    isBotAdministrator(userId),
  ]);
  return {
    owner: Boolean(ownerId && userId === ownerId),
    developer,
    administrator,
  };
}

export async function listGlobalAdminPrincipals(): Promise<{
  developers: GlobalAdminPrincipal[];
  administrators: GlobalAdminPrincipal[];
}> {
  const [developers, administrators] = await Promise.all([
    query<GlobalAdminPrincipal>(
      "SELECT discord_id::text, username, added_by::text, created_at FROM bot_developers ORDER BY created_at ASC, discord_id ASC",
    ),
    query<GlobalAdminPrincipal>(
      "SELECT discord_id::text, username, added_by::text, created_at FROM bot_administrators ORDER BY created_at ASC, discord_id ASC",
    ),
  ]);
  return { developers, administrators };
}

export async function changeGlobalAdminPrincipal(
  client: Client,
  ownerId: string | null,
  actorId: string,
  userId: string,
  role: "developer" | "administrator",
  action: "add" | "remove",
): Promise<{ changed: boolean; username?: string }> {
  if (!/^\d{17,20}$/.test(actorId) || !/^\d{17,20}$/.test(userId) || actorId === userId) {
    throw new DashboardBridgeError("A different, valid Discord account is required.", 400);
  }
  if (ownerId && userId === ownerId) {
    throw new DashboardBridgeError("The configured owner cannot be changed through the administrator registry.", 403);
  }

  const owner = Boolean(ownerId && actorId === ownerId);
  const developer = owner || await isBotDeveloper(actorId);
  if (!developer) {
    throw new DashboardBridgeError("Only a developer can manage global administrators.", 403);
  }
  if (role === "developer" && !owner) {
    throw new DashboardBridgeError("Only the configured owner can grant or revoke developer access.", 403);
  }

  const table = role === "developer" ? "bot_developers" : "bot_administrators";
  if (action === "remove") {
    const removed = await query<{ discord_id: string }>(
      "DELETE FROM " + table + " WHERE discord_id = $1 RETURNING discord_id::text",
      [userId],
    );
    return { changed: removed.length > 0 };
  }

  const user = await client.users.fetch(userId).catch(() => null);
  if (!user || user.bot) {
    throw new DashboardBridgeError(
      user ? "Bot accounts cannot receive administrator access." : "That Discord account could not be found.",
      404,
    );
  }
  const username = user.globalName ?? user.username;
  const inserted = await query<{ discord_id: string }>(
    "INSERT INTO " + table + " (discord_id,username,added_by) VALUES ($1,$2,$3) " +
    "ON CONFLICT (discord_id) DO NOTHING RETURNING discord_id::text",
    [user.id, username, actorId],
  );
  return { changed: inserted.length > 0, username };
}
