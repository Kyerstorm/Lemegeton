import { createHmac, timingSafeEqual } from "node:crypto";
import { query, queryOne, transaction } from "../../src/utility/database/libsql/database.js";
import { cleanText } from "../security/security.js";

export type ExpeditionTeamMode = "individual" | "shared" | "versus";
export type ExpeditionStageType = "text" | "choice";
export interface Expedition {
  id: string;
  guild_id: string;
  owner_id: string;
  title: string;
  description: string;
  status: "draft" | "open" | "paused" | "completed" | "cancelled";
  participant_limit: number;
  team_mode: ExpeditionTeamMode;
  announcement_channel_id: string | null;
  announcement_message_id: string | null;
  created_at: string;
}
export interface ExpeditionStageOption {
  key: string;
  label: string;
  target_stage_id: string | null;
  finish_route: number;
}
export interface ExpeditionStage {
  id: string;
  position: number;
  order: number;
  title: string;
  prompt: string;
  hint: string | null;
  stage_type: ExpeditionStageType;
  opens_at: string | null;
  options: ExpeditionStageOption[];
}
export interface ExpeditionTeam {
  id: string;
  name: string;
  current_stage: number;
  status: "active" | "completed";
  member_count: number;
}
export interface ExpeditionDispute {
  id: string;
  submission_id: string;
  user_id: string;
  stage_title: string;
  reason: string;
  created_at: string;
}
export interface ExpeditionDetails {
  expedition: Expedition;
  stages: ExpeditionStage[];
  teams: ExpeditionTeam[];
  participantCount: number;
  stageCount: number;
  viewerProgress: {
    current_stage: number;
    status: "active" | "completed" | "withdrawn";
    team_id: string | null;
    last_incorrect_submission_id: string | null;
  } | null;
  pendingDisputes: ExpeditionDispute[];
}
export interface ExpeditionAnnouncement {
  id: string;
  guild_id: string;
  title: string;
  description: string;
  status: Expedition["status"];
  team_mode: ExpeditionTeamMode;
  participant_count: number;
  stage_count: number;
  team_summary: string;
  released_stage_summary: string;
  announcement_channel_id: string;
  announcement_message_id: string;
  announcement_version: number;
}
export interface ExpeditionStageRevision {
  id: string;
  revision_number: number;
  title: string;
  prompt: string;
  hint: string | null;
  stage_type: ExpeditionStageType;
  stage_order: number;
  opens_at: string | null;
  options_json: string;
  created_at: string;
}
export interface ExpeditionInvitation {
  id: string;
  expedition_id: string;
  title: string;
  description: string;
  inviter_id: string;
  team_name: string | null;
  expires_at: string;
}
export interface ExpeditionStageOptionInput {
  key: string;
  label: string;
  targetStageId?: string | null;
  finish?: boolean;
}

function required(value: string, maximum: number, label: string): string {
  const result = cleanText(value, maximum);
  if (!result) throw new Error(label + " is required.");
  return result;
}
function normalizeAnswer(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}
function answerDigest(secret: string, expeditionId: string, position: number, answer: string): Buffer {
  if (Buffer.byteLength(secret, "utf8") < 32) throw new Error("The expedition answer secret must be at least 32 bytes.");
  return createHmac("sha256", secret).update(expeditionId + ":" + position + ":" + normalizeAnswer(answer)).digest();
}
function validDiscordId(value: string): boolean {
  return /^\d{17,20}$/.test(value);
}
function parseTeamNames(values: readonly string[] | undefined): string[] {
  const names = (values ?? []).map(value => cleanText(value, 40)).filter(Boolean);
  if (new Set(names.map(name => name.toLocaleLowerCase("en-US"))).size !== names.length) {
    throw new Error("Team names must be distinct.");
  }
  if (names.length > 8) throw new Error("An expedition can have at most eight teams.");
  return names;
}
function normalizeStageOptions(options: readonly ExpeditionStageOptionInput[] | undefined): ExpeditionStageOptionInput[] {
  const normalized = (options ?? []).map(option => ({
    key: required(option.key, 24, "Option key").toLocaleLowerCase("en-US"),
    label: required(option.label, 80, "Option label"),
    targetStageId: option.targetStageId?.trim() || null,
    finish: option.finish === true,
  }));
  if (normalized.length < 2 || normalized.length > 10) throw new Error("Choice stages need between two and ten options.");
  if (normalized.some(option => !/^[a-z0-9_-]{1,24}$/.test(option.key))) {
    throw new Error("Option keys may contain lowercase letters, numbers, underscores and hyphens.");
  }
  if (new Set(normalized.map(option => option.key)).size !== normalized.length) {
    throw new Error("Choice option keys must be distinct.");
  }
  if (normalized.some(option => option.finish && option.targetStageId)) {
    throw new Error("A finish option cannot also target another stage.");
  }
  if (normalized.some(option => option.targetStageId && !/^\d{1,20}$/.test(option.targetStageId))) {
    throw new Error("A branch target must be a stage ID from this expedition.");
  }
  return normalized;
}
function normalizeOpensAt(value: string | undefined): string | null {
  const input = value?.trim();
  if (!input) return null;
  const time = Date.parse(input);
  if (!Number.isFinite(time)) throw new Error("Stage opening time must be a valid ISO date or timestamp.");
  return new Date(time).toISOString();
}
async function saveStageOptions(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> },
  input: { guildId: string; expeditionId: string; stageId: string; options: ExpeditionStageOptionInput[] },
): Promise<void> {
  await client.query(
    "DELETE FROM expedition_stage_options WHERE stage_id=$1 AND guild_id=$2 AND expedition_id=$3",
    [input.stageId, input.guildId, input.expeditionId],
  );
  for (const [index, option] of input.options.entries()) {
    await client.query(
      "INSERT INTO expedition_stage_options (stage_id,expedition_id,guild_id,option_key,label,target_stage_id,finish_route,position) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
      [input.stageId, input.expeditionId, input.guildId, option.key, option.label, option.targetStageId, option.finish ? 1 : 0, index + 1],
    );
  }
}
async function snapshotStage(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> },
  guildId: string,
  expeditionId: string,
  stageId: string,
  editorId: string,
): Promise<void> {
  const current = await client.query(
    "SELECT position,COALESCE(stage_order,position) AS stage_order,title,prompt,answer_hash,hint,stage_type,opens_at FROM expedition_stages WHERE id=$1 AND expedition_id=$2 AND guild_id=$3",
    [stageId, expeditionId, guildId],
  );
  const row = current.rows[0] as {
    position: number; stage_order: number; title: string; prompt: string; answer_hash: string;
    hint: string | null; stage_type: string; opens_at: string | null;
  } | undefined;
  if (!row) throw new Error("That stage is no longer available.");
  const number = await client.query(
    "SELECT COUNT(*) AS count FROM expedition_stage_revisions WHERE stage_id=$1 AND guild_id=$2",
    [stageId, guildId],
  );
  const options = await client.query(
    "SELECT option_key,label,target_stage_id::text,finish_route,position FROM expedition_stage_options WHERE stage_id=$1 AND expedition_id=$2 AND guild_id=$3 ORDER BY position",
    [stageId, expeditionId, guildId],
  );
  const revision = Number((number.rows[0] as { count: number | string } | undefined)?.count ?? 0) + 1;
  await client.query(
    "INSERT INTO expedition_stage_revisions (stage_id,expedition_id,guild_id,revision_number,position,stage_order,title,prompt,answer_hash,hint,stage_type,opens_at,options_json,edited_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14)",
    [stageId, expeditionId, guildId, revision, row.position, row.stage_order, row.title, row.prompt, row.answer_hash, row.hint, row.stage_type, row.opens_at, JSON.stringify(options.rows), editorId],
  );
}
async function nextStage(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> },
  guildId: string,
  expeditionId: string,
  currentStageId: string,
): Promise<{ id: string; position: number } | null> {
  const current = await client.query(
    "SELECT COALESCE(stage_order,position) AS stage_order FROM expedition_stages WHERE id=$1 AND expedition_id=$2 AND guild_id=$3",
    [currentStageId, expeditionId, guildId],
  );
  const order = Number((current.rows[0] as { stage_order: number } | undefined)?.stage_order ?? 0);
  const next = await client.query(
    "SELECT id::text,position FROM expedition_stages WHERE expedition_id=$1 AND guild_id=$2 AND COALESCE(stage_order,position)>$3 ORDER BY COALESCE(stage_order,position) ASC LIMIT 1",
    [expeditionId, guildId, order],
  );
  return (next.rows[0] as { id: string; position: number } | undefined) ?? null;
}
async function completeExpeditionIfReady(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> },
  guildId: string,
  expeditionId: string,
  teamMode: ExpeditionTeamMode,
): Promise<boolean> {
  const active = teamMode === "individual"
    ? await client.query(
      "SELECT COUNT(*) AS count FROM expedition_participants WHERE expedition_id=$1 AND guild_id=$2 AND status='active'",
      [expeditionId, guildId],
    )
    : await client.query(
      "SELECT COUNT(*) AS count FROM expedition_teams t WHERE t.expedition_id=$1 AND t.guild_id=$2 AND t.status='active' " +
      "AND EXISTS (SELECT 1 FROM expedition_participants p WHERE p.team_id=t.id AND p.expedition_id=t.expedition_id AND p.guild_id=t.guild_id)",
      [expeditionId, guildId],
    );
  const count = Number((active.rows[0] as { count: number | string } | undefined)?.count ?? 0);
  if (count !== 0) return false;
  await client.query(
    "UPDATE expeditions SET status='completed',updated_at=CURRENT_TIMESTAMP,announcement_version=announcement_version+1 WHERE id=$1 AND guild_id=$2 AND status='open'",
    [expeditionId, guildId],
  );
  return true;
}
async function advanceProgress(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> },
  input: { guildId: string; expeditionId: string; userId: string; teamId: string | null; teamMode: ExpeditionTeamMode; stageId: string; targetStageId?: string | null; finish?: boolean },
): Promise<{ completed: boolean; nextStage: number }> {
  let target: { id: string; position: number } | null = null;
  if (input.finish) {
    target = null;
  } else if (input.targetStageId) {
    const result = await client.query(
      "SELECT id::text,position FROM expedition_stages WHERE id=$1 AND expedition_id=$2 AND guild_id=$3",
      [input.targetStageId, input.expeditionId, input.guildId],
    );
    target = (result.rows[0] as { id: string; position: number } | undefined) ?? null;
    if (!target) throw new Error("The selected route points to a stage that no longer exists.");
  } else {
    target = await nextStage(client, input.guildId, input.expeditionId, input.stageId);
  }
  const completed = !target;
  const nextPosition = target?.position ?? 0;
  if (input.teamMode === "individual" || !input.teamId) {
    await client.query(
      "UPDATE expedition_participants SET current_stage=$1,status=$2 WHERE expedition_id=$3 AND guild_id=$4 AND user_id=$5",
      [completed ? 0 : nextPosition, completed ? "completed" : "active", input.expeditionId, input.guildId, input.userId],
    );
  } else {
    await client.query(
      "UPDATE expedition_teams SET current_stage=$1,status=$2 WHERE id=$3 AND expedition_id=$4 AND guild_id=$5",
      [completed ? 0 : nextPosition, completed ? "completed" : "active", input.teamId, input.expeditionId, input.guildId],
    );
    await client.query(
      "UPDATE expedition_participants SET current_stage=$1,status=$2 WHERE team_id=$3 AND expedition_id=$4 AND guild_id=$5 AND status='active'",
      [completed ? 0 : nextPosition, completed ? "completed" : "active", input.teamId, input.expeditionId, input.guildId],
    );
  }
  await client.query(
    "UPDATE expeditions SET updated_at=CURRENT_TIMESTAMP,announcement_version=announcement_version+1 WHERE id=$1 AND guild_id=$2",
    [input.expeditionId, input.guildId],
  );
  await completeExpeditionIfReady(client, input.guildId, input.expeditionId, input.teamMode);
  return { completed, nextStage: nextPosition };
}

export async function createExpedition(input: {
  guildId: string; ownerId: string; title: string; description: string; participantLimit?: number;
  teamMode?: ExpeditionTeamMode; teamNames?: string[];
}): Promise<string> {
  const title = required(input.title, 180, "Expedition title");
  const description = required(input.description, 1_000, "Expedition description");
  const limit = input.participantLimit ?? 20;
  const teamMode = input.teamMode ?? "individual";
  const teamNames = parseTeamNames(input.teamNames);
  if (!Number.isInteger(limit) || limit < 2 || limit > 200) throw new Error("Participant limit must be between 2 and 200.");
  if (!["individual", "shared", "versus"].includes(teamMode)) throw new Error("Choose individual, shared or versus progress.");
  if (teamMode === "versus" && teamNames.length < 2) throw new Error("Team-versus-team expeditions need at least two team names.");
  if (teamMode !== "versus" && teamNames.length) throw new Error("Team names are only used by team-versus-team expeditions.");
  const row = await queryOne<{ id: string }>(
    "INSERT INTO expeditions (guild_id,owner_id,title,description,participant_limit,status,team_mode,team_names) VALUES ($1,$2,$3,$4,$5,'draft',$6,$7::jsonb) RETURNING id::text AS id",
    [input.guildId, input.ownerId, title, description, limit, teamMode, JSON.stringify(teamNames)],
  );
  if (!row) throw new Error("The expedition could not be created.");
  return row.id;
}

export async function listExpeditions(guildId: string, viewerId: string, limit = 15): Promise<Array<{
  id: string; title: string; status: string; stage_count: number; participant_count: number; team_mode: ExpeditionTeamMode;
}>> {
  return query(
    "SELECT e.id::text,e.title,e.status,e.team_mode," +
    "(SELECT COUNT(*) FROM expedition_stages s WHERE s.expedition_id=e.id AND s.guild_id=e.guild_id)::INT AS stage_count," +
    "(SELECT COUNT(*) FROM expedition_participants p WHERE p.expedition_id=e.id AND p.guild_id=e.guild_id AND p.status<>'withdrawn')::INT AS participant_count " +
    "FROM expeditions e WHERE e.guild_id=$1 AND (e.status IN ('open','paused','completed') OR (e.status='draft' AND e.owner_id=$2)) " +
    "ORDER BY e.created_at DESC LIMIT $3",
    [guildId, viewerId, Math.max(1, Math.min(25, Math.floor(limit)))],
  );
}

export async function getExpedition(
  guildId: string, expeditionId: string, viewerId?: string, canModerate = false,
): Promise<ExpeditionDetails | null> {
  const expedition = await queryOne<Expedition>(
    "SELECT id::text,guild_id::text,owner_id::text,title,description,status,participant_limit,team_mode," +
    "announcement_channel_id::text,announcement_message_id::text,created_at " +
    "FROM expeditions WHERE id=$1 AND guild_id=$2",
    [expeditionId, guildId],
  );
  if (!expedition || (expedition.status === "draft" && viewerId !== expedition.owner_id)) return null;
  const isOwner = viewerId === expedition.owner_id;
  const viewer = viewerId ? await queryOne<{
    current_stage: number; status: "active" | "completed" | "withdrawn"; team_id: string | null;
    last_incorrect_submission_id: string | null;
  }>(
    "SELECT COALESCE(t.current_stage,p.current_stage) AS current_stage,COALESCE(t.status,p.status) AS status,p.team_id::text," +
    "(SELECT s.id::text FROM expedition_submissions s WHERE s.expedition_id=p.expedition_id AND s.guild_id=p.guild_id AND s.user_id=p.user_id AND s.correct=0 " +
    "AND s.stage_id=(SELECT current.id FROM expedition_stages current WHERE current.expedition_id=p.expedition_id AND current.guild_id=p.guild_id AND current.position=COALESCE(t.current_stage,p.current_stage)) " +
    "AND NOT EXISTS (SELECT 1 FROM expedition_disputes d WHERE d.submission_id=s.id AND d.guild_id=s.guild_id) " +
    "ORDER BY s.created_at DESC,s.id DESC LIMIT 1) AS last_incorrect_submission_id " +
    "FROM expedition_participants p LEFT JOIN expedition_teams t ON t.id=p.team_id AND t.expedition_id=p.expedition_id AND t.guild_id=p.guild_id " +
    "WHERE p.expedition_id=$1 AND p.guild_id=$2 AND p.user_id=$3",
    [expeditionId, guildId, viewerId],
  ) : null;
  const stageRows = isOwner
    ? await query<Omit<ExpeditionStage, "options" | "order"> & { stage_order: number }>(
      "SELECT id::text,position,COALESCE(stage_order,position) AS stage_order,title,prompt,hint,stage_type,opens_at " +
      "FROM expedition_stages WHERE expedition_id=$1 AND guild_id=$2 ORDER BY COALESCE(stage_order,position) ASC LIMIT 25",
      [expeditionId, guildId],
    )
    : viewer
      ? await query<Omit<ExpeditionStage, "options" | "order"> & { stage_order: number }>(
        "SELECT id::text,position,COALESCE(stage_order,position) AS stage_order,title,prompt,hint,stage_type,opens_at " +
        "FROM expedition_stages WHERE expedition_id=$1 AND guild_id=$2 AND position=$3 LIMIT 1",
        [expeditionId, guildId, viewer.current_stage],
      )
      : [];
  const optionRows = stageRows.length
    ? await query<ExpeditionStageOption & { stage_id: string }>(
      "SELECT stage_id::text,option_key AS key,label,target_stage_id::text,finish_route FROM expedition_stage_options " +
      "WHERE expedition_id=$1 AND guild_id=$2 ORDER BY position ASC",
      [expeditionId, guildId],
    )
    : [];
  const stages: ExpeditionStage[] = stageRows.map(stage => ({
    id: stage.id,
    position: stage.position,
    order: Number(stage.stage_order),
    title: stage.title,
    stage_type: stage.stage_type,
    opens_at: stage.opens_at,
    prompt: !isOwner && stage.opens_at && Date.parse(stage.opens_at) > Date.now()
      ? "This stage opens later. Its clues and choices are hidden until then."
      : stage.prompt,
    hint: !isOwner && stage.opens_at && Date.parse(stage.opens_at) > Date.now() ? null : stage.hint,
    options: !isOwner && stage.opens_at && Date.parse(stage.opens_at) > Date.now()
      ? []
      : optionRows.filter(option => option.stage_id === stage.id).map(({ stage_id: _stageId, ...option }) => option),
  }));
  const [teamRows, participantCount, disputes, stageCount] = await Promise.all([
    expedition.team_mode === "individual" ? Promise.resolve([]) : query<ExpeditionTeam>(
      "SELECT t.id::text,t.name,t.current_stage,t.status," +
      "(SELECT COUNT(*) FROM expedition_participants p WHERE p.team_id=t.id AND p.expedition_id=t.expedition_id AND p.guild_id=t.guild_id AND p.status<>'withdrawn')::INT AS member_count " +
      "FROM expedition_teams t WHERE t.expedition_id=$1 AND t.guild_id=$2 ORDER BY t.id ASC",
      [expeditionId, guildId],
    ),
    queryOne<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM expedition_participants WHERE expedition_id=$1 AND guild_id=$2 AND status<>'withdrawn'",
      [expeditionId, guildId],
    ),
    isOwner || canModerate ? query<ExpeditionDispute>(
      "SELECT d.id::text,d.submission_id::text,d.user_id::text,s.title AS stage_title,d.reason,d.created_at " +
      "FROM expedition_disputes d JOIN expedition_stages s ON s.id=d.stage_id AND s.expedition_id=d.expedition_id AND s.guild_id=d.guild_id " +
      "WHERE d.expedition_id=$1 AND d.guild_id=$2 AND d.status='pending' ORDER BY d.created_at ASC LIMIT 10",
      [expeditionId, guildId],
    ) : Promise.resolve([]),
    queryOne<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM expedition_stages WHERE expedition_id=$1 AND guild_id=$2",
      [expeditionId, guildId],
    ),
  ]);
  return {
    expedition,
    stages,
    teams: teamRows,
    participantCount: Number(participantCount?.count ?? 0),
    stageCount: Number(stageCount?.count ?? 0),
    viewerProgress: viewer ? { ...viewer, team_id: viewer.team_id ?? null } : null,
    pendingDisputes: disputes,
  };
}

export async function addExpeditionStage(input: {
  guildId: string; expeditionId: string; ownerId: string; title: string; prompt: string; answer: string;
  hint?: string; answerSecret: string; stageType?: ExpeditionStageType;
  options?: ExpeditionStageOptionInput[]; opensAt?: string;
}): Promise<string> {
  const title = required(input.title, 180, "Stage title");
  const prompt = required(input.prompt, 1_000, "Stage prompt");
  const answer = required(input.answer, 180, "Stage answer");
  const hint = cleanText(input.hint, 300) || null;
  const stageType = input.stageType ?? "text";
  if (stageType !== "text" && stageType !== "choice") throw new Error("Choose a text or choice stage.");
  const options = stageType === "choice" ? normalizeStageOptions(input.options) : [];
  if (stageType === "text" && input.options?.length) throw new Error("Text stages cannot contain choice options.");
  if (stageType === "choice" && !options.some(option => option.key === normalizeAnswer(answer))) {
    throw new Error("The correct answer must match one of the choice option keys.");
  }
  const opensAt = normalizeOpensAt(input.opensAt);
  return transaction(async client => {
    const project = await client.query(
      "SELECT owner_id::text,status FROM expeditions WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.expeditionId, input.guildId],
    );
    const row = project.rows[0] as { owner_id: string; status: string } | undefined;
    if (!row || row.owner_id !== input.ownerId) throw new Error("Only the expedition owner can add stages.");
    if (row.status !== "draft") throw new Error("Stages can only be added before the expedition is published.");
    const positions = await client.query(
      "SELECT COALESCE(MAX(position),0)+1 AS next_position,COALESCE(MAX(stage_order),MAX(position),0)+1 AS next_order " +
      "FROM expedition_stages WHERE expedition_id=$1 AND guild_id=$2",
      [input.expeditionId, input.guildId],
    );
    const positionRow = positions.rows[0] as { next_position: number; next_order: number } | undefined;
    const position = Number(positionRow?.next_position ?? 1);
    if (position > 25) throw new Error("An expedition can have at most 25 stages.");
    const order = Number(positionRow?.next_order ?? position);
    const digest = answerDigest(input.answerSecret, input.expeditionId, position, answer).toString("hex");
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO expedition_stages (expedition_id,guild_id,position,stage_order,title,prompt,answer_hash,hint,stage_type,opens_at) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id::text AS id",
      [input.expeditionId, input.guildId, position, order, title, prompt, digest, hint, stageType, opensAt],
    );
    const id = inserted.rows[0]?.id;
    if (!id) throw new Error("The expedition stage could not be saved.");
    if (options.length) await saveStageOptions(client, { guildId: input.guildId, expeditionId: input.expeditionId, stageId: id, options });
    return id;
  });
}

export async function editExpeditionStage(input: {
  guildId: string; expeditionId: string; stageId: string; ownerId: string; title: string; prompt: string;
  answer: string; hint?: string; answerSecret: string; stageType?: ExpeditionStageType;
  options?: ExpeditionStageOptionInput[]; opensAt?: string;
}): Promise<void> {
  const title = required(input.title, 180, "Stage title");
  const prompt = required(input.prompt, 1_000, "Stage prompt");
  const answer = required(input.answer, 180, "Stage answer");
  const hint = cleanText(input.hint, 300) || null;
  const stageType = input.stageType ?? "text";
  if (stageType !== "text" && stageType !== "choice") throw new Error("Choose a text or choice stage.");
  const options = stageType === "choice" ? normalizeStageOptions(input.options) : [];
  if (stageType === "choice" && !options.some(option => option.key === normalizeAnswer(answer))) {
    throw new Error("The correct answer must match one of the choice option keys.");
  }
  const opensAt = normalizeOpensAt(input.opensAt);
  await transaction(async client => {
    const project = await client.query(
      "SELECT owner_id::text,status FROM expeditions WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.expeditionId, input.guildId],
    );
    const row = project.rows[0] as { owner_id: string; status: string } | undefined;
    if (!row || row.owner_id !== input.ownerId) throw new Error("Only the expedition owner can edit stages.");
    if (row.status !== "draft") throw new Error("Stages cannot be edited after publication.");
    const participants = await client.query(
      "SELECT COUNT(*) AS count FROM expedition_participants WHERE expedition_id=$1 AND guild_id=$2",
      [input.expeditionId, input.guildId],
    );
    if (Number((participants.rows[0] as { count: number | string } | undefined)?.count ?? 0) > 0) {
      throw new Error("A stage cannot be edited after members have joined.");
    }
    const current = await client.query(
      "SELECT position FROM expedition_stages WHERE id=$1 AND expedition_id=$2 AND guild_id=$3",
      [input.stageId, input.expeditionId, input.guildId],
    );
    const stage = current.rows[0] as { position: number } | undefined;
    if (!stage) throw new Error("That stage is no longer available.");
    await snapshotStage(client, input.guildId, input.expeditionId, input.stageId, input.ownerId);
    const digest = answerDigest(input.answerSecret, input.expeditionId, stage.position, answer).toString("hex");
    await client.query(
      "UPDATE expedition_stages SET title=$1,prompt=$2,answer_hash=$3,hint=$4,stage_type=$5,opens_at=$6 WHERE id=$7 AND expedition_id=$8 AND guild_id=$9",
      [title, prompt, digest, hint, stageType, opensAt, input.stageId, input.expeditionId, input.guildId],
    );
    await saveStageOptions(client, {
      guildId: input.guildId, expeditionId: input.expeditionId, stageId: input.stageId, options,
    });
  });
}

export async function updateExpeditionStageContent(input: {
  guildId: string; expeditionId: string; stageId: string; ownerId: string;
  title: string; prompt: string; hint?: string;
}): Promise<void> {
  const title = required(input.title, 180, "Stage title");
  const prompt = required(input.prompt, 1_000, "Stage prompt");
  const hint = cleanText(input.hint, 300) || null;
  await transaction(async client => {
    const project = await client.query(
      "SELECT owner_id::text,status FROM expeditions WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.expeditionId, input.guildId],
    );
    const row = project.rows[0] as { owner_id: string; status: string } | undefined;
    if (!row || row.owner_id !== input.ownerId) throw new Error("Only the expedition owner can correct stage content.");
    if (!["open", "paused"].includes(row.status)) throw new Error("Published clue corrections are only available while the expedition is open or paused.");
    await snapshotStage(client, input.guildId, input.expeditionId, input.stageId, input.ownerId);
    const updated = await client.query(
      "UPDATE expedition_stages SET title=$1,prompt=$2,hint=$3 WHERE id=$4 AND expedition_id=$5 AND guild_id=$6",
      [title, prompt, hint, input.stageId, input.expeditionId, input.guildId],
    );
    if (!updated.rowCount) throw new Error("That stage is no longer available.");
    await client.query(
      "UPDATE expeditions SET updated_at=CURRENT_TIMESTAMP,announcement_version=announcement_version+1 WHERE id=$1 AND guild_id=$2",
      [input.expeditionId, input.guildId],
    );
  });
}

export async function reorderExpeditionStages(input: {
  guildId: string; expeditionId: string; ownerId: string; stageIds: string[];
}): Promise<void> {
  if (!input.stageIds.length || input.stageIds.length > 25 || new Set(input.stageIds).size !== input.stageIds.length) {
    throw new Error("Provide each stage ID exactly once.");
  }
  await transaction(async client => {
    const project = await client.query(
      "SELECT owner_id::text,status FROM expeditions WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.expeditionId, input.guildId],
    );
    const row = project.rows[0] as { owner_id: string; status: string } | undefined;
    if (!row || row.owner_id !== input.ownerId) throw new Error("Only the expedition owner can reorder stages.");
    if (row.status !== "draft") throw new Error("Stages can only be reordered before publication.");
    const participants = await client.query(
      "SELECT COUNT(*) AS count FROM expedition_participants WHERE expedition_id=$1 AND guild_id=$2",
      [input.expeditionId, input.guildId],
    );
    if (Number((participants.rows[0] as { count: number | string } | undefined)?.count ?? 0) > 0) {
      throw new Error("Stages cannot be reordered after members have joined.");
    }
    const current = await client.query<{ id: string; stage_order: number }>(
      "SELECT id::text,COALESCE(stage_order,position) AS stage_order FROM expedition_stages WHERE expedition_id=$1 AND guild_id=$2 ORDER BY COALESCE(stage_order,position)",
      [input.expeditionId, input.guildId],
    );
    if (current.rows.length !== input.stageIds.length
      || current.rows.some(stage => !input.stageIds.includes(stage.id))) {
      throw new Error("The new order must contain every stage in this draft.");
    }
    for (const stage of current.rows) {
      const nextOrder = input.stageIds.indexOf(stage.id) + 1;
      if (nextOrder !== Number(stage.stage_order)) {
        await snapshotStage(client, input.guildId, input.expeditionId, stage.id, input.ownerId);
        await client.query(
          "UPDATE expedition_stages SET stage_order=$1 WHERE id=$2 AND expedition_id=$3 AND guild_id=$4",
          [nextOrder, stage.id, input.expeditionId, input.guildId],
        );
      }
    }
  });
}

export async function publishExpedition(input: { guildId: string; expeditionId: string; ownerId: string }): Promise<void> {
  await transaction(async client => {
    const result = await client.query(
      "SELECT owner_id::text,status,team_mode,team_names::text FROM expeditions WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.expeditionId, input.guildId],
    );
    const row = result.rows[0] as { owner_id: string; status: string; team_mode: ExpeditionTeamMode; team_names: string } | undefined;
    if (!row || row.owner_id !== input.ownerId) throw new Error("Only the expedition owner can publish it.");
    if (row.status !== "draft") throw new Error("This expedition is no longer a draft.");
    const count = await client.query(
      "SELECT COUNT(*) AS count FROM expedition_stages WHERE expedition_id=$1 AND guild_id=$2",
      [input.expeditionId, input.guildId],
    );
    const stageCount = Number((count.rows[0] as { count: number | string } | undefined)?.count ?? 0);
    if (stageCount < 1) throw new Error("Add at least one stage before publishing.");
    const options = await client.query(
      "SELECT source.id::text AS source_id,source.position AS source_position,COALESCE(source.stage_order,source.position) AS source_order," +
      "o.target_stage_id::text AS configured_target_id,target.id::text AS target_id,COALESCE(target.stage_order,target.position) AS target_order,o.finish_route " +
      "FROM expedition_stage_options o JOIN expedition_stages source ON source.id=o.stage_id AND source.expedition_id=o.expedition_id AND source.guild_id=o.guild_id " +
      "LEFT JOIN expedition_stages target ON target.id=o.target_stage_id AND target.expedition_id=o.expedition_id AND target.guild_id=o.guild_id " +
      "WHERE o.expedition_id=$1 AND o.guild_id=$2",
      [input.expeditionId, input.guildId],
    );
    for (const option of options.rows as Array<{
      configured_target_id: string | null; target_id: string | null;
      target_order: number | null; source_order: number; finish_route: number;
    }>) {
      if (option.configured_target_id && !option.target_id) {
        throw new Error("A branch route references a stage outside this expedition.");
      }
      if (option.target_id && Number(option.target_order) <= Number(option.source_order)) {
        throw new Error("Branch routes must lead to a later stage.");
      }
    }
    if (row.team_mode !== "individual") {
      const existing = await client.query(
        "SELECT COUNT(*) AS count FROM expedition_teams WHERE expedition_id=$1 AND guild_id=$2",
        [input.expeditionId, input.guildId],
      );
      if (Number((existing.rows[0] as { count: number | string } | undefined)?.count ?? 0) === 0) {
        const names = row.team_mode === "shared" ? ["Shared progress"] : parseTeamNames(
          (typeof row.team_names === "string" ? JSON.parse(row.team_names || "[]") : row.team_names) as string[],
        );
        if (row.team_mode === "versus" && names.length < 2) throw new Error("Add at least two team names before publishing.");
        for (const name of names) {
          await client.query(
            "INSERT INTO expedition_teams (expedition_id,guild_id,name,current_stage,status) VALUES ($1,$2,$3,(SELECT position FROM expedition_stages WHERE expedition_id=$1 AND guild_id=$2 ORDER BY COALESCE(stage_order,position) ASC LIMIT 1),'active')",
            [input.expeditionId, input.guildId, name],
          );
        }
      }
    }
    await client.query(
      "UPDATE expeditions SET status='open',published_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP,announcement_version=announcement_version+1 WHERE id=$1 AND guild_id=$2",
      [input.expeditionId, input.guildId],
    );
  });
}

export async function joinExpedition(guildId: string, expeditionId: string, userId: string, requestedTeamId?: string): Promise<boolean> {
  return transaction(async client => {
    const result = await client.query(
      "SELECT status,participant_limit,team_mode FROM expeditions WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [expeditionId, guildId],
    );
    const expedition = result.rows[0] as { status: string; participant_limit: number; team_mode: ExpeditionTeamMode } | undefined;
    if (!expedition || expedition.status !== "open") return false;
    const count = await client.query(
      "SELECT COUNT(*) AS count FROM expedition_participants WHERE expedition_id=$1 AND guild_id=$2 AND status<>'withdrawn'",
      [expeditionId, guildId],
    );
    if (Number((count.rows[0] as { count: number | string } | undefined)?.count ?? 0) >= expedition.participant_limit) return false;
    let teamId: string | null = null;
    if (expedition.team_mode !== "individual") {
      const teams = await client.query<{ id: string }>(
        "SELECT id::text FROM expedition_teams WHERE expedition_id=$1 AND guild_id=$2 AND status='active' ORDER BY id ASC",
        [expeditionId, guildId],
      );
      teamId = expedition.team_mode === "shared" ? teams.rows[0]?.id ?? null : requestedTeamId ?? null;
      if (!teamId || !teams.rows.some(team => team.id === teamId)) return false;
    } else if (requestedTeamId) {
      return false;
    }
    const inserted = await client.query<{ user_id: string }>(
      "INSERT INTO expedition_participants (expedition_id,guild_id,user_id,team_id,current_stage) VALUES ($1,$2,$3,$4,COALESCE((SELECT current_stage FROM expedition_teams WHERE id=$4 AND expedition_id=$1 AND guild_id=$2),(SELECT position FROM expedition_stages WHERE expedition_id=$1 AND guild_id=$2 ORDER BY COALESCE(stage_order,position) ASC LIMIT 1),1)) ON CONFLICT (expedition_id,user_id) DO NOTHING RETURNING user_id::text",
      [expeditionId, guildId, userId, teamId],
    );
    if (inserted.rows[0]) {
      await client.query(
        "UPDATE expeditions SET updated_at=CURRENT_TIMESTAMP,announcement_version=announcement_version+1 WHERE id=$1 AND guild_id=$2",
        [expeditionId, guildId],
      );
    }
    return Boolean(inserted.rows[0]);
  });
}

export async function createExpeditionInvitation(input: {
  guildId: string; expeditionId: string; inviterId: string; inviteeId: string; teamId?: string | null;
}): Promise<string> {
  if (!validDiscordId(input.inviteeId)) throw new Error("Enter a valid Discord user ID.");
  if (input.inviteeId === input.inviterId) throw new Error("You are already the expedition owner.");
  return transaction(async client => {
    const expeditionResult = await client.query(
      "SELECT owner_id::text,status,team_mode FROM expeditions WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.expeditionId, input.guildId],
    );
    const expedition = expeditionResult.rows[0] as { owner_id: string; status: string; team_mode: ExpeditionTeamMode } | undefined;
    if (!expedition || expedition.owner_id !== input.inviterId) throw new Error("Only the expedition owner can invite members.");
    if (expedition.status !== "open") throw new Error("Invitations are only available for open expeditions.");
    let teamId: string | null = null;
    if (expedition.team_mode === "shared") {
      const team = await client.query(
        "SELECT id::text FROM expedition_teams WHERE expedition_id=$1 AND guild_id=$2 ORDER BY id LIMIT 1",
        [input.expeditionId, input.guildId],
      );
      teamId = (team.rows[0] as { id: string } | undefined)?.id ?? null;
    } else if (expedition.team_mode === "versus") {
      teamId = input.teamId?.trim() || null;
      const team = teamId ? await client.query(
        "SELECT id FROM expedition_teams WHERE id=$1 AND expedition_id=$2 AND guild_id=$3 AND status='active'",
        [teamId, input.expeditionId, input.guildId],
      ) : { rows: [] };
      if (!team.rows.length) throw new Error("Choose a team from this expedition for the invitation.");
    }
    const member = await client.query(
      "SELECT 1 FROM expedition_participants WHERE expedition_id=$1 AND guild_id=$2 AND user_id=$3 AND status<>'withdrawn'",
      [input.expeditionId, input.guildId, input.inviteeId],
    );
    if (member.rows.length) throw new Error("That member has already joined this expedition.");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO expedition_invitations (expedition_id,guild_id,invitee_id,inviter_id,team_id,status,expires_at) " +
      "VALUES ($1,$2,$3,$4,$5,'pending',$6) ON CONFLICT (guild_id,expedition_id,invitee_id) DO UPDATE SET " +
      "inviter_id=excluded.inviter_id,team_id=excluded.team_id,status='pending',created_at=CURRENT_TIMESTAMP,expires_at=excluded.expires_at,responded_at=NULL " +
      "WHERE expedition_invitations.status IN ('declined','revoked','expired') OR datetime(expedition_invitations.expires_at)<=datetime('now') " +
      "RETURNING id::text",
      [input.expeditionId, input.guildId, input.inviteeId, input.inviterId, teamId, expiresAt],
    );
    if (!inserted.rows[0]) throw new Error("That member already has a pending invitation.");
    return inserted.rows[0].id;
  });
}

export async function listExpeditionInvitations(guildId: string, userId: string): Promise<ExpeditionInvitation[]> {
  return query(
    "SELECT i.id::text,i.expedition_id::text,e.title,e.description,i.inviter_id::text,t.name AS team_name,i.expires_at " +
    "FROM expedition_invitations i JOIN expeditions e ON e.id=i.expedition_id AND e.guild_id=i.guild_id " +
    "LEFT JOIN expedition_teams t ON t.id=i.team_id AND t.expedition_id=i.expedition_id AND t.guild_id=i.guild_id " +
    "WHERE i.guild_id=$1 AND i.invitee_id=$2 AND i.status='pending' AND datetime(i.expires_at)>datetime('now') AND e.status='open' " +
    "ORDER BY i.created_at ASC LIMIT 10",
    [guildId, userId],
  );
}

export async function respondExpeditionInvitation(input: {
  guildId: string; invitationId: string; userId: string; accept: boolean;
}): Promise<string> {
  return transaction(async client => {
    const lookup = await client.query(
      "SELECT expedition_id::text FROM expedition_invitations WHERE id=$1 AND guild_id=$2",
      [input.invitationId, input.guildId],
    );
    const invitationRef = lookup.rows[0] as { expedition_id: string } | undefined;
    if (!invitationRef) throw new Error("That invitation does not belong to this server.");
    const expeditionResult = await client.query(
      "SELECT status,participant_limit FROM expeditions WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [invitationRef.expedition_id, input.guildId],
    );
    const expedition = expeditionResult.rows[0] as { status: string; participant_limit: number } | undefined;
    if (!expedition || expedition.status !== "open") throw new Error("That expedition is no longer accepting members.");
    const selected = await client.query(
      "SELECT id::text,expedition_id::text,invitee_id::text,team_id::text,status,expires_at FROM expedition_invitations WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.invitationId, input.guildId],
    );
    const invitation = selected.rows[0] as {
      id: string; expedition_id: string; invitee_id: string; team_id: string | null; status: string; expires_at: string;
    } | undefined;
    if (!invitation || invitation.expedition_id !== invitationRef.expedition_id || invitation.invitee_id !== input.userId) {
      throw new Error("That invitation does not belong to you.");
    }
    if (invitation.status !== "pending") throw new Error("That expedition invitation is no longer pending.");
    if (Date.parse(String(invitation.expires_at)) <= Date.now()) {
      throw new Error("That expedition invitation has expired.");
    }
    if (input.accept) {
      const existing = await client.query(
        "SELECT 1 FROM expedition_participants WHERE expedition_id=$1 AND guild_id=$2 AND user_id=$3 AND status<>'withdrawn'",
        [invitation.expedition_id, input.guildId, input.userId],
      );
      if (existing.rows.length) throw new Error("You have already joined this expedition; your existing team assignment is unchanged.");
      if (invitation.team_id) {
        const team = await client.query(
          "SELECT id FROM expedition_teams WHERE id=$1 AND expedition_id=$2 AND guild_id=$3 AND status='active'",
          [invitation.team_id, invitation.expedition_id, input.guildId],
        );
        if (!team.rows.length) throw new Error("The invited team is no longer active.");
      }
      const count = await client.query(
        "SELECT COUNT(*) AS count FROM expedition_participants WHERE expedition_id=$1 AND guild_id=$2 AND status<>'withdrawn'",
        [invitation.expedition_id, input.guildId],
      );
      if (Number((count.rows[0] as { count: number | string } | undefined)?.count ?? 0) >= expedition.participant_limit) {
        throw new Error("That expedition is full.");
      }
      await client.query(
        "INSERT INTO expedition_participants (expedition_id,guild_id,user_id,team_id,current_stage) VALUES ($1,$2,$3,$4,COALESCE((SELECT current_stage FROM expedition_teams WHERE id=$4 AND expedition_id=$1 AND guild_id=$2),(SELECT position FROM expedition_stages WHERE expedition_id=$1 AND guild_id=$2 ORDER BY COALESCE(stage_order,position) ASC LIMIT 1),1)) ON CONFLICT (expedition_id,user_id) DO NOTHING",
        [invitation.expedition_id, input.guildId, input.userId, invitation.team_id],
      );
    }
    await client.query(
      "UPDATE expedition_invitations SET status=$1,responded_at=CURRENT_TIMESTAMP WHERE id=$2 AND guild_id=$3 AND status='pending'",
      [input.accept ? "accepted" : "declined", input.invitationId, input.guildId],
    );
    await client.query(
      "UPDATE expeditions SET updated_at=CURRENT_TIMESTAMP,announcement_version=announcement_version+1 WHERE id=$1 AND guild_id=$2",
      [invitation.expedition_id, input.guildId],
    );
    return invitation.expedition_id;
  });
}

export async function submitExpeditionAnswer(input: {
  guildId: string; expeditionId: string; userId: string; answer: string; answerSecret: string;
}): Promise<{ correct: boolean; completed: boolean; nextStage: number; submissionId: string }> {
  const answer = required(input.answer, 180, "Answer");
  return transaction(async client => {
    const result = await client.query(
      "SELECT e.status,e.team_mode,p.current_stage,p.team_id::text,p.status AS participant_status," +
      "COALESCE(t.current_stage,p.current_stage) AS effective_stage,COALESCE(t.status,p.status) AS effective_status " +
      "FROM expeditions e JOIN expedition_participants p ON p.expedition_id=e.id AND p.guild_id=e.guild_id " +
      "LEFT JOIN expedition_teams t ON t.id=p.team_id AND t.expedition_id=p.expedition_id AND t.guild_id=p.guild_id " +
      "WHERE e.id=$1 AND e.guild_id=$2 AND p.user_id=$3 FOR UPDATE",
      [input.expeditionId, input.guildId, input.userId],
    );
    const row = result.rows[0] as {
      status: string; team_mode: ExpeditionTeamMode; team_id: string | null; participant_status: string;
      effective_stage: number; effective_status: string;
    } | undefined;
    if (!row || row.status !== "open" || row.effective_status !== "active" || row.participant_status !== "active") {
      throw new Error("Join an open expedition before submitting an answer.");
    }
    const stageResult = await client.query(
      "SELECT id::text,position,COALESCE(stage_order,position) AS stage_order,answer_hash,stage_type,opens_at " +
      "FROM expedition_stages WHERE expedition_id=$1 AND guild_id=$2 AND position=$3",
      [input.expeditionId, input.guildId, row.effective_stage],
    );
    const stage = stageResult.rows[0] as {
      id: string; position: number; stage_order: number; answer_hash: string; stage_type: ExpeditionStageType; opens_at: string | null;
    } | undefined;
    if (!stage) throw new Error("The current stage is unavailable.");
    if (stage.opens_at && Date.parse(stage.opens_at) > Date.now()) {
      throw new Error("This stage opens at " + new Date(stage.opens_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC.");
    }
    const attempts = await client.query(
      "SELECT COUNT(*) AS count FROM expedition_submissions WHERE expedition_id=$1 AND stage_id=$2 AND guild_id=$3 AND user_id=$4 AND created_at>=datetime('now','-1 minute')",
      [input.expeditionId, stage.id, input.guildId, input.userId],
    );
    const attemptCount = Number((attempts.rows[0] as { count: number | string } | undefined)?.count ?? 0);
    if (attemptCount >= 5) throw new Error("Answer attempt limit reached. Try again after one minute.");
    const submitted = answerDigest(input.answerSecret, input.expeditionId, stage.position, answer);
    const expected = Buffer.from(stage.answer_hash, "hex");
    const correct = expected.length === submitted.length && timingSafeEqual(expected, submitted);
    const optionKey = stage.stage_type === "choice" ? normalizeAnswer(answer) : null;
    let route: { target_stage_id: string | null; finish_route: number } | undefined;
    if (stage.stage_type === "choice") {
      const option = await client.query(
        "SELECT target_stage_id::text,finish_route FROM expedition_stage_options WHERE stage_id=$1 AND expedition_id=$2 AND guild_id=$3 AND option_key=$4",
        [stage.id, input.expeditionId, input.guildId, optionKey],
      );
      route = option.rows[0] as { target_stage_id: string | null; finish_route: number } | undefined;
      if (!route) throw new Error("That choice is not available on this stage.");
    }
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO expedition_submissions (expedition_id,stage_id,guild_id,user_id,answer_hash,correct,option_key) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id::text",
      [input.expeditionId, stage.id, input.guildId, input.userId, submitted.toString("hex"), correct ? 1 : 0, optionKey],
    );
    const submissionId = inserted.rows[0]?.id;
    if (!submissionId) throw new Error("The answer submission could not be recorded.");
    if (!correct) return { correct: false, completed: false, nextStage: row.effective_stage, submissionId };
    const advanced = await advanceProgress(client, {
      guildId: input.guildId, expeditionId: input.expeditionId, userId: input.userId,
      teamId: row.team_id, teamMode: row.team_mode, stageId: stage.id,
      targetStageId: route?.target_stage_id ?? null, finish: route?.finish_route === 1,
    });
    return { correct: true, completed: advanced.completed, nextStage: advanced.nextStage, submissionId };
  });
}

export async function createExpeditionDispute(input: {
  guildId: string; expeditionId: string; submissionId: string; userId: string; reason: string;
}): Promise<string> {
  const reason = required(input.reason, 700, "Dispute reason");
  const row = await queryOne<{ id: string }>(
    "INSERT INTO expedition_disputes (expedition_id,guild_id,stage_id,submission_id,user_id,reason,status) " +
    "SELECT s.expedition_id,s.guild_id,s.stage_id,s.id,s.user_id,$1,'pending' FROM expedition_submissions s " +
    "JOIN expedition_participants p ON p.expedition_id=s.expedition_id AND p.guild_id=s.guild_id AND p.user_id=s.user_id " +
    "WHERE s.id=$2 AND s.expedition_id=$3 AND s.guild_id=$4 AND s.user_id=$5 AND s.correct=0 AND p.status='active' " +
    "AND p.current_stage=(SELECT position FROM expedition_stages WHERE id=s.stage_id AND expedition_id=s.expedition_id AND guild_id=s.guild_id) " +
    "ON CONFLICT (guild_id,submission_id) DO NOTHING RETURNING id::text",
    [reason, input.submissionId, input.expeditionId, input.guildId, input.userId],
  );
  if (!row) throw new Error("That answer cannot be disputed or already has a pending review.");
  return row.id;
}

export async function reviewExpeditionDispute(input: {
  guildId: string; expeditionId: string; disputeId: string; reviewerId: string;
  decision: "accept" | "reject"; reason: string; canModerate?: boolean;
}): Promise<void> {
  const reason = required(input.reason, 500, "Review reason");
  await transaction(async client => {
    const expedition = await client.query(
      "SELECT owner_id::text,team_mode,status FROM expeditions WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.expeditionId, input.guildId],
    );
    const owner = expedition.rows[0] as { owner_id: string; team_mode: ExpeditionTeamMode; status: string } | undefined;
    if (!owner || (owner.owner_id !== input.reviewerId && !input.canModerate)) {
      throw new Error("Only the expedition owner or a server moderator can review disputes.");
    }
    if (input.decision === "accept" && owner.status !== "open") {
      throw new Error("A disputed answer can only advance progress while the expedition is open.");
    }
    const selected = await client.query(
      "SELECT d.id::text,d.submission_id::text,d.stage_id::text,d.user_id::text,d.status,s.position,sub.option_key " +
      "FROM expedition_disputes d JOIN expedition_stages s ON s.id=d.stage_id AND s.expedition_id=d.expedition_id AND s.guild_id=d.guild_id " +
      "JOIN expedition_submissions sub ON sub.id=d.submission_id AND sub.expedition_id=d.expedition_id AND sub.guild_id=d.guild_id " +
      "WHERE d.id=$1 AND d.expedition_id=$2 AND d.guild_id=$3 FOR UPDATE",
      [input.disputeId, input.expeditionId, input.guildId],
    );
    const dispute = selected.rows[0] as {
      id: string; submission_id: string; stage_id: string; user_id: string; status: string; position: number;
      option_key: string | null;
    } | undefined;
    if (!dispute || dispute.status !== "pending") throw new Error("That dispute is no longer pending.");
    if (dispute.user_id === input.reviewerId) throw new Error("You cannot review your own disputed answer.");
    if (input.decision === "accept") {
      const participant = await client.query(
        "SELECT team_id::text,status,current_stage FROM expedition_participants WHERE expedition_id=$1 AND guild_id=$2 AND user_id=$3 FOR UPDATE",
        [input.expeditionId, input.guildId, dispute.user_id],
      );
      const member = participant.rows[0] as { team_id: string | null; status: string; current_stage: number } | undefined;
      if (!member || member.status !== "active" || member.current_stage !== dispute.position) {
        throw new Error("That participant has moved past the disputed stage; the answer can no longer be accepted.");
      }
      let route: { target_stage_id: string | null; finish_route: number } | undefined;
      if (dispute.option_key) {
        const selectedRoute = await client.query(
          "SELECT target_stage_id::text,finish_route FROM expedition_stage_options WHERE stage_id=$1 AND expedition_id=$2 AND guild_id=$3 AND option_key=$4",
          [dispute.stage_id, input.expeditionId, input.guildId, dispute.option_key],
        );
        route = selectedRoute.rows[0] as { target_stage_id: string | null; finish_route: number } | undefined;
        if (!route) throw new Error("The disputed choice route is no longer available.");
      }
      await advanceProgress(client, {
        guildId: input.guildId, expeditionId: input.expeditionId, userId: dispute.user_id,
        teamId: member.team_id, teamMode: owner.team_mode, stageId: dispute.stage_id,
        targetStageId: route?.target_stage_id ?? null, finish: route?.finish_route === 1,
      });
    }
    await client.query(
      "UPDATE expedition_disputes SET status=$1,reviewed_by=$2,review_note=$3,reviewed_at=CURRENT_TIMESTAMP WHERE id=$4 AND expedition_id=$5 AND guild_id=$6 AND status='pending'",
      [input.decision === "accept" ? "accepted" : "rejected", input.reviewerId, reason, input.disputeId, input.expeditionId, input.guildId],
    );
    await client.query(
      "UPDATE expeditions SET updated_at=CURRENT_TIMESTAMP,announcement_version=announcement_version+1 WHERE id=$1 AND guild_id=$2",
      [input.expeditionId, input.guildId],
    );
  });
}

export async function listExpeditionStageRevisions(input: {
  guildId: string; expeditionId: string; stageId: string; ownerId: string;
}): Promise<ExpeditionStageRevision[]> {
  const owner = await queryOne<{ owner_id: string }>(
    "SELECT owner_id::text FROM expeditions WHERE id=$1 AND guild_id=$2",
    [input.expeditionId, input.guildId],
  );
  if (!owner || owner.owner_id !== input.ownerId) throw new Error("Only the expedition owner can view stage revision history.");
  return query(
    "SELECT id::text,revision_number,title,prompt,hint,stage_type,stage_order,opens_at,options_json::text,created_at " +
    "FROM expedition_stage_revisions WHERE stage_id=$1 AND expedition_id=$2 AND guild_id=$3 ORDER BY revision_number DESC LIMIT 20",
    [input.stageId, input.expeditionId, input.guildId],
  );
}

export async function setExpeditionStatus(input: {
  guildId: string; expeditionId: string; ownerId: string; status: "paused" | "open" | "cancelled";
}): Promise<void> {
  await transaction(async client => {
    const result = await client.query(
      "SELECT owner_id::text,status FROM expeditions WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.expeditionId, input.guildId],
    );
    const row = result.rows[0] as { owner_id: string; status: string } | undefined;
    if (!row || row.owner_id !== input.ownerId) throw new Error("Only the expedition owner can change its status.");
    if (input.status === "open" && row.status !== "paused") throw new Error("Only a paused expedition can be resumed.");
    if (input.status === "paused" && row.status !== "open") throw new Error("Only an open expedition can be paused.");
    if (input.status === "cancelled" && !["draft", "open", "paused"].includes(row.status)) {
      throw new Error("This expedition cannot be cancelled.");
    }
    await client.query(
      "UPDATE expeditions SET status=$1,updated_at=CURRENT_TIMESTAMP,announcement_version=announcement_version+1 WHERE id=$2 AND guild_id=$3",
      [input.status, input.expeditionId, input.guildId],
    );
  });
}

export async function setExpeditionAnnouncement(input: {
  guildId: string; expeditionId: string; ownerId: string; channelId: string; messageId: string;
}): Promise<void> {
  if (!validDiscordId(input.channelId) || !validDiscordId(input.messageId)) throw new Error("A valid announcement channel and message are required.");
  const updated = await queryOne<{ id: string }>(
    "UPDATE expeditions SET announcement_channel_id=$1,announcement_message_id=$2,announcement_version=announcement_version+1,updated_at=CURRENT_TIMESTAMP " +
    "WHERE id=$3 AND guild_id=$4 AND owner_id=$5 AND status<>'draft' RETURNING id::text",
    [input.channelId, input.messageId, input.expeditionId, input.guildId, input.ownerId],
  );
  if (!updated) throw new Error("Only the expedition owner can attach a status post to a published expedition.");
}

export async function releaseDueExpeditionStages(): Promise<number> {
  const due = await query<{ id: string; expedition_id: string; guild_id: string }>(
    "SELECT s.id::text,s.expedition_id::text,s.guild_id::text FROM expedition_stages s " +
    "JOIN expeditions e ON e.id=s.expedition_id AND e.guild_id=s.guild_id " +
    "WHERE e.status='open' AND s.opens_at IS NOT NULL AND datetime(s.opens_at)<=datetime('now') AND s.announced_at IS NULL " +
    "ORDER BY s.opens_at ASC LIMIT 100",
  );
  let released = 0;
  for (const stage of due) {
    const updated = await queryOne<{ id: string }>(
      "UPDATE expedition_stages SET announced_at=CURRENT_TIMESTAMP WHERE id=$1 AND expedition_id=$2 AND guild_id=$3 AND announced_at IS NULL RETURNING id::text",
      [stage.id, stage.expedition_id, stage.guild_id],
    );
    if (updated) {
      await query(
        "UPDATE expeditions SET announcement_version=announcement_version+1,updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND guild_id=$2",
        [stage.expedition_id, stage.guild_id],
      );
      released += 1;
    }
  }
  return released;
}

export async function listExpeditionAnnouncements(limit = 100): Promise<ExpeditionAnnouncement[]> {
  return query(
    "SELECT e.id::text,e.guild_id::text,e.title,e.description,e.status,e.team_mode," +
    "(SELECT COUNT(*) FROM expedition_participants p WHERE p.expedition_id=e.id AND p.guild_id=e.guild_id AND p.status<>'withdrawn')::INT AS participant_count," +
    "(SELECT COUNT(*) FROM expedition_stages s WHERE s.expedition_id=e.id AND s.guild_id=e.guild_id)::INT AS stage_count," +
    "COALESCE((SELECT group_concat(t.name || ' · ' || (SELECT COUNT(*) FROM expedition_participants p WHERE p.team_id=t.id AND p.expedition_id=t.expedition_id AND p.guild_id=t.guild_id AND p.status<>'withdrawn') || ' members · ' || CASE WHEN t.status='completed' THEN 'complete' ELSE 'stage ' || t.current_stage END, ', ') FROM expedition_teams t WHERE t.expedition_id=e.id AND t.guild_id=e.guild_id),'') AS team_summary," +
    "SUBSTR(COALESCE((SELECT group_concat('Stage ' || COALESCE(s.stage_order,s.position) || ' · ' || s.title, ', ') FROM expedition_stages s WHERE s.expedition_id=e.id AND s.guild_id=e.guild_id AND s.announced_at IS NOT NULL),''),1,1200) AS released_stage_summary," +
    "e.announcement_channel_id::text,e.announcement_message_id::text,e.announcement_version " +
    "FROM expeditions e WHERE e.announcement_channel_id IS NOT NULL AND e.announcement_message_id IS NOT NULL " +
    "AND e.announcement_version>e.announcement_synced_version ORDER BY e.updated_at ASC LIMIT $1",
    [Math.max(1, Math.min(200, Math.floor(limit)))],
  );
}

export async function markExpeditionAnnouncementSynced(input: {
  guildId: string; expeditionId: string; version: number;
}): Promise<void> {
  await query(
    "UPDATE expeditions SET announcement_synced_version=CASE WHEN announcement_synced_version<$1 THEN $1 ELSE announcement_synced_version END " +
    "WHERE id=$2 AND guild_id=$3",
    [input.version, input.expeditionId, input.guildId],
  );
}
