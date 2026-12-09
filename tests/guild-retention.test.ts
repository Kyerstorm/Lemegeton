import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { closeDatabase, initDatabase, query, queryOne } from "../src/utility/database/libsql/database.js";
import { deleteGuildData } from "../helpers/runtime/guild-retention.js";
import {
  canConfigureGuildLeaveAction,
  isGuildLeaveAction,
  isGuildSetupCompleteState,
} from "../helpers/runtime/guild-retention.js";

test("the recorded inviter can configure the guild leave policy without Manage Server", () => {
  assert.equal(
    canConfigureGuildLeaveAction("111111111111111111", "111111111111111111", false),
    true,
  );
});

test("a member with Manage Server can configure the guild leave policy", () => {
  assert.equal(
    canConfigureGuildLeaveAction("111111111111111111", "222222222222222222", true),
    true,
  );
});

test("other members cannot configure the guild leave policy", () => {
  assert.equal(
    canConfigureGuildLeaveAction("111111111111111111", "222222222222222222", false),
    false,
  );
  assert.equal(canConfigureGuildLeaveAction(null, "222222222222222222", false), false);
});

test("only explicit retain and delete choices count as configured policies", () => {
  assert.equal(isGuildLeaveAction("retain"), true);
  assert.equal(isGuildLeaveAction("delete"), true);
  assert.equal(isGuildLeaveAction(null), false);
  assert.equal(isGuildLeaveAction(undefined), false);
  assert.equal(isGuildLeaveAction("unset"), false);
  assert.equal(isGuildLeaveAction("RETAIN"), false);
});

test("Manage Server remains a valid fallback when the bot inviter cannot be resolved", () => {
  assert.equal(
    canConfigureGuildLeaveAction(null, "222222222222222222", true),
    true,
  );
});

test("a server stays locked until both data retention and language are configured", () => {
  assert.equal(isGuildSetupCompleteState(false, false), false);
  assert.equal(isGuildSetupCompleteState(true, false), false);
  assert.equal(isGuildSetupCompleteState(false, true), false);
  assert.equal(isGuildSetupCompleteState(true, true), true);
});

test("guild deletion removes destination-owned Exchange records without deleting source-owned records", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-guild-destination-retention-"));
  await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
  try {
    await query(
      "CREATE TABLE retention_destination_scope_test (id INTEGER PRIMARY KEY, destination_guild_id BIGINT NOT NULL)",
      [],
    );
    const destinationGuildId = "111111111111111111";
    const otherGuildId = "222222222222222222";
    await query(
      "INSERT INTO retention_destination_scope_test (destination_guild_id) VALUES ($1),($2)",
      [destinationGuildId, otherGuildId],
    );

    await deleteGuildData(destinationGuildId);

    const destinationRows = await queryOne<{ count: number }>(
      "SELECT COUNT(*) AS count FROM retention_destination_scope_test WHERE destination_guild_id=$1",
      [destinationGuildId],
    );
    const otherRows = await queryOne<{ count: number }>(
      "SELECT COUNT(*) AS count FROM retention_destination_scope_test WHERE destination_guild_id=$1",
      [otherGuildId],
    );
    assert.equal(Number(destinationRows?.count ?? 0), 0);
    assert.equal(Number(otherRows?.count ?? 0), 1);
  } finally {
    await closeDatabase();
    await rm(directory, { recursive: true, force: true });
  }
});
