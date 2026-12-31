import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { closeDatabase, initDatabase, query } from "../utility/database/libsql/database.js";
import { loadConfig } from "../../helpers/runtime/config.js";
import { ExchangeCommand } from "../commands/exchange.js";
import {
  addExchangeCandidate, addExchangeClarification, closeExchangeRequest, createExchangeRequest,
  deleteExchangeRequest, findSimilarExchangeRequests, getExchangeCandidateReport, getExchangeRequest,
  listExchangeCandidateReports, listExchangeRequests, normalizeExchangeCategories,
  parseExchangeClosingDate, rateExchangeCandidate, removeExchangeCandidate, reportExchangeCandidate,
  reviewExchangeCandidateReport, setExchangeCandidateShortlist, setExchangeRequestClosingDate,
  setExchangeRequestVisibility, setExchangeRequestAudienceRoles, reopenExchangeRequest,
  getExternalExchangeRequest, getExternalExchangeRequestReport, isExchangeExternalDiscoveryEnabled,
  listExternalExchangeRequests, listExternalExchangeRequestReports, reportExternalExchangeRequest,
  reviewExternalExchangeRequestReport, setExchangeGuildExternalDiscovery, setExchangeRequestExternalSharing,
} from "../../helpers/community/exchange.js";

test("Exchange categories normalize to a bounded list and closing times require an explicit future offset", () => {
  assert.equal(normalizeExchangeCategories("Anime, manga; ANIME"), "anime,manga");
  assert.equal(normalizeExchangeCategories(""), null);
  assert.throws(() => normalizeExchangeCategories("anime,manga,book,webnovel,music,game"), /no more than five/);
  assert.throws(() => normalizeExchangeCategories("anime,unknown"), /Unsupported media category/);

  const future = new Date(Date.now() + 60 * 60_000).toISOString();
  assert.equal(parseExchangeClosingDate(future), future);
  assert.equal(parseExchangeClosingDate(""), null);
  assert.throws(() => parseExchangeClosingDate("2030-01-05T12:30"), /explicit UTC offset/);
  assert.throws(() => parseExchangeClosingDate("2031-02-29T12:30Z"), /real calendar date/);
  assert.throws(() => parseExchangeClosingDate("2030-01-05T12:30+15:00"), /UTC offset/);
  assert.throws(() => parseExchangeClosingDate("2000-01-05T12:30Z"), /at least one minute/);
});

test("Exchange deadlines filter discovery and block late submissions; owners can delete their requests", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-exchange-deadlines-"));
  await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
  try {
    const guildId = "111111111111111111";
    const ownerId = "222222222222222222";
    const contributorId = "333333333333333333";
    const requestId = await createExchangeRequest({
      guildId, ownerId, title: "Multi-category request", description: "Looking for compatible media.",
      mediaCategory: "Anime, Manga, anime",
    });
    const anotherId = await createExchangeRequest({
      guildId, ownerId: "444444444444444444", title: "Printed fiction", description: "A translated novella.",
      mediaCategory: "Light Novel",
    });
    const candidateId = await addExchangeCandidate({
      guildId, requestId, submittedBy: contributorId, title: "Existing suggestion",
      sourceUrl: "https://example.com/suggestion", explanation: "Fits both requested categories.",
    });
    const deadline = new Date(Date.now() + 60 * 60_000).toISOString();
    await setExchangeRequestClosingDate({ guildId, requestId, ownerId, closesAt: deadline });
    const request = await getExchangeRequest(guildId, requestId, ownerId);
    assert.equal(request?.request.media_category, "anime,manga");
    assert.equal(request?.request.closes_at, deadline);
    assert.equal((await listExchangeRequests(guildId, 15, contributorId, "anime")).some(item => item.id === requestId), true);
    assert.equal((await listExchangeRequests(guildId, 15, contributorId, "manga")).some(item => item.id === requestId), true);
    assert.equal((await listExchangeRequests(guildId, 15, contributorId, "light novel")).some(item => item.id === anotherId), true);
    assert.equal((await listExchangeRequests(guildId, 15, contributorId, "book")).length, 0);

    await query("UPDATE exchange_requests SET closes_at=$1 WHERE id=$2 AND guild_id=$3", [
      "2000-01-05T12:30:00.000Z", requestId, guildId,
    ]);
    assert.equal((await listExchangeRequests(guildId, 15, contributorId, "anime")).some(item => item.id === requestId), false);
    assert.equal((await getExchangeRequest(guildId, requestId, ownerId))?.request.closes_at, "2000-01-05T12:30:00.000Z");
    await assert.rejects(() => addExchangeCandidate({
      guildId, requestId, submittedBy: contributorId, title: "Late suggestion",
      sourceUrl: "https://example.com/late", explanation: "This arrived after the deadline.",
    }), /open request is not available/);
    await assert.rejects(() => addExchangeClarification({
      guildId, requestId, authorId: contributorId, message: "Late clarification.",
    }), /no longer available/);
    await assert.rejects(() => setExchangeCandidateShortlist({
      guildId, requestId, candidateId, ownerId, shortlisted: false,
    }), /Only the request owner/);
    await assert.rejects(() => rateExchangeCandidate({
      guildId, requestId, candidateId, ownerId, feedback: "good_match",
    }), /Only the request owner/);
    await assert.rejects(() => reportExchangeCandidate({
      guildId, requestId, candidateId, reportedBy: "555555555555555555", reason: "A late report.",
    }), /not available/);
    await assert.rejects(() => setExchangeRequestClosingDate({
      guildId, requestId, ownerId, closesAt: null,
    }), /active request/);
    await assert.rejects(() => deleteExchangeRequest({
      guildId, requestId, ownerId: contributorId,
    }), /Only the request owner/);
    await assert.rejects(() => deleteExchangeRequest({
      guildId: "999999999999999999", requestId, ownerId,
    }), /Only the request owner/);

    await deleteExchangeRequest({ guildId, requestId, ownerId });
    assert.equal(await getExchangeRequest(guildId, requestId, ownerId), null);
    const remainingCandidates = await query<{ id: string }>(
      "SELECT id::text AS id FROM exchange_candidates WHERE id=$1 AND guild_id=$2",
      [candidateId,guildId],
    );
    assert.equal(remainingCandidates.length, 0);
  } finally {
    await closeDatabase();
    await rm(directory, { recursive: true, force: true });
  }
});

test("exchange requests and recommendations stay in their guild", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-exchange-"));
  await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
  try {
    const requestId = await createExchangeRequest({
      guildId: "111111111111111111", ownerId: "222222222222222222",
      title: "Short science fiction", description: "Looking for a short science fiction story.",
      mediaCategory: "book", preferences: "Standalone, thoughtful", exclusions: "No long series",
    });
    const candidateId = await addExchangeCandidate({
      guildId: "111111111111111111", requestId, submittedBy: "333333333333333333",
      title: "Example story", sourceUrl: "https://example.com/story",
      explanation: "A compact standalone with a similar theme.", caveat: "More reflective than action-focused.",
    });
    assert.equal((await getExchangeRequest("222222222222222222", requestId)), null);
    assert.equal((await listExchangeRequests("222222222222222222")).length, 0);
    await assert.rejects(() => setExchangeCandidateShortlist({
      guildId: "111111111111111111", requestId, candidateId,
      ownerId: "333333333333333333", shortlisted: true,
    }), /Only the request owner/);
    await setExchangeCandidateShortlist({
      guildId: "111111111111111111", requestId, candidateId,
      ownerId: "222222222222222222", shortlisted: true,
    });
    assert.equal((await getExchangeRequest("111111111111111111", requestId))?.candidates[0]?.is_shortlisted, 1);
    await assert.rejects(() => closeExchangeRequest({
      guildId: "111111111111111111", requestId, actorId: "333333333333333333",
    }), /Only the request owner/);
    await closeExchangeRequest({ guildId: "111111111111111111", requestId, actorId: "222222222222222222", solved: true });
    assert.equal((await listExchangeRequests("111111111111111111")).length, 0);
  } finally {
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});

test("Exchange visibility, provider feedback, clarifications and reports stay guild-scoped", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-exchange-workflow-"));
  await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
  try {
    const requestId = await createExchangeRequest({
      guildId: "111111111111111111",
      ownerId: "222222222222222222",
      title: "Short science fiction",
      description: "A thoughtful standalone short story.",
      mediaCategory: "book",
    });
    const candidateId = await addExchangeCandidate({
      guildId: "111111111111111111",
      requestId,
      submittedBy: "333333333333333333",
      title: "The Example",
      sourceUrl: "https://example.com/example",
      explanation: "It is short, standalone and thematically similar.",
    });

    const duplicateRequestId = await createExchangeRequest({
      guildId: "111111111111111111",
      ownerId: "777777777777777777",
      title: "Short science fiction",
      description: "A second request with a similar title.",
    });
    const suggestions = await findSimilarExchangeRequests({
      guildId: "111111111111111111",
      viewerId: "444444444444444444",
      title: "Short science fiction",
      excludeRequestId: requestId,
    });
    assert.equal(suggestions.length, 1);
    assert.equal(suggestions[0]?.id, duplicateRequestId);

    await addExchangeClarification({
      guildId: "111111111111111111",
      requestId,
      authorId: "333333333333333333",
      candidateId,
      message: "Would a translated edition still fit?",
    });
    const ownerView = await getExchangeRequest("111111111111111111", requestId, "222222222222222222");
    assert.equal(ownerView?.clarifications.length, 1);
    assert.equal(ownerView?.clarifications[0]?.message, "Would a translated edition still fit?");
    for (let index = 1; index < 10; index += 1) {
      await addExchangeClarification({
        guildId: "111111111111111111",
        requestId,
        authorId: "333333333333333333",
        message: "Follow-up " + index,
      });
    }
    await assert.rejects(() => addExchangeClarification({
      guildId: "111111111111111111",
      requestId,
      authorId: "333333333333333333",
      message: "The eleventh clarification should be rate limited.",
    }), /no longer available/);

    await rateExchangeCandidate({
      guildId: "111111111111111111",
      requestId,
      candidateId,
      ownerId: "222222222222222222",
      feedback: "good_match",
    });
    assert.equal((await getExchangeRequest("111111111111111111", requestId, "222222222222222222"))?.candidates[0]?.owner_feedback, "good_match");
    await assert.rejects(() => rateExchangeCandidate({
      guildId: "111111111111111111",
      requestId,
      candidateId,
      ownerId: "333333333333333333",
      feedback: "not_match",
    }), /Only the request owner/);

    const reportId = await reportExchangeCandidate({
      guildId: "111111111111111111",
      requestId,
      candidateId,
      reportedBy: "444444444444444444",
      reason: "This recommendation is unrelated to the request.",
    });
    await assert.rejects(() => reportExchangeCandidate({
      guildId: "111111111111111111",
      requestId,
      candidateId,
      reportedBy: "444444444444444444",
      reason: "Duplicate report.",
    }), /already been reported/);
    const reports = await listExchangeCandidateReports("111111111111111111");
    assert.equal(reports.length, 1);
    assert.equal((await getExchangeCandidateReport("222222222222222222", reportId)), null);
    await assert.rejects(() => reviewExchangeCandidateReport({
      guildId: "111111111111111111",
      reportId,
      reviewerId: "444444444444444444",
      decision: "dismissed",
    }), /cannot review their own/);
    assert.equal(await reviewExchangeCandidateReport({
      guildId: "111111111111111111",
      reportId,
      reviewerId: "555555555555555555",
      decision: "reviewed",
      reviewNote: "The source was checked and the recommendation is still available.",
    }), true);
    const reviewedReport = await getExchangeCandidateReport("111111111111111111", reportId);
    assert.equal(reviewedReport?.status, "reviewed");
    assert.equal(reviewedReport?.reviewed_by, "555555555555555555");
    assert.ok(reviewedReport?.reviewed_at);
    assert.equal(reviewedReport?.review_note, "The source was checked and the recommendation is still available.");
    assert.equal((await listExchangeCandidateReports("111111111111111111")).length, 0);

    await setExchangeRequestVisibility({
      guildId: "111111111111111111",
      requestId,
      ownerId: "222222222222222222",
      visibility: "restricted",
    });
    assert.equal(await getExchangeRequest("111111111111111111", requestId, "333333333333333333"), null);
    assert.equal((await listExchangeRequests("111111111111111111", 15, "333333333333333333")).length, 0);
    assert.ok(await getExchangeRequest("111111111111111111", requestId, "222222222222222222"));
    await assert.rejects(() => addExchangeCandidate({
      guildId: "111111111111111111",
      requestId,
      submittedBy: "333333333333333333",
      title: "Hidden request attempt",
      sourceUrl: "https://example.com/hidden",
      explanation: "Attempt to submit into a restricted request.",
    }), /not found in this server/);
    await assert.rejects(() => setExchangeRequestVisibility({
      guildId: "111111111111111111",
      requestId,
      ownerId: "333333333333333333",
      visibility: "guild",
    }), /Only the owner/);
    await removeExchangeCandidate({
      guildId: "111111111111111111",
      requestId,
      candidateId,
      actorId: "555555555555555555",
      canModerate: true,
    });
    assert.equal((await getExchangeRequest("111111111111111111", requestId, "222222222222222222"))?.candidates.length, 0);
  } finally {
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});


test("Exchange request browsing paginates without skipping or duplicating visible requests", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-exchange-pages-"));
  await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
  try {
    const guildId = "111111111111111111";
    const ownerId = "222222222222222222";
    for (let index = 0; index < 17; index++) {
      await createExchangeRequest({
        guildId,
        ownerId,
        title: "Pagination request " + String(index + 1).padStart(2, "0"),
        description: "A request used to verify deterministic Exchange browse pagination.",
      });
    }

    const firstPage = await listExchangeRequests(guildId, 16, ownerId, "all", [], false, 0);
    const secondPage = await listExchangeRequests(guildId, 16, ownerId, "all", [], false, 15);
    assert.equal(firstPage.length, 16);
    assert.equal(secondPage.length, 2);
    assert.equal(firstPage[15]?.id, secondPage[0]?.id);

    const visibleFirstPage = firstPage.slice(0, 15);
    const visibleSecondPage = secondPage.slice(0, 15);
    assert.equal(visibleFirstPage.length, 15);
    assert.equal(visibleSecondPage.length, 2);
    assert.equal(new Set([...visibleFirstPage, ...visibleSecondPage].map(request => request.id)).size, 17);
    assert.ok(visibleFirstPage.every((request, index) => request.title === "Pagination request " + String(index + 1).padStart(2, "0")));
  } finally {
    await closeDatabase();
    await rm(directory, { recursive: true, force: true });
  }
});

test("Exchange enforces role-restricted audiences and supports complete request matching and reopen flows", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-exchange-audience-"));
  await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
  try {
    const guildId = "111111111111111111";
    const ownerId = "222222222222222222";
    const contributorId = "333333333333333333";
    const outsiderId = "444444444444444444";
    const audienceRoleId = "555555555555555555";

    const restrictedId = await createExchangeRequest({
      guildId,
      ownerId,
      title: "A short hopeful fantasy",
      description: "Recommend a completed fantasy story with a hopeful ending.",
      mediaCategory: "book, light novel",
      preferences: "Character-driven and complete",
      exclusions: "Avoid grim endings",
      lengthConstraints: "Under 300 pages",
      complexityConstraints: "Accessible prose",
      examplesLiked: "A Wizard of Earthsea",
      examplesAvoided: "Bleak tragedy",
      visibility: "restricted",
    });
    const generalId = await createExchangeRequest({
      guildId,
      ownerId,
      title: "Open music request",
      description: "Instrumental music for reading.",
      mediaCategory: "music",
    });

    await setExchangeRequestAudienceRoles({
      guildId, requestId: restrictedId, ownerId, roleIds: [audienceRoleId],
    });
    const ownerView = await getExchangeRequest(guildId, restrictedId, ownerId);
    assert.equal(ownerView?.request.length_constraints, "Under 300 pages");
    assert.equal(ownerView?.request.complexity_constraints, "Accessible prose");
    assert.equal(ownerView?.request.examples_liked, "A Wizard of Earthsea");
    assert.equal(ownerView?.request.examples_avoided, "Bleak tragedy");
    assert.deepEqual(ownerView?.audienceRoleIds, [audienceRoleId]);
    assert.equal(await getExchangeRequest(guildId, restrictedId, outsiderId), null);
    assert.ok(await getExchangeRequest(guildId, restrictedId, contributorId, [audienceRoleId]));

    const visible = await listExchangeRequests(guildId, 15, contributorId, "all", [audienceRoleId]);
    assert.ok(visible.some(request => request.id === restrictedId));
    const hidden = await listExchangeRequests(guildId, 15, outsiderId);
    assert.equal(hidden.some(request => request.id === restrictedId), false);

    await assert.rejects(() => addExchangeCandidate({
      guildId,
      requestId: restrictedId,
      submittedBy: outsiderId,
      title: "Unapproved recommendation",
      sourceUrl: "https://example.com/work",
      explanation: "This should not be accepted from outside the audience.",
    }), /not available/);
    const candidateId = await addExchangeCandidate({
      guildId,
      requestId: restrictedId,
      submittedBy: contributorId,
      title: "A hopeful fantasy",
      sourceUrl: "https://example.com/work",
      explanation: "It is complete and character-driven.",
      matchedPreferences: "Complete story with character focus",
      caveat: "The prose is slightly older.",
      viewerRoleIds: [audienceRoleId],
    });
    const detail = await getExchangeRequest(guildId, restrictedId, ownerId);
    assert.equal(detail?.candidates[0]?.matched_preferences, "Complete story with character focus");
    assert.equal(detail?.candidates[0]?.caveat, "The prose is slightly older.");

    await assert.rejects(() => addExchangeClarification({
      guildId, requestId: restrictedId, authorId: outsiderId, message: "Can I contribute?",
    }), /not available/);
    await addExchangeClarification({
      guildId, requestId: restrictedId, authorId: contributorId,
      message: "Does the request accept translated editions?", viewerRoleIds: [audienceRoleId],
    });
    await assert.rejects(() => reportExchangeCandidate({
      guildId, requestId: restrictedId, candidateId, reportedBy: outsiderId, reason: "Not eligible",
    }), /not available/);
    await rateExchangeCandidate({
      guildId, requestId: restrictedId, candidateId, ownerId, feedback: "good_match",
    });

    const needsHelp = await listExchangeRequests(guildId, 15, contributorId, "all", [audienceRoleId], true);
    assert.equal(needsHelp.some(request => request.id === restrictedId), false);
    assert.ok(needsHelp.some(request => request.id === generalId));

    await closeExchangeRequest({ guildId, requestId: restrictedId, actorId: ownerId, solved: true });
    assert.equal((await getExchangeRequest(guildId, restrictedId, ownerId))?.request.status, "solved");
    await reopenExchangeRequest({ guildId, requestId: restrictedId, ownerId });
    assert.equal((await getExchangeRequest(guildId, restrictedId, ownerId))?.request.status, "open");

    await query("UPDATE exchange_requests SET closes_at=datetime('now','-1 minute') WHERE id=$1 AND guild_id=$2", [generalId,guildId]);
    await setExchangeRequestClosingDate({
      guildId, requestId: generalId, ownerId, closesAt: new Date(Date.now() + 60 * 60_000).toISOString(),
    });
    assert.ok((await getExchangeRequest(guildId, generalId, ownerId))?.request.closes_at);
    await query("UPDATE exchange_requests SET closes_at=datetime('now','-1 minute') WHERE id=$1 AND guild_id=$2", [generalId,guildId]);
    await closeExchangeRequest({ guildId, requestId: generalId, actorId: ownerId, solved: false });
    await reopenExchangeRequest({ guildId, requestId: generalId, ownerId });
    const reopened = await getExchangeRequest(guildId, generalId, ownerId);
    assert.equal(reopened?.request.status, "open");
    assert.equal(reopened?.request.closes_at, null);
  } finally {
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});

test("Exchange cross-guild sharing requires origin and destination opt-in plus owner consent", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-exchange-cross-guild-"));
  await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
  try {
    const sourceGuild = "111111111111111111";
    const destinationGuild = "222222222222222222";
    const secondDestinationGuild = "333333333333333333";
    const ownerId = "444444444444444444";
    const reporterId = "555555555555555555";
    const moderatorId = "666666666666666666";
    const requestId = await createExchangeRequest({
      guildId: sourceGuild,
      ownerId,
      title: "Standalone fantasy",
      description: "A standalone fantasy story with a complete ending.",
      mediaCategory: "book, webnovel",
      preferences: "Strong worldbuilding",
      exclusions: "Avoid unfinished serials",
    });

    assert.equal(await isExchangeExternalDiscoveryEnabled(sourceGuild), false);
    assert.equal(await listExternalExchangeRequests(destinationGuild).then(rows => rows.length), 0);
    await assert.rejects(() => setExchangeRequestExternalSharing({
      guildId: sourceGuild, requestId, ownerId, enabled: true,
    }), /must enable cross-server/);

    await assert.rejects(() => setExchangeGuildExternalDiscovery({
      guildId: sourceGuild, actorId: moderatorId, enabled: true, canManageGuild: false,
    }), /Manage Server permission/);
    await setExchangeGuildExternalDiscovery({
      guildId: sourceGuild, actorId: moderatorId, enabled: true, canManageGuild: true,
    });
    await setExchangeRequestExternalSharing({ guildId: sourceGuild, requestId, ownerId, enabled: true });

    assert.equal((await listExternalExchangeRequests(destinationGuild)).length, 0);
    await setExchangeGuildExternalDiscovery({
      guildId: destinationGuild, actorId: moderatorId, enabled: true, canManageGuild: true,
    });
    await setExchangeGuildExternalDiscovery({
      guildId: secondDestinationGuild, actorId: moderatorId, enabled: true, canManageGuild: true,
    });

    const shared = await listExternalExchangeRequests(destinationGuild);
    assert.equal(shared.length, 1);
    assert.equal(shared[0]?.id, requestId);
    assert.equal(shared[0]?.description, "A standalone fantasy story with a complete ending.");
    assert.equal("guild_id" in (shared[0] ?? {}), false);
    assert.equal("owner_id" in (shared[0] ?? {}), false);
    const opened = await getExternalExchangeRequest(destinationGuild, requestId);
    assert.equal(opened?.title, "Standalone fantasy");
    assert.equal("guild_id" in (opened ?? {}), false);
    assert.equal("owner_id" in (opened ?? {}), false);
    assert.equal((await listExternalExchangeRequests(destinationGuild, 15, "book")).length, 1);
    assert.equal((await listExternalExchangeRequests(destinationGuild, 15, "anime")).length, 0);

    const command = new ExchangeCommand(loadConfig({
      ...process.env,
      DISCORD_TOKEN: "test-discord-token",
      BOT_ID: "123456789012345678",
      EXPEDITION_ANSWER_SECRET: "e".repeat(32),
      CASEBOOK_SOLUTION_SECRET: "c".repeat(32),
    }));
    type EmbedPayload = { embeds: Array<{ toJSON(): { description?: string } }> };
    type ExchangePresentation = {
      externalBrowsePayload(guildId: string): Promise<EmbedPayload>;
      externalReportQueuePayload(guildId: string): Promise<EmbedPayload>;
      externalReportDetailPayload(report: NonNullable<Awaited<ReturnType<typeof getExternalExchangeRequestReport>>>): EmbedPayload;
    };
    const presentation = command as unknown as ExchangePresentation;
    const sharedDescription = (await presentation.externalBrowsePayload(destinationGuild)).embeds[0]?.toJSON().description ?? "";
    assert.ok(sharedDescription.includes("\n"));
    assert.equal(sharedDescription.includes(String.raw`\n`), false);

    const reportId = await reportExternalExchangeRequest({
      destinationGuildId: destinationGuild,
      requestId,
      reportedBy: reporterId,
      reason: "This shared request needs moderator review.",
    });
    assert.equal((await listExternalExchangeRequestReports(destinationGuild)).length, 1);

    const externalReport = await getExternalExchangeRequestReport(destinationGuild, reportId);
    assert.ok(externalReport);
    const reportQueueDescription = (await presentation.externalReportQueuePayload(destinationGuild)).embeds[0]?.toJSON().description ?? "";
    assert.ok(reportQueueDescription.includes("\n"));
    assert.equal(reportQueueDescription.includes(String.raw`\n`), false);
    const reportDetailDescription = presentation.externalReportDetailPayload(externalReport).embeds[0]?.toJSON().description ?? "";
    assert.ok(reportDetailDescription.includes("\n"));
    assert.equal(reportDetailDescription.includes(String.raw`\n`), false);
    await assert.rejects(() => reviewExternalExchangeRequestReport({
      guildId: destinationGuild, reportId, reviewerId: reporterId,
      decision: "hide", canModerate: true,
    }), /cannot review their own/);
    assert.equal(await reviewExternalExchangeRequestReport({
      guildId: destinationGuild,
      reportId,
      reviewerId: moderatorId,
      decision: "hide",
      reviewNote: "Hidden locally after moderator review.",
      canModerate: true,
    }), true);
    assert.equal(await getExternalExchangeRequest(destinationGuild, requestId), null);
    assert.equal((await listExternalExchangeRequests(destinationGuild)).length, 0);
    assert.equal((await listExternalExchangeRequests(secondDestinationGuild)).length, 1);

    await setExchangeRequestExternalSharing({ guildId: sourceGuild, requestId, ownerId, enabled: false });
    assert.equal((await listExternalExchangeRequests(secondDestinationGuild)).length, 0);
    await setExchangeRequestExternalSharing({ guildId: sourceGuild, requestId, ownerId, enabled: true });
    await setExchangeGuildExternalDiscovery({
      guildId: sourceGuild, actorId: moderatorId, enabled: false, canManageGuild: true,
    });
    assert.equal((await listExternalExchangeRequests(secondDestinationGuild)).length, 0);

    const stored = await query<{ share_externally: number }>(
      "SELECT share_externally FROM exchange_requests WHERE id=$1 AND guild_id=$2",
      [requestId,sourceGuild],
    );
    assert.equal(stored[0]?.share_externally, 0);
    const sourceAudit = await query<{ action: string }>(
      "SELECT action FROM exchange_share_audit_events WHERE guild_id=$1 AND request_id=$2",
      [sourceGuild,requestId],
    );
    assert.ok(sourceAudit.some(event => event.action === "request_shared_externally"));
    assert.ok(sourceAudit.some(event => event.action === "request_share_withdrawn"));
    const destinationAudit = await query<{ action: string; related_guild_id: string }>(
      "SELECT action,related_guild_id::text FROM exchange_share_audit_events WHERE guild_id=$1 AND request_id=$2",
      [destinationGuild,requestId],
    );
    assert.ok(destinationAudit.some(event => event.action === "external_request_hidden_locally"
      && event.related_guild_id === sourceGuild));
  } finally {
    await closeDatabase();
    await rm(directory, { recursive: true, force: true });
  }
});
