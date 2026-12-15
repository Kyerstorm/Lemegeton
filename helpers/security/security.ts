import {
  escapeMarkdown,
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type GuildMember,
  type Interaction,
} from "discord.js";

export function cleanText(value: string | null | undefined, maxLength: number): string {
  return (value ?? "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

export function requireCleanText(
  value: string | null | undefined,
  maxLength: number,
  label: string,
): string {
  const result = cleanText(value, maxLength);
  if (!result) throw new Error(label + " is required.");
  return result;
}

export function isValidHttpsUrl(value: string | null | undefined, required = false): string | null {
  const raw = value?.trim() ?? "";
  if (!raw) {
    if (required) throw new Error("Provide a source URL.");
    return null;
  }

  if (raw.length > 1_000) throw new Error("Source URLs must be 1,000 characters or fewer.");

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Provide a complete HTTPS URL.");
  }

  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
    throw new Error("Source links must use HTTPS and cannot contain credentials.");
  }

  return url.toString();
}

export function normalizeTags(value: string | null | undefined, maxTags = 10): string[] {
  const tags: string[] = [];
  for (const raw of (value ?? "").split(",")) {
    const tag = raw.trim().replace(/\s+/g, " ").toLowerCase();
    if (!tag) continue;
    if (tag.length > 40) throw new Error("Each tag must be 40 characters or fewer.");
    if (!tags.includes(tag)) tags.push(tag);
  }

  if (tags.length > maxTags) throw new Error(`Use no more than ${maxTags} tags.`);
  return tags;
}

export interface GuildPermissionChecker {
  has(permission: bigint): boolean;
}

export function hasGuildManagementPermissions(
  permissions: GuildPermissionChecker | null | undefined,
): boolean {
  return Boolean(
    permissions?.has(PermissionsBitField.Flags.Administrator) ||
    permissions?.has(PermissionsBitField.Flags.ManageGuild),
  );
}

export function hasGuildModerationPermissions(
  permissions: GuildPermissionChecker | null | undefined,
): boolean {
  return Boolean(
    hasGuildManagementPermissions(permissions) ||
    permissions?.has(PermissionsBitField.Flags.ManageMessages),
  );
}

export function isGuildManager(interaction: Interaction | ChatInputCommandInteraction): boolean {
  return hasGuildModerationPermissions(interaction.memberPermissions);
}

export function canManageGuild(member: GuildMember): boolean {
  return hasGuildModerationPermissions(member.permissions);
}

export function safeDisplay(value: unknown, maxLength = 300): string {
  return escapeMarkdown(cleanText(String(value ?? ""), maxLength));
}

export function isDiscordSnowflake(value: string): boolean {
  return /^\d{17,20}$/.test(value);
}
