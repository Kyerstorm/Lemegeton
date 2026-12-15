import test from "node:test";
import assert from "node:assert/strict";
import {
  industryProviderIdentity,
  nameOf,
  searchIndustryOrganizations,
  sourceOf,
  wikidataRelationRole,
  type IndustrySearchProviders,
} from "../../helpers/media/industry-discovery.js";

test("Industry discovery rejects invalid query lengths without provider access", async () => {
  assert.deepEqual(await searchIndustryOrganizations("x", "anime-studio", {} as IndustrySearchProviders), []);
  assert.deepEqual(await searchIndustryOrganizations("x".repeat(101), "anime-studio", {} as IndustrySearchProviders), []);
});

test("Industry studio search combines relevant AniList and source records", async () => {
  const providers = {
    anilist: { searchStudios: async () => [{ id: 12, name: "Studio One", url: "https://anilist.co/studio/12" }] },
    mediaSources: { searchOrganizations: async () => [
      { organizationType: "Animation studio", sourceId: "wiki", providerId: "Q1", title: "Studio Two", url: "https://example.com/studio-two" },
      { organizationType: "Publisher", sourceId: "wiki", providerId: "Q2", title: "Publisher", url: "https://example.com/publisher" },
    ] },
  } as unknown as IndustrySearchProviders;

  const records = await searchIndustryOrganizations("Studio", "anime-studio", providers);
  assert.deepEqual(records.map(record => record.kind), ["anime-studio", "source"]);
  assert.deepEqual(records.map(nameOf), ["Studio One", "Studio Two"]);
  assert.equal(sourceOf(records[1]!), "https://example.com/studio-two");
});

test("Industry network search combines TMDB and external source results", async () => {
  const providers = {
    tmdb: {
      search: async () => [{ id: 1, title: "Example show" }],
      networksForTv: async () => [{ id: 5, name: "Network One", sourceUrl: "https://example.com/network-one" }],
    },
    mediaSources: { searchOrganizations: async () => [
      { organizationType: "Television network", sourceId: "wiki", providerId: "Q5", title: "Network Two", url: "https://example.com/network-two" },
    ] },
  } as unknown as IndustrySearchProviders;

  const records = await searchIndustryOrganizations("Network", "tv-network", providers);
  assert.deepEqual(records.map(record => record.kind), ["tv-network", "source"]);
  assert.equal(records[0]?.kind === "tv-network" ? records[0].discoveredFrom : null, "Example show");
});

test("Industry provider identity and Wikidata relationship labels are domain rules", () => {
  const record = {
    kind: "knowledge",
    item: { id: "Q42", label: "Example organization", description: "An example organization.", url: "https://www.wikidata.org/wiki/Q42" },
  } as const;

  assert.deepEqual(industryProviderIdentity(record), { provider: "wikidata:entity", providerId: "Q42" });
  assert.equal(wikidataRelationRole({ subjectId: "Q42", propertyId: "P749" }, "Q42"), "Parent organization");
  assert.equal(wikidataRelationRole({ subjectId: "Q42", propertyId: "P749" }, "Q99"), "Subsidiary");
  assert.equal(wikidataRelationRole({ subjectId: "Q42", propertyId: "P999" }, "Q42"), null);
});
