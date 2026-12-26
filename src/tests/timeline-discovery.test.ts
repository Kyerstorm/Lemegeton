import test from "node:test";
import assert from "node:assert/strict";
import {
  TimelineDiscovery,
  dateOf,
  sourceOf,
  titleOf,
  type TimelineDiscoveryProviders,
  type TimelineRecord,
} from "../../helpers/media/timeline-discovery.js";

test("Timeline domain mapping keeps provider titles, canonical links and date precision", () => {
  const record = {
    kind: "anilist",
    category: "anime",
    item: {
      title: { english: "Example", romaji: "Example", native: null },
      siteUrl: "https://anilist.co/anime/1",
      startDate: { year: 2001, month: 2, day: 3 },
    },
  } as unknown as TimelineRecord;

  assert.equal(titleOf(record), "Example");
  assert.equal(sourceOf(record), "https://anilist.co/anime/1");
  assert.deepEqual(dateOf(record), { value: "2001-02-03", precision: "day", label: "2001-02-03" });
});

test("Timeline search aggregates source categories and preserves provider records", async () => {
  const providers = {
    anilist: { search: async () => [{
      id: 1, type: "ANIME", title: { english: "Example", romaji: "Example", native: null },
      siteUrl: "https://anilist.co/anime/1",
    }] },
    kitsu: { search: async () => [{ id: "kitsu-1", title: "Example", sourceUrl: "https://kitsu.io/anime/1" }] },
    mediaSources: { search: async () => [], searchChronologyReferences: async () => [] },
  } as unknown as TimelineDiscoveryProviders;
  const discovery = new TimelineDiscovery(providers, false);
  assert.deepEqual((await discovery.search("Example", "anime")).map(record => record.kind), ["anilist", "kitsu"]);
});

test("Timeline chronology preserves relation order without inventing dates", async () => {
  const discovery = new TimelineDiscovery({} as TimelineDiscoveryProviders, false);
  const record = {
    kind: "anilist", category: "anime",
    item: {
      id: 1, type: "ANIME", title: { english: "Current", romaji: "Current", native: null },
      siteUrl: "https://anilist.co/anime/1", startDate: { year: null, month: null, day: null },
      relations: [{
        id: 2, title: "Prequel", relation: "PREQUEL",
        startDate: { year: null, month: null, day: null }, url: "https://anilist.co/anime/2",
      }],
    },
  } as unknown as TimelineRecord;

  const events = await discovery.buildEvents(record, "continuity");
  assert.equal(events.length, 1);
  assert.equal(events[0]?.title, "Prequel");
  assert.equal(events[0]?.date.value, null);
  assert.equal(events[0]?.sequenceType, "continuity");
});
