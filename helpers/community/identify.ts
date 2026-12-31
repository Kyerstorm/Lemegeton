import { query, queryOne, transaction } from "@/src/utility/database/libsql/database.js";
import { cleanText, isValidHttpsUrl } from "@/helpers/security/security.js";

export interface IdentifyCase {
  id: string;
  guild_id: string;
  owner_id: string;
  title: string;
  description: string;
  media_category: string | null;
  year_hint: string | null;
  language: string | null;
  region: string | null;
  platform: string | null;
  visibility: "guild" | "restricted";
  status: "open" | "solved" | "unresolved" | "closed";
  solved_candidate_id: string | null;
  created_at: string;
  is_hidden: number;
  is_removed: number;
  share_externally: number;
  merged_into_case_id: string | null;
}

export interface IdentifyCandidate {
  id: string;
  title: string;
  source_url: string | null;
  provider: string | null;
  provider_id: string | null;
  explanation: string;
  submitted_by: string;
  status: "active" | "accepted" | "rejected";
  support_count: number;
  challenge_count: number;
}

export interface IdentifyEvidence {
  id: string;
  candidate_id: string | null;
  description: string;
  source_url: string | null;
  submitted_by: string;
  created_at: string;
  is_hidden: boolean;
  is_removed: boolean;
  share_externally: number;
  merged_into_case_id: string | null;
}

export interface IdentifyCaseAttachment {
  id: string;
  asset_id: string;
  name: string;
  content_type: string;
  size_bytes: number;
  uploaded_by: string;
  created_at: string;
}

export async function createIdentifyCase(input: {
  guildId: string; ownerId: string; title: string; description: string;
  mediaCategory?: string; yearHint?: string; language?: string; region?: string; platform?: string;
  channelId?: string | null; visibility?: "guild" | "restricted";
}): Promise<string> {
  const title = cleanText(input.title, 180);
  const description = cleanText(input.description, 1_000);
  if (!title || !description) throw new Error("Provide a short title and description of what you remember.");
  const visibility = input.visibility ?? "guild";
  const channelId = input.channelId ?? null;
  if (visibility === "restricted" && !channelId) throw new Error("A restricted case must be tied to its creating channel.");
  const row = await queryOne<{ id: string }>(
    `INSERT INTO identify_cases
      (guild_id,owner_id,channel_id,title,description,media_category,year_hint,language,region,platform,visibility)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id::text AS id`,
    [
      input.guildId,input.ownerId,channelId,title,description,
      cleanText(input.mediaCategory, 50) || null,cleanText(input.yearHint, 40) || null,
      cleanText(input.language, 60) || null,cleanText(input.region, 60) || null,cleanText(input.platform, 80) || null,
      visibility,
    ],
  );
  if (!row) throw new Error("The identification case could not be created.");
  return row.id;
}

export async function listIdentifyCases(
  guildId: string,
  limit = 15,
  viewerId?: string,
  channelId?: string | null,
  canModerate = false,
): Promise<Array<{
  id: string; title: string; media_category: string | null; owner_id: string; candidate_count: number; created_at: string;
}>> {
  return query(
    `SELECT c.id::text AS id,c.title,c.media_category,c.owner_id::text AS owner_id,
      (SELECT COUNT(*) FROM identify_candidates x WHERE x.case_id=c.id AND x.status='active' AND x.is_hidden=0)::INT AS candidate_count,
      c.created_at
     FROM identify_cases c WHERE c.guild_id=$1 AND c.status='open'
       AND c.is_removed=0 AND (c.is_hidden=0 OR $5=1)
       AND (c.visibility='guild' OR c.owner_id=$3 OR c.channel_id=$4 OR $5=1
         OR EXISTS (SELECT 1 FROM identify_case_access_channels a
                    WHERE a.guild_id=c.guild_id AND a.case_id=c.id AND a.channel_id=$4))
       AND c.merged_into_case_id IS NULL
     ORDER BY c.created_at DESC LIMIT $2`,
    [guildId,Math.max(1,Math.min(25,Math.floor(limit))),viewerId ?? null,channelId ?? null,canModerate ? 1 : 0],
  );
}

export async function getIdentifyCase(
  guildId: string,
  caseId: string,
  viewerId?: string,
  channelId?: string | null,
  canModerate = false,
): Promise<{
  case: IdentifyCase;
  candidates: IdentifyCandidate[];
  evidence: IdentifyEvidence[];
  attachments: IdentifyCaseAttachment[];
  accessChannels: string[];
} | null> {
  const item = await queryOne<IdentifyCase>(
    `SELECT id::text,guild_id::text,owner_id::text,title,description,media_category,year_hint,language,region,platform,
      visibility,status,solved_candidate_id::text,created_at,
      is_hidden,is_removed,share_externally,merged_into_case_id::text
     FROM identify_cases WHERE id=$1 AND guild_id=$2
       AND is_removed=0 AND merged_into_case_id IS NULL
       AND (is_hidden=0 OR $5=1)
       AND (visibility='guild' OR owner_id=$3 OR channel_id=$4 OR $5=1
         OR EXISTS (SELECT 1 FROM identify_case_access_channels a
                    WHERE a.guild_id=identify_cases.guild_id AND a.case_id=identify_cases.id AND a.channel_id=$4))`,
    [caseId,guildId,viewerId ?? null,channelId ?? null,canModerate ? 1 : 0],
  );
  if (!item) return null;
  const [candidates,evidence] = await Promise.all([
    query<IdentifyCandidate>(
      `SELECT c.id::text,c.title,c.source_url,c.provider,c.provider_id,c.explanation,c.submitted_by::text,c.status,
        (SELECT COUNT(*) FROM identify_candidate_votes v WHERE v.candidate_id=c.id AND v.stance='support')::INT AS support_count,
        (SELECT COUNT(*) FROM identify_candidate_votes v WHERE v.candidate_id=c.id AND v.stance='challenge')::INT AS challenge_count
       FROM identify_candidates c WHERE c.case_id=$1 AND c.guild_id=$2
         AND (c.is_hidden=0 OR $3=1)
       ORDER BY CASE c.status WHEN 'accepted' THEN 0 WHEN 'active' THEN 1 ELSE 2 END,c.created_at ASC LIMIT 25`,
      [caseId,guildId,canModerate ? 1 : 0],
    ),
    query<IdentifyEvidence>(
      `SELECT id::text,candidate_id::text,description,source_url,submitted_by::text,created_at
       FROM identify_evidence WHERE case_id=$1 AND guild_id=$2 AND (is_hidden=0 OR $3=1)
       ORDER BY created_at ASC LIMIT 20`,
      [caseId,guildId,canModerate ? 1 : 0],
    ),
  ]);
  const [attachments,accessChannels] = await Promise.all([
    query<IdentifyCaseAttachment>(
      `SELECT id::text,asset_id::text,name,content_type,size_bytes::INT AS size_bytes,uploaded_by::text,created_at
       FROM identify_case_attachments WHERE case_id=$1 AND guild_id=$2 ORDER BY created_at ASC LIMIT 5`,
      [caseId,guildId],
    ),
    query<{ channel_id: string }>(
      "SELECT channel_id::text FROM identify_case_access_channels WHERE case_id=$1 AND guild_id=$2 ORDER BY created_at ASC",
      [caseId,guildId],
    ),
  ]);
  return { case: item, candidates, evidence, attachments, accessChannels: accessChannels.map(row => row.channel_id) };
}

export async function addIdentifyCandidate(input: {
  guildId: string; caseId: string; submittedBy: string; channelId: string | null; canModerate?: boolean;
  title: string; sourceUrl?: string; provider?: string; providerId?: string; explanation: string;
}): Promise<string> {
  const title = cleanText(input.title, 200);
  const explanation = cleanText(input.explanation, 500);
  if (!title || !explanation) throw new Error("A candidate needs a title and an explanation.");
  const url = isValidHttpsUrl(input.sourceUrl);
  const provider = cleanText(input.provider, 80) || null;
  const providerId = cleanText(input.providerId, 160) || null;
  if (Boolean(provider) !== Boolean(providerId)) throw new Error("Provider and provider ID must be supplied together.");
  if (!url && !provider) throw new Error("A candidate needs an HTTPS source or a provider-backed record.");
  return transaction(async database => {
    const caseItem = await database.query(
      `SELECT id FROM identify_cases
       WHERE id=$1 AND guild_id=$2 AND status='open' AND is_hidden=0 AND is_removed=0 AND merged_into_case_id IS NULL
         AND (visibility='guild' OR owner_id=$3 OR channel_id=$4 OR $5=1
           OR EXISTS (SELECT 1 FROM identify_case_access_channels a
                      WHERE a.guild_id=identify_cases.guild_id AND a.case_id=identify_cases.id AND a.channel_id=$4))
       FOR UPDATE`,
      [input.caseId,input.guildId,input.submittedBy,input.channelId,input.canModerate ? 1 : 0],
    );
    if (!caseItem.rows[0]) throw new Error("That open case is not available in this channel or server.");
    const normalizedTitle = title.normalize("NFKC").trim().toLocaleLowerCase("en-US");
    const duplicate = await database.query<{ id: string }>(
      `SELECT id::text AS id FROM identify_candidates
       WHERE guild_id=$1 AND case_id=$2
         AND (($3 IS NOT NULL AND $4 IS NOT NULL AND provider=$3 AND provider_id=$4)
           OR (lower(trim(title))=$5 AND ($3 IS NULL OR provider IS NULL)))
       ORDER BY created_at ASC,id ASC LIMIT 1`,
      [input.guildId,input.caseId,provider,providerId,normalizedTitle],
    );
    if (duplicate.rows[0]) {
      throw new Error("A matching candidate already exists in this case. Add evidence or feedback to the existing candidate instead.");
    }
    const result = await database.query<{ id: string }>(
      `INSERT INTO identify_candidates (case_id,guild_id,title,source_url,provider,provider_id,explanation,submitted_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id::text AS id`,
      [input.caseId,input.guildId,title,url,provider,providerId,explanation,input.submittedBy],
    );
    const id = result.rows[0]?.id;
    if (!id) throw new Error("The candidate could not be saved.");
    return id;
  });
}

export async function addIdentifyEvidence(input: {
  guildId: string; caseId: string; candidateId?: string; submittedBy: string;
  channelId: string | null; canModerate?: boolean; description: string; sourceUrl?: string;
}): Promise<string> {
  const description = cleanText(input.description, 500);
  if (!description) throw new Error("Evidence needs a short description.");
  const url = isValidHttpsUrl(input.sourceUrl);
  return transaction(async database => {
    const caseItem = await database.query(
      `SELECT id FROM identify_cases
       WHERE id=$1 AND guild_id=$2 AND status='open' AND is_hidden=0 AND is_removed=0 AND merged_into_case_id IS NULL
         AND (visibility='guild' OR owner_id=$3 OR channel_id=$4 OR $5=1
           OR EXISTS (SELECT 1 FROM identify_case_access_channels a
                      WHERE a.guild_id=identify_cases.guild_id AND a.case_id=identify_cases.id AND a.channel_id=$4))
       FOR UPDATE`,
      [input.caseId,input.guildId,input.submittedBy,input.channelId,input.canModerate ? 1 : 0],
    );
    if (!caseItem.rows[0]) throw new Error("That open case is not available in this channel or server.");
    if (input.candidateId) {
      const candidate = await database.query(
        "SELECT id FROM identify_candidates WHERE id=$1 AND case_id=$2 AND guild_id=$3 AND status='active' AND is_hidden=0",
        [input.candidateId,input.caseId,input.guildId],
      );
      if (!candidate.rows[0]) throw new Error("That active candidate does not belong to this case.");
    }
    const row = await database.query<{ id: string }>(
      `INSERT INTO identify_evidence (case_id,guild_id,candidate_id,description,source_url,submitted_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id::text AS id`,
      [input.caseId,input.guildId,input.candidateId ?? null,description,url,input.submittedBy],
    );
    const id = row.rows[0]?.id;
    if (!id) throw new Error("The evidence could not be saved.");
    return id;
  });
}

export async function voteIdentifyCandidate(input: {
  guildId: string; caseId: string; candidateId: string; userId: string; channelId: string | null;
  canModerate?: boolean; stance: "support" | "challenge";
}): Promise<void> {
  const saved = await queryOne<{ id: string }>(
    `INSERT INTO identify_candidate_votes (guild_id,case_id,candidate_id,user_id,stance)
     SELECT $1,$2,$3,$4,$5
     WHERE EXISTS (
       SELECT 1 FROM identify_cases c
       WHERE c.id=$2 AND c.guild_id=$1 AND c.status='open' AND c.is_hidden=0 AND c.is_removed=0 AND c.merged_into_case_id IS NULL
         AND (c.visibility='guild' OR c.owner_id=$4 OR c.channel_id=$6 OR $7=1
           OR EXISTS (SELECT 1 FROM identify_case_access_channels a
                      WHERE a.guild_id=c.guild_id AND a.case_id=c.id AND a.channel_id=$6))
     )
       AND EXISTS (SELECT 1 FROM identify_candidates WHERE id=$3 AND case_id=$2 AND guild_id=$1 AND status='active' AND is_hidden=0)
     ON CONFLICT (guild_id,candidate_id,user_id) DO UPDATE SET stance=excluded.stance,created_at=CURRENT_TIMESTAMP
     RETURNING candidate_id::text AS id`,
    [input.guildId,input.caseId,input.candidateId,input.userId,input.stance,input.channelId,input.canModerate ? 1 : 0],
  );
  if (!saved) throw new Error("That candidate is no longer available for feedback in this channel or server.");
}

export async function solveIdentifyCase(input: {
  guildId: string; caseId: string; candidateId: string; actorId: string; canModerate?: boolean;
}): Promise<void> {
  await transaction(async client => {
    const caseResult = await client.query(
      "SELECT owner_id::text,status FROM identify_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.caseId,input.guildId],
    );
    const item = caseResult.rows[0] as { owner_id: string; status: string } | undefined;
    if (!item || item.status !== "open") throw new Error("That identification case is not open.");
    if (item.owner_id !== input.actorId && !input.canModerate) throw new Error("Only the case owner or a moderator can mark the case solved.");
    const candidate = await client.query(
      "SELECT id FROM identify_candidates WHERE id=$1 AND case_id=$2 AND guild_id=$3 AND status='active'",
      [input.candidateId,input.caseId,input.guildId],
    );
    if (!candidate.rowCount) throw new Error("Choose an active candidate from this case.");
    await client.query(
      "UPDATE identify_candidates SET status=CASE WHEN id=$1 THEN 'accepted' ELSE 'rejected' END WHERE case_id=$2 AND guild_id=$3",
      [input.candidateId,input.caseId,input.guildId],
    );
    await client.query(
      "UPDATE identify_cases SET status='solved',solved_candidate_id=$1,updated_at=CURRENT_TIMESTAMP,closed_at=CURRENT_TIMESTAMP WHERE id=$2 AND guild_id=$3",
      [input.candidateId,input.caseId,input.guildId],
    );
  });
}

export async function closeIdentifyCase(input: {
  guildId: string; caseId: string; actorId: string; canModerate?: boolean; unresolved?: boolean;
}): Promise<void> {
  const row = await queryOne<{ owner_id: string; status: string }>(
    "SELECT owner_id::text,status FROM identify_cases WHERE id=$1 AND guild_id=$2",
    [input.caseId,input.guildId],
  );
  if (!row || row.status !== "open") throw new Error("That case is not open.");
  if (row.owner_id !== input.actorId && !input.canModerate) throw new Error("Only the case owner or a moderator can close this case.");
  await query(
    "UPDATE identify_cases SET status=$1,updated_at=CURRENT_TIMESTAMP,closed_at=CURRENT_TIMESTAMP WHERE id=$2 AND guild_id=$3 AND status='open'",
    [input.unresolved ? "unresolved" : "closed",input.caseId,input.guildId],
  );
}

export async function reopenIdentifyCase(input: {
  guildId: string; caseId: string; actorId: string; canModerate?: boolean;
}): Promise<void> {
  const row = await queryOne<{ owner_id: string; status: string }>(
    "SELECT owner_id::text,status FROM identify_cases WHERE id=$1 AND guild_id=$2",
    [input.caseId,input.guildId],
  );
  if (!row || !["solved","unresolved","closed"].includes(row.status)) throw new Error("That case cannot be reopened.");
  if (row.owner_id !== input.actorId && !input.canModerate) throw new Error("Only the case owner or a moderator can reopen this case.");
  await query(
    "UPDATE identify_cases SET status='open',solved_candidate_id=NULL,updated_at=CURRENT_TIMESTAMP,closed_at=NULL WHERE id=$1 AND guild_id=$2",
    [input.caseId,input.guildId],
  );
  await query("UPDATE identify_candidates SET status='active' WHERE case_id=$1 AND guild_id=$2", [input.caseId,input.guildId]);
}

export interface IdentifyCaseReport {
  id: string;
  case_id: string;
  case_title: string;
  reported_by: string;
  reason: string;
  status: "pending" | "reviewed" | "dismissed";
  created_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
}

export async function listIdentifyCaseReports(guildId: string, limit = 20): Promise<IdentifyCaseReport[]> {
  return query<IdentifyCaseReport>(
    `SELECT r.id::text,r.case_id::text,c.title AS case_title,r.reported_by::text,r.reason,r.status,r.created_at,
       r.reviewed_by::text,r.reviewed_at,r.review_note
     FROM identify_case_reports r JOIN identify_cases c ON c.id=r.case_id AND c.guild_id=r.guild_id
     WHERE r.guild_id=$1 AND r.status='pending'
     ORDER BY r.created_at ASC,r.id ASC LIMIT $2`,
    [guildId,Math.max(1,Math.min(25,Math.floor(limit)))],
  );
}

export async function getIdentifyCaseReport(guildId: string, reportId: string): Promise<IdentifyCaseReport | null> {
  return queryOne<IdentifyCaseReport>(
    `SELECT r.id::text,r.case_id::text,c.title AS case_title,r.reported_by::text,r.reason,r.status,r.created_at,
       r.reviewed_by::text,r.reviewed_at,r.review_note
     FROM identify_case_reports r JOIN identify_cases c ON c.id=r.case_id AND c.guild_id=r.guild_id
     WHERE r.guild_id=$1 AND r.id=$2`,
    [guildId,reportId],
  );
}

export async function reviewIdentifyCaseReport(input: {
  guildId: string; reportId: string; reviewerId: string; decision: "reviewed" | "dismissed" | "hidden";
  reviewNote?: string; canModerate: boolean;
}): Promise<boolean> {
  if (!input.canModerate) throw new Error("Manage Messages permission is required to review identification reports.");
  const request = await queryOne<{ reported_by: string; case_id: string; status: string }>(
    "SELECT reported_by::text,case_id::text,status FROM identify_case_reports WHERE id=$1 AND guild_id=$2",
    [input.reportId,input.guildId],
  );
  if (!request || request.status !== "pending") return false;
  if (request.reported_by === input.reviewerId) throw new Error("The reporter cannot review their own case report.");
  const note = cleanText(input.reviewNote,500) || null;
  if (input.decision === "hidden" && !note) throw new Error("Provide a moderation note before hiding this case.");
  return transaction(async database => {
    const updated = await database.query<{ id: string }>(
      "UPDATE identify_case_reports SET status=$1,reviewed_by=$2,reviewed_at=CURRENT_TIMESTAMP,review_note=$3 WHERE id=$4 AND guild_id=$5 AND status='pending' AND reported_by<>$2 RETURNING id::text AS id",
      [input.decision === "hidden" ? "reviewed" : input.decision,input.reviewerId,note,input.reportId,input.guildId],
    );
    if (!updated.rows[0]) return false;
    if (input.decision === "hidden") {
      const caseState = await database.query<{ share_externally: number }>(
        "SELECT share_externally FROM identify_cases WHERE id=$1 AND guild_id=$2 AND is_removed=0 FOR UPDATE",
        [request.case_id,input.guildId],
      );
      const caseShareState = caseState.rows[0];
      if (caseShareState) {
        await database.query(
          "UPDATE identify_cases SET is_hidden=1,hide_reason=$1,share_externally=0,shared_at=NULL,shared_by=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND guild_id=$3 AND is_removed=0",
          [note,request.case_id,input.guildId],
        );
        await database.query(
          "INSERT INTO identify_case_audit_events (guild_id,case_id,actor_id,action,note) VALUES ($1,$2,$3,'case_hidden_after_report',$4)",
          [input.guildId,request.case_id,input.reviewerId,note],
        );
        if (Number(caseShareState.share_externally)) {
          await database.query(
            "INSERT INTO identify_share_audit_events (guild_id,case_id,actor_id,action,note) VALUES ($1,$2,$3,'case_share_withdrawn_after_moderation',$4)",
            [input.guildId,request.case_id,input.reviewerId,note],
          );
        }
      }
    }
    return true;
  });
}
export async function findSimilarIdentifyCases(input: {
  guildId: string; title: string; viewerId: string; channelId?: string | null;
  canModerate?: boolean; excludeCaseId?: string; limit?: number;
}): Promise<Array<{ id: string; title: string; description: string; media_category: string | null; confirmed_title: string | null }>> {
  const title = cleanText(input.title,180);
  if (!title || title.length < 3) return [];
  const pattern = "%" + title.toLocaleLowerCase("en-US").replace(/[%_]/g,"") + "%";
  return query(
    `SELECT id::text,title,description,media_category
     FROM identify_cases
     WHERE guild_id=$1 AND status IN ('open','solved') AND is_removed=0 AND merged_into_case_id IS NULL
       AND (is_hidden=0 OR $4=1) AND ($6 IS NULL OR id<>$6)
       AND (visibility='guild' OR owner_id=$2 OR channel_id=$3 OR $4=1
         OR EXISTS (SELECT 1 FROM identify_case_access_channels a
                    WHERE a.guild_id=identify_cases.guild_id AND a.case_id=identify_cases.id AND a.channel_id=$3))
       AND lower(title) LIKE $5
     ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END,created_at DESC LIMIT $7`,
    [input.guildId,input.viewerId,input.channelId ?? null,input.canModerate ? 1 : 0,pattern,
      input.excludeCaseId ?? null,Math.max(1,Math.min(5,Math.floor(input.limit ?? 3)))],
  );
}

export async function searchSolvedIdentifyCases(input: {
  guildId: string; queryText: string; viewerId: string; channelId?: string | null;
  canModerate?: boolean; limit?: number;
}): Promise<Array<{ id: string; title: string; description: string; media_category: string | null }>> {
  const term = cleanText(input.queryText,100);
  if (!term || term.length < 2) throw new Error("Search requires at least two characters.");
  const safeTerm = term.replace(/[%_]/g,"").trim();
  if (safeTerm.length < 2) throw new Error("Search requires at least two letters or numbers.");
  const pattern = "%" + safeTerm.toLocaleLowerCase("en-US") + "%";
  return query(
    `SELECT c.id::text,c.title,c.description,c.media_category,candidate.title AS confirmed_title
     FROM identify_cases c
     LEFT JOIN identify_candidates candidate
       ON candidate.id=c.solved_candidate_id AND candidate.case_id=c.id AND candidate.guild_id=c.guild_id
         AND candidate.status='accepted' AND candidate.is_hidden=0
     WHERE c.guild_id=$1 AND c.status='solved' AND c.is_removed=0 AND c.merged_into_case_id IS NULL
       AND (c.is_hidden=0 OR $4=1)
       AND (c.visibility='guild' OR c.owner_id=$2 OR c.channel_id=$3 OR $4=1
         OR EXISTS (SELECT 1 FROM identify_case_access_channels a
                    WHERE a.guild_id=c.guild_id AND a.case_id=c.id AND a.channel_id=$3))
       AND (lower(c.title) LIKE $5 OR lower(c.description) LIKE $5 OR lower(candidate.title) LIKE $5)
     ORDER BY c.closed_at DESC,c.created_at DESC LIMIT $6`,
    [input.guildId,input.viewerId,input.channelId ?? null,input.canModerate ? 1 : 0,pattern,
      Math.max(1,Math.min(15,Math.floor(input.limit ?? 10)))],
  );
}
export async function reportIdentifyCase(input: {
  guildId: string; caseId: string; reportedBy: string; channelId: string | null; canModerate?: boolean; reason: string;
}): Promise<void> {
  const reason = cleanText(input.reason,500);
  if (!reason) throw new Error("Provide a reason for the report.");
  const exists = await queryOne<{ id: string }>(
    `SELECT id::text AS id FROM identify_cases
     WHERE id=$1 AND guild_id=$2 AND is_removed=0 AND merged_into_case_id IS NULL
       AND (is_hidden=0 OR $5=1)
       AND (visibility='guild' OR owner_id=$3 OR channel_id=$4 OR $5=1
         OR EXISTS (SELECT 1 FROM identify_case_access_channels a
                    WHERE a.guild_id=identify_cases.guild_id AND a.case_id=identify_cases.id AND a.channel_id=$4))`,
    [input.caseId,input.guildId,input.reportedBy,input.channelId,input.canModerate ? 1 : 0],
  );
  if (!exists) throw new Error("That case is not available in this channel or server.");
  await query(
    "INSERT INTO identify_case_reports (guild_id,case_id,reported_by,reason) VALUES ($1,$2,$3,$4)",
    [input.guildId,input.caseId,input.reportedBy,reason],
  );
}

export async function addIdentifyAttachment(input: {
  guildId: string; caseId: string; uploadedBy: string; channelId: string | null; canModerate?: boolean; assetId: number;
  name: string; contentType: string; sizeBytes: number;
}): Promise<string> {
  const name = cleanText(input.name, 120);
  if (!name || !Number.isInteger(input.assetId) || input.assetId <= 0
    || input.sizeBytes < 1 || input.sizeBytes > 8 * 1024 * 1024) {
    throw new Error("Choose a supported attachment no larger than 8 MB.");
  }
  return transaction(async database => {
    const caseResult = await database.query(
      `SELECT id FROM identify_cases
       WHERE id=$1 AND guild_id=$2 AND status='open' AND is_hidden=0 AND is_removed=0 AND merged_into_case_id IS NULL
         AND (visibility='guild' OR owner_id=$3 OR channel_id=$4 OR $5=1
           OR EXISTS (SELECT 1 FROM identify_case_access_channels a
                      WHERE a.guild_id=identify_cases.guild_id AND a.case_id=identify_cases.id AND a.channel_id=$4))
       FOR UPDATE`,
      [input.caseId,input.guildId,input.uploadedBy,input.channelId,input.canModerate ? 1 : 0],
    );
    if (!caseResult.rows[0]) throw new Error("That open case is not available.");
    const count = await database.query<{ count: number }>(
      "SELECT COUNT(*) AS count FROM identify_case_attachments WHERE guild_id=$1 AND case_id=$2",
      [input.guildId,input.caseId],
    );
    if (Number(count.rows[0]?.count ?? 0) >= 5) throw new Error("A case can contain up to five attachments.");
    const asset = await database.query<{ id: string }>(
      "SELECT id::text FROM media_assets WHERE id=$1 AND guild_id=$2 AND namespace=$3 AND provider='rocksdb' AND is_private=TRUE AND size_bytes=$4 AND content_type=$5",
      [input.assetId,input.guildId,`identify/${input.guildId}`,input.sizeBytes,input.contentType],
    );
    if (!asset.rows[0]) throw new Error("The private attachment record could not be verified for this server.");
    const inserted = await database.query<{ id: string }>(
      `INSERT INTO identify_case_attachments
       (guild_id,case_id,asset_id,name,content_type,size_bytes,uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id::text AS id`,
      [input.guildId,input.caseId,input.assetId,name,input.contentType,input.sizeBytes,input.uploadedBy],
    );
    const id = inserted.rows[0]?.id;
    if (!id) throw new Error("The attachment could not be linked to the case.");
    await database.query(
      "INSERT INTO identify_case_audit_events (guild_id,case_id,actor_id,action,note) VALUES ($1,$2,$3,'attachment_added',$4)",
      [input.guildId,input.caseId,input.uploadedBy,`Attachment ${name} was added.`],
    );
    return id;
  });
}

export async function getIdentifyAttachment(input: {
  guildId: string; caseId: string; attachmentId: string; viewerId: string;
  channelId?: string | null; canModerate?: boolean;
}): Promise<IdentifyCaseAttachment | null> {
  const accessible = await getIdentifyCase(
    input.guildId,input.caseId,input.viewerId,input.channelId,input.canModerate ?? false,
  );
  if (!accessible) return null;
  return queryOne<IdentifyCaseAttachment>(
    `SELECT id::text,asset_id::text,name,content_type,size_bytes::INT AS size_bytes,uploaded_by::text,created_at
     FROM identify_case_attachments WHERE id=$1 AND case_id=$2 AND guild_id=$3`,
    [input.attachmentId,input.caseId,input.guildId],
  );
}

export async function removeIdentifyAttachment(input: {
  guildId: string; caseId: string; attachmentId: string; actorId: string; canModerate?: boolean;
}): Promise<boolean> {
  return transaction(async database => {
    const selected = await database.query<{ owner_id: string; asset_id: string; uploaded_by: string }>(
      `SELECT c.owner_id::text,a.asset_id::text,a.uploaded_by::text
       FROM identify_case_attachments a JOIN identify_cases c ON c.id=a.case_id AND c.guild_id=a.guild_id
       WHERE a.id=$1 AND a.case_id=$2 AND a.guild_id=$3 AND c.is_removed=0 FOR UPDATE`,
      [input.attachmentId,input.caseId,input.guildId],
    );
    const item = selected.rows[0];
    if (!item) return false;
    if (item.owner_id !== input.actorId && item.uploaded_by !== input.actorId && !input.canModerate) {
      throw new Error("Only the case owner, uploader or a moderator can remove this attachment.");
    }
    await database.query(
      "INSERT INTO media_asset_cleanup_queue (asset_id,next_attempt_at) VALUES ($1,NOW()) ON CONFLICT (asset_id) DO UPDATE SET next_attempt_at=NOW()",
      [item.asset_id],
    );
    await database.query(
      "DELETE FROM identify_case_attachments WHERE id=$1 AND case_id=$2 AND guild_id=$3",
      [input.attachmentId,input.caseId,input.guildId],
    );
    await database.query(
      "INSERT INTO identify_case_audit_events (guild_id,case_id,actor_id,action,note) VALUES ($1,$2,$3,'attachment_removed','Case attachment removed.')",
      [input.guildId,input.caseId,input.actorId],
    );
    return true;
  });
}

export async function setIdentifyCaseChannels(input: {
  guildId: string; caseId: string; actorId: string; channelIds: string[]; canModerate?: boolean;
}): Promise<void> {
  const channels = [...new Set(input.channelIds)];
  if (channels.length > 10 || channels.some(id => !/^\d{17,20}$/.test(id))) {
    throw new Error("Choose no more than ten valid channel or thread IDs.");
  }
  await transaction(async database => {
    const selected = await database.query<{ owner_id: string; visibility: string; is_removed: number }>(
      "SELECT owner_id::text,visibility,is_removed FROM identify_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.caseId,input.guildId],
    );
    const item = selected.rows[0];
    if (!item || Number(item.is_removed)) throw new Error("That case is unavailable.");
    if (item.owner_id !== input.actorId && !input.canModerate) {
      throw new Error("Only the case owner or a moderator can manage its channel access.");
    }
    if (item.visibility !== "restricted") throw new Error("Channel access lists apply only to restricted cases.");
    await database.query("DELETE FROM identify_case_access_channels WHERE case_id=$1 AND guild_id=$2", [input.caseId,input.guildId]);
    for (const channelId of channels) {
      await database.query(
        "INSERT INTO identify_case_access_channels (guild_id,case_id,channel_id,granted_by) VALUES ($1,$2,$3,$4)",
        [input.guildId,input.caseId,channelId,input.actorId],
      );
    }
    await database.query(
      "INSERT INTO identify_case_audit_events (guild_id,case_id,actor_id,action,note) VALUES ($1,$2,$3,'channel_access_updated',$4)",
      [input.guildId,input.caseId,input.actorId,`${channels.length} additional channel/thread access entries saved.`],
    );
  });
}

export async function mergeIdentifyCases(input: {
  guildId: string; sourceCaseId: string; targetCaseId: string; actorId: string;
  reason: string; canModerate: boolean;
}): Promise<void> {
  const reason = cleanText(input.reason, 500);
  if (!input.canModerate) throw new Error("Manage Messages permission is required to merge identification cases.");
  if (!reason) throw new Error("Provide a reason for merging the duplicate case.");
  if (input.sourceCaseId === input.targetCaseId) throw new Error("Choose two different cases.");
  await transaction(async database => {
    const selected = await database.query<{ id: string; status: string; owner_id: string; merged_into_case_id: string | null; is_removed: number; is_hidden: number; visibility: string; channel_id: string | null }>(
      "SELECT id::text,status,owner_id::text,merged_into_case_id::text,is_removed,is_hidden,visibility,channel_id::text,share_externally FROM identify_cases WHERE guild_id=$1 AND id IN ($2,$3) ORDER BY id FOR UPDATE",
      [input.guildId,input.sourceCaseId,input.targetCaseId],
    );
    const source = selected.rows.find(row => row.id === input.sourceCaseId);
    const target = selected.rows.find(row => row.id === input.targetCaseId);
    if (!source || !target || Number(source.is_removed) || Number(target.is_removed)
      || Number(source.is_hidden) || Number(target.is_hidden)
      || source.merged_into_case_id || target.merged_into_case_id
      || source.visibility !== target.visibility
      || !["open","solved","unresolved","closed"].includes(source.status)
      || target.status !== "open") {
      throw new Error("Choose an available duplicate and an open destination case with matching visibility from this server.");
    }
    if (source.visibility === "restricted" && source.channel_id) {
      await database.query(
        `INSERT INTO identify_case_access_channels (guild_id,case_id,channel_id,granted_by)
         VALUES ($1,$2,$3,$4) ON CONFLICT (guild_id,case_id,channel_id) DO NOTHING`,
        [input.guildId,input.targetCaseId,source.channel_id,input.actorId],
      );
    }
    await database.query(
      `INSERT INTO identify_case_access_channels (guild_id,case_id,channel_id,granted_by)
       SELECT guild_id,$1,channel_id,granted_by FROM identify_case_access_channels
       WHERE case_id=$2 AND guild_id=$3 ON CONFLICT (guild_id,case_id,channel_id) DO NOTHING`,
      [input.targetCaseId,input.sourceCaseId,input.guildId],
    );
    await database.query(
      "DELETE FROM identify_case_access_channels WHERE case_id=$1 AND guild_id=$2",
      [input.sourceCaseId,input.guildId],
    );
    await database.query("UPDATE identify_candidates SET case_id=$1,status=CASE WHEN status='accepted' THEN 'active' ELSE status END WHERE case_id=$2 AND guild_id=$3", [input.targetCaseId,input.sourceCaseId,input.guildId]);
    await database.query("UPDATE identify_evidence SET case_id=$1 WHERE case_id=$2 AND guild_id=$3", [input.targetCaseId,input.sourceCaseId,input.guildId]);
    await database.query("UPDATE identify_case_attachments SET case_id=$1 WHERE case_id=$2 AND guild_id=$3", [input.targetCaseId,input.sourceCaseId,input.guildId]);
    await database.query("UPDATE identify_candidate_votes SET case_id=$1 WHERE case_id=$2 AND guild_id=$3", [input.targetCaseId,input.sourceCaseId,input.guildId]);
    await database.query(
      "UPDATE identify_cases SET status='closed',channel_id=NULL,solved_candidate_id=NULL,is_hidden=1,merged_into_case_id=$1,title='Merged case',description='This case was merged into another identification case.',media_category=NULL,year_hint=NULL,language=NULL,region=NULL,platform=NULL,share_externally=0,shared_at=NULL,shared_by=NULL,updated_at=CURRENT_TIMESTAMP,closed_at=CURRENT_TIMESTAMP WHERE id=$2 AND guild_id=$3",
      [input.targetCaseId,input.sourceCaseId,input.guildId],
    );
    if (Number(source.share_externally)) {
      await database.query(
        "INSERT INTO identify_share_audit_events (guild_id,case_id,actor_id,action,note) VALUES ($1,$2,$3,'case_share_withdrawn_after_merge',$4)",
        [input.guildId,input.sourceCaseId,input.actorId,reason],
      );
    }
    await database.query(
      "INSERT INTO identify_case_audit_events (guild_id,case_id,related_case_id,actor_id,action,note) VALUES ($1,$2,$3,$4,'case_merged',$5)",
      [input.guildId,input.sourceCaseId,input.targetCaseId,input.actorId,reason],
    );
    await database.query(
      "INSERT INTO identify_case_audit_events (guild_id,case_id,related_case_id,actor_id,action,note) VALUES ($1,$2,$3,$4,'duplicate_case_received',$5)",
      [input.guildId,input.targetCaseId,input.sourceCaseId,input.actorId,reason],
    );
  });
}

export async function hideIdentifyContent(input: {
  guildId: string; caseId: string; actorId: string; kind: "case" | "candidate" | "evidence";
  contentId?: string; reason: string; canModerate: boolean;
}): Promise<void> {
  const reason = cleanText(input.reason, 500);
  if (!input.canModerate) throw new Error("Manage Messages permission is required to remove identification content.");
  if (!reason) throw new Error("Provide a moderation reason.");
  await transaction(async database => {
    const caseItem = await database.query<{ id: string; solved_candidate_id: string | null; share_externally: number }>(
      "SELECT id::text,solved_candidate_id::text,share_externally FROM identify_cases WHERE id=$1 AND guild_id=$2 AND is_removed=0 FOR UPDATE",
      [input.caseId,input.guildId],
    );
    const currentCase = caseItem.rows[0];
    if (!currentCase) throw new Error("That case is unavailable.");
    let table = "identify_cases";
    let contentId = input.caseId;
    if (input.kind === "candidate") {
      table = "identify_candidates";
      if (!input.contentId) throw new Error("Choose a candidate to remove.");
      contentId = input.contentId;
    } else if (input.kind === "evidence") {
      table = "identify_evidence";
      if (!input.contentId) throw new Error("Choose evidence to remove.");
      contentId = input.contentId;
    }
    const updated = await database.query<{ id: string }>(
      `UPDATE ${table} SET is_hidden=1,hide_reason=$1 WHERE id=$2 AND guild_id=$3
       ${input.kind === "case" ? "" : "AND case_id=$4"} RETURNING id::text AS id`,
      input.kind === "case" ? [reason,contentId,input.guildId] : [reason,contentId,input.guildId,input.caseId],
    );
    if (!updated.rows[0]) throw new Error("That content is no longer available.");
    await database.query(
      "INSERT INTO identify_case_audit_events (guild_id,case_id,actor_id,action,note) VALUES ($1,$2,$3,$4,$5)",
      [input.guildId,input.caseId,input.actorId,`content_hidden_${input.kind}`,reason],
    );
    const hideSolvedAnswer = input.kind === "candidate" && currentCase.solved_candidate_id === input.contentId;
    if (Number(currentCase.share_externally) && (input.kind === "case" || hideSolvedAnswer)) {
      await database.query(
        "UPDATE identify_cases SET share_externally=0,shared_at=NULL,shared_by=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND guild_id=$2",
        [input.caseId,input.guildId],
      );
      await database.query(
        "INSERT INTO identify_share_audit_events (guild_id,case_id,actor_id,action,note) VALUES ($1,$2,$3,'case_share_withdrawn_after_moderation',$4)",
        [input.guildId,input.caseId,input.actorId,reason],
      );
    }
  });
}

export async function removeIdentifyCase(input: {
  guildId: string; caseId: string; actorId: string; reason?: string; canModerate?: boolean;
}): Promise<void> {
  const reason = cleanText(input.reason,500) || "Owner requested removal.";
  await transaction(async database => {
    const selected = await database.query<{ owner_id: string; is_removed: number; share_externally: number }>(
      "SELECT owner_id::text,is_removed,share_externally FROM identify_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.caseId,input.guildId],
    );
    const item = selected.rows[0];
    if (!item || Number(item.is_removed)) throw new Error("That case is already unavailable.");
    if (item.owner_id !== input.actorId && !input.canModerate) {
      throw new Error("Only the case owner or a moderator can remove this case.");
    }
    await database.query(
      `INSERT INTO media_asset_cleanup_queue (asset_id,next_attempt_at)
       SELECT asset_id,NOW() FROM identify_case_attachments
       WHERE guild_id=$1 AND case_id=$2
       ON CONFLICT (asset_id) DO UPDATE SET next_attempt_at=NOW()`,
      [input.guildId,input.caseId],
    );
    await database.query("DELETE FROM identify_case_attachments WHERE guild_id=$1 AND case_id=$2", [input.guildId,input.caseId]);
    await database.query("DELETE FROM identify_case_access_channels WHERE guild_id=$1 AND case_id=$2", [input.guildId,input.caseId]);
    await database.query("DELETE FROM identify_candidate_votes WHERE guild_id=$1 AND case_id=$2", [input.guildId,input.caseId]);
    await database.query(
      "UPDATE identify_candidates SET title='Removed candidate',source_url=NULL,explanation='',is_hidden=1,hide_reason='Case content removed' WHERE guild_id=$1 AND case_id=$2",
      [input.guildId,input.caseId],
    );
    await database.query(
      "UPDATE identify_evidence SET description='Removed evidence',source_url=NULL,is_hidden=1,hide_reason='Case content removed' WHERE guild_id=$1 AND case_id=$2",
      [input.guildId,input.caseId],
    );
    await database.query(
      `UPDATE identify_cases SET title='Removed case',description='',media_category=NULL,year_hint=NULL,
       language=NULL,region=NULL,platform=NULL,status='closed',solved_candidate_id=NULL,
       is_hidden=1,is_removed=1,share_externally=0,shared_at=NULL,shared_by=NULL,
       updated_at=CURRENT_TIMESTAMP,closed_at=CURRENT_TIMESTAMP
       WHERE id=$1 AND guild_id=$2`,
      [input.caseId,input.guildId],
    );
    await database.query(
      "INSERT INTO identify_case_audit_events (guild_id,case_id,actor_id,action,note) VALUES ($1,$2,$3,'case_content_removed',$4)",
      [input.guildId,input.caseId,input.actorId,reason],
    );
    if (Number(item.share_externally)) {
      await database.query(
        "INSERT INTO identify_share_audit_events (guild_id,case_id,actor_id,action,note) VALUES ($1,$2,$3,'case_share_withdrawn_after_removal',$4)",
        [input.guildId,input.caseId,input.actorId,reason],
      );
    }
  });
}

export async function isIdentifyExternalDiscoveryEnabled(guildId: string): Promise<boolean> {
  const row = await queryOne<{ external_discovery_enabled: number }>(
    "SELECT external_discovery_enabled FROM identify_guild_settings WHERE guild_id=$1",
    [guildId],
  );
  return Boolean(row?.external_discovery_enabled);
}

export async function setIdentifyGuildExternalDiscovery(input: {
  guildId: string; actorId: string; enabled: boolean; canManageGuild: boolean;
}): Promise<void> {
  if (!input.canManageGuild) throw new Error("Manage Server permission is required to change cross-server identification discovery.");
  await transaction(async database => {
    await database.query(
      `INSERT INTO identify_guild_settings (guild_id,external_discovery_enabled,updated_by)
       VALUES ($1,$2,$3)
       ON CONFLICT (guild_id) DO UPDATE SET external_discovery_enabled=excluded.external_discovery_enabled,
         updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`,
      [input.guildId,input.enabled ? 1 : 0,input.actorId],
    );
    if (!input.enabled) {
      await database.query(
        `INSERT INTO identify_share_audit_events (guild_id,case_id,actor_id,action,note)
         SELECT guild_id,id,$2,'case_share_withdrawn','Origin server disabled cross-server identification discovery.'
         FROM identify_cases WHERE guild_id=$1 AND share_externally=1`,
        [input.guildId,input.actorId],
      );
      await database.query(
        "UPDATE identify_cases SET share_externally=0,shared_at=NULL,shared_by=NULL,updated_at=CURRENT_TIMESTAMP WHERE guild_id=$1 AND share_externally=1",
        [input.guildId],
      );
    }
    await database.query(
      "INSERT INTO identify_share_audit_events (guild_id,actor_id,action,note) VALUES ($1,$2,$3,$4)",
      [input.guildId,input.actorId,input.enabled ? "guild_external_discovery_enabled" : "guild_external_discovery_disabled",
        input.enabled ? "Manage Server enabled cross-server discovery." : "Manage Server disabled cross-server discovery."],
    );
  });
}

export async function setIdentifyCaseExternalSharing(input: {
  guildId: string; caseId: string; ownerId: string; enabled: boolean;
}): Promise<void> {
  await transaction(async database => {
    const selected = await database.query<{ owner_id: string; visibility: string; status: string; share_externally: number; is_hidden: number; is_removed: number; solved_candidate_id: string | null; merged_into_case_id: string | null }>(
      "SELECT owner_id::text,visibility,status,share_externally,is_hidden,is_removed,solved_candidate_id::text,merged_into_case_id::text FROM identify_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.caseId,input.guildId],
    );
    const item = selected.rows[0];
    if (!item || item.owner_id !== input.ownerId || Number(item.is_removed)) throw new Error("Only the case owner can change external sharing.");
    if (input.enabled) {
      if (item.visibility !== "guild" || item.status !== "solved" || Number(item.is_hidden) || item.merged_into_case_id || !item.solved_candidate_id) {
        throw new Error("Only a solved, guild-visible case with a current confirmed result can be shared externally.");
      }
      const answer = await database.query(
        "SELECT id FROM identify_candidates WHERE id=$1 AND case_id=$2 AND guild_id=$3 AND status='accepted' AND is_hidden=0",
        [item.solved_candidate_id,input.caseId,input.guildId],
      );
      if (!answer.rows[0]) throw new Error("The confirmed result is hidden or no longer available.");
      const setting = await database.query<{ enabled: number }>(
        "SELECT external_discovery_enabled AS enabled FROM identify_guild_settings WHERE guild_id=$1",
        [input.guildId],
      );
      if (!setting.rows[0]?.enabled) throw new Error("This server must enable cross-server discovery first.");
    }
    if (Boolean(item.share_externally) === input.enabled) return;
    await database.query(
      "UPDATE identify_cases SET share_externally=$1,shared_at=$2,shared_by=$3,updated_at=CURRENT_TIMESTAMP WHERE id=$4 AND guild_id=$5 AND owner_id=$6",
      [input.enabled ? 1 : 0,input.enabled ? new Date().toISOString() : null,input.enabled ? input.ownerId : null,input.caseId,input.guildId,input.ownerId],
    );
    await database.query(
      "INSERT INTO identify_share_audit_events (guild_id,case_id,actor_id,action,note) VALUES ($1,$2,$3,$4,$5)",
      [input.guildId,input.caseId,input.ownerId,input.enabled ? "case_shared_externally" : "case_share_withdrawn",
        input.enabled ? "Case owner explicitly shared a solved case with participating servers." : "Case owner withdrew external sharing."],
    );
  });
}

export interface IdentifyExternalCase {
  id: string;
  title: string;
  description: string;
  media_category: string | null;
  year_hint: string | null;
  confirmed_title: string | null;
  source_url: string | null;
  provider: string | null;
  provider_id: string | null;
}

export async function searchExternalIdentifyCases(destinationGuildId: string, searchText: string, limit=15): Promise<IdentifyExternalCase[]> {
  const term = cleanText(searchText,100);
  if (term.length < 2) throw new Error("Search requires at least two characters.");
  const safeTerm = term.replace(/[%_]/g,"").trim();
  if (safeTerm.length < 2) throw new Error("Search requires at least two letters or numbers.");
  const pattern = "%" + safeTerm.toLocaleLowerCase("en-US") + "%";
  return query(
    `SELECT c.id::text,c.title,c.description,c.media_category,c.year_hint,
       candidate.title AS confirmed_title,candidate.source_url,candidate.provider,candidate.provider_id
     FROM identify_cases c
     JOIN identify_guild_settings source ON source.guild_id=c.guild_id AND source.external_discovery_enabled=1
     JOIN identify_guild_settings destination ON destination.guild_id=$1 AND destination.external_discovery_enabled=1
     LEFT JOIN identify_candidates candidate ON candidate.id=c.solved_candidate_id AND candidate.case_id=c.id AND candidate.guild_id=c.guild_id AND candidate.status='accepted' AND candidate.is_hidden=0
     WHERE c.guild_id<>$1 AND c.share_externally=1 AND c.visibility='guild' AND c.status='solved'
       AND c.is_hidden=0 AND c.is_removed=0 AND c.merged_into_case_id IS NULL
       AND (lower(c.title) LIKE $3 OR lower(c.description) LIKE $3 OR lower(candidate.title) LIKE $3)
       AND NOT EXISTS (SELECT 1 FROM identify_external_case_hides h WHERE h.destination_guild_id=$1 AND h.case_id=c.id)
     ORDER BY c.shared_at DESC,c.id DESC LIMIT $2`,
    [destinationGuildId,Math.max(1,Math.min(25,Math.floor(limit))),pattern],
  );
}

export async function getExternalIdentifyCase(destinationGuildId: string, caseId: string): Promise<IdentifyExternalCase | null> {
  return queryOne(
    `SELECT c.id::text,c.title,c.description,c.media_category,c.year_hint,
       candidate.title AS confirmed_title,candidate.source_url,candidate.provider,candidate.provider_id
     FROM identify_cases c
     JOIN identify_guild_settings source ON source.guild_id=c.guild_id AND source.external_discovery_enabled=1
     JOIN identify_guild_settings destination ON destination.guild_id=$1 AND destination.external_discovery_enabled=1
     LEFT JOIN identify_candidates candidate ON candidate.id=c.solved_candidate_id AND candidate.case_id=c.id AND candidate.guild_id=c.guild_id AND candidate.status='accepted' AND candidate.is_hidden=0
     WHERE c.id=$2 AND c.guild_id<>$1 AND c.share_externally=1 AND c.visibility='guild' AND c.status='solved'
       AND c.is_hidden=0 AND c.is_removed=0 AND c.merged_into_case_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM identify_external_case_hides h WHERE h.destination_guild_id=$1 AND h.case_id=c.id)`,
    [destinationGuildId,caseId],
  );
}

export async function reportExternalIdentifyCase(input: {
  destinationGuildId: string; caseId: string; reportedBy: string; reason: string;
}): Promise<string> {
  const reason = cleanText(input.reason,500);
  if (!reason) throw new Error("Provide a reason for the report.");
  const row = await queryOne<{ id: string }>(
    `INSERT INTO identify_external_case_reports (destination_guild_id,case_id,reported_by,reason)
     SELECT $1,c.id,$3,$4 FROM identify_cases c
     JOIN identify_guild_settings source ON source.guild_id=c.guild_id AND source.external_discovery_enabled=1
     JOIN identify_guild_settings destination ON destination.guild_id=$1 AND destination.external_discovery_enabled=1
     WHERE c.id=$2 AND c.guild_id<>$1 AND c.share_externally=1 AND c.visibility='guild' AND c.status='solved'
       AND c.is_hidden=0 AND c.is_removed=0 AND c.merged_into_case_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM identify_external_case_hides h WHERE h.destination_guild_id=$1 AND h.case_id=c.id)
     ON CONFLICT (destination_guild_id,case_id,reported_by) DO NOTHING RETURNING id::text AS id`,
    [input.destinationGuildId,input.caseId,input.reportedBy,reason],
  );
  if (!row) throw new Error("That shared case is no longer available or has already been reported.");
  return row.id;
}

export interface IdentifyExternalCaseReport {
  id: string;
  case_id: string;
  case_title: string;
  reported_by: string;
  reason: string;
  status: "pending" | "dismissed" | "hidden";
}

export async function listExternalIdentifyCaseReports(guildId: string, limit=20): Promise<IdentifyExternalCaseReport[]> {
  return query(
    `SELECT report.id::text,report.case_id::text,case_item.title AS case_title,
       report.reported_by::text,report.reason,report.status
     FROM identify_external_case_reports report
     JOIN identify_cases case_item ON case_item.id=report.case_id
     WHERE report.destination_guild_id=$1 AND report.status='pending'
     ORDER BY report.created_at ASC,report.id ASC LIMIT $2`,
    [guildId,Math.max(1,Math.min(25,Math.floor(limit)))],
  );
}

export async function getExternalIdentifyCaseReport(guildId: string, reportId: string): Promise<IdentifyExternalCaseReport | null> {
  return queryOne(
    `SELECT report.id::text,report.case_id::text,case_item.title AS case_title,
       report.reported_by::text,report.reason,report.status
     FROM identify_external_case_reports report
     JOIN identify_cases case_item ON case_item.id=report.case_id
     WHERE report.destination_guild_id=$1 AND report.id=$2`,
    [guildId,reportId],
  );
}
export async function reviewExternalIdentifyCaseReport(input: {
  guildId: string; reportId: string; reviewerId: string; decision: "hide" | "dismiss";
  reviewNote: string; canModerate: boolean;
}): Promise<boolean> {
  if (!input.canModerate) throw new Error("Manage Messages permission is required to review shared case reports.");
  const note = cleanText(input.reviewNote,500);
  if (!note) throw new Error("Provide a moderation note.");
  return transaction(async database => {
    const selected = await database.query<{ case_id: string; reported_by: string; status: string; origin_guild_id: string }>(
      `SELECT report.case_id::text,report.reported_by::text,report.status,case_item.guild_id::text AS origin_guild_id
       FROM identify_external_case_reports report JOIN identify_cases case_item ON case_item.id=report.case_id
       WHERE report.id=$1 AND report.destination_guild_id=$2 FOR UPDATE`,
      [input.reportId,input.guildId],
    );
    const report = selected.rows[0];
    if (!report || report.status !== "pending") return false;
    if (report.reported_by === input.reviewerId) throw new Error("The reporter cannot review their own shared case report.");
    if (input.decision === "hide") {
      await database.query(
        `INSERT INTO identify_external_case_hides (destination_guild_id,case_id,hidden_by,reason)
         VALUES ($1,$2,$3,$4) ON CONFLICT (destination_guild_id,case_id)
         DO UPDATE SET hidden_by=excluded.hidden_by,reason=excluded.reason,created_at=CURRENT_TIMESTAMP`,
        [input.guildId,report.case_id,input.reviewerId,note],
      );
    }
    await database.query(
      "UPDATE identify_external_case_reports SET status=$1,reviewed_by=$2,review_note=$3,reviewed_at=CURRENT_TIMESTAMP WHERE id=$4 AND destination_guild_id=$5 AND status='pending'",
      [input.decision === "hide" ? "hidden" : "dismissed",input.reviewerId,note,input.reportId,input.guildId],
    );
    await database.query(
      "INSERT INTO identify_share_audit_events (guild_id,case_id,related_guild_id,actor_id,action,note) VALUES ($1,$2,$3,$4,$5,$6)",
      [input.guildId,report.case_id,report.origin_guild_id,input.reviewerId,
        input.decision === "hide" ? "external_case_hidden_locally" : "external_case_report_dismissed",note],
    );
    return true;
  });
}

export async function updateIdentifyCaseMetadata(input: {
  guildId: string; caseId: string; actorId: string; canModerate?: boolean;
  mediaCategory?: string; yearHint?: string; language?: string; region?: string; platform?: string;
}): Promise<void> {
  await transaction(async database => {
    const selected = await database.query<{ owner_id: string; is_removed: number }>(
      "SELECT owner_id::text,is_removed FROM identify_cases WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.caseId,input.guildId],
    );
    const item = selected.rows[0];
    if (!item || Number(item.is_removed)) throw new Error("That case is unavailable.");
    if (item.owner_id !== input.actorId && !input.canModerate) throw new Error("Only the case owner or a moderator can edit case metadata.");
    await database.query(
      "UPDATE identify_cases SET media_category=$1,year_hint=$2,language=$3,region=$4,platform=$5,updated_at=CURRENT_TIMESTAMP WHERE id=$6 AND guild_id=$7",
      [cleanText(input.mediaCategory,50)||null,cleanText(input.yearHint,40)||null,cleanText(input.language,60)||null,cleanText(input.region,60)||null,cleanText(input.platform,80)||null,input.caseId,input.guildId],
    );
    await database.query("INSERT INTO identify_case_audit_events (guild_id,case_id,actor_id,action,note) VALUES ($1,$2,$3,'case_metadata_updated','Media metadata updated.')", [input.guildId,input.caseId,input.actorId]);
  });
}
