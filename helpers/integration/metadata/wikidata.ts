import { fetchProviderResponse, providerCacheOptions } from "@/helpers/integration/provider-http.js";

const ENTITY_API = "https://www.wikidata.org/w/api.php";
const QUERY_API = "https://query-next.wikidata.org/sparql";
const USER_AGENT = "Lemegeton/3.0 (https://github.com/Kyerstorm/Lemegeton)";
const CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 200;

export interface WikidataEntity {
  id: string;
  label: string;
  description: string | null;
  url: string;
}

export type WikidataRelationKind = "sequence" | "organization";

export interface WikidataRelation {
  subjectId: string;
  objectId: string;
  subjectLabel: string | null;
  objectLabel: string | null;
  propertyId: string;
  kind: WikidataRelationKind;
  sourceUrls?: string[];
}

export interface WikidataOrganizationDate {
  value: string;
  precision: "day" | "month" | "year";
}

export interface WikidataOrganizationEvent {
  type: "inception" | "dissolution";
  date: WikidataOrganizationDate;
  sourceUrls: string[];
}

export interface WikidataOfficialName {
  value: string;
  language: string;
  validFrom: WikidataOrganizationDate | null;
  validUntil: WikidataOrganizationDate | null;
  sourceUrls: string[];
}

export interface WikidataOrganizationHistory {
  entityId: string;
  label: string | null;
  aliases: string[];
  events: WikidataOrganizationEvent[];
  officialNames: WikidataOfficialName[];
  relations: WikidataRelation[];
}

type JsonObject = Record<string, unknown>;

const cache = new Map<string, { expiresAt: number; value: unknown }>();
let requestQueue: Promise<void> = Promise.resolve();
let nextRequestAt = 0;

function object(value: unknown): JsonObject | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as JsonObject
    : null;
}

function cleanString(value: unknown, limit = 500): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, limit) : null;
}

function validQid(value: string): string | null {
  const match = /^Q[1-9]\d{0,11}$/i.exec(value.trim());
  return match ? match[0].toUpperCase() : null;
}

function cached<T>(key: string): T | null {
  const value = cache.get(key);
  if (!value) return null;
  if (value.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return value.value as T;
}

function remember<T>(key: string, value: T): T {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

function entityUrl(id: string): string {
  return "https://www.wikidata.org/wiki/" + id;
}

export function parseWikidataEntitySearch(payload: unknown): WikidataEntity[] {
  const rows = object(payload)?.search;
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>();
  return rows.flatMap((value): WikidataEntity[] => {
    const row = object(value);
    const id = typeof row?.id === "string" ? validQid(row.id) : null;
    const label = cleanString(row?.label, 200);
    if (!id || !label || seen.has(id)) return [];
    seen.add(id);
    return [{
      id,
      label,
      description: cleanString(row?.description, 500),
      url: entityUrl(id),
    }];
  }).slice(0, 20);
}

function entityIdFromUri(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^http:\/\/www\.wikidata\.org\/entity\/(Q[1-9]\d{0,11})$/i.exec(value);
  return match?.[1]?.toUpperCase() ?? null;
}

function propertyIdFromUri(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^http:\/\/www\.wikidata\.org\/prop\/direct\/(P[1-9]\d{0,8})$/i.exec(value);
  return match?.[1]?.toUpperCase() ?? null;
}

function safeReferenceUrl(value: unknown): string | null {
  const raw = cleanString(value, 2_000);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function relationSourceUrls(row: JsonObject): string[] {
  const url = safeReferenceUrl(object(row.referenceUrl)?.value);
  return url ? [url] : [];
}

export function parseWikidataRelations(payload: unknown, kind: WikidataRelationKind): WikidataRelation[] {
  const bindings = object(object(payload)?.results)?.bindings;
  if (!Array.isArray(bindings)) return [];
  const unique = new Map<string, WikidataRelation>();
  for (const raw of bindings) {
    const row = object(raw);
    const subject = object(row?.subject);
    const property = object(row?.property);
    const target = object(row?.object);
    const subjectId = entityIdFromUri(subject?.value);
    const objectId = entityIdFromUri(target?.value);
    const propertyId = propertyIdFromUri(property?.value);
    if (!subjectId || !objectId || !propertyId) continue;
    const key = [subjectId, propertyId, objectId].join(":");
    const referenceUrls = relationSourceUrls(row ?? {});
    const existing = unique.get(key);
    if (existing) {
      const sourceUrls = existing.sourceUrls ?? (existing.sourceUrls = []);
      sourceUrls.push(...referenceUrls.filter(url => !sourceUrls.includes(url)));
      continue;
    }
    unique.set(key, {
      subjectId,
      objectId,
      subjectLabel: cleanString(object(row?.subjectLabel)?.value, 200),
      objectLabel: cleanString(object(row?.objectLabel)?.value, 200),
      propertyId,
      kind,
      sourceUrls: referenceUrls,
    });
  }
  return [...unique.values()].slice(0, 40);
}

function wikidataDate(value: unknown): WikidataOrganizationDate | null {
  const time = object(value);
  const raw = cleanString(time?.time, 80);
  const precision = time?.precision;
  if (!raw || typeof precision !== "number") return null;
  const match = /^([+-])(\d{4,})-(\d{2})-(\d{2})T/.exec(raw);
  if (!match) return null;
  const yearDigits = match[2]!.replace(/^0+(?=\d)/, "");
  const year = (match[1] === "-" ? "-" : "") + yearDigits;
  if (precision === 9) return { value: year, precision: "year" };
  const month = Number(match[3]);
  if (month < 1 || month > 12) return null;
  const monthText = String(month).padStart(2, "0");
  if (precision === 10) return { value: year + "-" + monthText, precision: "month" };
  if (precision !== 11) return null;
  const day = Number(match[4]);
  const absoluteYear = Math.abs(Number(year));
  const leapYear = absoluteYear % 4 === 0 && (absoluteYear % 100 !== 0 || absoluteYear % 400 === 0);
  const monthLengths = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (!Number.isInteger(day) || day < 1 || day > monthLengths[month - 1]!) return null;
  return { value: year + "-" + monthText + "-" + String(day).padStart(2, "0"), precision: "day" };
}

function claimValue(statement: unknown): unknown {
  const mainSnak = object(object(statement)?.mainsnak);
  return object(mainSnak?.datavalue)?.value;
}

function qualifierDate(statement: unknown, property: "P580" | "P582"): WikidataOrganizationDate | null {
  const qualifiers = object(object(statement)?.qualifiers);
  const values = qualifiers?.[property];
  if (!Array.isArray(values) || !values.length) return null;
  const snak = object(values[0]);
  return wikidataDate(object(snak?.datavalue)?.value);
}

function statementSourceUrls(statement: unknown): string[] {
  const references = object(statement)?.references;
  if (!Array.isArray(references)) return [];
  const urls = new Set<string>();
  for (const reference of references) {
    const snaks = object(object(reference)?.snaks);
    const values = snaks?.P854;
    if (!Array.isArray(values)) continue;
    for (const value of values) {
      const url = safeReferenceUrl(object(object(value)?.datavalue)?.value);
      if (url) urls.add(url);
    }
  }
  return [...urls].slice(0, 5);
}

export function parseWikidataOrganizationHistory(
  payload: unknown,
  requestedId: string,
): Omit<WikidataOrganizationHistory, "relations"> {
  const id = validQid(requestedId);
  if (!id) throw new TypeError("Wikidata identifiers must use a valid QID such as Q42.");
  const entities = object(object(payload)?.entities);
  const entity = object(entities?.[id]);
  const claims = object(entity?.claims) ?? {};
  const labels = object(entity?.labels);
  const aliases = object(entity?.aliases);
  const englishAliases = aliases?.en;
  const events: WikidataOrganizationEvent[] = [];
  for (const [property, type] of [["P571", "inception"], ["P576", "dissolution"]] as const) {
    const statements = claims[property];
    if (!Array.isArray(statements)) continue;
    for (const statement of statements) {
      const date = wikidataDate(claimValue(statement));
      if (date) events.push({ type, date, sourceUrls: statementSourceUrls(statement) });
    }
  }
  const officialNames: WikidataOfficialName[] = [];
  const nameClaims = claims.P1448;
  if (Array.isArray(nameClaims)) {
    for (const statement of nameClaims) {
      const value = object(claimValue(statement));
      const name = cleanString(value?.text, 200);
      if (!name) continue;
      officialNames.push({
        value: name,
        language: cleanString(value?.language, 20) ?? "unknown",
        validFrom: qualifierDate(statement, "P580"),
        validUntil: qualifierDate(statement, "P582"),
        sourceUrls: statementSourceUrls(statement),
      });
    }
  }
  const aliasValues = Array.isArray(englishAliases)
    ? englishAliases.flatMap(value => {
      const alias = cleanString(object(value)?.value, 200);
      return alias ? [alias] : [];
    }).filter((value, index, list) => list.indexOf(value) === index).slice(0, 12)
    : [];
  return {
    entityId: id,
    label: cleanString(object(labels?.en)?.value, 200),
    aliases: aliasValues,
    events: events.slice(0, 12),
    officialNames: officialNames.slice(0, 12),
  };
}

function relationQuery(id: string, properties: readonly string[]): string {
  const values = properties.map(property =>
    "(wdt:" + property + " p:" + property + " ps:" + property + ")",
  ).join(" ");
  return [
    "PREFIX wd: <http://www.wikidata.org/entity/>",
    "PREFIX wdt: <http://www.wikidata.org/prop/direct/>",
    "PREFIX p: <http://www.wikidata.org/prop/>",
    "PREFIX ps: <http://www.wikidata.org/prop/statement/>",
    "PREFIX prov: <http://www.w3.org/ns/prov#>",
    "PREFIX pr: <http://www.wikidata.org/prop/reference/>",
    "PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>",
    "SELECT ?subject ?property ?object ?subjectLabel ?objectLabel ?referenceUrl WHERE {",
    "  VALUES (?property ?statementProperty ?valueProperty) { " + values + " }",
    "  {",
    "    BIND(wd:" + id + " AS ?subject)",
    "    ?subject ?property ?object .",
    "    ?subject ?statementProperty ?statement .",
    "    ?statement ?valueProperty ?object .",
    "  }",
    "  UNION",
    "  {",
    "    ?subject ?property wd:" + id + " .",
    "    BIND(wd:" + id + " AS ?object)",
    "    ?subject ?statementProperty ?statement .",
    "    ?statement ?valueProperty wd:" + id + " .",
    "  }",
    "  OPTIONAL { ?statement prov:wasDerivedFrom ?reference . ?reference pr:P854 ?referenceUrl . }",
    '  OPTIONAL { ?subject rdfs:label ?subjectLabel . FILTER(LANG(?subjectLabel) = "en") }',
    '  OPTIONAL { ?object rdfs:label ?objectLabel . FILTER(LANG(?objectLabel) = "en") }',
    "}",
    "LIMIT 80",
  ].join("\n");
}





export class WikidataClient {
  constructor(
    private readonly fetcher: typeof fetch = globalThis.fetch,
    private readonly minimumIntervalMs = 1_000,
  ) {}

  async searchEntities(query: string): Promise<WikidataEntity[]> {
    const term = query.trim().replace(/\s+/g, " ").slice(0, 100);
    if (term.length < 2) return [];
    const key = "search:" + term.toLocaleLowerCase("en-US");
    const hit = cached<WikidataEntity[]>(key);
    if (hit) return hit;

    const url = new URL(ENTITY_API);
    url.search = new URLSearchParams({
      action: "wbsearchentities",
      search: term,
      language: "en",
      uselang: "en",
      type: "item",
      limit: "10",
      format: "json",
    }).toString();
    return remember(key, await this.request(url, parseWikidataEntitySearch));
  }

  async sequenceRelations(value: string): Promise<WikidataRelation[]> {
    return this.fetchRelations(value, "sequence", ["P155", "P156", "P179"]);
  }

  async organizationRelations(value: string): Promise<WikidataRelation[]> {
    return this.fetchRelations(value, "organization", ["P749", "P355", "P127", "P1365", "P1366", "P112"]);
  }

  async organizationHistory(value: string): Promise<WikidataOrganizationHistory> {
    const id = validQid(value);
    if (!id) throw new TypeError("Wikidata identifiers must use a valid QID such as Q42.");
    const key = "organization-history:" + id;
    const hit = cached<WikidataOrganizationHistory>(key);
    if (hit) return hit;

    const url = new URL(ENTITY_API);
    url.search = new URLSearchParams({
      action: "wbgetentities",
      ids: id,
      props: "claims|labels|aliases",
      languages: "en",
      format: "json",
    }).toString();
    const [details, relations] = await Promise.all([
      this.request(url, payload => parseWikidataOrganizationHistory(payload, id)),
      this.organizationRelations(id),
    ]);
    return remember(key, { ...details, relations });
  }

  private async fetchRelations(
    value: string,
    kind: WikidataRelationKind,
    properties: readonly string[],
  ): Promise<WikidataRelation[]> {
    const id = validQid(value);
    if (!id) throw new TypeError("Wikidata identifiers must use a valid QID such as Q42.");
    const key = kind + ":" + id;
    const hit = cached<WikidataRelation[]>(key);
    if (hit) return hit;

    const url = new URL(QUERY_API);
    url.searchParams.set("query", relationQuery(id, properties));
    url.searchParams.set("format", "json");
    return remember(key, await this.request(url, payload => parseWikidataRelations(payload, kind)));
  }

  private async request<T>(url: URL, parse: (payload: unknown) => T): Promise<T> {
    const previous = requestQueue;
    let release!: () => void;
    requestQueue = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try {
      const wait = Math.max(0, this.minimumIntervalMs - (Date.now() - nextRequestAt));
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      nextRequestAt = Date.now();
      const response = await fetchProviderResponse(this.fetcher, url, {
        headers: {
          Accept: "application/sparql-results+json, application/json;q=0.9",
          "User-Agent": USER_AGENT,
        },
        signal: AbortSignal.timeout(12_000),
      }, { cache: providerCacheOptions("wikidata", url, 3_600), maxAttempts: 2, maxRetryDelayMs: 2_000 });
      if (!response.ok) throw new Error("Wikidata returned HTTP " + response.status + ".");
      return parse(await response.json());
    } finally {
      release();
    }
  }
}
