import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDatabase, initDatabase, query } from "@/src/utility/database/libsql/database.js";
import { searchDatabaseContent } from "@/helpers/storage/database-search.js";
import { startDatabaseOutboxWorker } from "@/helpers/storage/database-outbox.js";

const GUILD_ONE = "111111111111111111";
const GUILD_TWO = "222222222222222222";
const ACTOR = "333333333333333333";

test("database outbox triggers capture dashboard changes transactionally with guild scope", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-outbox-"));
  try {
    await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
    await query(
      "INSERT INTO guild_feature_settings (guild_id,feature_name,enabled,updated_by) VALUES ($1,'discover',FALSE,$3),($2,'discover',TRUE,$3)",
      [GUILD_ONE, GUILD_TWO, ACTOR],
    );
    const events = await query<{ guild_id: string; event_type: string; status: string }>(
      "SELECT guild_id,event_type,status FROM database_event_outbox ORDER BY guild_id",
    );
    assert.deepEqual(events.map(event => [event.guild_id, event.event_type, event.status]), [
      [GUILD_ONE, "dashboard.guild-feature-settings.changed", "pending"],
      [GUILD_TWO, "dashboard.guild-feature-settings.changed", "pending"],
    ]);
    await query(
      "UPDATE guild_feature_settings SET enabled=TRUE WHERE guild_id=$1 AND feature_name='discover'",
      [GUILD_ONE],
    );
    const counts = await query<{ guild_id: string; count: number }>(
      "SELECT guild_id,COUNT(*) AS count FROM database_event_outbox GROUP BY guild_id ORDER BY guild_id",
    );
    assert.deepEqual(counts.map(row => [row.guild_id, Number(row.count)]), [
      [GUILD_ONE, 2],
      [GUILD_TWO, 1],
    ]);
  } finally {
    await closeDatabase().catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
});

test("outbox workers process guild lanes concurrently while preserving each guild's event order", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-outbox-worker-"));
  let worker: ReturnType<typeof startDatabaseOutboxWorker> | undefined;
  try {
    await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
    const now = Math.floor(Date.now() / 1000);
    await query(
      "INSERT INTO database_event_outbox (id,guild_id,event_type,payload,status,attempts,next_attempt_at,created_at) " +
      "VALUES ('guild-one-1',$1,'test','{}','pending',0,$3,$3)," +
      "('guild-one-2',$1,'test','{}','pending',0,$3,$3+1)," +
      "('guild-two-1',$2,'test','{}','pending',0,$3,$3+2)",
      [GUILD_ONE, GUILD_TWO, now - 1],
    );

    const activeGuilds = new Set<string>();
    const guildOneOrder: string[] = [];
    let maximumConcurrentGuilds = 0;
    worker = startDatabaseOutboxWorker(async event => {
      assert.equal(activeGuilds.has(event.guild_id), false, "events from one guild must remain sequential");
      activeGuilds.add(event.guild_id);
      maximumConcurrentGuilds = Math.max(maximumConcurrentGuilds, activeGuilds.size);
      if (event.guild_id === GUILD_ONE) guildOneOrder.push(event.id);
      try {
        await new Promise(resolve => setTimeout(resolve, 40));
      } finally {
        activeGuilds.delete(event.guild_id);
      }
    }, 500);
    worker.start();

    const deadline = Date.now() + 5_000;
    let delivered = 0;
    while (Date.now() < deadline) {
      const rows = await query<{ count: number }>(
        "SELECT COUNT(*) AS count FROM database_event_outbox WHERE status='delivered'",
      );
      delivered = Number(rows[0]?.count ?? 0);
      if (delivered === 3) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }

    assert.equal(delivered, 3);
    assert.ok(maximumConcurrentGuilds >= 2, "independent guild lanes should run concurrently");
    assert.deepEqual(guildOneOrder, ["guild-one-1", "guild-one-2"]);
  } finally {
    await worker?.stop();
    await closeDatabase().catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
});

test("FTS search indexes Archive, Workshop, community and media while enforcing guild isolation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-search-"));
  try {
    await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
    await query(
      "INSERT INTO community_archive_entries (archive_type,title,content,media_type,status,created_by,created_guild_id,visibility) " +
      "VALUES ('entry','Moonlight archive one','A moonlight field guide','Other','approved',$1,$2,'server')," +
      "('entry','Moonlight archive two','A private moonlight note','Other','approved',$1,$3,'server')," +
      "('entry','Global moonlight index','A global moonlight entry','Other','approved',$1,$2,'global')",
      [ACTOR, GUILD_ONE, GUILD_TWO],
    );
    await query(
      "INSERT INTO workshop_projects (guild_id,owner_id,title,description,status) VALUES ($1,$3,'Moonlight Workshop','Guild one notes','open')",
      [GUILD_ONE, GUILD_TWO, ACTOR],
    );
    await query(
      "INSERT INTO community_discussions (guild_id,channel_id,creator_id,title,prompt,media_title) VALUES ($1,$2,$3,'Moonlight discussion','Discuss the moonlight arc','Moonlight media')",
      [GUILD_ONE, "444444444444444444", ACTOR],
    );
    await query(
      "INSERT INTO media_relationship_graph (source_title,source_title_key,source_category,target_title,target_title_key,target_category,relationship_type,source_kind,source_label,guild_id,evidence) " +
      "VALUES ('Moonlight origin','moonlight origin','NOVEL','Moonlight adaptation','moonlight adaptation','ANIME','ADAPTATION','community','Community record',$1,'Moonlight relationship evidence')",
      [GUILD_ONE],
    );

    const firstGuild = await searchDatabaseContent({ guildId: GUILD_ONE, queryText: "moonlight", limit: 30 });
    const secondGuild = await searchDatabaseContent({ guildId: GUILD_TWO, queryText: "moonlight", limit: 30 });
    assert.ok(firstGuild.some(result => result.kind === "archive" && result.title === "Moonlight archive one"));
    assert.ok(firstGuild.some(result => result.kind === "workshop" && result.title === "Moonlight Workshop"));
    assert.ok(firstGuild.some(result => result.kind === "community" && result.title === "Moonlight discussion"));
    assert.ok(firstGuild.some(result => result.kind === "media" && result.title.includes("Moonlight origin")));
    assert.ok(firstGuild.some(result => result.kind === "archive" && result.title === "Global moonlight index"));
    assert.equal(firstGuild.some(result => result.title === "Moonlight archive two"), false);
    assert.equal(secondGuild.some(result => result.title === "Moonlight archive one"), false);
    assert.equal(secondGuild.some(result => result.title === "Moonlight archive two"), true);
    assert.equal(secondGuild.some(result => result.kind === "workshop"), false);
  } finally {
    await closeDatabase().catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
});

test("FTS search validates guild context, category and result limit", async () => {
  await assert.rejects(
    () => searchDatabaseContent({ guildId: "not-a-guild", queryText: "moonlight" }),
    /valid guild context/,
  );
  await assert.rejects(
    () => searchDatabaseContent({ guildId: GUILD_ONE, queryText: "moonlight", kinds: ["sessions" as never] }),
    /category is not supported/,
  );
  await assert.rejects(
    () => searchDatabaseContent({ guildId: GUILD_ONE, queryText: "moonlight", limit: 31 }),
    /limit/,
  );
});


test("outbox workers claim batches across the 25-event boundary", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-outbox-batches-"));
  let worker: ReturnType<typeof startDatabaseOutboxWorker> | undefined;
  try {
    await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
    const now = Math.floor(Date.now() / 1000);
    const events = Array.from({ length: 27 }, (_, index) => ({
      id: "batch-event-" + index,
      createdAt: now + index,
    }));
    const placeholders = events.map((_, index) => {
      const first = index * 8 + 1;
      return "(" + Array.from({ length: 8 }, (_, offset) => "$" + (first + offset)).join(",") + ")";
    });
    const parameters = events.flatMap(event => [
      event.id, GUILD_ONE, "test.batch", "{}", "pending", 0, now - 1, event.createdAt,
    ]);
    await query(
      "INSERT INTO database_event_outbox (id,guild_id,event_type,payload,status,attempts,next_attempt_at,created_at) VALUES " +
      placeholders.join(","),
      parameters,
    );

    const processed = new Set<string>();
    worker = startDatabaseOutboxWorker(async event => {
      processed.add(event.id);
    }, 500);
    worker.start();

    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline && processed.size < events.length) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    const delivered = await query<{ count: number }>(
      "SELECT COUNT(*) AS count FROM database_event_outbox WHERE status='delivered' AND event_type='test.batch'",
    );

    assert.equal(processed.size, 27);
    assert.equal(Number(delivered[0]?.count), 27);
  } finally {
    await worker?.stop();
    await closeDatabase().catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
});
