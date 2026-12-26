import { describe, expect, it } from "vitest";
import { dashboardPagePath, dashboardRoutes, parseDashboardPath } from "../../src/lib/routes";
import {
  isDiscordSnowflake,
  previewCommandAccess,
  validateArchiveSettings,
  validateServerSettingsUpdate,
} from "../../src/lib/validation";
import type { ArchiveSettings, CommandAccessPolicy } from "../../src/types/dashboard";
import { PAGE_LINK_PATTERN } from "../../src/lib/utils";

const guildId = "123456789012345678";
const roleId = "234567890123456789";
const channelId = "345678901234567890";

describe("dashboard browser page links", () => {
  it("links only real frontend pages, not backend redirect endpoints", () => {
    const pattern = new RegExp(PAGE_LINK_PATTERN);
    expect(pattern.test("/")).toBe(false);
    expect(pattern.test("/dashboard")).toBe(true);
    expect(pattern.test("/login")).toBe(true);
    expect(pattern.test("/custom-roles")).toBe(true);
    expect(pattern.test("/not-a-real-page")).toBe(false);
    expect(pattern.test("/invite")).toBe(false);
    expect(pattern.test("/github")).toBe(false);
    expect(pattern.test("/issues")).toBe(false);
  });
});

describe("dashboard routes", () => {
  it("builds canonical server and section URLs", () => {
    expect(dashboardPagePath("234567890123456789", guildId, "commands")).toBe(
      "/dashboard/234567890123456789/123456789012345678/commands",
    );
    expect(parseDashboardPath("/dashboard/234567890123456789/123456789012345678/commands")).toEqual({
      userId: "234567890123456789",
      guildId,
      page: "commands",
    });
  });

  it("continues to parse legacy deep links during migration", () => {
    expect(parseDashboardPath("/234567890123456789/123456789012345678/overview")).toEqual({
      userId: "234567890123456789",
      guildId,
      page: "overview",
    });
  });

  it("creates distinct URLs for every dashboard section", () => {
    const sections = [
      "overview", "commands", "archive", "settings", "atlas", "registry",
      "audit", "diagnostics", "logs", "integrations", "database",
    ];
    const urls = sections.map(section => dashboardPagePath("234567890123456789", guildId, section));
    expect(new Set(urls).size).toBe(sections.length);
    expect(urls).toEqual(sections.map(section =>
      "/dashboard/234567890123456789/" + guildId + "/" + section,
    ));
  });

  it("rejects invalid dashboard section URLs", () => {
    expect(() => dashboardPagePath("invalid", guildId, "overview")).toThrow(TypeError);
    expect(() => dashboardPagePath("234567890123456789", guildId, "admin")).toThrow(TypeError);
  });
  it("builds guild-scoped endpoints from validated snowflakes", () => {
    expect(dashboardRoutes.guildSettings(guildId)).toBe("/api/guilds/123456789012345678/settings");
    expect(dashboardRoutes.command(guildId, "media search")).toBe(
      "/api/guilds/123456789012345678/commands/media%20search",
    );
    expect(dashboardRoutes.commandAccessFor(guildId, "browse")).toBe(
      "/api/guilds/123456789012345678/command-access/browse",
    );
  });

  it("rejects invalid guild identifiers and command names", () => {
    expect(() => dashboardRoutes.guildOverview("../other-guild")).toThrow(TypeError);
    expect(() => dashboardRoutes.command(guildId, "  ")).toThrow(TypeError);
    expect(() => dashboardRoutes.command(guildId, "x".repeat(101))).toThrow(TypeError);
  });
});

describe("Discord snowflakes", () => {
  it("accepts only 17–20 digit strings", () => {
    expect(isDiscordSnowflake(guildId)).toBe(true);
    expect(isDiscordSnowflake("12345678901234567")).toBe(true);
    expect(isDiscordSnowflake("123456789012345678901")).toBe(false);
    expect(isDiscordSnowflake(123456789012345678)).toBe(false);
    expect(isDiscordSnowflake("12345678901234567x")).toBe(false);
  });
});

describe("archive settings validation", () => {
  const settings: ArchiveSettings = {
    enabledCategories: ["quotes", "soundtracks"],
    uploadTypes: ["image", "video"],
    uploadChannelId: channelId,
    legacyStorageChannelId: null,
    moderationChannelId: null,
    moderatorRoleId: roleId,
  };

  it("accepts supported categories, upload types and server-owned IDs", () => {
    expect(validateArchiveSettings(settings, guildId)).toBeNull();
  });

  it("requires at least one known category", () => {
    expect(validateArchiveSettings({ ...settings, enabledCategories: [] }, guildId)).toBe(
      "Keep at least one valid Archive category enabled.",
    );
    expect(validateArchiveSettings({ ...settings, enabledCategories: ["unknown"] }, guildId)).not.toBeNull();
  });

  it("rejects unsupported upload types and malformed channel IDs", () => {
    expect(validateArchiveSettings({ ...settings, uploadTypes: ["executable"] }, guildId)).toBe(
      "Choose only supported Archive upload types.",
    );
    expect(validateArchiveSettings({ ...settings, uploadChannelId: "not-a-channel" }, guildId)).toBe(
      "Choose valid channels from this server.",
    );
  });

  it("does not accept the guild ID as a moderator role", () => {
    expect(validateArchiveSettings({ ...settings, moderatorRoleId: guildId }, guildId)).toBe(
      "Choose a valid Archive moderator role.",
    );
  });
});

describe("server settings validation", () => {
  it("requires an explicit supported setting", () => {
    expect(validateServerSettingsUpdate({})).toBe("Choose a server setting to update.");
    expect(validateServerSettingsUpdate({ leave_action: "archive" })).toBe(
      "Choose whether to delete or retain this server's data.",
    );
  });

  it("accepts valid retention and language updates", () => {
    expect(validateServerSettingsUpdate({ leave_action: "retain" })).toBeNull();
  });
});

describe("command access preview policy", () => {
  const policy: CommandAccessPolicy = {
    role_mode: "include",
    role_ids: [roleId],
    channel_mode: "include",
    channel_ids: [channelId],
    revision: 4,
  };

  it("requires both the role and channel rules to allow access", () => {
    expect(previewCommandAccess(policy, [roleId], channelId)).toBe(true);
    expect(previewCommandAccess(policy, [], channelId)).toBe(false);
    expect(previewCommandAccess(policy, [roleId], "456789012345678901")).toBe(false);
  });

  it("supports everyone and exclusion modes", () => {
    expect(previewCommandAccess({
      ...policy, role_mode: "everyone", channel_mode: "all",
    }, [], "456789012345678901")).toBe(true);
    expect(previewCommandAccess({
      ...policy, role_mode: "exclude", channel_mode: "exclude",
    }, [], "456789012345678901")).toBe(true);
    expect(previewCommandAccess({
      ...policy, role_mode: "exclude",
    }, [roleId], channelId)).toBe(false);
    expect(previewCommandAccess({
      ...policy, channel_mode: "exclude",
    }, [roleId], channelId)).toBe(false);
  });

  it("treats empty include lists as deny-all", () => {
    expect(previewCommandAccess({
      ...policy, role_ids: [],
    }, [roleId], channelId)).toBe(false);
    expect(previewCommandAccess({
      ...policy, channel_ids: [],
    }, [roleId], channelId)).toBe(false);
  });
});
