import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { query, queryOne, transaction } from "@/src/utility/database/libsql/database.js";
import { cleanText, requireCleanText } from "@/helpers/security/security.js";

export type CasebookStatus = "draft" | "published" | "paused" | "closed" | "cancelled";
export type CasebookUnlockMode = "manual" | "all" | "any";
export type CasebookEntityType = "suspect" | "location" | "object" | "organization";
export type CasebookReportTarget = "case" | "evidence" | "theory" | "entity" | "relationship" | "event";

export interface CasebookCase {
  id: string;
  guild_id: string;
  author_id: string;
  title: string;
  premise: string;
  status: CasebookStatus;
  created_at: string;
  fictional_confirmed: boolean;
  solution_revealed_at: string | null;
  is_hidden: boolean;
}
export interface CasebookEvidence {
  id: string;
  title: string;
  description: string;
  unlock_order: number;
  unlock_mode: CasebookUnlockMode;
  required_evidence_ids: string;
  is_red_herring: boolean | null;
  is_unlocked: boolean;
  is_hidden: boolean;
}
export interface CasebookTheory {
  id: string;
  team_key: string;
  author_id: string;
  theory: string;
  cited_evidence_ids: string;
  status: "open" | "submitted" | "correct" | "incorrect";
  created_at: string;
}
export interface CasebookTeam {
  id: string;
  name: string;
  created_by: string;
  member_count: number;
  is_mine: boolean;
}
export interface CasebookEntity {
  id: string;
  entity_type: CasebookEntityType;
  name: string;
  description: string;
}
export interface CasebookRelationship {
  id: string;
  source_entity_id: string;
  target_entity_id: string;
  relationship_type: string;
  description: string;
  evidence_ids: string;
}
export interface CasebookEvent {
  id: string;
  chronology_order: number;
  occurred_at: string;
  title: string;
  description: string;
  required_evidence_ids: string;
}
export interface CasebookHint {
  id: string;
  hint_order: number;
  title: string;
  content: string;
}
export interface CasebookReport {
  id: string;
  target_type: CasebookReportTarget;
  target_id: string;
  reported_by: string;
  reason: string;
  created_at: string;
}
export interface CasebookDetails {
  case: CasebookCase;
  evidence: CasebookEvidence[];
  theories: CasebookTheory[];
  teams: CasebookTeam[];
  viewerTeamId: string | null;
  discoverableEvidence: Array<{ id: string; title: string; unlock_order: number }>;
  entities: CasebookEntity[];
  relationships: CasebookRelationship[];
  events: CasebookEvent[];
  hints: CasebookHint[];
  pendingReports: CasebookReport[];
}
export interface CasebookPreview {
  issues: string[];
  evidence: CasebookEvidence[];
  entities: CasebookEntity[];
  relationships: CasebookRelationship[];
  events: CasebookEvent[];
}


function solutionKey(secret: string): Buffer {
  if (Buffer.byteLength(secret, "utf8") < 32) throw new Error("The Casebook solution secret must be at least 32 bytes.");
  return createHash("sha256").update(secret + "::Lemegeton::Casebook::v1").digest();
}
function encryptSolution(secret: string, solution: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", solutionKey(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(solution, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ciphertext.toString("base64")].join(":");
}
function decryptSolution(secret: string, value: string): string {
  const [version, ivText, tagText, cipherText] = value.split(":");
  if (version !== "v1" || !ivText || !tagText || !cipherText) throw new Error("The stored solution format is not supported.");
  const decipher = createDecipheriv("aes-256-gcm", solutionKey(secret), Buffer.from(ivText, "base64"));
  decipher.setAuthTag(Buffer.from(tagText, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(cipherText, "base64")), decipher.final()]).toString("utf8");
}
function parseIds(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? [...new Set(parsed.filter((entry): entry is string => typeof entry === "string" && /^\d{1,20}$/.test(entry)))]
      : [];
  } catch {
    return [];
  }
}
function normalizeIds(values: readonly string[] | undefined, maximum = 10): string[] {
  const ids = [...new Set((values ?? []).map(value => value.trim()).filter(Boolean))];
  if (ids.length > maximum || ids.some(id => !/^\d{1,20}$/.test(id))) {
    throw new Error("Evidence references must be valid IDs, with no more than " + maximum + " references.");
  }
  return ids;
}
async function assertEvidenceReferences(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> },
  input: { guildId: string; caseId: string; ids: readonly string[]; excludeId?: string },
): Promise<void> {
  if (!input.ids.length) return;
  if (input.ids.includes(input.excludeId ?? "")) throw new Error("Evidence cannot depend on itself.");
  const placeholders = input.ids.map((_, index) => "$" + (index + 3)).join(",");
  const result = await client.query(
    "SELECT id::text FROM casebook_evidence WHERE case_id=$1 AND guild_id=$2 AND id IN (" + placeholders + ")",
    [input.caseId, input.guildId, ...input.ids],
  );
  const found = new Set((result.rows as Array<{ id: string }>).map(row => row.id));
  if (input.ids.some(id => !found.has(id))) throw new Error("Every evidence reference must belong to this case.");
}
async function assertCaseAuthor(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> },
  guildId: string,
  caseId: string,
  authorId: string,
  allowedStatuses: readonly CasebookStatus[],
): Promise<CasebookStatus> {
  const result = await client.query(
    "SELECT author_id::text,status FROM casebook_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
    [caseId, guildId],
  );
  const row = result.rows[0] as { author_id: string; status: CasebookStatus } | undefined;
  if (!row || row.author_id !== authorId) throw new Error("Only the case author can make this change.");
  if (!allowedStatuses.includes(row.status)) throw new Error("This change is not available in the current case status.");
  return row.status;
}
async function unlockedEvidenceSet(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> },
  guildId: string,
  caseId: string,
): Promise<Set<string>> {
  const result = await client.query(
    "SELECT id::text FROM casebook_evidence WHERE case_id=$1 AND guild_id=$2 AND is_unlocked=1 AND is_hidden=0",
    [caseId, guildId],
  );
  return new Set((result.rows as Array<{ id: string }>).map(row => row.id));
}
function conditionsMet(mode: CasebookUnlockMode, requiredIds: readonly string[], unlocked: ReadonlySet<string>): boolean {
  if (mode === "manual" || !requiredIds.length) return mode === "manual";
  return mode === "all"
    ? requiredIds.every(id => unlocked.has(id))
    : requiredIds.some(id => unlocked.has(id));
}
async function validateEvidenceGraph(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> },
  guildId: string,
  caseId: string,
  candidate?: { id: string; unlockMode: CasebookUnlockMode; requiredIds: string[] },
): Promise<string[]> {
  const rows = await client.query(
    "SELECT id::text,unlock_mode,required_evidence_ids FROM casebook_evidence WHERE case_id=$1 AND guild_id=$2",
    [caseId, guildId],
  );
  const graph = new Map<string, { mode: CasebookUnlockMode; ids: string[] }>();
  for (const row of rows.rows as Array<{ id: string; unlock_mode: CasebookUnlockMode; required_evidence_ids: string }>) {
    graph.set(row.id, { mode: row.unlock_mode, ids: parseIds(row.required_evidence_ids) });
  }
  if (candidate) graph.set(candidate.id, { mode: candidate.unlockMode, ids: candidate.requiredIds });
  const issues: string[] = [];
  for (const [id, rule] of graph) {
    if (rule.mode !== "manual" && !rule.ids.length) issues.push("Evidence #" + id + " has a condition but no prerequisites.");
    for (const reference of rule.ids) if (!graph.has(reference)) {
      issues.push("Evidence #" + id + " references missing evidence #" + reference + ".");
    }
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): boolean => {
    if (visiting.has(id)) return false;
    if (visited.has(id)) return true;
    visiting.add(id);
    const rule = graph.get(id);
    for (const dependency of rule?.ids ?? []) {
      if (graph.has(dependency) && !visit(dependency)) return false;
    }
    visiting.delete(id);
    visited.add(id);
    return true;
  };
  for (const id of graph.keys()) if (!visit(id)) {
    issues.push("Evidence conditions contain a cycle.");
    break;
  }
  const reachable = new Set<string>();
  for (const [id, rule] of graph) if (!rule.ids.length) reachable.add(id);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [id, rule] of graph) {
      if (reachable.has(id) || !rule.ids.length) continue;
      const ready = rule.mode === "any"
        ? rule.ids.some(reference => reachable.has(reference))
        : rule.ids.every(reference => reachable.has(reference));
      if (ready) {
        reachable.add(id);
        changed = true;
      }
    }
  }
  for (const id of graph.keys()) if (!reachable.has(id)) {
    issues.push("Evidence #" + id + " can never be reached from the starting evidence.");
  }
  return [...new Set(issues)];
}
async function validateCasebook(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> },
  guildId: string,
  caseId: string,
): Promise<string[]> {
  const issues: string[] = [];
  const caseResult = await client.query(
    "SELECT fictional_confirmed FROM casebook_cases WHERE id=$1 AND guild_id=$2",
    [caseId, guildId],
  );
  const caseRow = caseResult.rows[0] as { fictional_confirmed: number | boolean } | undefined;
  if (!caseRow || !Boolean(caseRow.fictional_confirmed)) issues.push("The author must confirm that the case uses only invented characters and events.");
  const evidence = await client.query(
    "SELECT id::text,unlock_mode,required_evidence_ids FROM casebook_evidence WHERE case_id=$1 AND guild_id=$2 ORDER BY unlock_order",
    [caseId, guildId],
  );
  if (!evidence.rows.length) issues.push("Add at least one evidence item.");
  else if (!(evidence.rows as Array<{ required_evidence_ids: string }>).some(row => !parseIds(row.required_evidence_ids).length)) {
    issues.push("At least one evidence item must be available at the start.");
  }
  issues.push(...await validateEvidenceGraph(client, guildId, caseId));
  const entities = await client.query(
    "SELECT id FROM casebook_entities WHERE case_id=$1 AND guild_id=$2",
    [caseId, guildId],
  );
  const entityIds = new Set((entities.rows as Array<{ id: string }>).map(row => String(row.id)));
  const relationships = await client.query(
    "SELECT source_entity_id::text,target_entity_id::text FROM casebook_entity_relationships WHERE case_id=$1 AND guild_id=$2",
    [caseId, guildId],
  );
  for (const relation of relationships.rows as Array<{ source_entity_id: string; target_entity_id: string }>) {
    if (!entityIds.has(relation.source_entity_id) || !entityIds.has(relation.target_entity_id)) {
      issues.push("A relationship references an entity outside this case.");
    }
  }
  const knownEvidence = new Set((evidence.rows as Array<{ id: string }>).map(row => row.id));
  const eventRows = await client.query(
    "SELECT required_evidence_ids FROM casebook_events WHERE case_id=$1 AND guild_id=$2",
    [caseId, guildId],
  );
  for (const event of eventRows.rows as Array<{ required_evidence_ids: string }>) {
    if (parseIds(event.required_evidence_ids).some(id => !knownEvidence.has(id))) {
      issues.push("A timeline event references missing evidence.");
    }
  }
  const pathRows = await client.query(
    "SELECT evidence_ids FROM casebook_solution_paths WHERE case_id=$1 AND guild_id=$2",
    [caseId, guildId],
  );
  for (const path of pathRows.rows as Array<{ evidence_ids: string }>) {
    if (parseIds(path.evidence_ids).some(id => !knownEvidence.has(id))) {
      issues.push("A solution path references missing evidence.");
    }
  }
  return [...new Set(issues)];
}

export async function createCasebookCase(input: {
  guildId: string; authorId: string; title: string; premise: string; solution: string;
  solutionSecret: string; fictionalConfirmed: boolean;
}): Promise<string> {
  const title = requireCleanText(input.title, 180, "Case title");
  const premise = requireCleanText(input.premise, 2_000, "Case premise");
  const solution = requireCleanText(input.solution, 2_000, "Case solution");
  if (input.fictionalConfirmed !== true) throw new Error("Casebooks only support invented characters and events. Confirm the fictional-only rule to continue.");
  const encrypted = encryptSolution(input.solutionSecret, solution);
  const row = await queryOne<{ id: string }>(
    "INSERT INTO casebook_cases (guild_id,author_id,title,premise,answer_key,status,fictional_confirmed) VALUES ($1,$2,$3,$4,$5,'draft',1) RETURNING id::text AS id",
    [input.guildId, input.authorId, title, premise, encrypted],
  );
  if (!row) throw new Error("The casebook entry could not be created.");
  return row.id;
}
export async function listCasebookCases(
  guildId: string, viewerId: string, canModerate = false, limit = 15,
): Promise<Array<{
  id: string; title: string; status: string; evidence_count: number; theory_count: number; team_count: number; is_hidden: boolean;
}>> {
  return query(
    "SELECT c.id::text,c.title,c.status,c.is_hidden," +
    "(SELECT COUNT(*) FROM casebook_evidence e WHERE e.case_id=c.id AND e.guild_id=c.guild_id AND e.is_unlocked=1 AND e.is_hidden=0)::INT AS evidence_count," +
    "(SELECT COUNT(*) FROM casebook_theories t WHERE t.case_id=c.id AND t.guild_id=c.guild_id AND t.is_hidden=0)::INT AS theory_count," +
    "(SELECT COUNT(*) FROM casebook_teams tm WHERE tm.case_id=c.id AND tm.guild_id=c.guild_id)::INT AS team_count " +
    "FROM casebook_cases c WHERE c.guild_id=$1 AND c.status IN ('published','paused','closed') " +
    "AND (c.is_hidden=0 OR c.author_id=$2 OR $3=1) ORDER BY c.created_at DESC LIMIT $4",
    [guildId, viewerId, canModerate ? 1 : 0, Math.max(1, Math.min(25, Math.floor(limit)))],
  );
}

export async function getCasebookCase(
  guildId: string, caseId: string, viewerId: string, canModerate = false,
): Promise<CasebookDetails | null> {
  const caseItem = await queryOne<CasebookCase>(
    "SELECT id::text,guild_id::text,author_id::text,title,premise,status,created_at,fictional_confirmed,solution_revealed_at,is_hidden " +
    "FROM casebook_cases WHERE id=$1 AND guild_id=$2",
    [caseId, guildId],
  );
  if (!caseItem || (caseItem.status === "draft" && caseItem.author_id !== viewerId)) return null;
  const isAuthor = caseItem.author_id === viewerId;
  if (caseItem.is_hidden && !isAuthor && !canModerate) return null;
  const membership = await queryOne<{ team_id: string }>(
    "SELECT team_id::text FROM casebook_team_memberships WHERE case_id=$1 AND guild_id=$2 AND user_id=$3",
    [caseId, guildId, viewerId],
  );
  const viewerTeamId = membership?.team_id ?? null;
  const viewerTeamKey = viewerTeamId ? "team:" + viewerTeamId : "member:" + viewerId;
  const [evidence, theories, teams, entities, relationships, events, hints, reports] = await Promise.all([
    query<CasebookEvidence>(
      "SELECT e.id::text,e.title,e.description,e.unlock_order,e.unlock_mode,e.required_evidence_ids," +
      "CASE WHEN c.status='closed' OR c.author_id=$3 THEN e.is_red_herring ELSE NULL END AS is_red_herring," +
      "e.is_unlocked,e.is_hidden FROM casebook_evidence e JOIN casebook_cases c ON c.id=e.case_id " +
      "WHERE e.case_id=$1 AND e.guild_id=$2 AND (e.is_unlocked=1 OR c.status='closed' OR c.author_id=$3) " +
      "AND (e.is_hidden=0 OR c.author_id=$3 OR $4=1) ORDER BY e.unlock_order ASC LIMIT 25",
      [caseId, guildId, viewerId, canModerate ? 1 : 0],
    ),
    query<CasebookTheory>(
      "SELECT t.id::text,t.team_key,t.author_id::text,t.theory,t.cited_evidence_ids,t.status,t.created_at " +
      "FROM casebook_theories t JOIN casebook_cases c ON c.id=t.case_id " +
      "WHERE t.case_id=$1 AND t.guild_id=$2 AND (c.author_id=$3 OR t.author_id=$3 OR t.team_key=$4 OR c.status='closed') " +
      "AND (t.is_hidden=0 OR c.author_id=$3 OR $5=1) ORDER BY t.created_at DESC LIMIT 25",
      [caseId, guildId, viewerId, viewerTeamKey, canModerate ? 1 : 0],
    ),
    query<CasebookTeam>(
      "SELECT tm.id::text,tm.name,tm.created_by::text," +
      "(SELECT COUNT(*) FROM casebook_team_memberships m WHERE m.team_id=tm.id AND m.case_id=tm.case_id AND m.guild_id=tm.guild_id)::INT AS member_count " +
      "FROM casebook_teams tm WHERE tm.case_id=$1 AND tm.guild_id=$2 ORDER BY tm.created_at ASC LIMIT 12",
      [caseId, guildId],
    ),
    query<CasebookEntity>(
      "SELECT id::text,entity_type,name,description FROM casebook_entities WHERE case_id=$1 AND guild_id=$2 " +
      "AND (is_hidden=0 OR $3=1 OR EXISTS (SELECT 1 FROM casebook_cases c WHERE c.id=casebook_entities.case_id AND c.author_id=$4)) ORDER BY id ASC LIMIT 25",
      [caseId, guildId, canModerate ? 1 : 0, viewerId],
    ),
    query<CasebookRelationship>(
      "SELECT id::text,source_entity_id::text,target_entity_id::text,relationship_type,description,evidence_ids " +
      "FROM casebook_entity_relationships WHERE case_id=$1 AND guild_id=$2 AND (is_hidden=0 OR $3=1 OR EXISTS " +
      "(SELECT 1 FROM casebook_cases c WHERE c.id=casebook_entity_relationships.case_id AND c.author_id=$4)) ORDER BY id ASC LIMIT 40",
      [caseId, guildId, canModerate ? 1 : 0, viewerId],
    ),
    query<CasebookEvent>(
      "SELECT id::text,chronology_order,occurred_at,title,description,required_evidence_ids FROM casebook_events " +
      "WHERE case_id=$1 AND guild_id=$2 AND (is_hidden=0 OR $3=1 OR EXISTS (SELECT 1 FROM casebook_cases c WHERE c.id=casebook_events.case_id AND c.author_id=$4)) " +
      "ORDER BY chronology_order ASC LIMIT 25",
      [caseId, guildId, canModerate ? 1 : 0, viewerId],
    ),
    query<CasebookHint>(
      "SELECT id::text,hint_order,title,content FROM casebook_hints WHERE case_id=$1 AND guild_id=$2 AND is_revealed=1 ORDER BY hint_order ASC LIMIT 5",
      [caseId, guildId],
    ),
    isAuthor || canModerate ? query<CasebookReport>(
      "SELECT id::text,target_type,target_id::text,reported_by::text,reason,created_at FROM casebook_reports " +
      "WHERE case_id=$1 AND guild_id=$2 AND status='pending' ORDER BY created_at ASC LIMIT 10",
      [caseId, guildId],
    ) : Promise.resolve([]),
  ]);
  const unlocked = new Set(evidence.filter(entry => entry.is_unlocked).map(entry => entry.id));
  const lockedCandidates = isAuthor || canModerate ? [] : await query<{
    id: string; title: string; unlock_order: number; unlock_mode: CasebookUnlockMode; required_evidence_ids: string;
  }>(
    "SELECT id::text,title,unlock_order,unlock_mode,required_evidence_ids FROM casebook_evidence " +
    "WHERE case_id=$1 AND guild_id=$2 AND is_unlocked=0 AND is_hidden=0 ORDER BY unlock_order ASC LIMIT 25",
    [caseId, guildId],
  );
  const discoverableEvidence = lockedCandidates
    .filter(entry => entry.unlock_mode !== "manual" && conditionsMet(entry.unlock_mode, parseIds(entry.required_evidence_ids), unlocked))
    .map(({ id, title, unlock_order }) => ({ id, title, unlock_order }));
  const visibleEntityIds = new Set(entities.map(entity => entity.id));
  const visibleRelationships = isAuthor || canModerate
    ? relationships
    : relationships.filter(entry =>
      visibleEntityIds.has(entry.source_entity_id)
      && visibleEntityIds.has(entry.target_entity_id)
      && parseIds(entry.evidence_ids).every(id => unlocked.has(id)),
    );
  const visibleEvents = isAuthor || canModerate
    ? events
    : events.filter(entry => parseIds(entry.required_evidence_ids).every(id => unlocked.has(id)));
  return {
    case: caseItem,
    evidence,
    theories,
    teams: teams.map(team => ({ ...team, is_mine: team.id === viewerTeamId })),
    viewerTeamId,
    discoverableEvidence,
    entities,
    relationships: visibleRelationships,
    events: visibleEvents,
    hints,
    pendingReports: reports,
  };
}

export async function addCasebookEvidence(input: {
  guildId: string; caseId: string; authorId: string; title: string; description: string;
  redHerring?: boolean; unlockMode?: CasebookUnlockMode; requiredEvidenceIds?: readonly string[];
}): Promise<string> {
  const title = requireCleanText(input.title, 180, "Evidence title");
  const description = requireCleanText(input.description, 1_000, "Evidence description");
  const unlockMode = input.unlockMode ?? "manual";
  const requiredIds = normalizeIds(input.requiredEvidenceIds);
  if (!["manual", "all", "any"].includes(unlockMode)) throw new Error("Choose manual, all or any evidence unlock conditions.");
  if ((unlockMode === "manual" && requiredIds.length) || (unlockMode !== "manual" && !requiredIds.length)) {
    throw new Error("Manual evidence has no prerequisites. Conditional evidence needs at least one prerequisite.");
  }
  return transaction(async client => {
    await assertCaseAuthor(client, input.guildId, input.caseId, input.authorId, ["draft"]);
    const position = await client.query(
      "SELECT COALESCE(MAX(unlock_order),0)+1 AS next_position FROM casebook_evidence WHERE case_id=$1 AND guild_id=$2",
      [input.caseId, input.guildId],
    );
    const next = Number((position.rows[0] as { next_position: number } | undefined)?.next_position ?? 1);
    if (next > 25) throw new Error("A case can have at most 25 evidence items.");
    await assertEvidenceReferences(client, { guildId: input.guildId, caseId: input.caseId, ids: requiredIds });
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO casebook_evidence (case_id,guild_id,title,description,unlock_order,is_red_herring,unlock_mode,required_evidence_ids) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id::text AS id",
      [input.caseId, input.guildId, title, description, next, input.redHerring ? 1 : 0, unlockMode, JSON.stringify(requiredIds)],
    );
    const id = inserted.rows[0]?.id;
    if (!id) throw new Error("Evidence could not be saved.");
    const issues = await validateEvidenceGraph(client, input.guildId, input.caseId);
    if (issues.some(issue => issue.includes("cycle") || issue.includes("never be reached"))) {
      throw new Error(issues.join(" "));
    }
    return id;
  });
}
async function snapshotEvidence(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> },
  input: { guildId: string; caseId: string; evidenceId: string; editorId: string },
): Promise<void> {
  const result = await client.query(
    "SELECT title,description,is_red_herring,unlock_mode,required_evidence_ids FROM casebook_evidence " +
    "WHERE id=$1 AND case_id=$2 AND guild_id=$3",
    [input.evidenceId, input.caseId, input.guildId],
  );
  const row = result.rows[0] as {
    title: string; description: string; is_red_herring: number; unlock_mode: string; required_evidence_ids: string;
  } | undefined;
  if (!row) throw new Error("That evidence item is no longer available.");
  const count = await client.query(
    "SELECT COUNT(*) AS count FROM casebook_evidence_revisions WHERE evidence_id=$1 AND case_id=$2 AND guild_id=$3",
    [input.evidenceId, input.caseId, input.guildId],
  );
  const number = Number((count.rows[0] as { count: number | string } | undefined)?.count ?? 0) + 1;
  await client.query(
    "INSERT INTO casebook_evidence_revisions (case_id,guild_id,evidence_id,revision_number,title,description,is_red_herring,unlock_mode,required_evidence_ids,edited_by) " +
    "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
    [input.caseId, input.guildId, input.evidenceId, number, row.title, row.description, row.is_red_herring, row.unlock_mode, row.required_evidence_ids, input.editorId],
  );
}
export async function editCasebookEvidence(input: {
  guildId: string; caseId: string; evidenceId: string; authorId: string;
  title: string; description: string; redHerring: boolean;
}): Promise<void> {
  const title = requireCleanText(input.title, 180, "Evidence title");
  const description = requireCleanText(input.description, 1_000, "Evidence description");
  await transaction(async client => {
    await assertCaseAuthor(client, input.guildId, input.caseId, input.authorId, ["draft", "published", "paused"]);
    await snapshotEvidence(client, {
      guildId: input.guildId, caseId: input.caseId, evidenceId: input.evidenceId, editorId: input.authorId,
    });
    const updated = await client.query(
      "UPDATE casebook_evidence SET title=$1,description=$2,is_red_herring=$3,edited_at=CURRENT_TIMESTAMP " +
      "WHERE id=$4 AND case_id=$5 AND guild_id=$6",
      [title, description, input.redHerring ? 1 : 0, input.evidenceId, input.caseId, input.guildId],
    );
    if (!updated.rowCount) throw new Error("That evidence item is no longer available.");
  });
}
export async function listCasebookEvidenceRevisions(input: {
  guildId: string; caseId: string; evidenceId: string; authorId: string;
}): Promise<Array<{ id: string; revision_number: number; title: string; description: string; is_red_herring: number; created_at: string }>> {
  const owner = await queryOne<{ author_id: string }>(
    "SELECT author_id::text FROM casebook_cases WHERE id=$1 AND guild_id=$2",
    [input.caseId, input.guildId],
  );
  if (!owner || owner.author_id !== input.authorId) throw new Error("Only the case author can view evidence history.");
  return query(
    "SELECT id::text,revision_number,title,description,is_red_herring,created_at FROM casebook_evidence_revisions " +
    "WHERE evidence_id=$1 AND case_id=$2 AND guild_id=$3 ORDER BY revision_number DESC LIMIT 10",
    [input.evidenceId, input.caseId, input.guildId],
  );
}
export async function rollbackCasebookEvidence(input: {
  guildId: string; caseId: string; evidenceId: string; revisionId: string; authorId: string;
}): Promise<void> {
  await transaction(async client => {
    await assertCaseAuthor(client, input.guildId, input.caseId, input.authorId, ["draft", "published", "paused"]);
    const revision = await client.query(
      "SELECT title,description,is_red_herring FROM casebook_evidence_revisions WHERE id=$1 AND evidence_id=$2 AND case_id=$3 AND guild_id=$4",
      [input.revisionId, input.evidenceId, input.caseId, input.guildId],
    );
    const previous = revision.rows[0] as { title: string; description: string; is_red_herring: number } | undefined;
    if (!previous) throw new Error("That evidence revision is no longer available.");
    await snapshotEvidence(client, {
      guildId: input.guildId, caseId: input.caseId, evidenceId: input.evidenceId, editorId: input.authorId,
    });
    const updated = await client.query(
      "UPDATE casebook_evidence SET title=$1,description=$2,is_red_herring=$3,edited_at=CURRENT_TIMESTAMP " +
      "WHERE id=$4 AND case_id=$5 AND guild_id=$6",
      [previous.title, previous.description, previous.is_red_herring, input.evidenceId, input.caseId, input.guildId],
    );
    if (!updated.rowCount) throw new Error("That evidence item is no longer available.");
  });
}

export async function createCasebookTeam(input: {
  guildId: string; caseId: string; userId: string; name: string;
}): Promise<string> {
  const name = requireCleanText(input.name, 40, "Team name");
  return transaction(async client => {
    const caseResult = await client.query(
      "SELECT status,is_hidden FROM casebook_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.caseId, input.guildId],
    );
    const row = caseResult.rows[0] as { status: string; is_hidden: number | boolean } | undefined;
    if (!row || row.status !== "published" || row.is_hidden) throw new Error("Teams can only be created for visible, published cases.");
    const membership = await client.query(
      "SELECT team_id FROM casebook_team_memberships WHERE case_id=$1 AND guild_id=$2 AND user_id=$3",
      [input.caseId, input.guildId, input.userId],
    );
    if (membership.rows.length) throw new Error("You already belong to a team in this case.");
    const count = await client.query(
      "SELECT COUNT(*) AS count FROM casebook_teams WHERE case_id=$1 AND guild_id=$2",
      [input.caseId, input.guildId],
    );
    if (Number((count.rows[0] as { count: number | string } | undefined)?.count ?? 0) >= 12) {
      throw new Error("This case already has the maximum of 12 teams.");
    }
    const created = await client.query<{ id: string }>(
      "INSERT INTO casebook_teams (case_id,guild_id,name,created_by) VALUES ($1,$2,$3,$4) RETURNING id::text",
      [input.caseId, input.guildId, name, input.userId],
    );
    const teamId = created.rows[0]?.id;
    if (!teamId) throw new Error("The team could not be created.");
    await client.query(
      "INSERT INTO casebook_team_memberships (case_id,guild_id,team_id,user_id) VALUES ($1,$2,$3,$4)",
      [input.caseId, input.guildId, teamId, input.userId],
    );
    return teamId;
  });
}
export async function joinCasebookTeam(input: {
  guildId: string; caseId: string; teamId: string; userId: string;
}): Promise<void> {
  await transaction(async client => {
    const caseResult = await client.query(
      "SELECT status,is_hidden FROM casebook_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.caseId, input.guildId],
    );
    const row = caseResult.rows[0] as { status: string; is_hidden: number | boolean } | undefined;
    if (!row || row.status !== "published" || row.is_hidden) throw new Error("Teams can only be joined while a case is visible and published.");
    const membership = await client.query(
      "SELECT team_id FROM casebook_team_memberships WHERE case_id=$1 AND guild_id=$2 AND user_id=$3",
      [input.caseId, input.guildId, input.userId],
    );
    if (membership.rows.length) throw new Error("You already belong to a team in this case.");
    const team = await client.query(
      "SELECT id FROM casebook_teams WHERE id=$1 AND case_id=$2 AND guild_id=$3",
      [input.teamId, input.caseId, input.guildId],
    );
    if (!team.rows.length) throw new Error("That team is not available in this case.");
    const members = await client.query(
      "SELECT COUNT(*) AS count FROM casebook_team_memberships WHERE team_id=$1 AND case_id=$2 AND guild_id=$3",
      [input.teamId, input.caseId, input.guildId],
    );
    if (Number((members.rows[0] as { count: number | string } | undefined)?.count ?? 0) >= 12) {
      throw new Error("That team is full.");
    }
    await client.query(
      "INSERT INTO casebook_team_memberships (case_id,guild_id,team_id,user_id) VALUES ($1,$2,$3,$4)",
      [input.caseId, input.guildId, input.teamId, input.userId],
    );
  });
}

export async function addCasebookEntity(input: {
  guildId: string; caseId: string; authorId: string; entityType: CasebookEntityType; name: string; description: string;
}): Promise<string> {
  const name = requireCleanText(input.name, 100, "Entity name");
  const description = requireCleanText(input.description, 700, "Entity description");
  if (!["suspect", "location", "object", "organization"].includes(input.entityType)) throw new Error("Choose a supported fictional entity type.");
  return transaction(async client => {
    await assertCaseAuthor(client, input.guildId, input.caseId, input.authorId, ["draft"]);
    const count = await client.query("SELECT COUNT(*) AS count FROM casebook_entities WHERE case_id=$1 AND guild_id=$2", [input.caseId, input.guildId]);
    if (Number((count.rows[0] as { count: number | string } | undefined)?.count ?? 0) >= 25) throw new Error("A case can have at most 25 entities.");
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO casebook_entities (case_id,guild_id,entity_type,name,description) VALUES ($1,$2,$3,$4,$5) RETURNING id::text",
      [input.caseId, input.guildId, input.entityType, name, description],
    );
    if (!inserted.rows[0]?.id) throw new Error("The entity could not be saved.");
    return inserted.rows[0].id;
  });
}
export async function addCasebookRelationship(input: {
  guildId: string; caseId: string; authorId: string; sourceEntityId: string; targetEntityId: string;
  relationshipType: string; description: string; evidenceIds?: readonly string[];
}): Promise<string> {
  if (input.sourceEntityId === input.targetEntityId) throw new Error("An entity cannot be related to itself.");
  const relationshipType = requireCleanText(input.relationshipType, 60, "Relationship type");
  const description = requireCleanText(input.description, 500, "Relationship description");
  const evidenceIds = normalizeIds(input.evidenceIds);
  return transaction(async client => {
    await assertCaseAuthor(client, input.guildId, input.caseId, input.authorId, ["draft"]);
    const entities = await client.query(
      "SELECT id::text FROM casebook_entities WHERE case_id=$1 AND guild_id=$2 AND id IN ($3,$4)",
      [input.caseId, input.guildId, input.sourceEntityId, input.targetEntityId],
    );
    if (entities.rows.length !== 2) throw new Error("Both ends of a relationship must be entities in this case.");
    await assertEvidenceReferences(client, { guildId: input.guildId, caseId: input.caseId, ids: evidenceIds });
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO casebook_entity_relationships (case_id,guild_id,source_entity_id,target_entity_id,relationship_type,description,evidence_ids) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id::text",
      [input.caseId, input.guildId, input.sourceEntityId, input.targetEntityId, relationshipType, description, JSON.stringify(evidenceIds)],
    );
    if (!inserted.rows[0]?.id) throw new Error("The relationship could not be saved.");
    return inserted.rows[0].id;
  });
}
export async function addCasebookEvent(input: {
  guildId: string; caseId: string; authorId: string; occurredAt: string; title: string;
  description: string; requiredEvidenceIds?: readonly string[];
}): Promise<string> {
  const occurredAt = requireCleanText(input.occurredAt, 80, "Event time or date");
  const title = requireCleanText(input.title, 120, "Event title");
  const description = requireCleanText(input.description, 700, "Event description");
  const evidenceIds = normalizeIds(input.requiredEvidenceIds);
  return transaction(async client => {
    await assertCaseAuthor(client, input.guildId, input.caseId, input.authorId, ["draft"]);
    await assertEvidenceReferences(client, { guildId: input.guildId, caseId: input.caseId, ids: evidenceIds });
    const position = await client.query("SELECT COALESCE(MAX(chronology_order),0)+1 AS next_order FROM casebook_events WHERE case_id=$1 AND guild_id=$2", [input.caseId, input.guildId]);
    const order = Number((position.rows[0] as { next_order: number } | undefined)?.next_order ?? 1);
    if (order > 25) throw new Error("A case can have at most 25 timeline events.");
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO casebook_events (case_id,guild_id,chronology_order,occurred_at,title,description,required_evidence_ids) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id::text",
      [input.caseId, input.guildId, order, occurredAt, title, description, JSON.stringify(evidenceIds)],
    );
    if (!inserted.rows[0]?.id) throw new Error("The timeline event could not be saved.");
    return inserted.rows[0].id;
  });
}
export async function addCasebookHint(input: {
  guildId: string; caseId: string; authorId: string; title: string; content: string;
}): Promise<string> {
  const title = requireCleanText(input.title, 100, "Hint title");
  const content = requireCleanText(input.content, 500, "Hint");
  return transaction(async client => {
    await assertCaseAuthor(client, input.guildId, input.caseId, input.authorId, ["draft"]);
    const count = await client.query("SELECT COALESCE(MAX(hint_order),0)+1 AS next_order FROM casebook_hints WHERE case_id=$1 AND guild_id=$2", [input.caseId, input.guildId]);
    const order = Number((count.rows[0] as { next_order: number } | undefined)?.next_order ?? 1);
    if (order > 5) throw new Error("A case can have at most five staged hints.");
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO casebook_hints (case_id,guild_id,hint_order,title,content) VALUES ($1,$2,$3,$4,$5) RETURNING id::text",
      [input.caseId, input.guildId, order, title, content],
    );
    if (!inserted.rows[0]?.id) throw new Error("The hint could not be saved.");
    return inserted.rows[0].id;
  });
}
export async function requestNextCasebookHint(input: {
  guildId: string; caseId: string; userId: string;
}): Promise<CasebookHint | null> {
  return transaction(async client => {
    const caseResult = await client.query(
      "SELECT status,is_hidden FROM casebook_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.caseId, input.guildId],
    );
    const caseItem = caseResult.rows[0] as { status: string; is_hidden: number | boolean } | undefined;
    if (!caseItem || caseItem.status !== "published" || caseItem.is_hidden) {
      throw new Error("Hints can only be requested while a case is visible and published.");
    }
    const result = await client.query(
      "SELECT id::text,hint_order,title,content FROM casebook_hints WHERE case_id=$1 AND guild_id=$2 AND is_revealed=0 ORDER BY hint_order ASC LIMIT 1",
      [input.caseId, input.guildId],
    );
    const hint = result.rows[0] as CasebookHint | undefined;
    if (!hint) return null;
    await client.query(
      "UPDATE casebook_hints SET is_revealed=1 WHERE id=$1 AND case_id=$2 AND guild_id=$3 AND is_revealed=0",
      [hint.id, input.caseId, input.guildId],
    );
    return hint;
  });
}

export async function addCasebookSolutionPath(input: {
  guildId: string; caseId: string; authorId: string; pathName: string; solution: string;
  solutionSecret: string; evidenceIds?: readonly string[];
}): Promise<string> {
  const pathName = requireCleanText(input.pathName, 100, "Solution path name");
  const solution = requireCleanText(input.solution, 1_500, "Solution path");
  const evidenceIds = normalizeIds(input.evidenceIds);
  const encrypted = encryptSolution(input.solutionSecret, solution);
  return transaction(async client => {
    await assertCaseAuthor(client, input.guildId, input.caseId, input.authorId, ["draft"]);
    await assertEvidenceReferences(client, { guildId: input.guildId, caseId: input.caseId, ids: evidenceIds });
    const count = await client.query("SELECT COUNT(*) AS count FROM casebook_solution_paths WHERE case_id=$1 AND guild_id=$2", [input.caseId, input.guildId]);
    if (Number((count.rows[0] as { count: number | string } | undefined)?.count ?? 0) >= 5) throw new Error("A case can have at most five alternative solution paths.");
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO casebook_solution_paths (case_id,guild_id,path_name,encrypted_solution,evidence_ids,created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id::text",
      [input.caseId, input.guildId, pathName, encrypted, JSON.stringify(evidenceIds), input.authorId],
    );
    if (!inserted.rows[0]?.id) throw new Error("The alternative solution path could not be saved.");
    return inserted.rows[0].id;
  });
}

export async function previewCasebookCase(input: {
  guildId: string; caseId: string; authorId: string;
}): Promise<CasebookPreview> {
  const owner = await queryOne<{ author_id: string }>(
    "SELECT author_id::text FROM casebook_cases WHERE id=$1 AND guild_id=$2",
    [input.caseId, input.guildId],
  );
  if (!owner || owner.author_id !== input.authorId) throw new Error("Only the case author can preview a private case.");
  const [issues, evidence, entities, relationships, events] = await Promise.all([
    transaction(client => validateCasebook(client, input.guildId, input.caseId)),
    query<CasebookEvidence>(
      "SELECT id::text,title,description,unlock_order,unlock_mode,required_evidence_ids,is_red_herring,is_unlocked,is_hidden " +
      "FROM casebook_evidence WHERE case_id=$1 AND guild_id=$2 ORDER BY unlock_order ASC",
      [input.caseId, input.guildId],
    ),
    query<CasebookEntity>(
      "SELECT id::text,entity_type,name,description FROM casebook_entities WHERE case_id=$1 AND guild_id=$2 ORDER BY id ASC",
      [input.caseId, input.guildId],
    ),
    query<CasebookRelationship>(
      "SELECT id::text,source_entity_id::text,target_entity_id::text,relationship_type,description,evidence_ids " +
      "FROM casebook_entity_relationships WHERE case_id=$1 AND guild_id=$2 ORDER BY id ASC",
      [input.caseId, input.guildId],
    ),
    query<CasebookEvent>(
      "SELECT id::text,chronology_order,occurred_at,title,description,required_evidence_ids FROM casebook_events " +
      "WHERE case_id=$1 AND guild_id=$2 ORDER BY chronology_order ASC",
      [input.caseId, input.guildId],
    ),
  ]);
  return { issues, evidence, entities, relationships, events };
}
export async function publishCasebookCase(input: {
  guildId: string; caseId: string; authorId: string;
}): Promise<void> {
  await transaction(async client => {
    await assertCaseAuthor(client, input.guildId, input.caseId, input.authorId, ["draft"]);
    const issues = await validateCasebook(client, input.guildId, input.caseId);
    if (issues.length) throw new Error("Case preview has issues: " + issues.slice(0, 5).join(" "));
    const first = await client.query(
      "SELECT id::text FROM casebook_evidence WHERE case_id=$1 AND guild_id=$2 AND is_hidden=0 ORDER BY unlock_order ASC LIMIT 1",
      [input.caseId, input.guildId],
    );
    const firstItem = first.rows[0] as { id: string } | undefined;
    if (!firstItem) throw new Error("Add at least one piece of evidence before publishing.");
    await client.query(
      "UPDATE casebook_evidence SET is_unlocked=1 WHERE id=$1 AND case_id=$2 AND guild_id=$3",
      [firstItem.id, input.caseId, input.guildId],
    );
    await client.query(
      "UPDATE casebook_cases SET status='published',published_at=CURRENT_TIMESTAMP,previewed_at=CURRENT_TIMESTAMP WHERE id=$1 AND guild_id=$2",
      [input.caseId, input.guildId],
    );
  });
}
export async function unlockNextCasebookEvidence(input: {
  guildId: string; caseId: string; authorId: string;
}): Promise<CasebookEvidence | null> {
  return transaction(async client => {
    await assertCaseAuthor(client, input.guildId, input.caseId, input.authorId, ["published"]);
    const unlocked = await unlockedEvidenceSet(client, input.guildId, input.caseId);
    const rows = await client.query(
      "SELECT id::text,title,description,unlock_order,unlock_mode,required_evidence_ids,is_red_herring FROM casebook_evidence " +
      "WHERE case_id=$1 AND guild_id=$2 AND is_unlocked=0 AND is_hidden=0 ORDER BY unlock_order ASC LIMIT 25",
      [input.caseId, input.guildId],
    );
    for (const raw of rows.rows as Array<{
      id: string; title: string; description: string; unlock_order: number;
      unlock_mode: CasebookUnlockMode; required_evidence_ids: string; is_red_herring: number;
    }>) {
      const prerequisites = parseIds(raw.required_evidence_ids);
      if (raw.unlock_mode !== "manual" && !conditionsMet(raw.unlock_mode, prerequisites, unlocked)) continue;
      await client.query(
        "UPDATE casebook_evidence SET is_unlocked=1 WHERE id=$1 AND case_id=$2 AND guild_id=$3 AND is_unlocked=0",
        [raw.id, input.caseId, input.guildId],
      );
      return { ...raw, is_unlocked: true, is_hidden: false, is_red_herring: null };
    }
    return null;
  });
}
export async function discoverCasebookEvidence(input: {
  guildId: string; caseId: string; evidenceId: string; userId: string;
}): Promise<CasebookEvidence> {
  return transaction(async client => {
    const caseResult = await client.query(
      "SELECT status,is_hidden FROM casebook_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.caseId, input.guildId],
    );
    const item = caseResult.rows[0] as { status: string; is_hidden: number | boolean } | undefined;
    if (!item || item.status !== "published" || item.is_hidden) throw new Error("Evidence can only be discovered in a visible, published case.");
    const found = await client.query(
      "SELECT id::text,title,description,unlock_order,unlock_mode,required_evidence_ids,is_unlocked,is_hidden " +
      "FROM casebook_evidence WHERE id=$1 AND case_id=$2 AND guild_id=$3",
      [input.evidenceId, input.caseId, input.guildId],
    );
    const evidence = found.rows[0] as {
      id: string; title: string; description: string; unlock_order: number; unlock_mode: CasebookUnlockMode;
      required_evidence_ids: string; is_unlocked: number; is_hidden: number;
    } | undefined;
    if (!evidence || evidence.is_hidden) throw new Error("That evidence is not available.");
    if (evidence.is_unlocked) return { ...evidence, is_unlocked: true, is_hidden: false, is_red_herring: null };
    if (evidence.unlock_mode === "manual") throw new Error("The case author has not released this evidence yet.");
    const prerequisites = parseIds(evidence.required_evidence_ids);
    const unlocked = await unlockedEvidenceSet(client, input.guildId, input.caseId);
    if (!conditionsMet(evidence.unlock_mode, prerequisites, unlocked)) {
      throw new Error("This evidence is still locked. Discover its prerequisite clues first.");
    }
    await client.query(
      "UPDATE casebook_evidence SET is_unlocked=1 WHERE id=$1 AND case_id=$2 AND guild_id=$3 AND is_unlocked=0",
      [input.evidenceId, input.caseId, input.guildId],
    );
    return {
      id: evidence.id, title: evidence.title, description: evidence.description,
      unlock_order: evidence.unlock_order, unlock_mode: evidence.unlock_mode,
      required_evidence_ids: evidence.required_evidence_ids, is_unlocked: true, is_hidden: false, is_red_herring: null,
    };
  });
}
export async function submitCasebookTheory(input: {
  guildId: string; caseId: string; userId: string; theory: string;
  teamId?: string | null; citedEvidenceIds?: readonly string[];
}): Promise<string> {
  const theory = requireCleanText(input.theory, 1_500, "Theory");
  const cited = normalizeIds(input.citedEvidenceIds);
  return transaction(async client => {
    const caseResult = await client.query(
      "SELECT status,is_hidden FROM casebook_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.caseId, input.guildId],
    );
    const item = caseResult.rows[0] as { status: string; is_hidden: number | boolean } | undefined;
    if (!item || item.status !== "published" || item.is_hidden) throw new Error("Theories can only be submitted to a visible, published case.");
    let teamKey = "member:" + input.userId;
    if (input.teamId) {
      const membership = await client.query(
        "SELECT m.team_id::text FROM casebook_team_memberships m JOIN casebook_teams t ON t.id=m.team_id AND t.case_id=m.case_id AND t.guild_id=m.guild_id " +
        "WHERE m.case_id=$1 AND m.guild_id=$2 AND m.user_id=$3 AND m.team_id=$4",
        [input.caseId, input.guildId, input.userId, input.teamId],
      );
      if (!membership.rows.length) throw new Error("Join that case team before submitting to its shared theory board.");
      teamKey = "team:" + input.teamId;
    }
    await assertEvidenceReferences(client, { guildId: input.guildId, caseId: input.caseId, ids: cited });
    const unlocked = await unlockedEvidenceSet(client, input.guildId, input.caseId);
    if (cited.some(id => !unlocked.has(id))) throw new Error("Only unlocked, visible evidence can be cited.");
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO casebook_theories (case_id,guild_id,team_key,author_id,theory,cited_evidence_ids,status) VALUES ($1,$2,$3,$4,$5,$6,'submitted') RETURNING id::text",
      [input.caseId, input.guildId, teamKey, input.userId, theory, JSON.stringify(cited)],
    );
    if (!inserted.rows[0]?.id) throw new Error("The theory could not be saved.");
    return inserted.rows[0].id;
  });
}
export async function closeCasebookCase(input: {
  guildId: string; caseId: string; actorId: string; canModerate?: boolean;
}): Promise<void> {
  await transaction(async client => {
    const selected = await client.query(
      "SELECT author_id::text,status FROM casebook_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.caseId, input.guildId],
    );
    const row = selected.rows[0] as { author_id: string; status: string } | undefined;
    if (!row || row.status !== "published") throw new Error("Only a published case can be closed.");
    if (row.author_id !== input.actorId && !input.canModerate) throw new Error("Only the case author or a moderator can close it.");
    await client.query(
      "UPDATE casebook_cases SET status='closed',closed_at=CURRENT_TIMESTAMP WHERE id=$1 AND guild_id=$2 AND status='published'",
      [input.caseId, input.guildId],
    );
  });
}
export async function setCasebookStatus(input: {
  guildId: string; caseId: string; authorId: string; status: "paused" | "published" | "cancelled";
}): Promise<void> {
  await transaction(async client => {
    const selected = await client.query(
      "SELECT author_id::text,status FROM casebook_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.caseId, input.guildId],
    );
    const row = selected.rows[0] as { author_id: string; status: string } | undefined;
    if (!row || row.author_id !== input.authorId) throw new Error("Only the case author can change the case status.");
    if (input.status === "paused" && row.status !== "published") throw new Error("Only a published case can be paused.");
    if (input.status === "published" && row.status !== "paused") throw new Error("Only a paused case can be resumed.");
    if (input.status === "cancelled" && !["draft", "published", "paused"].includes(row.status)) throw new Error("This case cannot be cancelled.");
    await client.query("UPDATE casebook_cases SET status=$1 WHERE id=$2 AND guild_id=$3", [input.status, input.caseId, input.guildId]);
  });
}
export async function revealCasebookSolution(input: {
  guildId: string; caseId: string; actorId: string; canModerate?: boolean; solutionSecret: string;
}): Promise<string> {
  return transaction(async client => {
    const selected = await client.query(
      "SELECT author_id::text,status,answer_key,solution_revealed_at,is_hidden FROM casebook_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.caseId, input.guildId],
    );
    const row = selected.rows[0] as {
      author_id: string; status: string; answer_key: string; solution_revealed_at: string | null; is_hidden: number | boolean;
    } | undefined;
    if (!row || row.status !== "closed" || row.is_hidden) throw new Error("The case must be visible and closed before its solution is revealed.");
    if (row.author_id !== input.actorId && !input.canModerate) throw new Error("Only the case author or a moderator can reveal the solution.");
    if (!row.solution_revealed_at) {
      await client.query(
        "UPDATE casebook_cases SET solution_revealed_at=CURRENT_TIMESTAMP WHERE id=$1 AND guild_id=$2 AND solution_revealed_at IS NULL",
        [input.caseId, input.guildId],
      );
    }
    const paths = await client.query(
      "SELECT path_name,encrypted_solution FROM casebook_solution_paths WHERE case_id=$1 AND guild_id=$2 ORDER BY created_at ASC LIMIT 5",
      [input.caseId, input.guildId],
    );
    const primary = decryptSolution(input.solutionSecret, row.answer_key);
    return [
      "**Primary solution**",
      primary,
      ...(paths.rows as Array<{ path_name: string; encrypted_solution: string }>).flatMap(path => [
        "",
        "**" + path.path_name + "**",
        decryptSolution(input.solutionSecret, path.encrypted_solution),
      ]),
    ].join("\n").slice(0, 5_500);
  });
}

export async function getRevealedCasebookSolution(input: {
  guildId: string; caseId: string; solutionSecret: string;
}): Promise<string | null> {
  const row = await queryOne<{
    status: string; answer_key: string; solution_revealed_at: string | null; is_hidden: number | boolean;
  }>(
    "SELECT status,answer_key,solution_revealed_at,is_hidden FROM casebook_cases WHERE id=$1 AND guild_id=$2",
    [input.caseId, input.guildId],
  );
  if (!row || row.status !== "closed" || !row.solution_revealed_at || row.is_hidden) return null;
  const paths = await query<{ path_name: string; encrypted_solution: string }>(
    "SELECT path_name,encrypted_solution FROM casebook_solution_paths WHERE case_id=$1 AND guild_id=$2 ORDER BY created_at ASC LIMIT 5",
    [input.caseId, input.guildId],
  );
  const primary = decryptSolution(input.solutionSecret, row.answer_key);
  return [
    "**Primary solution**",
    primary,
    ...paths.flatMap(path => ["", "**" + path.path_name + "**", decryptSolution(input.solutionSecret, path.encrypted_solution)]),
  ].join("\n").slice(0, 5_500);
}

export async function createCasebookReport(input: {
  guildId: string; caseId: string; targetType: CasebookReportTarget; targetId: string; reporterId: string; reason: string;
}): Promise<string> {
  const reason = requireCleanText(input.reason, 700, "Report reason");
  if (!["case", "evidence", "theory", "entity", "relationship", "event"].includes(input.targetType) || !/^\d{1,20}$/.test(input.targetId)) {
    throw new Error("Choose a valid case item to report.");
  }
  const tables: Record<CasebookReportTarget, string> = {
    case: "casebook_cases", evidence: "casebook_evidence", theory: "casebook_theories",
    entity: "casebook_entities", relationship: "casebook_entity_relationships", event: "casebook_events",
  };
  return transaction(async client => {
    const caseResult = await client.query(
      "SELECT author_id::text,status,is_hidden FROM casebook_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.caseId, input.guildId],
    );
    const caseItem = caseResult.rows[0] as { author_id: string; status: string; is_hidden: number | boolean } | undefined;
    if (!caseItem || caseItem.is_hidden || !["published", "paused"].includes(caseItem.status)) throw new Error("Only visible, published case content can be reported.");
    if (caseItem.author_id === input.reporterId) throw new Error("The case author cannot report their own case content.");
    const table = tables[input.targetType];
    const target = input.targetType === "case"
      ? await client.query(
        "SELECT id FROM casebook_cases WHERE id=$1 AND guild_id=$2 AND is_hidden=0",
        [input.caseId, input.guildId],
      )
      : await client.query(
        "SELECT id FROM " + table + " WHERE id=$1 AND case_id=$2 AND guild_id=$3 AND is_hidden=0",
        [input.targetId, input.caseId, input.guildId],
      );
    if (input.targetType === "case" && input.targetId !== input.caseId) {
      throw new Error("A case report must reference this case.");
    }
    if (!target.rows.length) throw new Error("That case item is no longer available.");
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO casebook_reports (case_id,guild_id,target_type,target_id,reported_by,reason) VALUES ($1,$2,$3,$4,$5,$6) " +
      "ON CONFLICT (guild_id,case_id,target_type,target_id,reported_by) DO NOTHING RETURNING id::text",
      [input.caseId, input.guildId, input.targetType, input.targetId, input.reporterId, reason],
    );
    if (!inserted.rows[0]?.id) throw new Error("You have already reported this case item.");
    return inserted.rows[0].id;
  });
}
export async function reviewCasebookReport(input: {
  guildId: string; caseId: string; reportId: string; reviewerId: string;
  decision: "hide" | "dismiss"; reason: string; canModerate: boolean;
}): Promise<void> {
  const reason = requireCleanText(input.reason, 500, "Review note");
  if (!input.canModerate) throw new Error("Only a server moderator can review casebook reports.");
  const tables: Record<CasebookReportTarget, string> = {
    case: "casebook_cases", evidence: "casebook_evidence", theory: "casebook_theories",
    entity: "casebook_entities", relationship: "casebook_entity_relationships", event: "casebook_events",
  };
  await transaction(async client => {
    const selected = await client.query(
      "SELECT target_type,target_id::text,status FROM casebook_reports WHERE id=$1 AND case_id=$2 AND guild_id=$3 FOR UPDATE",
      [input.reportId, input.caseId, input.guildId],
    );
    const report = selected.rows[0] as { target_type: CasebookReportTarget; target_id: string; status: string } | undefined;
    if (!report || report.status !== "pending") throw new Error("That report is no longer pending.");
    if (input.decision === "hide") {
      const table = tables[report.target_type];
      const updated = report.target_type === "case"
        ? await client.query(
          "UPDATE casebook_cases SET is_hidden=1 WHERE id=$1 AND guild_id=$2",
          [input.caseId, input.guildId],
        )
        : await client.query(
          "UPDATE " + table + " SET is_hidden=1 WHERE id=$1 AND case_id=$2 AND guild_id=$3",
          [report.target_id, input.caseId, input.guildId],
        );
      if (!updated.rowCount) throw new Error("The reported content is no longer available.");
    }
    await client.query(
      "UPDATE casebook_reports SET status=$1,reviewed_by=$2,review_note=$3,reviewed_at=CURRENT_TIMESTAMP WHERE id=$4 AND case_id=$5 AND guild_id=$6",
      [input.decision === "hide" ? "hidden" : "dismissed", input.reviewerId, reason, input.reportId, input.caseId, input.guildId],
    );
  });
}
