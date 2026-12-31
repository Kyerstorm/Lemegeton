import type { Guild } from "discord.js";
import { query } from "@/src/utility/database/libsql/database.js";
import {
  canConfigureGuildLeaveAction,
  getGuildRetentionSettings,
  isGuildLeaveAction,
  setGuildLeaveAction,
} from "@/helpers/runtime/guild-retention.js";
import { DashboardBridgeError, guildActorCanManage, isDashboardActorId, requireGuildMember } from "@/helpers/dashboard/permissions.js";

export interface ServerSettingsUpdate {
  leave_action?: unknown;
}

export async function getDashboardServerSettings(guild: Guild, actorId: string): Promise<Record<string, unknown>> {
  await requireGuildMember(guild, actorId);
  const [retention, canManageServer] = await Promise.all([
    getGuildRetentionSettings(guild.id),
    guildActorCanManage(guild, actorId),
  ]);
  if (!canManageServer && retention.invited_by !== actorId) {
    throw new DashboardBridgeError("You do not have permission to manage this server's setup.", 403);
  }
  return {
    settings: { leave_action: retention.leave_action },
    setup_complete: Boolean(retention.leave_action),
    can_choose_retention: canConfigureGuildLeaveAction(retention.invited_by, actorId, canManageServer),
    can_manage_server: canManageServer,
  };
}

export async function saveDashboardServerSettings(
  guild: Guild,
  actorId: string,
  update: ServerSettingsUpdate,
): Promise<Record<string, unknown>> {
  if (!isDashboardActorId(actorId)) {
    throw new DashboardBridgeError("A valid dashboard actor is required.", 400);
  }
  if (!Object.prototype.hasOwnProperty.call(update, "leave_action")) {
    throw new DashboardBridgeError("Choose a server setting to update.", 400);
  }

  await requireGuildMember(guild, actorId);
  const [current, canManageServer] = await Promise.all([
    getGuildRetentionSettings(guild.id),
    guildActorCanManage(guild, actorId),
  ]);
  if (!isGuildLeaveAction(update.leave_action)) {
    throw new DashboardBridgeError("Choose whether to delete or retain this server's data.", 400);
  }
  if (!canConfigureGuildLeaveAction(current.invited_by, actorId, canManageServer)) {
    throw new DashboardBridgeError("Only the person who invited Lemegeton or a member with Manage Server permission can change data retention.", 403);
  }

  await setGuildLeaveAction(guild.id, update.leave_action, actorId);
  return getDashboardServerSettings(guild, actorId);
}

export async function invitedDashboardGuildIds(actorId: string): Promise<string[]> {
  if (!isDashboardActorId(actorId)) return [];
  const rows = await query<{ guild_id: string }>(
    "SELECT guild_id::text FROM guild_retention_settings WHERE invited_by = $1 ORDER BY created_at ASC",
    [actorId],
  );
  return rows.map(row => row.guild_id);
}
