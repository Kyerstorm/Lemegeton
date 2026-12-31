import { query, queryOne, transaction } from "@/src/utility/database/libsql/database.js";
import { cleanText, isValidHttpsUrl } from "@/helpers/security/security.js";

export interface ExchangeRequest {
  id: string;
  guild_id: string;
  owner_id: string;
  title: string;
  description: string;
  media_category: string | null;
  preferences: string | null;
  exclusions: string | null;
  length_constraints: string | null;
  complexity_constraints: string | null;
  examples_liked: string | null;
  examples_avoided: string | null;
  visibility: "guild" | "restricted";
  share_externally: number;
  status: "open" | "solved" | "closed";
  closes_at: string | null;
  created_at: string;
}

export const EXCHANGE_MEDIA_CATEGORIES = [
  "anime", "manga", "light novel", "book", "webnovel", "music", "film/tv", "game", "other",
] as const;

export function normalizeExchangeCategories(value?: string): string | null {
  const values = (value ?? "").split(/[,;\n]/).map(item => item.trim().toLocaleLowerCase("en-US")).filter(Boolean);
  const categories = [...new Set(values)];
  if (categories.length > 5) throw new Error("Choose no more than five media categories.");
  const invalid = categories.find(category => !(EXCHANGE_MEDIA_CATEGORIES as readonly string[]).includes(category));
  if (invalid) {
    throw new Error("Unsupported media category: " + invalid + ". Choose from " + EXCHANGE_MEDIA_CATEGORIES.join(", ") + ".");
  }
  return categories.length ? categories.join(",") : null;
}

export function parseExchangeClosingDate(value?: string | null): string | null {
  const raw = value?.trim() ?? "";
  if (!raw) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.exec(raw);
  if (!match) throw new Error("Use an ISO 8601 closing time with an explicit UTC offset, such as 2027-01-05T12:30Z.");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? "0");
  const calendar = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (year < 100 || calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1
    || calendar.getUTCDate() !== day || calendar.getUTCHours() !== hour
    || calendar.getUTCMinutes() !== minute || calendar.getUTCSeconds() !== second) {
    throw new Error("Choose a real calendar date and time.");
  }
  const zone = match[7]!;
  if (zone !== "Z") {
    const offsetHour = Number(zone.slice(1, 3));
    const offsetMinute = Number(zone.slice(4, 6));
    if (offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute !== 0)) {
      throw new Error("The UTC offset must be between -14:00 and +14:00.");
    }
  }
  const timestamp = new Date(raw);
  if (!Number.isFinite(timestamp.getTime()) || timestamp.getTime() < Date.now() + 60_000) {
    throw new Error("A closing time must be at least one minute in the future.");
  }
  return timestamp.toISOString();
}

export interface ExchangeCandidate {
  id: string;
  title: string;
  source_url: string | null;
  provider: string | null;
  provider_id: string | null;
  explanation: string;
  matched_preferences: string | null;
  caveat: string | null;
  submitted_by: string;
  is_shortlisted: number;
  owner_feedback: "good_match" | "not_match" | null;
}

export async function createExchangeRequest(input: {
  guildId: string; ownerId: string; title: string; description: string;
  mediaCategory?: string; preferences?: string; exclusions?: string;
  lengthConstraints?: string; complexityConstraints?: string; examplesLiked?: string; examplesAvoided?: string;
  visibility?: "guild" | "restricted";
}): Promise<string> {
  const title = cleanText(input.title, 180);
  const description = cleanText(input.description, 1_000);
  if (!title || !description) throw new Error("Provide a short title and describe the kind of media you are looking for.");
  const mediaCategory = normalizeExchangeCategories(input.mediaCategory);
  const row = await queryOne<{ id: string }>(
    `INSERT INTO exchange_requests
      (guild_id,owner_id,title,description,media_category,preferences,exclusions,
       length_constraints,complexity_constraints,examples_liked,examples_avoided,visibility)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id::text AS id`,
    [
      input.guildId,input.ownerId,title,description,
      mediaCategory,cleanText(input.preferences,500)||null,cleanText(input.exclusions,500)||null,
      cleanText(input.lengthConstraints,250)||null,cleanText(input.complexityConstraints,250)||null,
      cleanText(input.examplesLiked,250)||null,cleanText(input.examplesAvoided,250)||null,
      input.visibility ?? "guild",
    ],
  );
  if (!row) throw new Error("The recommendation request could not be created.");
  return row.id;
}

export async function listExchangeRequests(
  guildId: string,
  limit = 15,
  viewerId?: string,
  category?: string,
  viewerRoleIds: string[] = [],
  needsHelp = false,
  offset = 0,
): Promise<Array<{
  id: string; title: string; media_category: string | null; owner_id: string;
  candidate_count: number; visibility: "guild" | "restricted"; closes_at: string | null;
}>> {
  const selectedCategory = category && category !== "all"
    ? normalizeExchangeCategories(category)
    : null;
  const rolePlaceholders = viewerRoleIds.map((_, index) => "$" + (5 + index)).join(",");
  const roleAudience = rolePlaceholders
    ? `OR EXISTS (SELECT 1 FROM exchange_request_audience_roles a
                 WHERE a.guild_id=r.guild_id AND a.request_id=r.id AND a.role_id IN (${rolePlaceholders}))`
    : "";
  const needsHelpIndex = 5 + viewerRoleIds.length;
  return query(
    `SELECT r.id::text AS id,r.title,r.media_category,r.owner_id::text AS owner_id,r.visibility,r.closes_at,
      (SELECT COUNT(*) FROM exchange_candidates c WHERE c.request_id=r.id AND c.guild_id=r.guild_id AND c.status='active')::INT AS candidate_count
     FROM exchange_requests r
     WHERE r.guild_id=$1 AND r.status='open'
       AND (r.closes_at IS NULL OR datetime(r.closes_at)>datetime('now'))
       AND (r.visibility='guild' OR r.owner_id=$3 ${roleAudience})
       AND ($4 IS NULL OR instr(',' || lower(COALESCE(r.media_category,'')) || ',', ',' || lower($4) || ',')>0)
       AND ($${needsHelpIndex}=0 OR NOT EXISTS (
         SELECT 1 FROM exchange_candidate_feedback f
         WHERE f.guild_id=r.guild_id AND f.request_id=r.id AND f.feedback='good_match'))
     ORDER BY CASE WHEN NOT EXISTS (
       SELECT 1 FROM exchange_candidate_feedback f
       WHERE f.guild_id=r.guild_id AND f.request_id=r.id AND f.feedback='good_match') THEN 0 ELSE 1 END,
       r.created_at ASC,r.id ASC
     LIMIT $2 OFFSET ${needsHelpIndex + 1}`,
    [guildId,Math.max(1,Math.min(25,Math.floor(limit))),viewerId ?? null,selectedCategory,...viewerRoleIds,needsHelp ? 1 : 0,
      Math.max(0,Math.floor(offset))],
  );
}

export interface ExchangeClarification {
  id: string;
  candidate_id: string | null;
  author_id: string;
  message: string;
  created_at: string;
}

export async function getExchangeRequest(
  guildId: string, requestId: string, viewerId?: string, viewerRoleIds: string[] = [],
): Promise<{
  request: ExchangeRequest; candidates: ExchangeCandidate[];
  clarifications: ExchangeClarification[]; audienceRoleIds: string[];
} | null> {
  const rolePlaceholders = viewerRoleIds.map((_, index) => "$" + (4 + index)).join(",");
  const roleAudience = rolePlaceholders
    ? `OR EXISTS (SELECT 1 FROM exchange_request_audience_roles a
                 WHERE a.guild_id=exchange_requests.guild_id AND a.request_id=exchange_requests.id
                   AND a.role_id IN (${rolePlaceholders}))`
    : "";
  const request = await queryOne<ExchangeRequest>(
    `SELECT id::text,guild_id::text,owner_id::text,title,description,media_category,preferences,exclusions,
       length_constraints,complexity_constraints,examples_liked,examples_avoided,
       visibility,share_externally,status,closes_at,created_at
     FROM exchange_requests WHERE id=$1 AND guild_id=$2
       AND (visibility='guild' OR owner_id=$3 ${roleAudience})`,
    [requestId,guildId,viewerId ?? null,...viewerRoleIds],
  );
  if (!request) return null;
  const [candidates,clarifications,audienceRows] = await Promise.all([
    query<ExchangeCandidate>(
      `SELECT c.id::text,c.title,c.source_url,c.provider,c.provider_id,c.explanation,c.matched_preferences,c.caveat,c.submitted_by::text,c.is_shortlisted,
        (SELECT f.feedback FROM exchange_candidate_feedback f
         WHERE f.guild_id=c.guild_id AND f.request_id=c.request_id AND f.candidate_id=c.id AND f.owner_id=$3 LIMIT 1) AS owner_feedback
       FROM exchange_candidates c WHERE c.request_id=$1 AND c.guild_id=$2 AND c.status='active'
       ORDER BY c.is_shortlisted DESC,
         CASE WHEN (SELECT f.feedback FROM exchange_candidate_feedback f
                    WHERE f.guild_id=c.guild_id AND f.request_id=c.request_id
                      AND f.candidate_id=c.id AND f.owner_id=$3 LIMIT 1)='good_match' THEN 0
              WHEN (SELECT f.feedback FROM exchange_candidate_feedback f
                    WHERE f.guild_id=c.guild_id AND f.request_id=c.request_id
                      AND f.candidate_id=c.id AND f.owner_id=$3 LIMIT 1)='not_match' THEN 2
              ELSE 1 END,
         c.created_at ASC,c.id ASC LIMIT 25`,
      [requestId,guildId,request.owner_id],
    ),
    query<ExchangeClarification>(
      `SELECT id::text,candidate_id::text,author_id::text,message,created_at
       FROM exchange_clarifications WHERE request_id=$1 AND guild_id=$2
       ORDER BY created_at ASC,id ASC LIMIT 25`,
      [requestId,guildId],
    ),
    request.owner_id === viewerId
      ? query<{ role_id: string }>(
        "SELECT role_id::text AS role_id FROM exchange_request_audience_roles WHERE request_id=$1 AND guild_id=$2 ORDER BY role_id LIMIT 20",
        [requestId,guildId],
      )
      : Promise.resolve([]),
  ]);
  return { request, candidates, clarifications, audienceRoleIds: audienceRows.map(row => row.role_id) };
}

export async function addExchangeCandidate(input: {
  guildId: string; requestId: string; submittedBy: string; title: string;
  sourceUrl?: string; provider?: string; providerId?: string; explanation: string;
  matchedPreferences?: string; caveat?: string; viewerRoleIds?: string[];
}): Promise<string> {
  const title = cleanText(input.title,200);
  const explanation = cleanText(input.explanation,500);
  if (!title || !explanation) throw new Error("A recommendation needs a title and an explanation.");
  const url = isValidHttpsUrl(input.sourceUrl);
  const provider = cleanText(input.provider,80)||null;
  const providerId = cleanText(input.providerId,160)||null;
  if (!url && !(provider && providerId)) throw new Error("Add an HTTPS source link, or provide both a provider and provider ID.");
  if (Boolean(provider)!==Boolean(providerId)) throw new Error("Provider and provider ID must be supplied together.");
  const roleIds = input.viewerRoleIds ?? [];
  const rolePlaceholders = roleIds.map((_, index) => "$" + (4 + index)).join(",");
  const roleAudience = rolePlaceholders
    ? `OR EXISTS (SELECT 1 FROM exchange_request_audience_roles a
                 WHERE a.guild_id=r.guild_id AND a.request_id=r.id AND a.role_id IN (${rolePlaceholders}))`
    : "";
  return transaction(async database => {
    const selected = await database.query<{ id: string }>(
      `SELECT r.id::text AS id FROM exchange_requests r
       WHERE r.id=$1 AND r.guild_id=$2 AND r.status='open'
         AND (r.closes_at IS NULL OR datetime(r.closes_at)>datetime('now'))
         AND (r.visibility='guild' OR r.owner_id=$3 ${roleAudience})
       FOR UPDATE`,
      [input.requestId,input.guildId,input.submittedBy,...roleIds],
    );
    if (!selected.rows[0]) throw new Error("That open request is not available.");
    const count = await database.query<{ count: number }>(
      "SELECT COUNT(*) AS count FROM exchange_candidates WHERE request_id=$1 AND guild_id=$2 AND status='active'",
      [input.requestId,input.guildId],
    );
    if (Number(count.rows[0]?.count ?? 0) >= 50) throw new Error("That request has reached its recommendation limit.");
    const row = await database.query<{ id: string }>(
      `INSERT INTO exchange_candidates
        (request_id,guild_id,title,source_url,provider,provider_id,explanation,matched_preferences,caveat,submitted_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id::text AS id`,
      [input.requestId,input.guildId,title,url,provider,providerId,explanation,
        cleanText(input.matchedPreferences,300)||null,cleanText(input.caveat,300)||null,input.submittedBy],
    );
    if (!row.rows[0]) throw new Error("The recommendation could not be saved.");
    return row.rows[0].id;
  });
}

export async function setExchangeCandidateShortlist(input: {
  guildId: string; requestId: string; candidateId: string; ownerId: string; shortlisted: boolean;
}): Promise<void> {
  const owner = await queryOne<{ owner_id: string }>(
    "SELECT owner_id::text FROM exchange_requests WHERE id=$1 AND guild_id=$2 AND status='open' AND (closes_at IS NULL OR datetime(closes_at)>datetime('now'))",
    [input.requestId,input.guildId],
  );
  if (!owner || owner.owner_id!==input.ownerId) throw new Error("Only the request owner can manage its shortlist.");
  const result = await queryOne<{ id: string }>(
    `UPDATE exchange_candidates SET is_shortlisted=$1
     WHERE id=$2 AND request_id=$3 AND guild_id=$4 AND status='active' RETURNING id::text AS id`,
    [input.shortlisted?1:0,input.candidateId,input.requestId,input.guildId],
  );
  if (!result) throw new Error("That recommendation does not belong to this request.");
}

export async function findSimilarExchangeRequests(input: {
  guildId: string; title: string; viewerId: string; excludeRequestId?: string; limit?: number; viewerRoleIds?: string[];
}): Promise<Array<{ id: string; title: string; description: string; candidate_count: number }>> {
  const title = cleanText(input.title,180);
  if (!title || title.length < 3) return [];
  const pattern = "%" + title.toLocaleLowerCase("en-US").replace(/[%_]/g,"") + "%";
  const roleIds = input.viewerRoleIds ?? [];
  const rolePlaceholders = roleIds.map((_, index) => "$" + (6 + index)).join(",");
  const roleAudience = rolePlaceholders
    ? `OR EXISTS (SELECT 1 FROM exchange_request_audience_roles a
                 WHERE a.guild_id=r.guild_id AND a.request_id=r.id AND a.role_id IN (${rolePlaceholders}))`
    : "";
  return query(
    `SELECT r.id::text,r.title,r.description,
       (SELECT COUNT(*) FROM exchange_candidates c WHERE c.request_id=r.id AND c.guild_id=r.guild_id AND c.status='active')::INT AS candidate_count
     FROM exchange_requests r
     WHERE r.guild_id=$1 AND r.status='open' AND (r.closes_at IS NULL OR datetime(r.closes_at)>datetime('now'))
       AND (r.visibility='guild' OR r.owner_id=$2 ${roleAudience})
       AND ($4 IS NULL OR r.id<>$4) AND lower(r.title) LIKE $3
     ORDER BY r.created_at DESC LIMIT $5`,
    [input.guildId,input.viewerId,pattern,input.excludeRequestId ?? null,
      Math.max(1,Math.min(5,Math.floor(input.limit ?? 3))),...roleIds],
  );
}

export async function setExchangeRequestVisibility(input: {
  guildId: string; requestId: string; ownerId: string; visibility: "guild" | "restricted";
}): Promise<void> {
  await transaction(async database => {
    const selected = await database.query<{ share_externally: number }>(
      "SELECT share_externally FROM exchange_requests WHERE id=$1 AND guild_id=$2 AND owner_id=$3 AND status='open' AND (closes_at IS NULL OR datetime(closes_at)>datetime('now')) FOR UPDATE",
      [input.requestId,input.guildId,input.ownerId],
    );
    const row = selected.rows[0];
    if (!row) throw new Error("Only the owner can change visibility on an open request.");
    if (input.visibility === "restricted" && row.share_externally) {
      await database.query(
        "INSERT INTO exchange_share_audit_events (guild_id,request_id,actor_id,action,note) VALUES ($1,$2,$3,'request_share_withdrawn','Request changed to owner-only visibility.')",
        [input.guildId,input.requestId,input.ownerId],
      );
    }
    await database.query(
      "UPDATE exchange_requests SET visibility=$1,share_externally=CASE WHEN $1='restricted' THEN 0 ELSE share_externally END,shared_at=CASE WHEN $1='restricted' THEN NULL ELSE shared_at END,shared_by=CASE WHEN $1='restricted' THEN NULL ELSE shared_by END,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND guild_id=$3 AND owner_id=$4",
      [input.visibility,input.requestId,input.guildId,input.ownerId],
    );
  });
}

export async function rateExchangeCandidate(input: {
  guildId: string; requestId: string; candidateId: string; ownerId: string;
  feedback: "good_match" | "not_match";
}): Promise<void> {
  const owner = await queryOne<{ id: string }>(
    "SELECT id::text FROM exchange_requests WHERE id=$1 AND guild_id=$2 AND owner_id=$3 AND status='open' AND (closes_at IS NULL OR datetime(closes_at)>datetime('now'))",
    [input.requestId,input.guildId,input.ownerId],
  );
  if (!owner) throw new Error("Only the request owner can rate recommendations.");
  const updated = await queryOne<{ id: string }>(
    `INSERT INTO exchange_candidate_feedback (guild_id,request_id,candidate_id,owner_id,feedback)
     SELECT c.guild_id,c.request_id,c.id,$4,$5 FROM exchange_candidates c
     WHERE c.id=$1 AND c.request_id=$2 AND c.guild_id=$3 AND c.status='active'
     ON CONFLICT (guild_id,request_id,candidate_id,owner_id)
     DO UPDATE SET feedback=excluded.feedback,updated_at=CURRENT_TIMESTAMP
     RETURNING candidate_id::text AS id`,
    [input.candidateId,input.requestId,input.guildId,input.ownerId,input.feedback],
  );
  if (!updated) throw new Error("That recommendation does not belong to this request.");
}

export async function addExchangeClarification(input: {
  guildId: string; requestId: string; authorId: string; message: string; candidateId?: string; viewerRoleIds?: string[];
}): Promise<string> {
  const message = cleanText(input.message,800);
  if (!message) throw new Error("Write a clarification message.");
  const roleIds = input.viewerRoleIds ?? [];
  const rolePlaceholders = roleIds.map((_, index) => "$" + (4 + index)).join(",");
  const roleAudience = rolePlaceholders
    ? `OR EXISTS (SELECT 1 FROM exchange_request_audience_roles a
                 WHERE a.guild_id=r.guild_id AND a.request_id=r.id AND a.role_id IN (${rolePlaceholders}))`
    : "";
  return transaction(async database => {
    const selected = await database.query<{ id: string }>(
      `SELECT r.id::text AS id FROM exchange_requests r
       WHERE r.id=$1 AND r.guild_id=$2 AND (r.visibility='guild' OR r.owner_id=$3 ${roleAudience})
         AND r.status='open' AND (r.closes_at IS NULL OR datetime(r.closes_at)>datetime('now'))
       FOR UPDATE`,
      [input.requestId,input.guildId,input.authorId,...roleIds],
    );
    if (!selected.rows[0]) throw new Error("That request is not available to you.");
    if (input.candidateId) {
      const candidate = await database.query<{ id: string }>(
        "SELECT id::text AS id FROM exchange_candidates WHERE id=$1 AND request_id=$2 AND guild_id=$3 AND status='active'",
        [input.candidateId,input.requestId,input.guildId],
      );
      if (!candidate.rows[0]) throw new Error("That recommendation is no longer available.");
    }
    const count = await database.query<{ count: number }>(
      "SELECT COUNT(*) AS count FROM exchange_clarifications WHERE request_id=$1 AND guild_id=$2 AND author_id=$3",
      [input.requestId,input.guildId,input.authorId],
    );
    if (Number(count.rows[0]?.count ?? 0) >= 10) throw new Error("You have reached the clarification limit for this request.");
    const row = await database.query<{ id: string }>(
      `INSERT INTO exchange_clarifications (guild_id,request_id,candidate_id,author_id,message)
       VALUES ($1,$2,$3,$4,$5) RETURNING id::text AS id`,
      [input.guildId,input.requestId,input.candidateId ?? null,input.authorId,message],
    );
    if (!row.rows[0]) throw new Error("The clarification could not be saved.");
    return row.rows[0].id;
  });
}

export interface ExchangeCandidateReport {
  id: string; candidate_id: string; request_id: string; title: string;
  reported_by: string; reason: string; status: "pending" | "reviewed" | "dismissed";
  reviewed_by: string | null; reviewed_at: string | null; review_note: string | null;
}

export async function reportExchangeCandidate(input: {
  guildId: string; requestId: string; candidateId: string; reportedBy: string; reason: string; viewerRoleIds?: string[];
}): Promise<string> {
  const reason = cleanText(input.reason,500);
  if (!reason) throw new Error("Provide a reason for the report.");
  const roleIds = input.viewerRoleIds ?? [];
  const rolePlaceholders = roleIds.map((_, index) => "$" + (6 + index)).join(",");
  const roleAudience = rolePlaceholders
    ? `OR EXISTS (SELECT 1 FROM exchange_request_audience_roles a
                 WHERE a.guild_id=r.guild_id AND a.request_id=r.id AND a.role_id IN (${rolePlaceholders}))`
    : "";
  const row = await queryOne<{ id: string }>(
    `INSERT INTO exchange_candidate_reports (guild_id,request_id,candidate_id,reported_by,reason)
     SELECT c.guild_id,c.request_id,c.id,$4,$5
     FROM exchange_candidates c JOIN exchange_requests r ON r.id=c.request_id AND r.guild_id=c.guild_id
     WHERE c.id=$1 AND c.request_id=$2 AND c.guild_id=$3 AND c.status='active'
       AND r.status='open' AND (r.closes_at IS NULL OR datetime(r.closes_at)>datetime('now'))
       AND (r.visibility='guild' OR r.owner_id=$4 ${roleAudience})
     ON CONFLICT (guild_id,request_id,candidate_id,reported_by) DO NOTHING
     RETURNING id::text AS id`,
    [input.candidateId,input.requestId,input.guildId,input.reportedBy,reason,...roleIds],
  );
  if (!row) throw new Error("That recommendation is not available or has already been reported.");
  return row.id;
}

export async function listExchangeCandidateReports(guildId: string, limit=20): Promise<ExchangeCandidateReport[]> {
  return query(
    `SELECT r.id::text,c.id::text AS candidate_id,r.request_id::text,c.title,r.reported_by::text,r.reason,r.status,
       r.reviewed_by::text AS reviewed_by,r.reviewed_at,r.review_note
     FROM exchange_candidate_reports r JOIN exchange_candidates c
       ON c.id=r.candidate_id AND c.request_id=r.request_id AND c.guild_id=r.guild_id
     WHERE r.guild_id=$1 AND r.status='pending'
     ORDER BY r.created_at ASC,r.id ASC LIMIT $2`,
    [guildId,Math.max(1,Math.min(25,Math.floor(limit)))],
  );
}

export async function getExchangeCandidateReport(guildId: string, reportId: string): Promise<ExchangeCandidateReport | null> {
  return queryOne(
    `SELECT r.id::text,c.id::text AS candidate_id,r.request_id::text,c.title,r.reported_by::text,r.reason,r.status,
       r.reviewed_by::text AS reviewed_by,r.reviewed_at,r.review_note
     FROM exchange_candidate_reports r JOIN exchange_candidates c
       ON c.id=r.candidate_id AND c.request_id=r.request_id AND c.guild_id=r.guild_id
     WHERE r.guild_id=$1 AND r.id=$2`,
    [guildId,reportId],
  );
}

export async function reviewExchangeCandidateReport(input: {
  guildId: string; reportId: string; reviewerId: string; decision: "reviewed" | "dismissed";
  reviewNote?: string; removeCandidate?: boolean;
}): Promise<boolean> {
  const reviewNote = cleanText(input.reviewNote, 500) || null;
  return transaction(async database => {
    const selected = await database.query<{
      reported_by: string; status: string; candidate_id: string;
    }>(
      "SELECT reported_by::text,status,candidate_id::text FROM exchange_candidate_reports WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.reportId,input.guildId],
    );
    const report = selected.rows[0];
    if (!report || report.status !== "pending") return false;
    if (report.reported_by === input.reviewerId) {
      throw new Error("The reporter cannot review their own recommendation report.");
    }

    if (input.removeCandidate) {
      const removed = await database.query<{ id: string }>(
        `UPDATE exchange_candidates SET status='removed'
         WHERE id=$1 AND guild_id=$2 AND status='active'
         RETURNING id::text AS id`,
        [report.candidate_id,input.guildId],
      );
      if (!removed.rows[0]) throw new Error("That recommendation is already removed or no longer belongs to this server.");
    }

    const updated = await database.query<{ id: string }>(
      `UPDATE exchange_candidate_reports
       SET status=$1,reviewed_by=$2,reviewed_at=CURRENT_TIMESTAMP,review_note=$3
       WHERE id=$4 AND guild_id=$5 AND status='pending' AND reported_by<>$2
       RETURNING id::text AS id`,
      [input.decision,input.reviewerId,reviewNote,input.reportId,input.guildId],
    );
    return Boolean(updated.rows[0]);
  });
}

export async function removeExchangeCandidate(input: {
  guildId: string; requestId: string; candidateId: string; actorId: string; canModerate: boolean;
}): Promise<void> {
  if (!input.canModerate) throw new Error("A moderator permission is required to remove a recommendation.");
  const updated = await queryOne<{ id: string }>(
    `UPDATE exchange_candidates SET status='removed'
     WHERE id=$1 AND request_id=$2 AND guild_id=$3 AND status='active'
     RETURNING id::text AS id`,
    [input.candidateId,input.requestId,input.guildId],
  );
  if (!updated) throw new Error("That recommendation is already removed or belongs to another request.");
}

export async function setExchangeRequestClosingDate(input: {
  guildId: string; requestId: string; ownerId: string; closesAt: string | null;
}): Promise<void> {
  const closesAt = parseExchangeClosingDate(input.closesAt);
  const updated = await queryOne<{ id: string }>(
    `UPDATE exchange_requests SET closes_at=$1,updated_at=CURRENT_TIMESTAMP
     WHERE id=$2 AND guild_id=$3 AND owner_id=$4 AND status='open'
     RETURNING id::text AS id`,
    [closesAt,input.requestId,input.guildId,input.ownerId],
  );
  if (!updated) throw new Error("Only the owner can change a deadline on an active request.");
}

export async function deleteExchangeRequest(input: {
  guildId: string; requestId: string; ownerId: string;
}): Promise<void> {
  const deleted = await queryOne<{ id: string }>(
    `DELETE FROM exchange_requests WHERE id=$1 AND guild_id=$2 AND owner_id=$3
     RETURNING id::text AS id`,
    [input.requestId,input.guildId,input.ownerId],
  );
  if (!deleted) throw new Error("Only the request owner can delete that request in this server.");
}

export async function closeExchangeRequest(input: {
  guildId: string; requestId: string; actorId: string; canModerate?: boolean; solved?: boolean;
}): Promise<void> {
  const row = await queryOne<{ owner_id: string }>(
    "SELECT owner_id::text FROM exchange_requests WHERE id=$1 AND guild_id=$2 AND status='open'",
    [input.requestId,input.guildId],
  );
  if (!row) throw new Error("That open request was not found.");
  if (row.owner_id!==input.actorId && !input.canModerate) throw new Error("Only the request owner or a moderator can close it.");
  await query(
    "UPDATE exchange_requests SET status=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND guild_id=$3 AND status='open'",
    [input.solved?"solved":"closed",input.requestId,input.guildId],
  );
}
export async function setExchangeRequestAudienceRoles(input: {
  guildId: string; requestId: string; ownerId: string; roleIds: string[];
}): Promise<void> {
  const roleIds = [...new Set(input.roleIds)];
  if (roleIds.length > 20 || roleIds.some(roleId => !/^\d{17,20}$/.test(roleId))) {
    throw new Error("Choose no more than 20 valid server roles.");
  }
  await transaction(async database => {
    const selected = await database.query<{ id: string; visibility: string }>(
      "SELECT id::text AS id,visibility FROM exchange_requests WHERE id=$1 AND guild_id=$2 AND owner_id=$3 FOR UPDATE",
      [input.requestId,input.guildId,input.ownerId],
    );
    if (!selected.rows[0]) throw new Error("Only the request owner can manage its audience.");
    if (selected.rows[0].visibility !== "restricted") {
      throw new Error("Change the request to restricted visibility before assigning an audience.");
    }
    await database.query(
      "DELETE FROM exchange_request_audience_roles WHERE guild_id=$1 AND request_id=$2",
      [input.guildId,input.requestId],
    );
    for (const roleId of roleIds) {
      await database.query(
        "INSERT INTO exchange_request_audience_roles (guild_id,request_id,role_id) VALUES ($1,$2,$3)",
        [input.guildId,input.requestId,roleId],
      );
    }
  });
}

export async function reopenExchangeRequest(input: {
  guildId: string; requestId: string; ownerId: string;
}): Promise<void> {
  const updated = await queryOne<{ id: string }>(
    `UPDATE exchange_requests SET status='open',
       closes_at=CASE WHEN closes_at IS NOT NULL AND datetime(closes_at)<=datetime('now') THEN NULL ELSE closes_at END,
       updated_at=CURRENT_TIMESTAMP
     WHERE id=$1 AND guild_id=$2 AND owner_id=$3 AND status IN ('solved','closed')
     RETURNING id::text AS id`,
    [input.requestId,input.guildId,input.ownerId],
  );
  if (!updated) throw new Error("Only the owner can reopen a solved or closed request.");
}

export interface ExchangeExternalRequest {
  id: string;
  title: string;
  description: string;
  media_category: string | null;
  preferences: string | null;
  exclusions: string | null;
  closes_at: string | null;
  created_at: string;
}

export async function isExchangeExternalDiscoveryEnabled(guildId: string): Promise<boolean> {
  const row = await queryOne<{ external_discovery_enabled: number }>(
    "SELECT external_discovery_enabled FROM exchange_guild_settings WHERE guild_id=$1",
    [guildId],
  );
  return Boolean(row?.external_discovery_enabled);
}

export async function setExchangeGuildExternalDiscovery(input: {
  guildId: string; actorId: string; enabled: boolean; canManageGuild: boolean;
}): Promise<void> {
  if (!input.canManageGuild) throw new Error("Manage Server permission is required to change cross-server Exchange discovery.");
  await transaction(async database => {
    await database.query(
      `INSERT INTO exchange_guild_settings (guild_id,external_discovery_enabled,updated_by)
       VALUES ($1,$2,$3)
       ON CONFLICT (guild_id) DO UPDATE SET
         external_discovery_enabled=excluded.external_discovery_enabled,
         updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`,
      [input.guildId,input.enabled ? 1 : 0,input.actorId],
    );
    if (!input.enabled) {
      await database.query(
        `INSERT INTO exchange_share_audit_events (guild_id,request_id,actor_id,action,note)
         SELECT guild_id,id,$2,'request_share_withdrawn','Origin guild disabled cross-server discovery.'
         FROM exchange_requests WHERE guild_id=$1 AND share_externally=1`,
        [input.guildId,input.actorId],
      );
      await database.query(
        "UPDATE exchange_requests SET share_externally=0,shared_at=NULL,shared_by=NULL,updated_at=CURRENT_TIMESTAMP WHERE guild_id=$1 AND share_externally=1",
        [input.guildId],
      );
    }
    await database.query(
      "INSERT INTO exchange_share_audit_events (guild_id,actor_id,action,note) VALUES ($1,$2,$3,$4)",
      [input.guildId,input.actorId,input.enabled ? "guild_external_discovery_enabled" : "guild_external_discovery_disabled",
        input.enabled ? "Manage Server enabled cross-server Exchange discovery." : "Manage Server disabled cross-server Exchange discovery."],
    );
  });
}

export async function setExchangeRequestExternalSharing(input: {
  guildId: string; requestId: string; ownerId: string; enabled: boolean;
}): Promise<void> {
  await transaction(async database => {
    const selected = await database.query<{
      owner_id: string; visibility: string; status: string; closes_at: string | null; share_externally: number;
    }>(
      "SELECT owner_id::text,visibility,status,closes_at,share_externally FROM exchange_requests WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.requestId,input.guildId],
    );
    const request = selected.rows[0];
    if (!request || request.owner_id !== input.ownerId) throw new Error("Only the request owner can change external sharing.");
    if (input.enabled) {
      if (request.visibility !== "guild" || request.status !== "open"
        || (request.closes_at && Date.parse(request.closes_at) <= Date.now())) {
        throw new Error("Only an open, guild-visible request can be shared externally.");
      }
      const setting = await database.query<{ enabled: number }>(
        "SELECT external_discovery_enabled AS enabled FROM exchange_guild_settings WHERE guild_id=$1",
        [input.guildId],
      );
      if (!setting.rows[0]?.enabled) {
        throw new Error("This server must enable cross-server Exchange discovery first.");
      }
    }
    if (Boolean(request.share_externally) === input.enabled) return;
    await database.query(
      "UPDATE exchange_requests SET share_externally=$1,shared_at=$2,shared_by=$3,updated_at=CURRENT_TIMESTAMP WHERE id=$4 AND guild_id=$5 AND owner_id=$6",
      [input.enabled ? 1 : 0,input.enabled ? new Date().toISOString() : null,input.enabled ? input.ownerId : null,input.requestId,input.guildId,input.ownerId],
    );
    await database.query(
      "INSERT INTO exchange_share_audit_events (guild_id,request_id,actor_id,action,note) VALUES ($1,$2,$3,$4,$5)",
      [input.guildId,input.requestId,input.ownerId,
        input.enabled ? "request_shared_externally" : "request_share_withdrawn",
        input.enabled ? "Request owner explicitly shared the request with participating servers." : "Request owner withdrew cross-server sharing."],
    );
  });
}

export async function listExternalExchangeRequests(
  destinationGuildId: string, limit = 15, category?: string,
): Promise<ExchangeExternalRequest[]> {
  const selectedCategory = category && category !== "all" ? normalizeExchangeCategories(category) : null;
  return query(
    `SELECT r.id::text AS id,r.title,r.description,r.media_category,r.preferences,r.exclusions,r.closes_at,r.created_at
     FROM exchange_requests r
     JOIN exchange_guild_settings source ON source.guild_id=r.guild_id AND source.external_discovery_enabled=1
     WHERE r.guild_id<>$1 AND r.share_externally=1 AND r.visibility='guild' AND r.status='open'
       AND (r.closes_at IS NULL OR datetime(r.closes_at)>datetime('now'))
       AND EXISTS (SELECT 1 FROM exchange_guild_settings destination
                   WHERE destination.guild_id=$1 AND destination.external_discovery_enabled=1)
       AND NOT EXISTS (SELECT 1 FROM exchange_external_request_hides h
                       WHERE h.destination_guild_id=$1 AND h.request_id=r.id)
       AND ($3 IS NULL OR instr(',' || lower(COALESCE(r.media_category,'')) || ',', ',' || lower($3) || ',')>0)
     ORDER BY r.created_at DESC,r.id DESC LIMIT $2`,
    [destinationGuildId,Math.max(1,Math.min(25,Math.floor(limit))),selectedCategory],
  );
}

export async function getExternalExchangeRequest(
  destinationGuildId: string, requestId: string,
): Promise<ExchangeExternalRequest | null> {
  return queryOne(
    `SELECT r.id::text AS id,r.title,r.description,r.media_category,r.preferences,r.exclusions,r.closes_at,r.created_at
     FROM exchange_requests r
     JOIN exchange_guild_settings source ON source.guild_id=r.guild_id AND source.external_discovery_enabled=1
     JOIN exchange_guild_settings destination ON destination.guild_id=$1 AND destination.external_discovery_enabled=1
     WHERE r.id=$2 AND r.guild_id<>$1 AND r.share_externally=1 AND r.visibility='guild' AND r.status='open'
       AND (r.closes_at IS NULL OR datetime(r.closes_at)>datetime('now'))
       AND NOT EXISTS (SELECT 1 FROM exchange_external_request_hides h
                       WHERE h.destination_guild_id=$1 AND h.request_id=r.id)`,
    [destinationGuildId,requestId],
  );
}

export interface ExchangeExternalRequestReport {
  id: string;
  request_id: string;
  title: string;
  reported_by: string;
  reason: string;
  status: "pending" | "dismissed" | "hidden";
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
}

export async function reportExternalExchangeRequest(input: {
  destinationGuildId: string; requestId: string; reportedBy: string; reason: string;
}): Promise<string> {
  const reason = cleanText(input.reason,500);
  if (!reason) throw new Error("Provide a reason for the report.");
  const row = await queryOne<{ id: string }>(
    `INSERT INTO exchange_external_request_reports (destination_guild_id,request_id,reported_by,reason)
     SELECT $1,r.id,$3,$4 FROM exchange_requests r
     JOIN exchange_guild_settings source ON source.guild_id=r.guild_id AND source.external_discovery_enabled=1
     JOIN exchange_guild_settings destination ON destination.guild_id=$1 AND destination.external_discovery_enabled=1
     WHERE r.id=$2 AND r.guild_id<>$1 AND r.share_externally=1 AND r.visibility='guild' AND r.status='open'
       AND (r.closes_at IS NULL OR datetime(r.closes_at)>datetime('now'))
       AND NOT EXISTS (SELECT 1 FROM exchange_external_request_hides h
                       WHERE h.destination_guild_id=$1 AND h.request_id=r.id)
     ON CONFLICT (destination_guild_id,request_id,reported_by) DO NOTHING
     RETURNING id::text AS id`,
    [input.destinationGuildId,input.requestId,input.reportedBy,reason],
  );
  if (!row) throw new Error("That external request is no longer available or has already been reported.");
  return row.id;
}

export async function listExternalExchangeRequestReports(guildId: string, limit=20): Promise<ExchangeExternalRequestReport[]> {
  return query(
    `SELECT report.id::text,report.request_id::text,request.title,report.reported_by::text,report.reason,report.status,
       report.reviewed_by::text,report.reviewed_at,report.review_note
     FROM exchange_external_request_reports report
     JOIN exchange_requests request ON request.id=report.request_id
     WHERE report.destination_guild_id=$1 AND report.status='pending'
     ORDER BY report.created_at ASC,report.id ASC LIMIT $2`,
    [guildId,Math.max(1,Math.min(25,Math.floor(limit)))],
  );
}

export async function getExternalExchangeRequestReport(
  guildId: string, reportId: string,
): Promise<ExchangeExternalRequestReport | null> {
  return queryOne(
    `SELECT report.id::text,report.request_id::text,request.title,report.reported_by::text,report.reason,report.status,
       report.reviewed_by::text,report.reviewed_at,report.review_note
     FROM exchange_external_request_reports report
     JOIN exchange_requests request ON request.id=report.request_id
     WHERE report.destination_guild_id=$1 AND report.id=$2`,
    [guildId,reportId],
  );
}

export async function reviewExternalExchangeRequestReport(input: {
  guildId: string; reportId: string; reviewerId: string; decision: "hide" | "dismiss";
  reviewNote?: string; canModerate: boolean;
}): Promise<boolean> {
  if (!input.canModerate) throw new Error("Manage Messages permission is required to review external Exchange reports.");
  const reviewNote = cleanText(input.reviewNote,500) || null;
  return transaction(async database => {
    const selected = await database.query<{
      request_id: string; reported_by: string; status: string; origin_guild_id: string;
    }>(
      `SELECT report.request_id::text,report.reported_by::text,report.status,request.guild_id::text AS origin_guild_id
       FROM exchange_external_request_reports report
       JOIN exchange_requests request ON request.id=report.request_id
       WHERE report.id=$1 AND report.destination_guild_id=$2 FOR UPDATE`,
      [input.reportId,input.guildId],
    );
    const report = selected.rows[0];
    if (!report || report.status !== "pending") return false;
    if (report.reported_by === input.reviewerId) throw new Error("The reporter cannot review their own external request report.");
    if (input.decision === "hide") {
      await database.query(
        `INSERT INTO exchange_external_request_hides (destination_guild_id,request_id,hidden_by,reason)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (destination_guild_id,request_id) DO UPDATE SET hidden_by=excluded.hidden_by,reason=excluded.reason,created_at=CURRENT_TIMESTAMP`,
        [input.guildId,report.request_id,input.reviewerId,reviewNote ?? "Hidden by a destination guild moderator."],
      );
    }
    const updated = await database.query<{ id: string }>(
      `UPDATE exchange_external_request_reports
       SET status=$1,reviewed_by=$2,reviewed_at=CURRENT_TIMESTAMP,review_note=$3
       WHERE id=$4 AND destination_guild_id=$5 AND status='pending' AND reported_by<>$2
       RETURNING id::text AS id`,
      [input.decision === "hide" ? "hidden" : "dismissed",input.reviewerId,reviewNote,input.reportId,input.guildId],
    );
    if (!updated.rows[0]) return false;
    await database.query(
      "INSERT INTO exchange_share_audit_events (guild_id,request_id,related_guild_id,actor_id,action,note) VALUES ($1,$2,$3,$4,$5,$6)",
      [input.guildId,report.request_id,report.origin_guild_id,input.reviewerId,
        input.decision === "hide" ? "external_request_hidden_locally" : "external_request_report_dismissed",reviewNote],
    );
    return true;
  });
}

