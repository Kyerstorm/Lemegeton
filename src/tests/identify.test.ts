import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { closeDatabase, initDatabase } from "../utility/database/libsql/database.js";
import {
  addIdentifyCandidate, addIdentifyEvidence, closeIdentifyCase, createIdentifyCase,
  findSimilarIdentifyCases, getIdentifyCase, getIdentifyCaseReport, listIdentifyCaseReports,
  listIdentifyCases, reportIdentifyCase, reviewIdentifyCaseReport, searchSolvedIdentifyCases,
  solveIdentifyCase, voteIdentifyCandidate, setIdentifyCaseChannels, mergeIdentifyCases,
  hideIdentifyContent, removeIdentifyCase, setIdentifyGuildExternalDiscovery,
  setIdentifyCaseExternalSharing, searchExternalIdentifyCases, getExternalIdentifyCase,
  reportExternalIdentifyCase, listExternalIdentifyCaseReports, getExternalIdentifyCaseReport,
  reviewExternalIdentifyCaseReport,
} from "../../helpers/community/identify.js";

test("identification cases, candidates and evidence are isolated by guild", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-identify-"));
  await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
  try {
    const caseId = await createIdentifyCase({
      guildId: "111111111111111111", ownerId: "222222222222222222",
      title: "Unknown animated series", description: "A character wore a red scarf.",
      mediaCategory: "anime", yearHint: "2000s",
    });
    const candidateId = await addIdentifyCandidate({
      guildId: "111111111111111111", caseId, submittedBy: "333333333333333333",
      channelId: "111111111111111111",
      title: "Example series", sourceUrl: "https://anilist.co/anime/123",
      provider: "anilist:anime", providerId: "123", explanation: "The red scarf appears in episode one.",
    });
    await assert.rejects(() => addIdentifyCandidate({
      guildId:"111111111111111111",caseId,submittedBy:"333333333333333333",
      channelId:"111111111111111111",title:"A different title for the same provider record",
      sourceUrl:"https://anilist.co/anime/999",provider:"anilist:anime",providerId:"123",
      explanation:"This duplicates the provider identity.",
    }),/matching candidate already exists/i);
    await addIdentifyEvidence({
      guildId: "111111111111111111", caseId, candidateId,
      submittedBy: "333333333333333333", channelId: "111111111111111111",
      description: "Episode still and official synopsis",
      sourceUrl: "https://example.com/evidence",
    });
    await voteIdentifyCandidate({
      guildId: "111111111111111111", caseId, candidateId,
      userId: "444444444444444444", channelId: "111111111111111111", stance: "support",
    });
    const loaded = await getIdentifyCase("111111111111111111", caseId);
    assert.equal(loaded?.candidates[0]?.support_count, 1);
    assert.equal(loaded?.evidence.length, 1);
    assert.equal(await getIdentifyCase("222222222222222222", caseId), null);
    assert.equal((await listIdentifyCases("222222222222222222")).length, 0);
    await reportIdentifyCase({
      guildId: "111111111111111111", caseId,
      reportedBy: "555555555555555555", channelId: "111111111111111111", reason: "Duplicate case",
    });
    const similar = await findSimilarIdentifyCases({
      guildId: "111111111111111111",
      title: "Unknown animated series",
      viewerId: "333333333333333333",
      excludeCaseId: caseId,
    });
    assert.equal(similar.length, 0);
    const reports = await listIdentifyCaseReports("111111111111111111");
    assert.equal(reports.length, 1);
    assert.equal(reports[0]?.case_id, caseId);
    assert.equal(await getIdentifyCaseReport("222222222222222222", reports[0]!.id), null);
    await assert.rejects(() => reviewIdentifyCaseReport({
      guildId: "111111111111111111",
      reportId: reports[0]!.id,
      reviewerId: "555555555555555555",
      decision: "dismissed",
      canModerate: true,
    }), /reporter cannot review their own/);
    assert.equal(await reviewIdentifyCaseReport({
      guildId: "111111111111111111",
      reportId: reports[0]!.id,
      reviewerId: "666666666666666666",
      decision: "reviewed",
      reviewNote: "Reviewed the duplicate report and retained the original case.",
      canModerate: true,
    }), true);
    assert.equal((await listIdentifyCaseReports("111111111111111111")).length, 0);
    const reviewedReport = await getIdentifyCaseReport("111111111111111111",reports[0]!.id);
    assert.equal(reviewedReport?.reviewed_by,"666666666666666666");
    assert.ok(reviewedReport?.reviewed_at);
    assert.equal(reviewedReport?.review_note,"Reviewed the duplicate report and retained the original case.");
    await assert.rejects(() => closeIdentifyCase({
      guildId: "111111111111111111", caseId, actorId: "333333333333333333",
    }), /Only the case owner/);
    await solveIdentifyCase({
      guildId: "111111111111111111", caseId, candidateId, actorId: "222222222222222222",
    });
    assert.equal((await getIdentifyCase("111111111111111111", caseId))?.case.status, "solved");
    const solved = await searchSolvedIdentifyCases({
      guildId: "111111111111111111",
      queryText: "red scarf",
      viewerId: "222222222222222222",
    });
    assert.equal(solved.length, 1);
    assert.equal(solved[0]?.id, caseId);
    const byConfirmedTitle = await searchSolvedIdentifyCases({
      guildId: "111111111111111111",
      queryText: "Example series",
      viewerId: "222222222222222222",
    });
    assert.equal(byConfirmedTitle.length, 1);
    assert.equal(byConfirmedTitle[0]?.confirmed_title, "Example series");
  } finally {
    await closeDatabase();
    await rm(directory, { recursive: true, force: true });
  }
});

test("restricted identification cases stay within their owner or channel and managers", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-identify-restricted-"));
  await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
  try {
    const caseId = await createIdentifyCase({
      guildId: "111111111111111111",
      ownerId: "222222222222222222",
      channelId: "333333333333333333",
      visibility: "restricted",
      title: "Private memory",
      description: "A private clue about an obscure game.",
      mediaCategory: "game",
    });
    assert.equal(await getIdentifyCase("111111111111111111", caseId), null);
    assert.equal(await getIdentifyCase("111111111111111111", caseId, "444444444444444444", "555555555555555555"), null);
    assert.ok(await getIdentifyCase("111111111111111111", caseId, "444444444444444444", "333333333333333333"));
    assert.ok(await getIdentifyCase("111111111111111111", caseId, "222222222222222222", "555555555555555555"));
    assert.ok(await getIdentifyCase("111111111111111111", caseId, "666666666666666666", "555555555555555555", true));
    assert.equal((await listIdentifyCases("111111111111111111", 15, "444444444444444444", "555555555555555555")).length, 0);
    assert.equal((await listIdentifyCases("111111111111111111", 15, "444444444444444444", "333333333333333333")).length, 1);
    assert.equal((await listIdentifyCases("111111111111111111", 15, "666666666666666666", "555555555555555555", true)).length, 1);
    await assert.rejects(() => createIdentifyCase({
      guildId: "111111111111111111",
      ownerId: "222222222222222222",
      visibility: "restricted",
      title: "Missing channel",
      description: "A restricted case without a channel must be rejected.",
    }), /tied to its creating channel/);
  } finally {
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});


test("restricted access, duplicate merges and moderator removals remain guild-scoped", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-identify-merge-"));
  await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
  try {
    const guildId = "111111111111111111";
    const ownerId = "222222222222222222";
    const viewerId = "333333333333333333";
    const extraChannelId = "444444444444444444";
    const sourceId = await createIdentifyCase({
      guildId,ownerId,channelId:"555555555555555555",visibility:"restricted",
      title:"Duplicate animated series",description:"A red scarf and a blue train.",
    });
    const publicTargetId = await createIdentifyCase({
      guildId,ownerId:"666666666666666666",
      title:"Public animated series",description:"A server-visible case that must not absorb restricted clues.",
    });
    await assert.rejects(() => mergeIdentifyCases({
      guildId,sourceCaseId:sourceId,targetCaseId:publicTargetId,
      actorId:"888888888888888888",reason:"Attempted visibility downgrade.",canModerate:true,
    }),/matching visibility/);
    const targetId = await createIdentifyCase({
      guildId,ownerId:"666666666666666666",channelId:"999999999999999999",visibility:"restricted",
      title:"Red scarf animated series",description:"The same clues, collected in one case.",
    });
    await setIdentifyCaseChannels({
      guildId,caseId:sourceId,actorId:ownerId,channelIds:[extraChannelId],
    });
    assert.ok(await getIdentifyCase(guildId,sourceId,viewerId,extraChannelId));
    assert.equal(await getIdentifyCase(guildId,sourceId,viewerId,"777777777777777777"),null);

    const candidateId = await addIdentifyCandidate({
      guildId,caseId:sourceId,submittedBy:viewerId,channelId:extraChannelId,title:"Candidate work",
      sourceUrl:"https://anilist.co/anime/456",provider:"anilist:anime",providerId:"456",
      explanation:"The scarf and train match the clues.",
    });
    const evidenceId = await addIdentifyEvidence({
      guildId,caseId:sourceId,candidateId,submittedBy:viewerId,channelId:extraChannelId,
      description:"An official episode synopsis confirms the train.",
      sourceUrl:"https://example.com/episode",
    });
    await voteIdentifyCandidate({
      guildId,caseId:sourceId,candidateId,userId:viewerId,channelId:extraChannelId,stance:"support",
    });
    await mergeIdentifyCases({
      guildId,sourceCaseId:sourceId,targetCaseId:targetId,actorId:"888888888888888888",
      reason:"Both cases describe the same work.",canModerate:true,
    });
    assert.equal(await getIdentifyCase(guildId,sourceId,ownerId,"555555555555555555",true),null);
    const merged = await getIdentifyCase(guildId,targetId,ownerId);
    assert.ok(await getIdentifyCase(guildId,targetId,viewerId,"555555555555555555"));
    assert.ok(await getIdentifyCase(guildId,targetId,viewerId,extraChannelId));
    assert.equal(merged?.candidates.length,1);
    assert.equal(merged?.candidates[0]?.id,candidateId);
    assert.equal(merged?.candidates[0]?.status,"active");
    assert.equal(merged?.candidates[0]?.support_count,1);
    assert.equal(merged?.evidence.length,1);
    assert.equal(merged?.evidence[0]?.id,evidenceId);

    await hideIdentifyContent({
      guildId,caseId:targetId,contentId:evidenceId,actorId:"888888888888888888",
      kind:"evidence",reason:"The attached evidence link is unsafe.",canModerate:true,
    });
    assert.equal((await getIdentifyCase(guildId,targetId,ownerId))?.evidence.length,0);
    assert.equal((await getIdentifyCase(guildId,targetId,ownerId,null,true))?.evidence.length,1);

    await hideIdentifyContent({
      guildId,caseId:targetId,actorId:"888888888888888888",kind:"case",
      reason:"The case needs moderator review.",canModerate:true,
    });
    await assert.rejects(() => addIdentifyCandidate({
      guildId,caseId:targetId,submittedBy:ownerId,channelId:"999999999999999999",
      title:"New candidate after moderation hide",sourceUrl:"https://example.com/new",
      explanation:"This should not be accepted while the case is hidden.",canModerate:true,
    }),/not available/);

    await removeIdentifyCase({
      guildId,caseId:targetId,actorId:"666666666666666666",
      reason:"The owner requested removal.",
    });
    await removeIdentifyCase({
      guildId,caseId:publicTargetId,actorId:"666666666666666666",
      reason:"The visibility regression target was removed after the assertion.",
    });
    assert.equal(await getIdentifyCase(guildId,targetId,ownerId),null);
    assert.equal((await listIdentifyCases(guildId,15,ownerId)).length,0);
  } finally {
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});

test("cross-server identification requires two-sided opt-in, owner consent and local moderation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-identify-sharing-"));
  await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: null });
  try {
    const sourceGuildId = "111111111111111111";
    const destinationGuildId = "222222222222222222";
    const anotherGuildId = "333333333333333333";
    const ownerId = "444444444444444444";
    const candidateId = await createIdentifyCase({
      guildId:sourceGuildId,ownerId,title:"Shared mystery novel",
      description:"A travelling archivist searches for a lost library.",
      mediaCategory:"book",yearHint:"2010s",
    });
    const answerId = await addIdentifyCandidate({
      guildId:sourceGuildId,caseId:candidateId,submittedBy:ownerId,channelId:sourceGuildId,
      title:"The Archive of Echoes",sourceUrl:"https://example.com/book",
      explanation:"The official synopsis matches the travelling archivist clue.",
    });
    await solveIdentifyCase({guildId:sourceGuildId,caseId:candidateId,candidateId:answerId,actorId:ownerId});
    await setIdentifyGuildExternalDiscovery({guildId:sourceGuildId,actorId:ownerId,enabled:true,canManageGuild:true});
    await setIdentifyGuildExternalDiscovery({guildId:destinationGuildId,actorId:"555555555555555555",enabled:true,canManageGuild:true});
    await setIdentifyCaseExternalSharing({guildId:sourceGuildId,caseId:candidateId,ownerId,enabled:true});

    const shared = await searchExternalIdentifyCases(destinationGuildId,"mystery novel");
    assert.equal(shared.length,1);
    assert.equal(shared[0]?.id,candidateId);
    assert.equal(shared[0]?.confirmed_title,"The Archive of Echoes");
    const sharedByAnswer = await searchExternalIdentifyCases(destinationGuildId,"Archive of Echoes");
    assert.equal(sharedByAnswer.length,1);
    assert.equal(sharedByAnswer[0]?.confirmed_title,"The Archive of Echoes");
    assert.ok(await getExternalIdentifyCase(destinationGuildId,candidateId));
    assert.equal((await searchExternalIdentifyCases(anotherGuildId,"mystery novel")).length,0);

    await setIdentifyGuildExternalDiscovery({guildId:anotherGuildId,actorId:"666666666666666666",enabled:true,canManageGuild:true});
    assert.equal((await searchExternalIdentifyCases(anotherGuildId,"mystery novel")).length,1);
    const reportId = await reportExternalIdentifyCase({
      destinationGuildId,caseId:candidateId,reportedBy:"777777777777777777",
      reason:"The shared description should be reviewed.",
    });
    assert.equal((await listExternalIdentifyCaseReports(destinationGuildId)).length,1);
    assert.ok(await getExternalIdentifyCaseReport(destinationGuildId,reportId));
    assert.equal(await reviewExternalIdentifyCaseReport({
      guildId:destinationGuildId,reportId,reviewerId:"888888888888888888",
      decision:"hide",reviewNote:"Hidden by this server's moderators.",canModerate:true,
    }),true);
    assert.equal((await searchExternalIdentifyCases(destinationGuildId,"mystery novel")).length,0);
    assert.equal((await searchExternalIdentifyCases(anotherGuildId,"mystery novel")).length,1);

    await setIdentifyGuildExternalDiscovery({
      guildId:sourceGuildId,actorId:ownerId,enabled:false,canManageGuild:true,
    });
    assert.equal((await searchExternalIdentifyCases(anotherGuildId,"mystery novel")).length,0);
    await assert.rejects(() => setIdentifyCaseExternalSharing({
      guildId:sourceGuildId,caseId:candidateId,ownerId,enabled:true,
    }),/only|discovery/i);
  } finally {
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});
