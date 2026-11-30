import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { closeDatabase, initDatabase, query } from "../src/utility/database/libsql/database.js";
import {
  addExchangeCandidate, addExchangeClarification, closeExchangeRequest, createExchangeRequest,
  deleteExchangeRequest, findSimilarExchangeRequests, getExchangeCandidateReport, getExchangeRequest,
  listExchangeCandidateReports, listExchangeRequests, normalizeExchangeCategories,
  parseExchangeClosingDate, rateExchangeCandidate, removeExchangeCandidate, reportExchangeCandidate,
  reviewExchangeCandidateReport, setExchangeCandidateShortlist, setExchangeRequestClosingDate,
  setExchangeRequestVisibility,
} from "../helpers/community/exchange.js";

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
