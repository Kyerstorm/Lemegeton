import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDatabase, initDatabase, query } from "@/src/utility/database/libsql/database.js";

test("common Atlas, guild dashboard and bot queries use their supporting indexes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-query-plans-"));
  try {
    await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });

    const plans = await Promise.all([
      query<{ detail?: string }>(
        "EXPLAIN QUERY PLAN SELECT id FROM media_relationship_graph WHERE source_title_key=$1 AND source_category=$2 ORDER BY created_at DESC LIMIT 20",
        ["frieren", "ANIME"],
      ),
      query<{ detail?: string }>(
        "EXPLAIN QUERY PLAN SELECT id FROM media_relationship_graph WHERE source_category='GAME' AND source_provider='steam:app' AND source_provider_id='730' AND target_category='GAME' AND target_provider='steam:app' AND target_provider_id='570' AND relationship_type='sequel' AND source_kind='provider' AND COALESCE(guild_id,0)=0",
      ),
      query<{ detail?: string }>(
        "EXPLAIN QUERY PLAN SELECT issue_hash FROM issue_logs WHERE guild_id=$1 ORDER BY created_at DESC LIMIT 50",
        ["123456789012345678"],
      ),
      query<{ detail?: string }>(
        "EXPLAIN QUERY PLAN SELECT id FROM community_archive_entries WHERE created_guild_id=$1 AND status='approved' ORDER BY created_at DESC LIMIT 20",
        ["123456789012345678"],
      ),
      query<{ detail?: string }>(
        "EXPLAIN QUERY PLAN SELECT id FROM identify_cases WHERE guild_id=$1 AND status='open' ORDER BY created_at DESC LIMIT 20",
        ["123456789012345678"],
      ),
      query<{ detail?: string }>(
        "EXPLAIN QUERY PLAN SELECT id FROM workshop_projects WHERE guild_id=$1 AND status='open' ORDER BY created_at DESC LIMIT 20",
        ["123456789012345678"],
      ),
      query<{ detail?: string }>(
        "EXPLAIN QUERY PLAN SELECT id FROM dashboard_audit_log WHERE guild_id=$1 AND id<$2 ORDER BY id DESC LIMIT 26",
        ["123456789012345678", "999999999"],
      ),
    ]);

    const details = plans.map(plan => plan.map(row => String(row.detail ?? "")).join("\n"));
    assert.match(details[0]!, /media_relationship_graph_source_idx/);
    assert.match(details[1]!, /media_relationship_graph_provider_identity_idx/);
    assert.match(details[2]!, /issue_logs_guild_created_idx/);
    assert.match(details[3]!, /community_archive_guild_status_idx/);
    assert.match(details[4]!, /identify_cases_guild_status_idx/);
    assert.match(details[5]!, /workshop_projects_guild_status_idx/);
    assert.match(details[6]!, /dashboard_audit_log_guild_id_idx/);
  } finally {
    await closeDatabase().catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
});
