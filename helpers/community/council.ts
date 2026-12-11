import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { query, queryOne, transaction, type DatabaseConnection } from "../../src/utility/database/libsql/database.js";
import { logger } from "../runtime/logger.js";
import { cleanText } from "../security/security.js";

export type CouncilStatus = "review" | "deliberation" | "frozen" | "voting" | "passed" | "failed" | "cancelled";
export type CouncilVotingMethod = "single" | "multiple" | "ranked";
export interface CouncilBallot { option_key: string; option_label: string; position: number; }
export interface CouncilTallyEntry { option_key: string; option_label: string; votes: number; }
export interface CouncilTallyRound {
  round: number;
  active_votes: number;
  exhausted_votes: number;
  counts: CouncilTallyEntry[];
  eliminated_option_key: string | null;
  winner_option_key: string | null;
  tied_option_keys: string[];
}
export interface CouncilAmendment {
  id: string;
  author_id: string;
  amendment: string;
  status: "pending" | "accepted" | "rejected";
  review_note: string | null;
}
export interface CouncilProposal {
  id: string;
  guild_id: string;
  owner_id: string;
  title: string;
  description: string;
  status: CouncilStatus;
  voting_method: CouncilVotingMethod;
  quorum: number;
  max_choices: number;
  starts_at: string | null;
  ends_at: string | null;
  created_at: string;
  vote_count: number;
  eligible_role_id: string | null;
  secret_ballot: number;
  discussion_channel_id: string | null;
  discussion_thread_id: string | null;
  announcement_channel_id: string | null;
  announcement_message_id: string | null;
}
export interface CouncilEvidence { id: string; added_by: string; source_url: string; created_at: string; }
export interface CouncilDiscussionPost { id: string; author_id: string; message: string; created_at: string; }
export interface CouncilAuditEvent {
  id: string;
  actor_id: string;
  action: string;
  reason: string;
  previous_status: string | null;
  next_status: string | null;
  metadata: string | Record<string, unknown>;
  created_at: string;
}
export interface CouncilMerge {
  id: string;
  merged_by: string;
  merged_text: string;
  merge_reason: string;
  amendment_ids: string[];
  created_at: string;
}
export interface CouncilGuildSettings {
  guild_id: string;
  proposer_role_id: string | null;
  deliberator_role_id: string | null;
  amender_role_id: string | null;
  voter_role_id: string | null;
  updated_by: string | null;
  updated_at: string | null;
}
export interface CouncilDetail {
  proposal: CouncilProposal;
  ballots: CouncilBallot[];
  amendments: CouncilAmendment[];
  evidence: CouncilEvidence[];
  discussion: CouncilDiscussionPost[];
  audit: CouncilAuditEvent[];
  merges: CouncilMerge[];
  tally: CouncilTallyEntry[];
  rounds: CouncilTallyRound[];
}

let councilWorkerRunning = false;
let councilWorkerTimer: ReturnType<typeof setInterval> | undefined;
let councilWorkerPromise: Promise<void> | undefined;

function calculateRankedCouncilTally(
  options: readonly CouncilBallot[],
  votes: readonly { ballot_value: string }[],
): { tally: CouncilTallyEntry[]; rounds: CouncilTallyRound[]; winnerOptionKey: string | null } {
  const rankings = votes.map(({ ballot_value }) => {
    try {
      const parsed: unknown = JSON.parse(ballot_value);
      return Array.isArray(parsed)
        ? parsed.filter((value): value is string => typeof value === "string")
        : [];
    } catch {
      return [];
    }
  });
  const remaining = new Set(options.map(option => option.option_key));
  const rounds: CouncilTallyRound[] = [];
  let winnerOptionKey: string | null = null;

  while (remaining.size > 0) {
    const counts = new Map([...remaining].map(key => [key, 0]));
    let activeVotes = 0;
    for (const ranking of rankings) {
      const preferred = ranking.find(key => remaining.has(key));
      if (!preferred) continue;
      counts.set(preferred, (counts.get(preferred) ?? 0) + 1);
      activeVotes += 1;
    }

    const countRows = options.filter(option => remaining.has(option.option_key)).map(option => ({
      option_key: option.option_key,
      option_label: option.option_label,
      votes: counts.get(option.option_key) ?? 0,
    }));
    const round: CouncilTallyRound = {
      round: rounds.length + 1,
      active_votes: activeVotes,
      exhausted_votes: votes.length - activeVotes,
      counts: countRows,
      eliminated_option_key: null,
      winner_option_key: null,
      tied_option_keys: [],
    };

    if (activeVotes === 0) {
      rounds.push(round);
      break;
    }

    const highest = Math.max(...countRows.map(option => option.votes));
    const leaders = countRows.filter(option => option.votes === highest);
    if (leaders.length === 1 && highest * 2 > activeVotes) {
      winnerOptionKey = leaders[0]!.option_key;
      round.winner_option_key = winnerOptionKey;
      rounds.push(round);
      break;
    }

    const lowestVotes = Math.min(...countRows.map(option => option.votes));
    const lowest = countRows.filter(option => option.votes === lowestVotes);
    if (lowest.length !== 1) {
      round.tied_option_keys = lowest.map(option => option.option_key);
      rounds.push(round);
      break;
    }

    round.eliminated_option_key = lowest[0]!.option_key;
    rounds.push(round);
    remaining.delete(lowest[0]!.option_key);
  }

  const finalRound = rounds[rounds.length - 1];
  const finalCounts = new Map(finalRound?.counts.map(option => [option.option_key, option.votes]) ?? []);
  return {
    tally: options.map(option => ({
      option_key: option.option_key,
      option_label: option.option_label,
      votes: finalCounts.get(option.option_key) ?? 0,
    })),
    rounds,
    winnerOptionKey,
  };
}

function required(value: string, maximum: number, label: string): string {
  const clean = cleanText(value, maximum);
  if (!clean) throw new Error(label + " is required.");
  return clean;
}

function parseOptions(value: readonly string[]): Array<{ key: string; label: string }> {
  const unique = new Map<string,string>();
  for (const raw of value) {
    const label = cleanText(raw, 80);
    if (!label) continue;
    const key = createHash("sha256").update(label.toLocaleLowerCase("en-US")).digest("hex").slice(0,12);
    unique.set(key,label);
  }
  const options = [...unique].map(([key,label])=>({key,label}));
  if (options.length < 2 || options.length > 10) throw new Error("A proposal needs between 2 and 10 distinct ballot options.");
  return options;
}

function councilEncryptionKey(): Buffer {
  const secret = process.env.COUNCIL_BALLOT_ENCRYPTION_KEY?.trim();
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("Secret ballots are disabled until COUNCIL_BALLOT_ENCRYPTION_KEY is configured with at least 32 bytes.");
  }
  return createHash("sha256").update(secret, "utf8").digest();
}

function encryptCouncilBallot(value: string, guildId: string, proposalId: string): {
  encrypted_value: string; nonce: string; auth_tag: string;
} {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", councilEncryptionKey(), nonce);
  cipher.setAAD(Buffer.from(guildId + ":" + proposalId, "utf8"));
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return {
    encrypted_value: encrypted.toString("base64"),
    nonce: nonce.toString("base64"),
    auth_tag: cipher.getAuthTag().toString("base64"),
  };
}

function decryptCouncilBallot(
  row: { encrypted_value: string; nonce: string; auth_tag: string },
  guildId: string,
  proposalId: string,
): string {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    councilEncryptionKey(),
    Buffer.from(row.nonce, "base64"),
  );
  decipher.setAAD(Buffer.from(guildId + ":" + proposalId, "utf8"));
  decipher.setAuthTag(Buffer.from(row.auth_tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(row.encrypted_value, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

function validateRoleId(roleId: string | null): void {
  if (roleId !== null && !/^\d{17,20}$/.test(roleId)) {
    throw new Error("Provide a valid server role ID.");
  }
}

function requireConfiguredRole(roleId: string | null, memberRoleIds: readonly string[] | undefined, message: string): void {
  if (roleId && !memberRoleIds?.includes(roleId)) throw new Error(message);
}

function parseEvidenceLinks(values: readonly string[] = []): string[] {
  if (values.length > 5) throw new Error("A proposal can include up to five evidence links.");
  const unique = new Set<string>();
  for (const raw of values) {
    const value = raw.trim();
    if (!value) continue;
    if (value.length > 500) throw new Error("Evidence links must be 500 characters or fewer.");
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error("Evidence links must be complete HTTPS URLs.");
    }
    if (url.protocol !== "https:" || url.username || url.password) {
      throw new Error("Evidence links must use HTTPS and cannot contain embedded credentials.");
    }
    unique.add(url.toString());
  }
  return [...unique];
}

async function auditCouncilAction(
  client: DatabaseConnection,
  input: {
    guildId: string;
    proposalId: string;
    actorId: string;
    action: string;
    reason?: string;
    previousStatus?: string | null;
    nextStatus?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO council_audit_events
      (proposal_id,guild_id,actor_id,action,reason,previous_status,next_status,metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      input.proposalId,
      input.guildId,
      input.actorId,
      input.action,
      input.reason ?? "",
      input.previousStatus ?? null,
      input.nextStatus ?? null,
      JSON.stringify(input.metadata ?? {}),
    ],
  );
}

export async function getCouncilGuildSettings(guildId: string): Promise<CouncilGuildSettings> {
  const row = await queryOne<CouncilGuildSettings>(
    `SELECT guild_id::text,proposer_role_id::text,deliberator_role_id::text,
       amender_role_id::text,voter_role_id::text,updated_by::text,updated_at
     FROM council_guild_settings WHERE guild_id=$1`,
    [guildId],
  );
  return row ?? {
    guild_id: guildId,
    proposer_role_id: null,
    deliberator_role_id: null,
    amender_role_id: null,
    voter_role_id: null,
    updated_by: null,
    updated_at: null,
  };
}

export async function setCouncilGuildSettings(input: {
  guildId: string;
  actorId: string;
  canModerate: boolean;
  proposerRoleId: string | null;
  deliberatorRoleId: string | null;
  amenderRoleId: string | null;
  voterRoleId: string | null;
}): Promise<void> {
  if (!input.canModerate) throw new Error("Only a server manager can configure Council role gates.");
  for (const roleId of [input.proposerRoleId, input.deliberatorRoleId, input.amenderRoleId, input.voterRoleId]) {
    validateRoleId(roleId);
  }
  await query(
    `INSERT INTO council_guild_settings
      (guild_id,proposer_role_id,deliberator_role_id,amender_role_id,voter_role_id,updated_by,updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,CURRENT_TIMESTAMP)
     ON CONFLICT (guild_id) DO UPDATE SET
       proposer_role_id=excluded.proposer_role_id,
       deliberator_role_id=excluded.deliberator_role_id,
       amender_role_id=excluded.amender_role_id,
       voter_role_id=excluded.voter_role_id,
       updated_by=excluded.updated_by,
       updated_at=CURRENT_TIMESTAMP`,
    [
      input.guildId,
      input.proposerRoleId,
      input.deliberatorRoleId,
      input.amenderRoleId,
      input.voterRoleId,
      input.actorId,
    ],
  );
}

export async function createCouncilProposal(input: {
  guildId: string;
  ownerId: string;
  title: string;
  description: string;
  options: readonly string[];
  votingMethod?: CouncilVotingMethod;
  quorum?: number;
  maxChoices?: number;
  secretBallot?: boolean;
  evidence?: readonly string[];
  memberRoleIds?: readonly string[];
}): Promise<string> {
  const title = required(input.title, 180, "Proposal title");
  const description = required(input.description, 2_000, "Proposal description");
  const options = parseOptions(input.options);
  const evidence = parseEvidenceLinks(input.evidence);
  const method = input.votingMethod ?? "single";
  if (!["single", "multiple", "ranked"].includes(method)) {
    throw new Error("Choose single-choice, multiple-choice or ranked-choice voting.");
  }
  const quorum = input.quorum ?? 0;
  if (!Number.isInteger(quorum) || quorum < 0 || quorum > 10_000) {
    throw new Error("Quorum must be a whole number between 0 and 10000.");
  }
  const maxChoices = input.maxChoices ?? (
    method === "single" ? 1 : method === "ranked" ? options.length : Math.min(3, options.length)
  );
  if (!Number.isInteger(maxChoices) || maxChoices < 1 || maxChoices > options.length
    || (method === "single" && maxChoices !== 1)) {
    throw new Error("The maximum choices must match the selected voting method.");
  }
  const secretBallot = input.secretBallot === true;
  if (secretBallot) councilEncryptionKey();

  return transaction(async client => {
    const settings = await client.query<CouncilGuildSettings>(
      `SELECT guild_id::text,proposer_role_id::text,deliberator_role_id::text,
         amender_role_id::text,voter_role_id::text,updated_by::text,updated_at
       FROM council_guild_settings WHERE guild_id=$1`,
      [input.guildId],
    );
    const guildSettings = settings.rows[0];
    requireConfiguredRole(
      guildSettings?.proposer_role_id ?? null,
      input.memberRoleIds,
      "You need the configured proposer role to create a Council proposal.",
    );

    const created = await client.query<{ id: string }>(
      `INSERT INTO council_proposals
        (guild_id,owner_id,title,description,voting_method,quorum,max_choices,secret_ballot)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id::text AS id`,
      [
        input.guildId,
        input.ownerId,
        title,
        description,
        method === "ranked" ? "single" : method,
        quorum,
        maxChoices,
        secretBallot ? 1 : 0,
      ],
    );
    const id = created.rows[0]?.id;
    if (!id) throw new Error("The proposal could not be created.");

    if (method === "ranked") {
      await client.query(
        "INSERT INTO council_ranked_proposals (proposal_id,guild_id) VALUES ($1,$2)",
        [id, input.guildId],
      );
    }
    for (let index = 0; index < options.length; index++) {
      await client.query(
        `INSERT INTO council_ballots
          (proposal_id,guild_id,option_key,option_label,position) VALUES ($1,$2,$3,$4,$5)`,
        [id, input.guildId, options[index]!.key, options[index]!.label, index],
      );
    }
    if (guildSettings?.voter_role_id) {
      await client.query(
        "INSERT INTO council_voter_roles (proposal_id,guild_id,role_id) VALUES ($1,$2,$3)",
        [id, input.guildId, guildSettings.voter_role_id],
      );
    }
    for (const sourceUrl of evidence) {
      await client.query(
        "INSERT INTO council_evidence (proposal_id,guild_id,added_by,source_url) VALUES ($1,$2,$3,$4)",
        [id, input.guildId, input.ownerId, sourceUrl],
      );
    }
    await auditCouncilAction(client, {
      guildId: input.guildId,
      proposalId: id,
      actorId: input.ownerId,
      action: "proposal.created",
      metadata: {
        votingMethod: method,
        secretBallot,
        evidenceCount: evidence.length,
        quorum,
        maxChoices,
      },
    });
    return id;
  });
}

export async function listCouncilProposals(
  guildId: string,
  limit = 15,
): Promise<Array<{ id: string; title: string; status: CouncilStatus; vote_count: number }>> {
  return query(
    `SELECT p.id::text,p.title,p.status,
       CASE WHEN p.secret_ballot=1
         THEN (SELECT COUNT(*) FROM council_secret_voters v WHERE v.proposal_id=p.id AND v.guild_id=p.guild_id)
         ELSE (SELECT COUNT(*) FROM council_votes v WHERE v.proposal_id=p.id AND v.guild_id=p.guild_id)
       END AS vote_count
     FROM council_proposals p WHERE p.guild_id=$1
     ORDER BY p.created_at DESC LIMIT $2`,
    [guildId, Math.max(1, Math.min(25, Math.floor(limit)))],
  );
}

export async function getCouncilProposal(guildId: string, proposalId: string): Promise<CouncilDetail | null> {
  const proposal = await queryOne<CouncilProposal>(
    `SELECT p.id::text,p.guild_id::text,p.owner_id::text,p.title,p.description,p.status,
       CASE WHEN EXISTS (
         SELECT 1 FROM council_ranked_proposals r WHERE r.proposal_id=p.id AND r.guild_id=p.guild_id
       ) THEN 'ranked' ELSE p.voting_method END AS voting_method,
       p.quorum,p.max_choices,p.starts_at,p.ends_at,p.created_at,p.secret_ballot,
       p.discussion_channel_id::text,p.discussion_thread_id::text,
       p.announcement_channel_id::text,p.announcement_message_id::text,
       CASE WHEN p.secret_ballot=1
         THEN (SELECT COUNT(*) FROM council_secret_voters v WHERE v.proposal_id=p.id AND v.guild_id=p.guild_id)
         ELSE (SELECT COUNT(*) FROM council_votes v WHERE v.proposal_id=p.id AND v.guild_id=p.guild_id)
       END AS vote_count,
       (SELECT role_id::text FROM council_voter_roles r
         WHERE r.proposal_id=p.id AND r.guild_id=p.guild_id LIMIT 1) AS eligible_role_id
     FROM council_proposals p WHERE p.id=$1 AND p.guild_id=$2`,
    [proposalId, guildId],
  );
  if (!proposal) return null;

  const finalized = proposal.status === "passed" || proposal.status === "failed";
  const [ballots, amendments, evidence, discussion, audit, mergeRows, mergeItems, votes] = await Promise.all([
    query<CouncilBallot>(
      "SELECT option_key,option_label,position FROM council_ballots WHERE proposal_id=$1 AND guild_id=$2 ORDER BY position",
      [proposalId, guildId],
    ),
    query<CouncilAmendment>(
      `SELECT id::text,author_id::text,amendment,status,review_note
       FROM council_amendments WHERE proposal_id=$1 AND guild_id=$2 ORDER BY created_at ASC,id ASC LIMIT 25`,
      [proposalId, guildId],
    ),
    query<CouncilEvidence>(
      `SELECT id::text,added_by::text,source_url,created_at FROM council_evidence
       WHERE proposal_id=$1 AND guild_id=$2 ORDER BY created_at ASC,id ASC LIMIT 5`,
      [proposalId, guildId],
    ),
    query<CouncilDiscussionPost>(
      `SELECT id::text,author_id::text,message,created_at FROM council_discussion_posts
       WHERE proposal_id=$1 AND guild_id=$2 ORDER BY created_at DESC,id DESC LIMIT 20`,
      [proposalId, guildId],
    ),
    query<CouncilAuditEvent>(
      `SELECT id::text,actor_id::text,action,reason,previous_status,next_status,metadata,created_at
       FROM council_audit_events WHERE proposal_id=$1 AND guild_id=$2
       ORDER BY created_at DESC,id DESC LIMIT 20`,
      [proposalId, guildId],
    ),
    query<Omit<CouncilMerge, "amendment_ids">>(
      `SELECT id::text,merged_by::text,merged_text,merge_reason,created_at
       FROM council_amendment_merges WHERE proposal_id=$1 AND guild_id=$2
       ORDER BY created_at DESC,id DESC LIMIT 10`,
      [proposalId, guildId],
    ),
    query<{ merge_id: string; amendment_id: string }>(
      `SELECT i.merge_id::text,i.amendment_id::text
       FROM council_amendment_merge_items i
       JOIN council_amendment_merges m ON m.id=i.merge_id AND m.guild_id=i.guild_id
       WHERE m.proposal_id=$1 AND m.guild_id=$2`,
      [proposalId, guildId],
    ),
    finalized
      ? proposal.secret_ballot === 1
        ? query<{ encrypted_value: string; nonce: string; auth_tag: string }>(
          `SELECT encrypted_value,nonce,auth_tag FROM council_secret_ballots
           WHERE proposal_id=$1 AND guild_id=$2`,
          [proposalId, guildId],
        ).then(rows => rows.map(row => ({
          ballot_value: decryptCouncilBallot(row, guildId, proposalId),
        })))
        : query<{ ballot_value: string }>(
          "SELECT ballot_value FROM council_votes WHERE proposal_id=$1 AND guild_id=$2",
          [proposalId, guildId],
        )
      : Promise.resolve([] as Array<{ ballot_value: string }>),
  ]);

  const merges = mergeRows.map(row => ({
    ...row,
    amendment_ids: mergeItems.filter(item => item.merge_id === row.id).map(item => item.amendment_id),
  }));
  const tally = new Map(
    ballots.map(option => [option.option_key, {
      option_key: option.option_key,
      option_label: option.option_label,
      votes: 0,
    }]),
  );
  const rounds: CouncilTallyRound[] = [];
  if (finalized && proposal.voting_method === "ranked") {
    const result = calculateRankedCouncilTally(ballots, votes);
    rounds.push(...result.rounds);
    for (const entry of result.tally) tally.set(entry.option_key, entry);
  } else if (finalized) {
    for (const vote of votes) {
      try {
        const parsed: unknown = JSON.parse(vote.ballot_value);
        if (!Array.isArray(parsed)) continue;
        for (const key of parsed) {
          if (typeof key !== "string") continue;
          const current = tally.get(key);
          if (current) current.votes++;
        }
      } catch {
        continue;
      }
    }
  }

  return {
    proposal,
    ballots,
    amendments,
    evidence,
    discussion,
    audit,
    merges,
    tally: [...tally.values()],
    rounds,
  };
}

export async function setCouncilEligibleRole(input: {
  guildId: string;
  proposalId: string;
  ownerId: string;
  roleId: string | null;
}): Promise<void> {
  validateRoleId(input.roleId);
  await transaction(async client => {
    const result = await client.query(
      "SELECT owner_id::text,status FROM council_proposals WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.proposalId, input.guildId],
    );
    const proposal = result.rows[0] as { owner_id: string; status: string } | undefined;
    if (!proposal || proposal.owner_id !== input.ownerId) {
      throw new Error("Only the proposal owner can configure voter eligibility.");
    }
    if (proposal.status !== "review") {
      throw new Error("Voter eligibility can only be changed during the review phase.");
    }
    if (input.roleId === null) {
      await client.query(
        "DELETE FROM council_voter_roles WHERE proposal_id=$1 AND guild_id=$2",
        [input.proposalId, input.guildId],
      );
    } else {
      await client.query(
        `INSERT INTO council_voter_roles (proposal_id,guild_id,role_id) VALUES ($1,$2,$3)
         ON CONFLICT (proposal_id,guild_id) DO UPDATE SET role_id=excluded.role_id`,
        [input.proposalId, input.guildId, input.roleId],
      );
    }
    await auditCouncilAction(client, {
      guildId: input.guildId,
      proposalId: input.proposalId,
      actorId: input.ownerId,
      action: "eligibility.changed",
      metadata: { roleId: input.roleId },
    });
  });
}

export async function setCouncilDiscussionThread(input: {
  guildId: string; proposalId: string; ownerId: string; channelId: string; threadId: string;
}): Promise<void> {
  if (!/^\d{17,20}$/.test(input.channelId) || !/^\d{17,20}$/.test(input.threadId)) {
    throw new Error("The discussion channel and thread must be valid Discord IDs.");
  }
  await transaction(async client => {
    const result = await client.query(
      "SELECT owner_id::text,status,discussion_thread_id::text FROM council_proposals WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.proposalId, input.guildId],
    );
    const proposal = result.rows[0] as {
      owner_id: string; status: string; discussion_thread_id: string | null;
    } | undefined;
    if (!proposal || proposal.owner_id !== input.ownerId) {
      throw new Error("Only the proposal owner can connect its discussion thread.");
    }
    if (proposal.status !== "deliberation") {
      throw new Error("A public discussion thread can only be connected during deliberation.");
    }
    if (proposal.discussion_thread_id) {
      throw new Error("This proposal already has a connected public discussion thread.");
    }
    await client.query(
      "UPDATE council_proposals SET discussion_channel_id=$1,discussion_thread_id=$2 WHERE id=$3 AND guild_id=$4",
      [input.channelId, input.threadId, input.proposalId, input.guildId],
    );
    await auditCouncilAction(client, {
      guildId: input.guildId,
      proposalId: input.proposalId,
      actorId: input.ownerId,
      action: "discussion.thread.connected",
      metadata: { channelId: input.channelId, threadId: input.threadId },
    });
  });
}

export async function setCouncilAnnouncementMessage(input: {
  guildId: string; proposalId: string; actorId: string; channelId: string; messageId: string;
  canModerate?: boolean;
}): Promise<void> {
  if (!/^\d{17,20}$/.test(input.channelId) || !/^\d{17,20}$/.test(input.messageId)) {
    throw new Error("The announcement channel and message must be valid Discord IDs.");
  }
  await transaction(async client => {
    const result = await client.query(
      "SELECT owner_id::text FROM council_proposals WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.proposalId, input.guildId],
    );
    const proposal = result.rows[0] as { owner_id: string } | undefined;
    if (!proposal || (proposal.owner_id !== input.actorId && !input.canModerate)) {
      throw new Error("Only the proposal owner or a server moderator can connect its public announcement.");
    }
    await client.query(
      "UPDATE council_proposals SET announcement_channel_id=$1,announcement_message_id=$2 WHERE id=$3 AND guild_id=$4",
      [input.channelId, input.messageId, input.proposalId, input.guildId],
    );
    await auditCouncilAction(client, {
      guildId: input.guildId,
      proposalId: input.proposalId,
      actorId: input.actorId,
      action: "proposal.announcement.published",
      metadata: { channelId: input.channelId, messageId: input.messageId },
    });
  });
}

export async function addCouncilEvidence(input: {
  guildId: string;
  proposalId: string;
  addedBy: string;
  sources: readonly string[];
  canModerate?: boolean;
}): Promise<number> {
  const sources = parseEvidenceLinks(input.sources);
  if (!sources.length) throw new Error("Provide at least one HTTPS evidence link or attachment.");
  return transaction(async client => {
    const proposalResult = await client.query(
      "SELECT owner_id::text,status FROM council_proposals WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.proposalId, input.guildId],
    );
    const proposal = proposalResult.rows[0] as { owner_id: string; status: string } | undefined;
    if (!proposal || !["review", "deliberation"].includes(proposal.status)) {
      throw new Error("Evidence can only be added during review or deliberation.");
    }
    if (proposal.owner_id !== input.addedBy && !input.canModerate) {
      throw new Error("Only the proposal owner or a server moderator can add evidence.");
    }
    const current = await client.query(
      "SELECT source_url FROM council_evidence WHERE proposal_id=$1 AND guild_id=$2",
      [input.proposalId, input.guildId],
    );
    const existing = new Set(current.rows.map(row => (row as { source_url: string }).source_url));
    const unique = sources.filter(source => !existing.has(source));
    if (existing.size + unique.length > 5) throw new Error("A proposal can contain at most five evidence links or attachments.");
    for (const sourceUrl of unique) {
      await client.query(
        "INSERT INTO council_evidence (proposal_id,guild_id,added_by,source_url) VALUES ($1,$2,$3,$4) ON CONFLICT (proposal_id,source_url) DO NOTHING",
        [input.proposalId, input.guildId, input.addedBy, sourceUrl],
      );
    }
    await auditCouncilAction(client, {
      guildId: input.guildId,
      proposalId: input.proposalId,
      actorId: input.addedBy,
      action: "evidence.added",
      metadata: { sources: unique.length },
    });
    return unique.length;
  });
}

export async function submitCouncilDiscussion(input: {
  guildId: string; proposalId: string; authorId: string; message: string; memberRoleIds?: readonly string[];
}): Promise<string> {
  const text = required(input.message, 1_000, "Discussion note");
  if (text.length < 3) throw new Error("Discussion notes must contain at least three characters.");
  return transaction(async client => {
    const proposalResult = await client.query(
      "SELECT status FROM council_proposals WHERE id=$1 AND guild_id=$2",
      [input.proposalId, input.guildId],
    );
    const proposal = proposalResult.rows[0] as { status: string } | undefined;
    if (!proposal || proposal.status !== "deliberation") {
      throw new Error("Discussion notes are accepted only during deliberation.");
    }
    const settingsResult = await client.query<CouncilGuildSettings>(
      `SELECT guild_id::text,proposer_role_id::text,deliberator_role_id::text,
         amender_role_id::text,voter_role_id::text,updated_by::text,updated_at
       FROM council_guild_settings WHERE guild_id=$1`,
      [input.guildId],
    );
    requireConfiguredRole(
      settingsResult.rows[0]?.deliberator_role_id ?? null,
      input.memberRoleIds,
      "You need the configured deliberator role to post a Council discussion note.",
    );
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO council_discussion_posts (proposal_id,guild_id,author_id,message) VALUES ($1,$2,$3,$4) RETURNING id::text AS id",
      [input.proposalId, input.guildId, input.authorId, text],
    );
    const id = inserted.rows[0]?.id;
    if (!id) throw new Error("The discussion note could not be stored.");
    await auditCouncilAction(client, {
      guildId: input.guildId,
      proposalId: input.proposalId,
      actorId: input.authorId,
      action: "discussion.note.added",
      metadata: { discussionPostId: id },
    });
    return id;
  });
}

export async function submitCouncilAmendment(input: {
  guildId: string; proposalId: string; authorId: string; amendment: string; memberRoleIds?: readonly string[];
}): Promise<string> {
  const amendment = required(input.amendment, 1_000, "Amendment");
  return transaction(async client => {
    const proposalResult = await client.query(
      "SELECT status FROM council_proposals WHERE id=$1 AND guild_id=$2",
      [input.proposalId, input.guildId],
    );
    const proposal = proposalResult.rows[0] as { status: string } | undefined;
    if (!proposal || proposal.status !== "deliberation") {
      throw new Error("Amendments are accepted only during deliberation.");
    }
    const settingsResult = await client.query<CouncilGuildSettings>(
      `SELECT guild_id::text,proposer_role_id::text,deliberator_role_id::text,
         amender_role_id::text,voter_role_id::text,updated_by::text,updated_at
       FROM council_guild_settings WHERE guild_id=$1`,
      [input.guildId],
    );
    requireConfiguredRole(
      settingsResult.rows[0]?.amender_role_id ?? null,
      input.memberRoleIds,
      "You need the configured amendment role to submit an amendment.",
    );
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO council_amendments (proposal_id,guild_id,author_id,amendment)
       VALUES ($1,$2,$3,$4) RETURNING id::text AS id`,
      [input.proposalId, input.guildId, input.authorId, amendment],
    );
    const id = inserted.rows[0]?.id;
    if (!id) throw new Error("The amendment could not be stored.");
    await auditCouncilAction(client, {
      guildId: input.guildId,
      proposalId: input.proposalId,
      actorId: input.authorId,
      action: "amendment.submitted",
      metadata: { amendmentId: id },
    });
    return id;
  });
}

export async function reviewCouncilAmendment(input: {
  guildId: string; proposalId: string; amendmentId: string; reviewerId: string;
  accept: boolean; note?: string; canModerate?: boolean;
}): Promise<void> {
  const reason = required(input.note ?? "", 500, "Review reason");
  if (reason.length < 8) throw new Error("The review reason must contain at least eight characters.");
  await transaction(async client => {
    const result = await client.query(
      `SELECT p.owner_id::text,p.description,p.status,a.amendment,a.status AS amendment_status
       FROM council_proposals p JOIN council_amendments a ON a.proposal_id=p.id
       WHERE p.id=$1 AND p.guild_id=$2 AND a.id=$3 AND a.guild_id=$2 FOR UPDATE`,
      [input.proposalId, input.guildId, input.amendmentId],
    );
    const row = result.rows[0] as {
      owner_id: string; description: string; status: string; amendment: string; amendment_status: string;
    } | undefined;
    if (!row || row.amendment_status !== "pending") throw new Error("That pending amendment was not found.");
    if (row.status !== "deliberation") throw new Error("Amendments can only be reviewed during deliberation.");
    if (row.owner_id !== input.reviewerId && !input.canModerate) {
      throw new Error("Only the proposal owner or a server moderator can review amendments.");
    }
    if (input.accept) {
      const updatedDescription = row.description + "\n\nAccepted amendment: " + row.amendment;
      if (updatedDescription.length > 2_000) {
        throw new Error("The accepted amendment would exceed the 2,000-character proposal limit. Merge the amendments into a shorter text instead.");
      }
      await client.query(
        "UPDATE council_proposals SET description=$1 WHERE id=$2 AND guild_id=$3",
        [cleanText(updatedDescription, 2_000), input.proposalId, input.guildId],
      );
    }
    await client.query(
      `UPDATE council_amendments SET status=$1,reviewed_by=$2,review_note=$3
       WHERE id=$4 AND proposal_id=$5 AND guild_id=$6`,
      [input.accept ? "accepted" : "rejected", input.reviewerId, reason, input.amendmentId, input.proposalId, input.guildId],
    );
    await auditCouncilAction(client, {
      guildId: input.guildId,
      proposalId: input.proposalId,
      actorId: input.reviewerId,
      action: input.accept ? "amendment.accepted" : "amendment.rejected",
      reason,
      metadata: { amendmentId: input.amendmentId },
    });
  });
}

export async function mergeCouncilAmendments(input: {
  guildId: string; proposalId: string; reviewerId: string; amendmentIds: readonly string[];
  mergedText: string; reason: string; canModerate?: boolean;
}): Promise<string> {
  const mergedText = required(input.mergedText, 2_000, "Merged proposal text");
  const reason = required(input.reason, 500, "Merge reason");
  if (reason.length < 8) throw new Error("The merge reason must contain at least eight characters.");
  const ids = [...new Set(input.amendmentIds.map(value => value.trim()).filter(Boolean))];
  if (ids.length < 2 || ids.length > 10) {
    throw new Error("Choose between two and ten distinct pending amendments to merge.");
  }
  if (ids.some(id => !/^\d+$/.test(id))) throw new Error("One or more amendment IDs are invalid.");

  return transaction(async client => {
    const proposalResult = await client.query(
      "SELECT owner_id::text,status FROM council_proposals WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.proposalId, input.guildId],
    );
    const proposal = proposalResult.rows[0] as { owner_id: string; status: string } | undefined;
    if (!proposal || proposal.status !== "deliberation") {
      throw new Error("Amendments can only be merged during deliberation.");
    }
    if (proposal.owner_id !== input.reviewerId && !input.canModerate) {
      throw new Error("Only the proposal owner or a server moderator can merge amendments.");
    }
    const selected: Array<{ id: string; amendment: string }> = [];
    for (const amendmentId of ids) {
      const result = await client.query(
        `SELECT id::text,amendment FROM council_amendments
         WHERE id=$1 AND proposal_id=$2 AND guild_id=$3 AND status='pending'`,
        [amendmentId, input.proposalId, input.guildId],
      );
      const row = result.rows[0] as { id: string; amendment: string } | undefined;
      if (!row) throw new Error("Every selected amendment must still be pending in this proposal.");
      selected.push(row);
    }
    const merged = await client.query<{ id: string }>(
      `INSERT INTO council_amendment_merges
        (proposal_id,guild_id,merged_by,merged_text,merge_reason)
       VALUES ($1,$2,$3,$4,$5) RETURNING id::text AS id`,
      [input.proposalId, input.guildId, input.reviewerId, mergedText, reason],
    );
    const mergeId = merged.rows[0]?.id;
    if (!mergeId) throw new Error("The amendment merge could not be stored.");
    await client.query(
      "UPDATE council_proposals SET description=$1 WHERE id=$2 AND guild_id=$3",
      [mergedText, input.proposalId, input.guildId],
    );
    for (const amendment of selected) {
      await client.query(
        `UPDATE council_amendments SET status='accepted',reviewed_by=$1,review_note=$2
         WHERE id=$3 AND proposal_id=$4 AND guild_id=$5`,
        [input.reviewerId, reason, amendment.id, input.proposalId, input.guildId],
      );
      await client.query(
        "INSERT INTO council_amendment_merge_items (merge_id,amendment_id,guild_id) VALUES ($1,$2,$3)",
        [mergeId, amendment.id, input.guildId],
      );
    }
    await auditCouncilAction(client, {
      guildId: input.guildId,
      proposalId: input.proposalId,
      actorId: input.reviewerId,
      action: "amendments.merged",
      reason,
      metadata: { mergeId, amendmentIds: ids },
    });
    return mergeId;
  });
}

export async function advanceCouncilProposal(input: {
  guildId: string; proposalId: string; ownerId: string;
  action: "deliberation" | "freeze" | "start-voting" | "cancel";
  durationMinutes?: number; canModerate?: boolean; reason?: string;
}): Promise<void> {
  await transaction(async client => {
    const result = await client.query(
      "SELECT owner_id::text,status FROM council_proposals WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.proposalId, input.guildId],
    );
    const proposal = result.rows[0] as { owner_id: string; status: string } | undefined;
    if (!proposal) throw new Error("That proposal was not found in this server.");

    if (input.action === "cancel") {
      const reason = required(input.reason ?? "", 500, "Cancellation reason");
      if (reason.length < 8) throw new Error("The cancellation reason must contain at least eight characters.");
      if (!input.canModerate) throw new Error("Only a server moderator can cancel a Council proposal.");
      if (!["review", "deliberation", "frozen", "voting"].includes(proposal.status)) {
        throw new Error("This proposal cannot be cancelled.");
      }
      await client.query(
        "UPDATE council_proposals SET status='cancelled',closed_at=CURRENT_TIMESTAMP WHERE id=$1 AND guild_id=$2",
        [input.proposalId, input.guildId],
      );
      await auditCouncilAction(client, {
        guildId: input.guildId, proposalId: input.proposalId, actorId: input.ownerId,
        action: "proposal.cancelled", reason, previousStatus: proposal.status, nextStatus: "cancelled",
      });
      return;
    }

    if (proposal.owner_id !== input.ownerId) throw new Error("Only the proposal owner can change its phase.");
    const expectedAction = proposal.status === "review"
      ? "deliberation"
      : proposal.status === "deliberation"
        ? "freeze"
        : proposal.status === "frozen"
          ? "start-voting"
          : null;
    if (expectedAction !== input.action) {
      throw new Error("The proposal cannot move to that phase from its current status.");
    }
    const nextStatus: CouncilStatus = input.action === "deliberation"
      ? "deliberation"
      : input.action === "freeze"
        ? "frozen"
        : "voting";

    if (input.action === "start-voting") {
      const duration = input.durationMinutes ?? 1_440;
      if (!Number.isInteger(duration) || duration < 1 || duration > 10_080) {
        throw new Error("Voting duration must be between 1 minute and 7 days.");
      }
      await client.query(
        `UPDATE council_proposals
         SET status='voting',starts_at=CURRENT_TIMESTAMP,
             ends_at=datetime('now', '+' || $1 || ' minutes')
         WHERE id=$2 AND guild_id=$3`,
        [duration, input.proposalId, input.guildId],
      );
    } else {
      await client.query(
        `UPDATE council_proposals
         SET status=$1,frozen_at=CASE WHEN $1='frozen' THEN CURRENT_TIMESTAMP ELSE frozen_at END
         WHERE id=$2 AND guild_id=$3`,
        [nextStatus, input.proposalId, input.guildId],
      );
    }
    await auditCouncilAction(client, {
      guildId: input.guildId,
      proposalId: input.proposalId,
      actorId: input.ownerId,
      action: "proposal.phase.changed",
      previousStatus: proposal.status,
      nextStatus,
      metadata: { durationMinutes: input.action === "start-voting" ? input.durationMinutes ?? 1_440 : null },
    });
  });
}

export async function submitCouncilVote(input: {
  guildId: string; proposalId: string; voterId: string; choices: readonly string[];
  memberRoleIds?: readonly string[];
}): Promise<string> {
  return transaction(async client => {
    const result = await client.query(
      `SELECT p.status,
         CASE WHEN EXISTS (
           SELECT 1 FROM council_ranked_proposals r WHERE r.proposal_id=p.id AND r.guild_id=p.guild_id
         ) THEN 'ranked' ELSE p.voting_method END AS voting_method,
         p.max_choices,p.ends_at,p.secret_ballot
       FROM council_proposals p WHERE p.id=$1 AND p.guild_id=$2 FOR UPDATE`,
      [input.proposalId, input.guildId],
    );
    const proposal = result.rows[0] as {
      status: string; voting_method: CouncilVotingMethod; max_choices: number;
      ends_at: string | null; secret_ballot: number;
    } | undefined;
    if (!proposal || proposal.status !== "voting") throw new Error("This proposal is not accepting votes.");
    if (proposal.ends_at && new Date(proposal.ends_at).getTime() <= Date.now()) {
      throw new Error("The voting period has ended.");
    }
    const eligibility = await client.query<{ role_id: string }>(
      "SELECT role_id::text AS role_id FROM council_voter_roles WHERE proposal_id=$1 AND guild_id=$2",
      [input.proposalId, input.guildId],
    );
    requireConfiguredRole(
      eligibility.rows[0]?.role_id ?? null,
      input.memberRoleIds,
      "You need the configured server role to vote on this proposal.",
    );

    const choices = [...input.choices];
    if (!choices.length || choices.length > proposal.max_choices
      || new Set(choices).size !== choices.length
      || (proposal.voting_method === "single" && choices.length !== 1)) {
      throw new Error("Choose a valid number of distinct ballot options.");
    }
    const known = await client.query(
      "SELECT option_key FROM council_ballots WHERE proposal_id=$1 AND guild_id=$2",
      [input.proposalId, input.guildId],
    );
    const keys = new Set(known.rows.map(row => (row as { option_key: string }).option_key));
    if (choices.some(choice => !keys.has(choice))) {
      throw new Error("One or more selected ballot options are invalid.");
    }

    const receipt = randomBytes(16).toString("hex");
    if (proposal.secret_ballot === 1) {
      const encrypted = encryptCouncilBallot(JSON.stringify(choices), input.guildId, input.proposalId);
      const receiptHash = createHash("sha256")
        .update(input.guildId + ":" + input.proposalId + ":" + input.voterId + ":" + receipt)
        .digest("hex");
      const inserted = await client.query<{ voter_id: string }>(
        `INSERT INTO council_secret_voters (proposal_id,guild_id,voter_id,receipt_hash)
         VALUES ($1,$2,$3,$4) ON CONFLICT (proposal_id,voter_id) DO NOTHING
         RETURNING voter_id::text AS voter_id`,
        [input.proposalId, input.guildId, input.voterId, receiptHash],
      );
      if (!inserted.rows[0]) throw new Error("A ballot has already been recorded for your account.");
      await client.query(
        `INSERT INTO council_secret_ballots
          (ballot_id,proposal_id,guild_id,encrypted_value,nonce,auth_tag)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          randomBytes(16).toString("hex"), input.proposalId, input.guildId,
          encrypted.encrypted_value, encrypted.nonce, encrypted.auth_tag,
        ],
      );
    } else {
      const receiptHash = createHash("sha256")
        .update(input.proposalId + ":" + input.voterId + ":" + receipt)
        .digest("hex");
      const inserted = await client.query<{ proposal_id: string }>(
        `INSERT INTO council_votes
          (proposal_id,guild_id,voter_id,ballot_value,receipt_hash)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (proposal_id,voter_id) DO NOTHING
         RETURNING proposal_id::text`,
        [input.proposalId, input.guildId, input.voterId, JSON.stringify(choices), receiptHash],
      );
      if (!inserted.rows[0]) throw new Error("A ballot has already been recorded for your account.");
    }
    return receipt;
  });
}

export async function verifyCouncilReceipt(input: {
  guildId: string; proposalId: string; voterId: string; receipt: string;
}): Promise<boolean> {
  if (!/^[a-f0-9]{32}$/i.test(input.receipt)) return false;
  const [publicRow, secretRow] = await Promise.all([
    queryOne<{ receipt_hash: string }>(
      "SELECT receipt_hash FROM council_votes WHERE proposal_id=$1 AND guild_id=$2 AND voter_id=$3",
      [input.proposalId, input.guildId, input.voterId],
    ),
    queryOne<{ receipt_hash: string }>(
      "SELECT receipt_hash FROM council_secret_voters WHERE proposal_id=$1 AND guild_id=$2 AND voter_id=$3",
      [input.proposalId, input.guildId, input.voterId],
    ),
  ]);
  const publicHash = createHash("sha256")
    .update(input.proposalId + ":" + input.voterId + ":" + input.receipt)
    .digest("hex");
  const secretHash = createHash("sha256")
    .update(input.guildId + ":" + input.proposalId + ":" + input.voterId + ":" + input.receipt)
    .digest("hex");
  return publicRow?.receipt_hash === publicHash || secretRow?.receipt_hash === secretHash;
}

export async function closeCouncilVoting(input: {
  guildId: string; proposalId: string; actorId: string; canModerate?: boolean;
  reason?: string; automatic?: boolean;
}): Promise<{
  status: "passed" | "failed"; votes: number; quorum: number; tally: CouncilTallyEntry[];
  rounds: CouncilTallyRound[]; winnerOptionKey: string | null;
}> {
  return transaction(async client => {
    const result = await client.query(
      `SELECT p.owner_id::text,p.status,p.quorum,p.ends_at,p.secret_ballot,
         CASE WHEN EXISTS (
           SELECT 1 FROM council_ranked_proposals r WHERE r.proposal_id=p.id AND r.guild_id=p.guild_id
         ) THEN 'ranked' ELSE p.voting_method END AS voting_method
       FROM council_proposals p WHERE p.id=$1 AND p.guild_id=$2 FOR UPDATE`,
      [input.proposalId, input.guildId],
    );
    const proposal = result.rows[0] as {
      owner_id: string; status: string; quorum: number; ends_at: string | null;
      secret_ballot: number; voting_method: CouncilVotingMethod;
    } | undefined;
    if (!proposal || proposal.status !== "voting") throw new Error("This proposal is not in its voting phase.");
    if (proposal.owner_id !== input.actorId && !input.canModerate && !input.automatic) {
      throw new Error("Only the owner or a moderator can close voting.");
    }
    const expired = !proposal.ends_at || new Date(proposal.ends_at).getTime() <= Date.now();
    const reason = input.automatic ? "Voting deadline reached." : (input.reason ?? "").trim();
    if (!expired && reason.length < 8) {
      throw new Error("Closing voting before its deadline requires a reason of at least eight characters.");
    }

    const ballots = await client.query<CouncilBallot>(
      "SELECT option_key,option_label,position FROM council_ballots WHERE proposal_id=$1 AND guild_id=$2 ORDER BY position",
      [input.proposalId, input.guildId],
    );
    const ballotOptions = ballots.rows;
    const voteRows = proposal.secret_ballot === 1
      ? (await client.query(
        "SELECT encrypted_value,nonce,auth_tag FROM council_secret_ballots WHERE proposal_id=$1 AND guild_id=$2",
        [input.proposalId, input.guildId],
      )).rows.map(row => ({
        ballot_value: decryptCouncilBallot(
          row as { encrypted_value: string; nonce: string; auth_tag: string },
          input.guildId,
          input.proposalId,
        ),
      }))
      : (await client.query(
        "SELECT ballot_value FROM council_votes WHERE proposal_id=$1 AND guild_id=$2",
        [input.proposalId, input.guildId],
      )).rows as Array<{ ballot_value: string }>;

    const ranked = proposal.voting_method === "ranked"
      ? calculateRankedCouncilTally(ballotOptions, voteRows)
      : null;
    const tally = new Map(
      ballotOptions.map(option => [option.option_key, {
        option_key: option.option_key, option_label: option.option_label, votes: 0,
      }]),
    );
    if (ranked) {
      for (const entry of ranked.tally) tally.set(entry.option_key, entry);
    } else {
      for (const vote of voteRows) {
        try {
          const selected: unknown = JSON.parse(vote.ballot_value);
          if (!Array.isArray(selected)) continue;
          for (const key of selected) {
            if (typeof key === "string" && tally.has(key)) tally.get(key)!.votes++;
          }
        } catch {
          continue;
        }
      }
    }
    const values = ranked?.tally ?? [...tally.values()];
    const high = Math.max(0, ...values.map(item => item.votes));
    const leaders = values.filter(item => item.votes === high && high > 0);
    const hasWinner = ranked ? ranked.winnerOptionKey !== null : leaders.length === 1;
    const passed = voteRows.length >= proposal.quorum && hasWinner;
    const status = passed ? "passed" : "failed";
    await client.query(
      "UPDATE council_proposals SET status=$1,closed_at=CURRENT_TIMESTAMP WHERE id=$2 AND guild_id=$3",
      [status, input.proposalId, input.guildId],
    );
    await auditCouncilAction(client, {
      guildId: input.guildId,
      proposalId: input.proposalId,
      actorId: input.actorId,
      action: input.automatic ? "voting.closed.automatically" : "voting.closed",
      reason,
      previousStatus: "voting",
      nextStatus: status,
      metadata: {
        votes: voteRows.length, quorum: proposal.quorum, tally: values,
        rounds: ranked?.rounds ?? [], winnerOptionKey: ranked?.winnerOptionKey ?? leaders[0]?.option_key ?? null,
        secretBallot: proposal.secret_ballot === 1,
      },
    });
    return {
      status,
      votes: voteRows.length,
      quorum: proposal.quorum,
      tally: values,
      rounds: ranked?.rounds ?? [],
      winnerOptionKey: ranked ? ranked.winnerOptionKey : leaders[0]?.option_key ?? null,
    };
  });
}

export async function reopenCouncilProposal(input: {
  guildId: string; proposalId: string; actorId: string; canModerate: boolean; reason: string;
}): Promise<void> {
  const reason = required(input.reason, 500, "Reopening reason");
  if (reason.length < 8) throw new Error("The reopening reason must contain at least eight characters.");
  if (!input.canModerate) throw new Error("Only a server moderator can reopen a Council proposal.");
  const previous = await getCouncilProposal(input.guildId, input.proposalId);
  if (!previous || !["passed", "failed", "cancelled"].includes(previous.proposal.status)) {
    throw new Error("Only a cancelled or finalized proposal can be reopened.");
  }

  await transaction(async client => {
    const result = await client.query(
      "SELECT status FROM council_proposals WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.proposalId, input.guildId],
    );
    const current = result.rows[0] as { status: string } | undefined;
    if (!current || current.status !== previous.proposal.status) {
      throw new Error("The proposal changed while it was being reopened. Refresh and try again.");
    }
    await auditCouncilAction(client, {
      guildId: input.guildId,
      proposalId: input.proposalId,
      actorId: input.actorId,
      action: "proposal.reopened",
      reason,
      previousStatus: current.status,
      nextStatus: "review",
      metadata: {
        previousVoteCount: previous.proposal.vote_count,
        previousTally: previous.tally,
        previousRounds: previous.rounds,
        ballotReceiptsInvalidated: true,
      },
    });
    await client.query("DELETE FROM council_votes WHERE proposal_id=$1 AND guild_id=$2", [
      input.proposalId, input.guildId,
    ]);
    await client.query("DELETE FROM council_secret_ballots WHERE proposal_id=$1 AND guild_id=$2", [
      input.proposalId, input.guildId,
    ]);
    await client.query("DELETE FROM council_secret_voters WHERE proposal_id=$1 AND guild_id=$2", [
      input.proposalId, input.guildId,
    ]);
    await client.query(
      `UPDATE council_proposals
       SET status='review',starts_at=NULL,ends_at=NULL,frozen_at=NULL,closed_at=NULL
       WHERE id=$1 AND guild_id=$2`,
      [input.proposalId, input.guildId],
    );
  });
}

export async function closeExpiredCouncilProposals(
  onClosed?: (guildId: string, proposalId: string) => Promise<void>,
): Promise<number> {
  const expired = await query<{ id: string; guild_id: string; owner_id: string }>(
    "SELECT id::text,guild_id::text,owner_id::text FROM council_proposals WHERE status='voting' AND ends_at IS NOT NULL AND datetime(ends_at)<=datetime('now') ORDER BY ends_at ASC LIMIT 50",
  );
  let closed = 0;
  for (const proposal of expired) {
    try {
      await closeCouncilVoting({
        guildId: proposal.guild_id,
        proposalId: proposal.id,
        actorId: proposal.owner_id,
        automatic: true,
      });
      closed += 1;
      if (onClosed) {
        try {
          await onClosed(proposal.guild_id, proposal.id);
        } catch (error) {
          logger.warn("Expired Council proposal announcement could not be updated", {
            guildId: proposal.guild_id,
            proposalId: proposal.id,
            reason: error instanceof Error ? error.message : "Unknown announcement update error",
          });
        }
      }
    } catch (error) {
      logger.warn("Expired Council proposal could not be finalized", {
        guildId: proposal.guild_id,
        proposalId: proposal.id,
        reason: error instanceof Error ? error.message : "Unknown voting finalization error",
      });
    }
  }
  return closed;
}

async function runCouncilVotingWorker(
  onClosed?: (guildId: string, proposalId: string) => Promise<void>,
): Promise<void> {
  if (councilWorkerRunning) return;
  councilWorkerRunning = true;
  try {
    await closeExpiredCouncilProposals(onClosed);
  } catch (error) {
    logger.error("Council voting worker failed", {
      reason: error instanceof Error ? error.message : "Unknown Council worker error",
    });
  } finally {
    councilWorkerRunning = false;
  }
}

export function startCouncilVotingWorker(
  onClosed?: (guildId: string, proposalId: string) => Promise<void>,
): void {
  if (councilWorkerTimer) return;
  councilWorkerPromise = runCouncilVotingWorker(onClosed);
  councilWorkerTimer = setInterval(() => {
    councilWorkerPromise = runCouncilVotingWorker(onClosed);
    void councilWorkerPromise;
  }, 60_000);
  councilWorkerTimer.unref();
}

export async function stopCouncilVotingWorker(): Promise<void> {
  if (councilWorkerTimer) clearInterval(councilWorkerTimer);
  councilWorkerTimer = undefined;
  await councilWorkerPromise?.catch(() => undefined);
}
