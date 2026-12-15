import test from "node:test";
import assert from "node:assert/strict";
import type { Guild } from "discord.js";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { closeDatabase, initDatabase, query } from "../utility/database/libsql/database.js";
import { getDashboardServerSettings, saveDashboardServerSettings } from "../../helpers/dashboard/server-settings.js";
import {
  DashboardBridgeError,
  guildActorCanManage,
  isDashboardActorId,
  requireGuildManager,
  requireGuildMember,
} from "../../helpers/dashboard/permissions.js";

const OWNER = "12345678901234567";
const MANAGER = "22345678901234567";
const MEMBER = "32345678901234567";

function mockGuild(options: {
  id?: string;
  ownerId?: string;
  members?: Record<string, { manage?: boolean } | null>;
} = {}): Guild {
  return {
    id: options.id ?? "42345678901234567",
    ownerId: options.ownerId ?? OWNER,
    members: {
      fetch: async (id: string) => {
        const member = options.members?.[id];
        if (!member) throw new Error("Unknown member");
        return {
          permissions: {
            has: () => Boolean(member.manage),
          },
        };
      },
    },
  } as unknown as Guild;
}

test("dashboard actor IDs accept only Discord snowflakes", () => {
  assert.equal(isDashboardActorId(OWNER), true);
  assert.equal(isDashboardActorId("12345678901234567890"), true);
  assert.equal(isDashboardActorId("1234567890123456"), false);
  assert.equal(isDashboardActorId("12345678901234567x"), false);
  assert.equal(isDashboardActorId(12345678901234567), false);
});

test("guild owner and current managers can manage dashboard settings", async () => {
  const guild = mockGuild({ members: { [MANAGER]: { manage: true } } });
  assert.equal(await guildActorCanManage(guild, OWNER), true);
  assert.equal(await guildActorCanManage(guild, MANAGER), true);
  await requireGuildManager(guild, OWNER);
  await requireGuildManager(guild, MANAGER);
});

test("ordinary members cannot change dashboard settings and departed members lose access", async () => {
  const guild = mockGuild({ members: { [MEMBER]: { manage: false } } });
  assert.equal(await guildActorCanManage(guild, MEMBER), false);
  await assert.rejects(requireGuildManager(guild, MEMBER), (error: unknown) => (
    error instanceof DashboardBridgeError && error.status === 403
  ));
  await assert.rejects(requireGuildMember(guild, "42345678901234567"), (error: unknown) => (
    error instanceof DashboardBridgeError && error.status === 403
  ));
});

test("dashboard server settings persist only the retention policy", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-dashboard-retention-"));
  await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
  const guildId = "42345678901234567";
  const guild = mockGuild({
    id: guildId,
    ownerId: "52345678901234567",
    members: { [OWNER]: { manage: false } },
  });
  try {
    await query(
      "INSERT INTO guild_retention_settings (guild_id,invited_by,leave_action) VALUES ($1,$2,'retain')",
      [guildId, OWNER],
    );

    const initial = await getDashboardServerSettings(guild, OWNER);
    assert.deepEqual(initial, {
      settings: { leave_action: "retain" },
      setup_complete: true,
      can_choose_retention: true,
      can_manage_server: false,
    });

    await assert.rejects(
      saveDashboardServerSettings(guild, OWNER, { language_code: "en" } as never),
      (error: unknown) => error instanceof DashboardBridgeError && error.status === 400,
    );

    const saved = await saveDashboardServerSettings(guild, OWNER, { leave_action: "delete" });
    assert.deepEqual(saved, {
      settings: { leave_action: "delete" },
      setup_complete: true,
      can_choose_retention: true,
      can_manage_server: false,
    });
  } finally {
    await closeDatabase().catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
});
