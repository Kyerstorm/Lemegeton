import {
  hasGuildManagementPermissions,
  hasGuildModerationPermissions,
} from "@/helpers/security/security.js";

export interface GuildPermissionContext {
  memberPermissions?: { has(permission: bigint): boolean } | null;
}

export function canManageGuild(context: GuildPermissionContext): boolean {
  return hasGuildManagementPermissions(context.memberPermissions);
}

export function canModerateGuild(context: GuildPermissionContext): boolean {
  return hasGuildModerationPermissions(context.memberPermissions);
}

export function memberRoleIds(member: unknown): string[] {
  if (!member || typeof member !== "object") return [];

  const roles = (member as { roles?: unknown }).roles;
  if (Array.isArray(roles)) return roles.map(String);

  if (typeof roles === "object" && roles !== null && "cache" in roles) {
    const cache = (roles as { cache?: { keys?: () => IterableIterator<string> } }).cache;
    return cache && typeof cache.keys === "function" ? Array.from(cache.keys(), String) : [];
  }

  return [];
}
