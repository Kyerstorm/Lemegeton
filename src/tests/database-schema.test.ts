import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backfillAtlasProviderIdentities, closeDatabase, initDatabase, query, queryOne } from "@/src/utility/database/libsql/database.js";

test("libSQL schema initialization is repeatable and preserves guild-scoped rows", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-schema-repeat-"));
  const config = { path: join(directory, "bot.db"), primaryGuildId: "111111111111111111" };
  try {
    await initDatabase(config);
    await query(
      "INSERT INTO users (discord_id, guild_id, username) VALUES ($1,$2,$3),($1,$4,$3)",
      ["123456789012345678", "111111111111111111", "member", "222222222222222222"],
    );
    await query(
      "INSERT INTO guild_retention_settings (guild_id, invited_by) VALUES ($1,$2)",
      ["111111111111111111", "123456789012345678"],
    );

    await query(
      "INSERT INTO guild_feature_settings (guild_id,feature_name,enabled,updated_by) VALUES ($1,'community',FALSE,$2)",
      ["111111111111111111", "123456789012345678"],
    );
    await query(
      "CREATE TABLE guild_feature_settings_legacy (" +
        "guild_id BIGINT NOT NULL," +
        "feature_name VARCHAR(32) NOT NULL CHECK (feature_name IN ('discover','archive','community','play','profile','custom-role','music'))," +
        "enabled BOOLEAN NOT NULL DEFAULT TRUE," +
        "updated_by BIGINT," +
        "updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()," +
        "PRIMARY KEY (guild_id,feature_name))",
    );
    await query(
      "INSERT INTO guild_feature_settings_legacy (guild_id,feature_name,enabled,updated_by,updated_at) " +
      "SELECT guild_id,feature_name,enabled,updated_by,updated_at FROM guild_feature_settings",
    );
    await query("DROP TABLE guild_feature_settings");
    await query("ALTER TABLE guild_feature_settings_legacy RENAME TO guild_feature_settings");

    await initDatabase(config);

    const firstGuild = await queryOne<{ discord_id: string; guild_id: string }>(
      "SELECT discord_id, guild_id FROM users WHERE guild_id = $1",
      ["111111111111111111"],
    );
    const secondGuild = await queryOne<{ discord_id: string; guild_id: string }>(
      "SELECT discord_id, guild_id FROM users WHERE guild_id = $1",
      ["222222222222222222"],
    );
    assert.equal(firstGuild?.discord_id, "123456789012345678");
    assert.equal(firstGuild?.guild_id, "111111111111111111");
    assert.equal(secondGuild?.guild_id, "222222222222222222");
    assert.equal(await queryOne("SELECT guild_id FROM guild_retention_settings WHERE guild_id = $1", ["222222222222222222"]), null);
    const preservedFeature = await queryOne<{ enabled: number }>(
      "SELECT enabled FROM guild_feature_settings WHERE guild_id=$1 AND feature_name='community'",
      ["111111111111111111"],
    );
    assert.equal(Number(preservedFeature?.enabled), 0);
    await query(
      "INSERT INTO guild_feature_settings (guild_id,feature_name,enabled,updated_by) VALUES ($1,'council',FALSE,$2)",
      ["111111111111111111", "123456789012345678"],
    );
    const councilFeature = await queryOne<{ enabled: number }>(
      "SELECT enabled FROM guild_feature_settings WHERE guild_id=$1 AND feature_name='council'",
      ["111111111111111111"],
    );
    assert.equal(Number(councilFeature?.enabled), 0);
    const councilEvent = await queryOne<{ guild_id: string; event_type: string }>(
      "SELECT guild_id,event_type FROM database_event_outbox WHERE event_type='dashboard.guild-feature-settings.changed' " +
      "AND json_extract(payload,'$.feature_name')='council' ORDER BY created_at DESC LIMIT 1",
    );
    assert.equal(councilEvent?.guild_id, "111111111111111111");

    await query(
      "CREATE TABLE guild_feature_settings_partial (" +
        "guild_id BIGINT NOT NULL," +
        "feature_name VARCHAR(32) NOT NULL CHECK (feature_name IN ('discover','archive','community','play','profile','custom-role','music','timeline','council','casebook'))," +
        "enabled BOOLEAN NOT NULL DEFAULT TRUE," +
        "updated_by BIGINT," +
        "updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()," +
        "PRIMARY KEY (guild_id,feature_name))",
    );
    await query(
      "INSERT INTO guild_feature_settings_partial (guild_id,feature_name,enabled,updated_by,updated_at) " +
      "SELECT guild_id,feature_name,enabled,updated_by,updated_at FROM guild_feature_settings",
    );
    await query("DROP TABLE guild_feature_settings");
    await query("ALTER TABLE guild_feature_settings_partial RENAME TO guild_feature_settings");
    await initDatabase(config);
    await query(
      "INSERT INTO guild_feature_settings (guild_id,feature_name,enabled,updated_by) VALUES ($1,'industry',FALSE,$2)",
      ["111111111111111111", "123456789012345678"],
    );
    const partialMigrationFeature = await queryOne<{ enabled: number }>(
      "SELECT enabled FROM guild_feature_settings WHERE guild_id=$1 AND feature_name='industry'",
      ["111111111111111111"],
    );
    assert.equal(Number(partialMigrationFeature?.enabled), 0);
    const tables = await query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('users','guild_retention_settings','media_assets','bot_database_backups') ORDER BY name",
    );
    assert.deepEqual(tables.map(row => row.name), [
      "bot_database_backups", "guild_retention_settings", "media_assets", "users",
    ]);
  } finally {
    await closeDatabase().catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
});


test("Atlas provider identity backfill updates rows in bounded batches", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-atlas-backfill-"));
  try {
    await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
    for (let index = 0; index < 101; index += 1) {
      const sourceAppId = 10_000 + index;
      const targetAppId = 20_000 + index;
      await query(
        `INSERT INTO media_relationship_graph (
          source_title,source_title_key,source_category,source_url,
          target_title,target_title_key,target_category,target_url,
          relationship_type,source_kind,source_label
        ) VALUES ($1,$2,'GAME',$3,$4,$5,'GAME',$6,'sequel','provider','Steam')`,
        [
          "Source game " + index,
          "source-game-" + index,
          "https://store.steampowered.com/app/" + sourceAppId + "/",
          "Target game " + index,
          "target-game-" + index,
          "https://store.steampowered.com/app/" + targetAppId + "/",
        ],
      );
    }

    assert.equal(await backfillAtlasProviderIdentities(), 101);
    const populated = await queryOne<{ count: number }>(
      `SELECT COUNT(*) AS count
         FROM media_relationship_graph
        WHERE source_provider = 'steam:app'
          AND source_provider_id IS NOT NULL
          AND target_provider = 'steam:app'
          AND target_provider_id IS NOT NULL`,
    );
    assert.equal(Number(populated?.count), 101);
    assert.equal(await backfillAtlasProviderIdentities(), 0);
  } finally {
    await closeDatabase().catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
});
