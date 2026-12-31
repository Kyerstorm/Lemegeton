import { createHash } from "node:crypto";
import { cleanText, requireCleanText } from "@/helpers/security/security.js";
import {
  calculateRankedCouncilTally,
  type CouncilBallot,
  type CouncilTallyEntry,
  type CouncilTallyRound,
} from "@/helpers/community/council-tally.js";

export type CouncilStatus =
  | "review"
  | "deliberation"
  | "frozen"
  | "voting"
  | "passed"
  | "failed"
  | "cancelled";

export type CouncilVotingMethod = "single" | "multiple" | "ranked";
export type CouncilPhaseAction = "deliberation" | "freeze" | "start-voting";

export interface CouncilProposalDraft {
  title: string;
  description: string;
  options: Array<{ key: string; label: string }>;
  method: CouncilVotingMethod;
  quorum: number;
  maxChoices: number;
}

export function createCouncilProposalDraft(input: {
  title: string;
  description: string;
  options: readonly string[];
  votingMethod?: CouncilVotingMethod;
  quorum?: number;
  maxChoices?: number;
}): CouncilProposalDraft {
  const title = requireCleanText(input.title, 180, "Proposal title");
  const description = requireCleanText(input.description, 2_000, "Proposal description");
  const unique = new Map<string, string>();

  for (const raw of input.options) {
    const label = cleanText(raw, 80);
    if (!label) continue;
    const key = createHash("sha256")
      .update(label.toLocaleLowerCase("en-US"))
      .digest("hex")
      .slice(0, 12);
    unique.set(key, label);
  }

  const options = [...unique].map(([key, label]) => ({ key, label }));
  if (options.length < 2 || options.length > 10) {
    throw new Error("A proposal needs between 2 and 10 distinct ballot options.");
  }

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

  return { title, description, options, method, quorum, maxChoices };
}

export function parseCouncilEvidenceLinks(values: readonly string[] = []): string[] {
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

export function getCouncilNextPhaseStatus(
  current: CouncilStatus,
  action: CouncilPhaseAction,
): CouncilStatus {
  const expectedAction: Partial<Record<CouncilStatus, CouncilPhaseAction>> = {
    review: "deliberation",
    deliberation: "freeze",
    frozen: "start-voting",
  };
  if (expectedAction[current] !== action) {
    throw new Error("The proposal cannot move to that phase from its current status.");
  }
  return action === "deliberation" ? "deliberation" : action === "freeze" ? "frozen" : "voting";
}

export function assertCouncilCanCancel(status: CouncilStatus): void {
  if (!["review", "deliberation", "frozen", "voting"].includes(status)) {
    throw new Error("This proposal cannot be cancelled.");
  }
}

export function assertCouncilCanReopen(status: CouncilStatus): void {
  if (!["passed", "failed", "cancelled"].includes(status)) {
    throw new Error("Only a cancelled or finalized proposal can be reopened.");
  }
}

export function validateCouncilVotingDuration(duration: number): number {
  if (!Number.isInteger(duration) || duration < 1 || duration > 10_080) {
    throw new Error("Voting duration must be between 1 minute and 7 days.");
  }
  return duration;
}

export function decideCouncilAmendmentReview(input: {
  proposalStatus: string;
  amendmentStatus: string;
  proposalOwnerId: string;
  reviewerId: string;
  canModerate?: boolean;
  accept: boolean;
  description: string;
  amendment: string;
  note?: string;
}): { status: "accepted" | "rejected"; reason: string; description: string | null } {
  const reason = requireCleanText(input.note ?? "", 500, "Review reason");
  if (reason.length < 8) throw new Error("The review reason must contain at least eight characters.");
  if (input.amendmentStatus !== "pending") throw new Error("That pending amendment was not found.");
  if (input.proposalStatus !== "deliberation") {
    throw new Error("Amendments can only be reviewed during deliberation.");
  }
  if (input.proposalOwnerId !== input.reviewerId && !input.canModerate) {
    throw new Error("Only the proposal owner or a server moderator can review amendments.");
  }

  if (!input.accept) return { status: "rejected", reason, description: null };

  const updated = input.description + "\n\nAccepted amendment: " + input.amendment;
  if (updated.length > 2_000) {
    throw new Error("The accepted amendment would exceed the 2,000-character proposal limit. Merge the amendments into a shorter text instead.");
  }
  return {
    status: "accepted",
    reason,
    description: cleanText(updated, 2_000),
  };
}

export function prepareCouncilAmendmentMerge(input: {
  mergedText: string;
  reason: string;
  amendmentIds: readonly string[];
}): { mergedText: string; reason: string; amendmentIds: string[] } {
  const mergedText = requireCleanText(input.mergedText, 2_000, "Merged proposal text");
  const reason = requireCleanText(input.reason, 500, "Merge reason");
  if (reason.length < 8) throw new Error("The merge reason must contain at least eight characters.");
  const amendmentIds = [...new Set(input.amendmentIds.map(value => value.trim()).filter(Boolean))];
  if (amendmentIds.length < 2 || amendmentIds.length > 10) {
    throw new Error("Choose between two and ten distinct pending amendments to merge.");
  }
  if (amendmentIds.some(id => !/^\d+$/.test(id))) {
    throw new Error("One or more amendment IDs are invalid.");
  }
  return { mergedText, reason, amendmentIds };
}

export function assertCouncilBallotSelection(
  method: CouncilVotingMethod,
  maxChoices: number,
  choices: readonly string[],
  optionKeys: ReadonlySet<string>,
): void {
  if (!choices.length || choices.length > maxChoices
    || new Set(choices).size !== choices.length
    || (method === "single" && choices.length !== 1)) {
    throw new Error("Choose a valid number of distinct ballot options.");
  }
  if (choices.some(choice => !optionKeys.has(choice))) {
    throw new Error("One or more selected ballot options are invalid.");
  }
}

export interface CouncilTallyResult {
  tally: CouncilTallyEntry[];
  rounds: CouncilTallyRound[];
  winnerOptionKey: string | null;
}

export function emptyCouncilTally(options: readonly CouncilBallot[]): CouncilTallyResult {
  return {
    tally: options.map(option => ({
      option_key: option.option_key,
      option_label: option.option_label,
      votes: 0,
    })),
    rounds: [],
    winnerOptionKey: null,
  };
}

export function calculateCouncilTally(
  method: CouncilVotingMethod,
  options: readonly CouncilBallot[],
  votes: readonly { ballot_value: string }[],
): CouncilTallyResult {
  if (method === "ranked") {
    const result = calculateRankedCouncilTally(options, votes);
    return {
      tally: result.tally,
      rounds: result.rounds,
      winnerOptionKey: result.winnerOptionKey,
    };
  }

  const tally = new Map(
    options.map(option => [option.option_key, {
      option_key: option.option_key,
      option_label: option.option_label,
      votes: 0,
    }]),
  );
  for (const vote of votes) {
    try {
      const parsed: unknown = JSON.parse(vote.ballot_value);
      if (!Array.isArray(parsed)) continue;
      for (const key of parsed) {
        if (typeof key === "string") {
          const current = tally.get(key);
          if (current) current.votes += 1;
        }
      }
    } catch {
      continue;
    }
  }

  return { tally: [...tally.values()], rounds: [], winnerOptionKey: null };
}

export function calculateCouncilVotingOutcome(
  method: CouncilVotingMethod,
  options: readonly CouncilBallot[],
  votes: readonly { ballot_value: string }[],
  quorum: number,
): {
  status: "passed" | "failed";
  votes: number;
  quorum: number;
  tally: CouncilTallyEntry[];
  rounds: CouncilTallyRound[];
  winnerOptionKey: string | null;
} {
  const result = calculateCouncilTally(method, options, votes);
  const high = Math.max(0, ...result.tally.map(item => item.votes));
  const leaders = result.tally.filter(item => item.votes === high && high > 0);
  const winnerOptionKey = method === "ranked"
    ? result.winnerOptionKey
    : leaders[0]?.option_key ?? null;
  const hasWinner = method === "ranked" ? winnerOptionKey !== null : leaders.length === 1;
  return {
    status: votes.length >= quorum && hasWinner ? "passed" : "failed",
    votes: votes.length,
    quorum,
    tally: result.tally,
    rounds: result.rounds,
    winnerOptionKey,
  };
}

export function validateCouncilVotingClosure(input: {
  status: string;
  ownerId: string;
  actorId: string;
  canModerate?: boolean;
  automatic?: boolean;
  endsAt: string | null;
  reason?: string;
  now?: number;
}): string {
  if (input.status !== "voting") throw new Error("This proposal is not in its voting phase.");
  if (input.ownerId !== input.actorId && !input.canModerate && !input.automatic) {
    throw new Error("Only the owner or a moderator can close voting.");
  }
  const expired = !input.endsAt || new Date(input.endsAt).getTime() <= (input.now ?? Date.now());
  const reason = input.automatic ? "Voting deadline reached." : (input.reason ?? "").trim();
  if (!expired && reason.length < 8) {
    throw new Error("Closing voting before its deadline requires a reason of at least eight characters.");
  }
  return reason;
}
