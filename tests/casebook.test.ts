import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { closeDatabase, initDatabase } from "../src/utility/database/libsql/database.js";
import {
  addCasebookEntity, addCasebookEvent, addCasebookEvidence, addCasebookHint, addCasebookRelationship,
  addCasebookSolutionPath, closeCasebookCase, createCasebookCase, createCasebookReport,
  createCasebookTeam, discoverCasebookEvidence, editCasebookEvidence, getCasebookCase, getRevealedCasebookSolution,
  joinCasebookTeam, listCasebookCases, listCasebookEvidenceRevisions, previewCasebookCase,
  publishCasebookCase, requestNextCasebookHint, revealCasebookSolution, reviewCasebookReport,
  rollbackCasebookEvidence, submitCasebookTheory,
} from "../helpers/community/casebook.js";

const guildId = "111111111111111111";
const otherGuild = "999999999999999999";
const ownerId = "222222222222222222";
const alpha = "333333333333333333";
const beta = "444444444444444444";
const gamma = "555555555555555555";
const secret = "casebook-test-solution-secret-with-more-than-thirty-two-bytes";

async function withCasebookDatabase(prefix: string, run: () => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
  try {
    await run();
  } finally {
    await closeDatabase();
    await rm(directory, { recursive: true, force: true });
  }
}
async function createCase(title: string): Promise<string> {
  return createCasebookCase({
    guildId, authorId: ownerId, title, premise: "A wholly fictional mystery set in an invented archive.",
    solution: "The fictional archivist moved the manuscript into a protected storage room.",
    solutionSecret: secret, fictionalConfirmed: true,
  });
}

test("Casebook validates fictional cases, conditional evidence, graph links and chronological events", async () => {
  await withCasebookDatabase("lemegeton-casebook-structure-", async () => {
    await assert.rejects(() => createCasebookCase({
      guildId, authorId: ownerId, title: "Unconfirmed case", premise: "Invented story.",
      solution: "Invented answer.", solutionSecret: secret, fictionalConfirmed: false,
    }), /fictional-only/);

    const caseId = await createCase("The Vanishing Manuscript");
    const root = await addCasebookEvidence({
      guildId, caseId, authorId: ownerId, title: "Starting clue",
      description: "An invented ledger shows a temporary archive transfer.", redHerring: true,
    });
    const second = await addCasebookEvidence({
      guildId, caseId, authorId: ownerId, title: "Transfer record",
      description: "A fictional signature confirms the destination.", unlockMode: "all",
      requiredEvidenceIds: [root],
    });
    const third = await addCasebookEvidence({
      guildId, caseId, authorId: ownerId, title: "Storage note",
      description: "The fictional room number appears in a note.", unlockMode: "all",
      requiredEvidenceIds: [second],
    });
    const alternative = await addCasebookEvidence({
      guildId, caseId, authorId: ownerId, title: "Witness note",
      description: "A second route identifies the fictional storage room.", unlockMode: "any",
      requiredEvidenceIds: [second, third],
    });

    const suspect = await addCasebookEntity({
      guildId, caseId, authorId: ownerId, entityType: "suspect", name: "Mira Vale",
      description: "An invented archivist who maintained the collection.",
    });
    const location = await addCasebookEntity({
      guildId, caseId, authorId: ownerId, entityType: "location", name: "North Archive",
      description: "A fictional room in the invented archive.",
    });
    const relationship = await addCasebookRelationship({
      guildId, caseId, authorId: ownerId, sourceEntityId: suspect, targetEntityId: location,
      relationshipType: "supervised", description: "The archivist was assigned to the room.",
      evidenceIds: [second],
    });
    const event = await addCasebookEvent({
      guildId, caseId, authorId: ownerId, occurredAt: "Day 3, 14:00",
      title: "Temporary transfer", description: "The fictional item was moved to storage.",
      requiredEvidenceIds: [second],
    });
    const hint = await addCasebookHint({
      guildId, caseId, authorId: ownerId, title: "Look at the records",
      content: "Compare the fictional transfer ledger with the storage note.",
    });
    await addCasebookSolutionPath({
      guildId, caseId, authorId: ownerId, pathName: "Alternative explanation",
      solution: "A second fictional character moved the manuscript for restoration.",
      solutionSecret: secret, evidenceIds: [third, alternative],
    });

    const preview = await previewCasebookCase({ guildId, caseId, authorId: ownerId });
    assert.deepEqual(preview.issues, []);
    assert.equal(preview.evidence.length, 4);
    assert.equal(preview.relationships[0]?.id, relationship);
    assert.equal(preview.events[0]?.id, event);

    await publishCasebookCase({ guildId, caseId, authorId: ownerId });
    const memberView = await getCasebookCase(guildId, caseId, alpha);
    assert.equal(memberView?.evidence.length, 1);
    assert.equal(memberView?.evidence[0]?.is_red_herring, null);
    assert.deepEqual(memberView?.discoverableEvidence.map(item => item.id), [second]);
    assert.equal(memberView?.relationships.length, 0);
    assert.equal(memberView?.events.length, 0);

    await assert.rejects(() => discoverCasebookEvidence({
      guildId, caseId, evidenceId: third, userId: alpha,
    }), /prerequisite clues/);
    await discoverCasebookEvidence({ guildId, caseId, evidenceId: second, userId: alpha });
    const next = await getCasebookCase(guildId, caseId, alpha);
    assert.ok(next?.discoverableEvidence.some(item => item.id === third));
    assert.ok(next?.discoverableEvidence.some(item => item.id === alternative));
    assert.equal(next?.relationships[0]?.id, relationship);
    assert.equal(next?.events[0]?.id, event);

    await discoverCasebookEvidence({ guildId, caseId, evidenceId: alternative, userId: alpha });
    const another = await getCasebookCase(guildId, caseId, alpha);
    assert.ok(another?.evidence.some(item => item.id === alternative));
    assert.equal(await getCasebookCase(otherGuild, caseId, alpha), null);
    assert.equal((await getCasebookCase(guildId, caseId, alpha + "0"))?.viewerTeamId, null);

    const revealedHint = await requestNextCasebookHint({ guildId, caseId, userId: alpha });
    assert.equal(revealedHint?.id, hint);
    assert.equal((await getCasebookCase(guildId, caseId, alpha))?.hints[0]?.id, hint);
  });
});

test("Casebook shares theories with real team members while keeping other teams and private boards separate", async () => {
  await withCasebookDatabase("lemegeton-casebook-teams-", async () => {
    const caseId = await createCase("The Clockwork Gallery");
    const clue = await addCasebookEvidence({
      guildId, caseId, authorId: ownerId, title: "Gallery schedule",
      description: "An invented schedule lists the gallery's opening times.",
    });
    await publishCasebookCase({ guildId, caseId, authorId: ownerId });

    const alphaTeam = await createCasebookTeam({ guildId, caseId, userId: alpha, name: "Silver Key" });
    await joinCasebookTeam({ guildId, caseId, teamId: alphaTeam, userId: beta });
    const betaTeam = await createCasebookTeam({ guildId, caseId, userId: gamma, name: "Blue Lantern" });
    await submitCasebookTheory({
      guildId, caseId, userId: alpha, teamId: alphaTeam,
      theory: "The fictional caretaker had access to the side entrance.", citedEvidenceIds: [clue],
    });
    await submitCasebookTheory({
      guildId, caseId, userId: gamma, teamId: betaTeam,
      theory: "The fictional visitor used the public gallery entrance.", citedEvidenceIds: [clue],
    });
    await submitCasebookTheory({
      guildId, caseId, userId: beta,
      theory: "A separate personal theory unrelated to the team board.", citedEvidenceIds: [clue],
    });

    const alphaView = await getCasebookCase(guildId, caseId, alpha);
    const betaView = await getCasebookCase(guildId, caseId, beta);
    const gammaView = await getCasebookCase(guildId, caseId, gamma);
    const ownerView = await getCasebookCase(guildId, caseId, ownerId);
    assert.equal(alphaView?.viewerTeamId, alphaTeam);
    assert.equal(alphaView?.theories.length, 1);
    assert.equal(alphaView?.theories[0]?.author_id, alpha);
    assert.equal(betaView?.theories.length, 2);
    assert.ok(betaView?.theories.some(theory => theory.team_key === "member:" + beta));
    assert.ok(betaView?.theories.some(theory => theory.team_key === "team:" + alphaTeam));
    assert.equal(gammaView?.theories.length, 1);
    assert.equal(ownerView?.theories.length, 3);
    assert.equal(alphaView?.teams.find(team => team.id === betaTeam)?.is_mine, false);
    await assert.rejects(() => joinCasebookTeam({
      guildId: otherGuild, caseId, teamId: alphaTeam, userId: beta,
    }), /published/);
  });
});

test("Casebook edits are revisioned, reports can hide content, and solutions require an explicit release", async () => {
  await withCasebookDatabase("lemegeton-casebook-moderation-", async () => {
    const caseId = await createCase("The Sealed Observatory");
    const evidence = await addCasebookEvidence({
      guildId, caseId, authorId: ownerId, title: "Observation record",
      description: "The original fictional observatory record.",
    });
    await publishCasebookCase({ guildId, caseId, authorId: ownerId });

    await editCasebookEvidence({
      guildId, caseId, evidenceId: evidence, authorId: ownerId,
      title: "Corrected observation", description: "The corrected fictional record.", redHerring: false,
    });
    const revisions = await listCasebookEvidenceRevisions({ guildId, caseId, evidenceId: evidence, authorId: ownerId });
    assert.equal(revisions.length, 1);
    assert.equal(revisions[0]?.title, "Observation record");
    await rollbackCasebookEvidence({
      guildId, caseId, evidenceId: evidence, revisionId: revisions[0]!.id, authorId: ownerId,
    });
    assert.equal((await getCasebookCase(guildId, caseId, ownerId))?.evidence[0]?.title, "Observation record");

    const reportId = await createCasebookReport({
      guildId, caseId, targetType: "evidence", targetId: evidence, reporterId: alpha,
      reason: "This fictional clue needs moderator review.",
    });
    await reviewCasebookReport({
      guildId, caseId, reportId, reviewerId: beta, decision: "hide",
      reason: "Hidden after review.", canModerate: true,
    });
    assert.equal((await getCasebookCase(guildId, caseId, alpha))?.evidence.length, 0);
    assert.equal((await getCasebookCase(guildId, caseId, ownerId))?.evidence.length, 1);
    assert.ok((await getCasebookCase(guildId, caseId, beta, true))?.evidence[0]?.is_hidden);

    await closeCasebookCase({ guildId, caseId, actorId: ownerId });
    assert.equal(await getRevealedCasebookSolution({ guildId, caseId, solutionSecret: secret }), null);
    await assert.rejects(() => revealCasebookSolution({
      guildId, caseId, actorId: alpha, solutionSecret: secret,
    }), /Only the case author/);
    const released = await revealCasebookSolution({
      guildId, caseId, actorId: ownerId, solutionSecret: secret,
    });
    assert.match(released, /protected storage room/);
    const memberSolution = await getRevealedCasebookSolution({ guildId, caseId, solutionSecret: secret });
    assert.match(memberSolution ?? "", /protected storage room/);
    assert.match(memberSolution ?? "", /Alternative explanation/);
    assert.equal(await getRevealedCasebookSolution({ guildId: otherGuild, caseId, solutionSecret: secret }), null);
  });
});


test("Casebook moderators can hide a reported case without exposing it through the member browser", async () => {
  await withCasebookDatabase("lemegeton-casebook-hide-case-", async () => {
    const caseId = await createCase("The Hidden Observatory");
    await addCasebookEvidence({
      guildId, caseId, authorId: ownerId, title: "Observatory log",
      description: "An invented entry from the fictional observatory.",
    });
    await publishCasebookCase({ guildId, caseId, authorId: ownerId });
    const reportId = await createCasebookReport({
      guildId, caseId, targetType: "case", targetId: caseId, reporterId: alpha,
      reason: "This fictional case needs a moderator review.",
    });
    await reviewCasebookReport({
      guildId, caseId, reportId, reviewerId: beta, decision: "hide",
      reason: "Hidden from normal members pending further review.", canModerate: true,
    });
    assert.equal(await getCasebookCase(guildId, caseId, alpha), null);
    assert.ok((await getCasebookCase(guildId, caseId, ownerId))?.case.is_hidden);
    assert.ok((await getCasebookCase(guildId, caseId, beta, true))?.case.is_hidden);
    assert.equal((await listCasebookCases(guildId, alpha)).some(item => item.id === caseId), false);
    assert.ok((await listCasebookCases(guildId, ownerId)).some(item => item.id === caseId));
    assert.ok((await listCasebookCases(guildId, beta, true)).some(item => item.id === caseId));
    await closeCasebookCase({ guildId, caseId, actorId: ownerId });
    await assert.rejects(() => revealCasebookSolution({
      guildId, caseId, actorId: ownerId, solutionSecret: secret,
    }), /visible and closed/);
    assert.equal(await getRevealedCasebookSolution({
      guildId, caseId, solutionSecret: secret,
    }), null);
  });
});
