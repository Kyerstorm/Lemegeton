import test from "node:test";
import assert from "node:assert/strict";
import {
  assertCouncilBallotSelection,
  assertCouncilCanCancel,
  assertCouncilCanReopen,
  calculateCouncilVotingOutcome,
  createCouncilProposalDraft,
  decideCouncilAmendmentReview,
  getCouncilNextPhaseStatus,
  parseCouncilEvidenceLinks,
  prepareCouncilAmendmentMerge,
  validateCouncilVotingClosure,
  validateCouncilVotingDuration,
  type CouncilStatus,
} from "../../helpers/community/council-domain.js";
import type { CouncilBallot } from "../../helpers/community/council-tally.js";

const options: CouncilBallot[] = [
  { option_key: "yes", option_label: "Yes", position: 0 },
  { option_key: "no", option_label: "No", position: 1 },
];

test("proposal drafts normalise text and enforce voting constraints", () => {
  const draft = createCouncilProposalDraft({
    title: "  Budget  ",
    description: "A proposal",
    options: ["Approve", " approve ", "Reject"],
    votingMethod: "multiple",
    quorum: 3,
  });
  assert.equal(draft.title, "Budget");
  assert.deepEqual(draft.options.map(option => option.label), ["approve", "Reject"]);
  assert.equal(draft.maxChoices, 2);
  assert.throws(() => createCouncilProposalDraft({
    title: "Decision",
    description: "Description",
    options: ["Yes", "No"],
    maxChoices: 2,
  }), /maximum choices/);
  assert.throws(() => createCouncilProposalDraft({
    title: "Decision",
    description: "Description",
    options: ["Yes"],
  }), /between 2 and 10/);
});

test("evidence URLs are de-duplicated and cannot contain credentials or use HTTP", () => {
  assert.deepEqual(
    parseCouncilEvidenceLinks(["https://example.com/a", "https://example.com/a"]),
    ["https://example.com/a"],
  );
  assert.throws(() => parseCouncilEvidenceLinks(["http://example.com"]), /HTTPS/);
  assert.throws(() => parseCouncilEvidenceLinks(["https://user:pass@example.com"]), /credentials/);
});

test("proposal phases only advance through the lifecycle in order", () => {
  assert.equal(getCouncilNextPhaseStatus("review", "deliberation"), "deliberation");
  assert.equal(getCouncilNextPhaseStatus("deliberation", "freeze"), "frozen");
  assert.equal(getCouncilNextPhaseStatus("frozen", "start-voting"), "voting");
  assert.throws(() => getCouncilNextPhaseStatus("voting", "freeze"), /cannot move/);
  for (const status of ["review", "deliberation", "frozen", "voting"] as CouncilStatus[]) {
    assert.doesNotThrow(() => assertCouncilCanCancel(status));
  }
  for (const status of ["passed", "failed", "cancelled"] as CouncilStatus[]) {
    assert.doesNotThrow(() => assertCouncilCanReopen(status));
  }
  assert.throws(() => assertCouncilCanReopen("voting"), /finalized/);
});

test("voting duration and ballot choices are validated independently of persistence", () => {
  assert.equal(validateCouncilVotingDuration(10_080), 10_080);
  assert.throws(() => validateCouncilVotingDuration(0), /1 minute and 7 days/);
  assert.doesNotThrow(() => assertCouncilBallotSelection("single", 1, ["yes"], new Set(["yes", "no"])));
  assert.throws(() => assertCouncilBallotSelection("single", 1, ["yes", "no"], new Set(["yes", "no"])), /distinct ballot options/);
  assert.throws(() => assertCouncilBallotSelection("multiple", 2, ["yes", "yes"], new Set(["yes", "no"])), /distinct ballot options/);
  assert.throws(() => assertCouncilBallotSelection("multiple", 2, ["maybe"], new Set(["yes", "no"])), /invalid/);
});

test("amendment review owns status, authorization and proposal-length invariants", () => {
  const decision = decideCouncilAmendmentReview({
    proposalStatus: "deliberation",
    amendmentStatus: "pending",
    proposalOwnerId: "owner",
    reviewerId: "owner",
    accept: true,
    description: "Original",
    amendment: "Additional terms",
    note: "Reviewed carefully",
  });
  assert.equal(decision.status, "accepted");
  assert.equal(decision.description, "Original\n\nAccepted amendment: Additional terms");
  assert.equal(decideCouncilAmendmentReview({
    proposalStatus: "deliberation",
    amendmentStatus: "pending",
    proposalOwnerId: "owner",
    reviewerId: "moderator",
    canModerate: true,
    accept: false,
    description: "Original",
    amendment: "Change",
    note: "Rejected carefully",
  }).status, "rejected");
  assert.throws(() => decideCouncilAmendmentReview({
    proposalStatus: "voting",
    amendmentStatus: "pending",
    proposalOwnerId: "owner",
    reviewerId: "owner",
    accept: false,
    description: "Original",
    amendment: "Change",
    note: "Rejected carefully",
  }), /deliberation/);
  assert.throws(() => decideCouncilAmendmentReview({
    proposalStatus: "deliberation",
    amendmentStatus: "pending",
    proposalOwnerId: "owner",
    reviewerId: "other",
    accept: true,
    description: "Original",
    amendment: "Change",
    note: "Reviewed carefully",
  }), /proposal owner/);
  assert.throws(() => decideCouncilAmendmentReview({
    proposalStatus: "deliberation",
    amendmentStatus: "pending",
    proposalOwnerId: "owner",
    reviewerId: "owner",
    accept: true,
    description: "x".repeat(1_995),
    amendment: "long amendment",
    note: "Reviewed carefully",
  }), /2,000-character/);
});

test("amendment merges require distinct, bounded, numeric pending amendment IDs", () => {
  assert.deepEqual(prepareCouncilAmendmentMerge({
    mergedText: "Combined text",
    reason: "Combined after review",
    amendmentIds: ["1", "2", "2"],
  }), {
    mergedText: "Combined text",
    reason: "Combined after review",
    amendmentIds: ["1", "2"],
  });
  assert.throws(() => prepareCouncilAmendmentMerge({
    mergedText: "Combined",
    reason: "A sufficient reason",
    amendmentIds: ["1", "1"],
  }), /two and ten/);
  assert.throws(() => prepareCouncilAmendmentMerge({
    mergedText: "Combined",
    reason: "A sufficient reason",
    amendmentIds: ["1", "not-an-id"],
  }), /invalid/);
});

test("early voting closure requires a reason and only owners or moderators may close", () => {
  assert.throws(() => validateCouncilVotingClosure({
    status: "voting",
    ownerId: "owner",
    actorId: "owner",
    endsAt: "2030-01-01T00:00:00.000Z",
    now: Date.parse("2029-01-01T00:00:00.000Z"),
  }), /requires a reason/);
  assert.throws(() => validateCouncilVotingClosure({
    status: "voting",
    ownerId: "owner",
    actorId: "member",
    endsAt: "2020-01-01T00:00:00.000Z",
    now: Date.parse("2030-01-01T00:00:00.000Z"),
  }), /owner or a moderator/);
  assert.equal(validateCouncilVotingClosure({
    status: "voting",
    ownerId: "owner",
    actorId: "owner",
    automatic: true,
    endsAt: "2020-01-01T00:00:00.000Z",
    now: Date.parse("2030-01-01T00:00:00.000Z"),
  }), "Voting deadline reached.");
});

test("voting outcome enforces quorum and a unique winner", () => {
  const passed = calculateCouncilVotingOutcome(
    "single",
    options,
    [{ ballot_value: '["yes"]' }, { ballot_value: '["yes"]' }, { ballot_value: '["no"]' }],
    3,
  );
  assert.equal(passed.status, "passed");
  assert.equal(passed.winnerOptionKey, "yes");
  assert.equal(passed.tally[0]?.votes, 2);
  assert.equal(calculateCouncilVotingOutcome(
    "single",
    options,
    [{ ballot_value: '["yes"]' }, { ballot_value: '["no"]' }],
    3,
  ).status, "failed");
  assert.equal(calculateCouncilVotingOutcome(
    "single",
    options,
    [{ ballot_value: '["yes"]' }, { ballot_value: '["no"]' }],
    0,
  ).status, "failed");
});
