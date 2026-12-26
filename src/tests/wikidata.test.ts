import test from "node:test";
import assert from "node:assert/strict";
import {
  parseWikidataEntitySearch,
  parseWikidataOrganizationHistory,
  parseWikidataRelations,
  WikidataClient,
} from "../../helpers/integration/metadata/wikidata.js";

test("Wikidata entity search keeps valid QIDs and stable entity links", () => {
  const results = parseWikidataEntitySearch({ search: [
    { id: "Q42", label: "Douglas Adams", description: "English writer" },
    { id: "Q42", label: "Duplicate" },
    { id: "not-a-qid", label: "Invalid" },
    { id: "Q7", label: " " },
  ] });
  assert.deepEqual(results, [{
    id: "Q42",
    label: "Douglas Adams",
    description: "English writer",
    url: "https://www.wikidata.org/wiki/Q42",
  }]);
});

test("Wikidata relation parser preserves typed properties and rejects malformed URIs", () => {
  const results = parseWikidataRelations({ results: { bindings: [
    {
      subject: { value: "http://www.wikidata.org/entity/Q1" },
      property: { value: "http://www.wikidata.org/prop/direct/P155" },
      object: { value: "http://www.wikidata.org/entity/Q2" },
      referenceUrl: { value: "https://example.com/organization-history" },
      subjectLabel: { value: "Later work" },
      objectLabel: { value: "Earlier work" },
    },
    {
      subject: { value: "https://evil.example/entity/Q3" },
      property: { value: "http://www.wikidata.org/prop/direct/P155" },
      object: { value: "http://www.wikidata.org/entity/Q4" },
    },
  ] } }, "sequence");
  assert.equal(results.length, 1);
  assert.equal(results[0]?.propertyId, "P155");
  assert.equal(results[0]?.subjectLabel, "Later work");
  assert.equal(results[0]?.kind, "sequence");
  assert.deepEqual(results[0]?.sourceUrls, ["https://example.com/organization-history"]);
});

test("Wikidata organization history preserves date precision, official-name periods and references", () => {
  const history = parseWikidataOrganizationHistory({
    entities: {
      Q987654321: {
        labels: { en: { value: "Example Group" } },
        aliases: { en: [{ value: "Example Holdings" }, { value: "Example Group" }] },
        claims: {
          P571: [{
            mainsnak: { datavalue: { value: { time: "+1981-00-00T00:00:00Z", precision: 9 } } },
            references: [{ snaks: { P854: [{ datavalue: { value: "https://example.com/history" } }] } }],
          }],
          P576: [{
            mainsnak: { datavalue: { value: { time: "+2025-04-12T00:00:00Z", precision: 11 } } },
            references: [{ snaks: { P854: [{ datavalue: { value: "http://example.com/invalid" } }] } }],
          }],
          P1448: [{
            mainsnak: { datavalue: { value: { text: "Example Industries", language: "en" } } },
            qualifiers: {
              P580: [{ datavalue: { value: { time: "+1990-00-00T00:00:00Z", precision: 9 } } }],
              P582: [{ datavalue: { value: { time: "+2000-00-00T00:00:00Z", precision: 9 } } }],
            },
            references: [{ snaks: { P854: [{ datavalue: { value: "https://example.com/names" } }] } }],
          }],
        },
      },
    },
  }, "Q987654321");

  assert.equal(history.label, "Example Group");
  assert.deepEqual(history.aliases, ["Example Holdings", "Example Group"]);
  assert.deepEqual(history.events, [
    { type: "inception", date: { value: "1981", precision: "year" }, sourceUrls: ["https://example.com/history"] },
    { type: "dissolution", date: { value: "2025-04-12", precision: "day" }, sourceUrls: [] },
  ]);
  assert.deepEqual(history.officialNames, [{
    value: "Example Industries",
    language: "en",
    validFrom: { value: "1990", precision: "year" },
    validUntil: { value: "2000", precision: "year" },
    sourceUrls: ["https://example.com/names"],
  }]);
  assert.throws(() => parseWikidataOrganizationHistory({}, "Q42 ; SERVICE"), /valid QID/);
});

test("Wikidata organization history uses the entity API and exposes typed sourced relationships", async () => {
  const requests: URL[] = [];
  const fetcher: typeof fetch = async input => {
    const url = new URL(String(input));
    requests.push(url);
    if (url.hostname === "www.wikidata.org") {
      return new Response(JSON.stringify({
        entities: {
          Q987654322: {
            labels: { en: { value: "Example Parent" } },
            aliases: { en: [{ value: "Example Holdings" }] },
            claims: {
              P571: [{
                mainsnak: { datavalue: { value: { time: "+1999-00-00T00:00:00Z", precision: 9 } } },
              }],
            },
          },
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ results: { bindings: [{
      subject: { value: "http://www.wikidata.org/entity/Q987654322" },
      property: { value: "http://www.wikidata.org/prop/direct/P749" },
      object: { value: "http://www.wikidata.org/entity/Q987654323" },
      subjectLabel: { value: "Example Parent" },
      objectLabel: { value: "Example Owner" },
      referenceUrl: { value: "https://example.com/ownership" },
    }] } }), { status: 200, headers: { "content-type": "application/sparql-results+json" } });
  };
  const client = new WikidataClient(fetcher, 0);
  const history = await client.organizationHistory("Q987654322");

  assert.equal(history.entityId, "Q987654322");
  assert.equal(history.events[0]?.date.value, "1999");
  assert.equal(history.relations[0]?.propertyId, "P749");
  assert.deepEqual(history.relations[0]?.sourceUrls, ["https://example.com/ownership"]);
  assert.equal(requests.some(url => url.hostname === "www.wikidata.org" && url.searchParams.get("action") === "wbgetentities"), true);
  const query = requests.find(url => url.hostname === "query-next.wikidata.org")?.searchParams.get("query") ?? "";
  assert.match(query, /P749/);
  assert.match(query, /P355/);
  assert.match(query, /P127/);
  assert.match(query, /P1365/);
  assert.match(query, /P1366/);
  assert.match(query, /P112/);
  assert.match(query, /P854/);
});

test("Wikidata client uses the Query Service v2 endpoint and fixed property sets", async () => {
  const requests: URL[] = [];
  const fetcher: typeof fetch = async input => {
    const url = new URL(String(input));
    requests.push(url);
    return new Response(JSON.stringify({ results: { bindings: [] } }), {
      status: 200,
      headers: { "content-type": "application/sparql-results+json" },
    });
  };
  const client = new WikidataClient(fetcher, 0);
  assert.deepEqual(await client.sequenceRelations("Q42"), []);
  assert.deepEqual(await client.organizationRelations("Q43"), []);
  assert.equal(requests[0]?.hostname, "query-next.wikidata.org");
  assert.match(requests[0]?.searchParams.get("query") ?? "", /wdt:P155 wdt:P156 wdt:P179/);
  assert.match(requests[1]?.searchParams.get("query") ?? "", /wdt:P749 wdt:P355/);
  await assert.rejects(() => client.sequenceRelations("Q42 ; SERVICE"), /valid QID/);
});

test("Wikidata client sends a bounded Wikibase entity search", async () => {
  let requested = new URL("https://example.com");
  const fetcher: typeof fetch = async input => {
    requested = new URL(String(input));
    return new Response(JSON.stringify({ search: [{ id: "Q42", label: "Douglas Adams" }] }), { status: 200 });
  };
  const client = new WikidataClient(fetcher, 0);
  const results = await client.searchEntities("  Douglas   Adams  ");
  assert.equal(results[0]?.id, "Q42");
  assert.equal(requested.hostname, "www.wikidata.org");
  assert.equal(requested.searchParams.get("limit"), "10");
  assert.equal(requested.searchParams.get("action"), "wbsearchentities");
});
