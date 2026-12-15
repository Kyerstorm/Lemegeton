import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { closeDatabase, initDatabase } from "../utility/database/libsql/database.js";
import { normalizeTimelineDate } from "../../helpers/media/timeline-events.js";
import { listTimelineEvents, saveTimelineEvents } from "../../helpers/media/timeline-store.js";

test("Timeline storage validates calendar dates, precision and sequence ownership", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-timeline-store-"));
  await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
  try {
    const event = {
      id: "publication:volume-1",
      title: "Volume One",
      description: null,
      date: normalizeTimelineDate("2024-06"),
      eventType: "First publication",
      sequenceType: "publication" as const,
      sourceName: "Example catalogue",
      sourceUrl: "https://example.com/works/volume-one",
      region: null,
      platform: null,
      continuity: null,
    };
    assert.equal(await saveTimelineEvents({
      provider: "example",
      providerId: "work-123",
      sequenceType: "publication",
      events: [event],
    }), 1);
    const saved = await listTimelineEvents("example", "work-123", "publication");
    assert.equal(saved[0]?.date.value, "2024-06");
    assert.equal(saved[0]?.date.precision, "month");

    await assert.rejects(() => saveTimelineEvents({
      provider: "example",
      providerId: "work-invalid-date",
      sequenceType: "publication",
      events: [{
        ...event,
        date: { value: "2024-02-31", precision: "day", label: "2024-02-31" },
      }],
    }), /valid calendar values/);
    await assert.rejects(() => saveTimelineEvents({
      provider: "example",
      providerId: "work-invalid-precision",
      sequenceType: "publication",
      events: [{
        ...event,
        date: { value: "2024", precision: "month", label: "2024" },
      }],
    }), /matching year, month or day precision/);
    await assert.rejects(() => saveTimelineEvents({
      provider: "example",
      providerId: "work-invalid-sequence",
      sequenceType: "publication",
      events: [{ ...event, sequenceType: "release" }],
    }), /sequence type must match/);
    await assert.rejects(() => saveTimelineEvents({
      provider: "example",
      providerId: "work-invalid-source",
      sequenceType: "publication",
      events: [{ ...event, sourceUrl: "https://user:password@example.com/work" }],
    }), /cannot include embedded credentials/);
  } finally {
    await closeDatabase();
    await rm(directory, { recursive: true, force: true });
  }
});
