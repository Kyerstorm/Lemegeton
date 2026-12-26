import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { closeDatabase, initDatabase, query } from "../utility/database/libsql/database.js";
import { isFeatureEnabled, setFeatureEnabled } from "../../helpers/runtime/settings.js";
import {
  advanceCouncilProposal,closeCouncilVoting,closeExpiredCouncilProposals,createCouncilProposal,getCouncilProposal,
  getCouncilGuildSettings,listCouncilProposals,mergeCouncilAmendments,reopenCouncilProposal,setCouncilAnnouncementMessage,setCouncilDiscussionThread,setCouncilGuildSettings,submitCouncilDiscussion,reviewCouncilAmendment,setCouncilEligibleRole,submitCouncilAmendment,submitCouncilVote,verifyCouncilReceipt,
} from "../../helpers/community/council.js";

test("Council role eligibility is fixed during review and rechecked for each ballot",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-council-role-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const ownerId="222222222222222222";
    const roleId="333333333333333333";
    const proposalId=await createCouncilProposal({
      guildId,ownerId,title:"Role-restricted decision",description:"Only the designated role may vote.",
      options:["Approve","Decline"],
    });
    await assert.rejects(()=>setCouncilEligibleRole({
      guildId,proposalId,ownerId:"444444444444444444",roleId,
    }),/Only the proposal owner/);
    await assert.rejects(()=>setCouncilEligibleRole({
      guildId,proposalId,ownerId,roleId:"not-a-role",
    }),/valid server role ID/);
    await setCouncilEligibleRole({guildId,proposalId,ownerId,roleId});
    assert.equal((await getCouncilProposal(guildId,proposalId))?.proposal.eligible_role_id,roleId);

    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"deliberation"});
    await assert.rejects(()=>setCouncilEligibleRole({guildId,proposalId,ownerId,roleId:null}),/review phase/);
    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"freeze"});
    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"start-voting",durationMinutes:60});
    const options=(await getCouncilProposal(guildId,proposalId))!.ballots;
    const choices=[options[0]!.option_key];
    await assert.rejects(()=>submitCouncilVote({
      guildId,proposalId,voterId:"444444444444444444",choices,
    }),/configured server role/);
    await assert.rejects(()=>submitCouncilVote({
      guildId,proposalId,voterId:"444444444444444444",choices,memberRoleIds:["555555555555555555"],
    }),/configured server role/);
    const receipt=await submitCouncilVote({
      guildId,proposalId,voterId:"444444444444444444",choices,memberRoleIds:[roleId],
    });
    assert.equal(receipt.length,32);
    assert.equal((await getCouncilProposal(guildId,proposalId))?.proposal.eligible_role_id,roleId);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("Council proposal moves through deliberation, amendments and a unique voting result",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-council-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const proposalId=await createCouncilProposal({
      guildId:"111111111111111111",ownerId:"222222222222222222",title:"Community archive",
      description:"Choose the archive's default visibility.",options:["Server only","Public"],quorum:1,
    });
    const initialOptions=(await getCouncilProposal("111111111111111111",proposalId))!.ballots;
    await assert.rejects(()=>submitCouncilVote({
      guildId:"111111111111111111",proposalId,voterId:"333333333333333333",choices:[initialOptions[0]!.option_key],
    }),/not accepting/);
    await advanceCouncilProposal({guildId:"111111111111111111",proposalId,ownerId:"222222222222222222",action:"deliberation"});
    const amendmentId=await submitCouncilAmendment({
      guildId:"111111111111111111",proposalId,authorId:"333333333333333333",amendment:"Provide a visible opt-in before public sharing.",
    });
    await reviewCouncilAmendment({guildId:"111111111111111111",proposalId,amendmentId,reviewerId:"222222222222222222",accept:true,note:"Accepted after reviewing the privacy safeguards."});
    await advanceCouncilProposal({guildId:"111111111111111111",proposalId,ownerId:"222222222222222222",action:"freeze"});
    await advanceCouncilProposal({guildId:"111111111111111111",proposalId,ownerId:"222222222222222222",action:"start-voting",durationMinutes:1});
    const options=(await getCouncilProposal("111111111111111111",proposalId))!.ballots;
    const receipt=await submitCouncilVote({guildId:"111111111111111111",proposalId,voterId:"333333333333333333",choices:[options[0]!.option_key]});
    assert.equal(receipt.length,32);
    assert.equal(await verifyCouncilReceipt({
      guildId:"111111111111111111",proposalId,voterId:"333333333333333333",receipt,
    }),true);
    assert.equal(await verifyCouncilReceipt({
      guildId:"111111111111111111",proposalId,voterId:"333333333333333333",receipt:"0".repeat(32),
    }),false);
    assert.equal(await verifyCouncilReceipt({
      guildId:"222222222222222222",proposalId,voterId:"333333333333333333",receipt,
    }),false);
    await assert.rejects(()=>submitCouncilVote({guildId:"111111111111111111",proposalId,voterId:"333333333333333333",choices:[options[1]!.option_key]}),/already been recorded/);
    await assert.rejects(()=>closeCouncilVoting({guildId:"111111111111111111",proposalId,actorId:"222222222222222222"}),/requires a reason/);
    await query("UPDATE council_proposals SET ends_at='2000-01-01 00:00:00' WHERE id=$1",[proposalId]);
    const closed=await closeCouncilVoting({guildId:"111111111111111111",proposalId,actorId:"222222222222222222"});
    assert.equal(closed.status,"passed");
    assert.equal(closed.votes,1);
    assert.equal(closed.tally[0]?.votes,1);
    const current=await getCouncilProposal("111111111111111111",proposalId);
    assert.equal(current?.proposal.vote_count,1);
    assert.equal(current?.proposal.description.includes("Accepted amendment"),true);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("Council votes cannot be submitted through another guild",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-council-isolation-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const proposalId=await createCouncilProposal({
      guildId:"111111111111111111",ownerId:"222222222222222222",title:"Test proposal",
      description:"Guild isolation",options:["Yes","No"],
    });
    await assert.rejects(()=>advanceCouncilProposal({guildId:"222222222222222222",proposalId,ownerId:"222222222222222222",action:"deliberation"}),/not found in this server/);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("Council public announcement references and feature gates stay guild-scoped",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-council-announcement-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const ownerId="222222222222222222";
    const moderatorId="333333333333333333";
    const proposalId=await createCouncilProposal({
      guildId,ownerId,title:"Public governance notice",description:"The proposal has a durable channel announcement.",
      options:["Approve","Decline"],
    });
    await setFeatureEnabled(guildId,"council",false,ownerId);
    assert.equal(await isFeatureEnabled(guildId,"council"),false);
    assert.equal(await isFeatureEnabled("999999999999999999","council"),true);
    await assert.rejects(()=>setCouncilAnnouncementMessage({
      guildId,proposalId,actorId:moderatorId,
      channelId:"444444444444444444",messageId:"555555555555555555",
    }),/Only the proposal owner or a server moderator/);
    await setCouncilAnnouncementMessage({
      guildId,proposalId,actorId:ownerId,
      channelId:"444444444444444444",messageId:"555555555555555555",
    });
    await assert.rejects(()=>setCouncilAnnouncementMessage({
      guildId,proposalId,actorId:moderatorId,
      channelId:"666666666666666666",messageId:"777777777777777777",
    }),/Only the proposal owner or a server moderator/);
    await setCouncilAnnouncementMessage({
      guildId,proposalId,actorId:moderatorId,canModerate:true,
      channelId:"666666666666666666",messageId:"777777777777777777",
    });
    const item=await getCouncilProposal(guildId,proposalId);
    assert.equal(item?.proposal.announcement_channel_id,"666666666666666666");
    assert.equal(item?.proposal.announcement_message_id,"777777777777777777");
    assert.equal(item?.audit.some(event=>event.action==="proposal.announcement.published" && event.actor_id===ownerId),true);
    assert.equal(item?.audit.some(event=>event.action==="proposal.announcement.published" && event.actor_id===moderatorId),true);
    assert.equal(await getCouncilProposal("999999999999999999",proposalId),null);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("expired Council ballots are finalized by the deadline worker",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-council-deadline-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const proposalId=await createCouncilProposal({
      guildId:"111111111111111111",ownerId:"222222222222222222",
      title:"Expired decision",description:"A proposal with an expired voting window.",options:["Accept","Decline"],
    });
    await advanceCouncilProposal({guildId:"111111111111111111",proposalId,ownerId:"222222222222222222",action:"deliberation"});
    await advanceCouncilProposal({guildId:"111111111111111111",proposalId,ownerId:"222222222222222222",action:"freeze"});
    await advanceCouncilProposal({guildId:"111111111111111111",proposalId,ownerId:"222222222222222222",action:"start-voting",durationMinutes:60});
    await query("UPDATE council_proposals SET ends_at='2000-01-01 00:00:00' WHERE id=$1",[proposalId]);
    const published: Array<[string,string]> = [];
    assert.equal(await closeExpiredCouncilProposals(async(guildId,id)=>{published.push([guildId,id]);}),1);
    assert.deepEqual(published,[["111111111111111111",proposalId]]);
    assert.equal((await getCouncilProposal("111111111111111111",proposalId))?.proposal.status,"failed");
    assert.equal(await closeExpiredCouncilProposals(),0);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("Council ranked-choice ballots use instant-runoff and preserve preference order",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-council-ranked-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const ownerId="222222222222222222";
    const roleId="333333333333333333";
    const proposalId=await createCouncilProposal({
      guildId,ownerId,title:"Ranked community decision",description:"Choose the next community priority.",
      options:["Option A","Option B","Option C"],votingMethod:"ranked",quorum:3,
    });
    let item=(await getCouncilProposal(guildId,proposalId))!;
    assert.equal(item.proposal.voting_method,"ranked");
    assert.equal(item.proposal.max_choices,3);
    assert.equal(await getCouncilProposal("999999999999999999",proposalId),null);
    await setCouncilEligibleRole({guildId,proposalId,ownerId,roleId});
    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"deliberation"});
    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"freeze"});
    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"start-voting",durationMinutes:60});
    item=(await getCouncilProposal(guildId,proposalId))!;
    const optionA=item.ballots[0]!.option_key;
    const optionB=item.ballots[1]!.option_key;
    const optionC=item.ballots[2]!.option_key;
    await assert.rejects(()=>submitCouncilVote({
      guildId,proposalId,voterId:"400000000000000001",choices:[optionA,optionB],memberRoleIds:[],
    }),/configured server role/);
    await assert.rejects(()=>submitCouncilVote({
      guildId,proposalId,voterId:"400000000000000001",choices:[optionA,optionA],memberRoleIds:[roleId],
    }),/distinct ballot options/);
    const rankings=[
      [optionA,optionB,optionC],
      [optionA,optionB,optionC],
      [optionA,optionB,optionC],
      [optionB,optionA,optionC],
      [optionB,optionA,optionC],
      [optionB,optionA,optionC],
      [optionC,optionB,optionA],
      [optionC],
    ];
    for(let index=0;index<rankings.length;index++){
      const receipt=await submitCouncilVote({
        guildId,proposalId,voterId:"40000000000000000"+(index+1),choices:rankings[index]!,memberRoleIds:[roleId],
      });
      assert.equal(receipt.length,32);
    }
    await query("UPDATE council_proposals SET ends_at='2000-01-01 00:00:00' WHERE id=$1",[proposalId]);
    const closed=await closeCouncilVoting({guildId,proposalId,actorId:ownerId});
    assert.equal(closed.status,"passed");
    assert.equal(closed.votes,8);
    assert.equal(closed.rounds.length,2);
    assert.equal(closed.rounds[0]?.eliminated_option_key,optionC);
    assert.equal(closed.rounds[1]?.winner_option_key,optionB);
    assert.equal(closed.rounds[1]?.active_votes,7);
    assert.equal(closed.rounds[1]?.exhausted_votes,1);
    assert.equal(closed.tally.find(option=>option.option_key===optionB)?.votes,4);
    assert.equal(closed.winnerOptionKey,optionB);
    item=(await getCouncilProposal(guildId,proposalId))!;
    assert.equal(item.rounds.length,2);
    assert.equal(item.rounds[1]?.winner_option_key,optionB);
    assert.equal(item.tally.find(option=>option.option_key===optionA)?.votes,3);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("Council ranked-choice ties stop without selecting an arbitrary winner",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-council-ranked-tie-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const ownerId="222222222222222222";
    const proposalId=await createCouncilProposal({
      guildId,ownerId,title:"Tied ranked decision",description:"A tied final round has no winner.",
      options:["North","South"],votingMethod:"ranked",quorum:1,
    });
    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"deliberation"});
    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"freeze"});
    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"start-voting",durationMinutes:60});
    const options=(await getCouncilProposal(guildId,proposalId))!.ballots;
    await submitCouncilVote({guildId,proposalId,voterId:"444444444444444441",choices:[options[0]!.option_key,options[1]!.option_key]});
    await submitCouncilVote({guildId,proposalId,voterId:"444444444444444442",choices:[options[1]!.option_key,options[0]!.option_key]});
    await query("UPDATE council_proposals SET ends_at='2000-01-01 00:00:00' WHERE id=$1",[proposalId]);
    const closed=await closeCouncilVoting({guildId,proposalId,actorId:ownerId});
    assert.equal(closed.status,"failed");
    assert.equal(closed.winnerOptionKey,null);
    assert.deepEqual(closed.rounds[0]?.tied_option_keys,[options[0]!.option_key,options[1]!.option_key]);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});


test("Council guild roles, evidence, public thread metadata, discussion and amendment merges are enforced",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-council-governance-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const otherGuild="999999999999999999";
    const ownerId="222222222222222222";
    const proposerRole="333333333333333333";
    const deliberatorRole="444444444444444444";
    const amenderRole="555555555555555555";
    const voterRole="666666666666666666";
    await setCouncilGuildSettings({
      guildId,actorId:ownerId,canModerate:true,
      proposerRoleId:proposerRole,deliberatorRoleId:deliberatorRole,
      amenderRoleId:amenderRole,voterRoleId:voterRole,
    });
    const settings=await getCouncilGuildSettings(guildId);
    assert.equal(settings.proposer_role_id,proposerRole);
    assert.equal(settings.voter_role_id,voterRole);
    await assert.rejects(()=>setCouncilGuildSettings({
      guildId,actorId:ownerId,canModerate:false,
      proposerRoleId:null,deliberatorRoleId:null,amenderRoleId:null,voterRoleId:null,
    }),/server manager/);
    await assert.rejects(()=>createCouncilProposal({
      guildId,ownerId,title:"Blocked proposal",description:"The proposer gate must be checked.",
      options:["Yes","No"],evidence:["https://example.com/evidence"],
    }),/proposer role/);
    await assert.rejects(()=>createCouncilProposal({
      guildId,ownerId,title:"Unsafe evidence",description:"HTTP evidence is not accepted.",
      options:["Yes","No"],evidence:["http://example.com/evidence"],memberRoleIds:[proposerRole],
    }),/HTTPS/);

    const proposalId=await createCouncilProposal({
      guildId,ownerId,title:"Governance decision",description:"Select an operational policy.",
      options:["Adopt","Decline"],evidence:["https://example.com/source"],
      memberRoleIds:[proposerRole],
    });
    let item=(await getCouncilProposal(guildId,proposalId))!;
    assert.equal(item.proposal.eligible_role_id,voterRole);
    assert.equal(item.evidence.length,1);
    assert.equal(item.evidence[0]?.source_url,"https://example.com/source");

    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"deliberation"});
    await assert.rejects(()=>setCouncilDiscussionThread({
      guildId,proposalId,ownerId:"444444444444444444",channelId:"777777777777777777",threadId:"888888888888888888",
    }),/Only the proposal owner/);
    await setCouncilDiscussionThread({
      guildId,proposalId,ownerId,channelId:"777777777777777777",threadId:"888888888888888888",
    });
    await assert.rejects(()=>submitCouncilDiscussion({
      guildId,proposalId,authorId:"999999999999999991",message:"A discussion note without the role.",
      memberRoleIds:[],
    }),/deliberator role/);
    const discussionId=await submitCouncilDiscussion({
      guildId,proposalId,authorId:"999999999999999991",message:"The proposal needs a public opt-in.",
      memberRoleIds:[deliberatorRole],
    });
    await assert.rejects(()=>submitCouncilAmendment({
      guildId,proposalId,authorId:"999999999999999991",amendment:"Add an opt-in notice.",
      memberRoleIds:[],
    }),/amendment role/);
    const first=await submitCouncilAmendment({
      guildId,proposalId,authorId:"999999999999999991",amendment:"Add an opt-in notice.",
      memberRoleIds:[amenderRole],
    });
    const second=await submitCouncilAmendment({
      guildId,proposalId,authorId:"999999999999999992",amendment:"Document the opt-out route.",
      memberRoleIds:[amenderRole],
    });
    const mergeId=await mergeCouncilAmendments({
      guildId,proposalId,reviewerId:ownerId,amendmentIds:[first,second],
      mergedText:"Adopt an opt-in notice and document a clear opt-out route.",
      reason:"Both amendments address the same member-facing consent process.",
    });
    item=(await getCouncilProposal(guildId,proposalId))!;
    assert.equal(item.proposal.description,"Adopt an opt-in notice and document a clear opt-out route.");
    assert.equal(item.discussion[0]?.id,discussionId);
    assert.equal(item.proposal.discussion_thread_id,"888888888888888888");
    assert.equal(item.merges[0]?.id,mergeId);
    assert.deepEqual(item.merges[0]?.amendment_ids.sort(),[first,second].sort());
    assert.equal(item.amendments.every(amendment=>amendment.status==="accepted"),true);
    assert.equal(item.audit.some(event=>event.action==="amendments.merged"),true);
    assert.equal(await getCouncilProposal(otherGuild,proposalId),null);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("Council secret ballots encrypt choices separately from voter eligibility receipts",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-council-secret-"));
  const previousKey=process.env.COUNCIL_BALLOT_ENCRYPTION_KEY;
  process.env.COUNCIL_BALLOT_ENCRYPTION_KEY="council-test-key-with-at-least-thirty-two-bytes";
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const ownerId="222222222222222222";
    const voterId="333333333333333333";
    delete process.env.COUNCIL_BALLOT_ENCRYPTION_KEY;
    await assert.rejects(()=>createCouncilProposal({
      guildId,ownerId,title:"Key required",description:"Secret ballots require a stable encryption key.",
      options:["Choice A","Choice B"],secretBallot:true,
    }),/COUNCIL_BALLOT_ENCRYPTION_KEY/);
    process.env.COUNCIL_BALLOT_ENCRYPTION_KEY="council-test-key-with-at-least-thirty-two-bytes";
    const proposalId=await createCouncilProposal({
      guildId,ownerId,title:"Private preference",description:"Keep ballot choices encrypted at rest.",
      options:["Choice A","Choice B"],secretBallot:true,quorum:1,
    });
    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"deliberation"});
    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"freeze"});
    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"start-voting",durationMinutes:60});
    const options=(await getCouncilProposal(guildId,proposalId))!.ballots;
    const receipt=await submitCouncilVote({
      guildId,proposalId,voterId,choices:[options[0]!.option_key],
    });
    assert.equal(await verifyCouncilReceipt({guildId,proposalId,voterId,receipt}),true);
    await assert.rejects(()=>submitCouncilVote({
      guildId,proposalId,voterId,choices:[options[1]!.option_key],
    }),/already been recorded/);
    const encrypted=await query<{encrypted_value:string;nonce:string;auth_tag:string}>(
      "SELECT encrypted_value,nonce,auth_tag FROM council_secret_ballots WHERE proposal_id=$1 AND guild_id=$2",
      [proposalId,guildId],
    );
    assert.equal(encrypted.length,1);
    assert.notEqual(Buffer.from(encrypted[0]!.encrypted_value,"base64").toString("utf8"),JSON.stringify([options[0]!.option_key]));
    const columns=await query<{name:string}>("PRAGMA table_info(council_secret_ballots)");
    assert.equal(columns.some(column=>column.name==="voter_id"),false);
    assert.equal((await query<{count:number}>(
      "SELECT COUNT(*) AS count FROM council_votes WHERE proposal_id=$1 AND guild_id=$2",
      [proposalId,guildId],
    ))[0]?.count,0);
    await query("UPDATE council_proposals SET ends_at='2000-01-01 00:00:00' WHERE id=$1",[proposalId]);
    const closed=await closeCouncilVoting({guildId,proposalId,actorId:ownerId});
    assert.equal(closed.status,"passed");
    assert.equal(closed.votes,1);
    assert.equal(closed.tally[0]?.votes,1);
    const item=await getCouncilProposal(guildId,proposalId);
    assert.equal(item?.proposal.vote_count,1);
    assert.equal(item?.proposal.secret_ballot,1);
    assert.equal(item?.tally[0]?.votes,1);
  }finally{
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
    if(previousKey===undefined)delete process.env.COUNCIL_BALLOT_ENCRYPTION_KEY;
    else process.env.COUNCIL_BALLOT_ENCRYPTION_KEY=previousKey;
  }
});

test("Council moderation cancellation and reopening preserve audit reasons and invalidate old ballots",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-council-reopen-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const ownerId="222222222222222222";
    const moderatorId="444444444444444444";
    const proposalId=await createCouncilProposal({
      guildId,ownerId,title:"Reopen governance",description:"A finalized proposal can be reopened by a manager.",
      options:["Approve","Reject"],quorum:1,
    });
    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"deliberation"});
    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"freeze"});
    await advanceCouncilProposal({guildId,proposalId,ownerId,action:"start-voting",durationMinutes:60});
    const options=(await getCouncilProposal(guildId,proposalId))!.ballots;
    const receipt=await submitCouncilVote({
      guildId,proposalId,voterId:"333333333333333333",choices:[options[0]!.option_key],
    });
    await query("UPDATE council_proposals SET ends_at='2000-01-01 00:00:00' WHERE id=$1",[proposalId]);
    await closeCouncilVoting({guildId,proposalId,actorId:ownerId});
    await assert.rejects(()=>reopenCouncilProposal({
      guildId,proposalId,actorId:moderatorId,canModerate:false,reason:"The original decision needs review.",
    }),/server moderator/);
    await reopenCouncilProposal({
      guildId,proposalId,actorId:moderatorId,canModerate:true,
      reason:"The original decision needs a documented second review.",
    });
    const item=await getCouncilProposal(guildId,proposalId);
    assert.equal(item?.proposal.status,"review");
    assert.equal(item?.proposal.vote_count,0);
    assert.equal(await verifyCouncilReceipt({
      guildId,proposalId,voterId:"333333333333333333",receipt,
    }),false);
    const event=item?.audit.find(entry=>entry.action==="proposal.reopened");
    assert.ok(event);
    assert.equal(event?.reason,"The original decision needs a documented second review.");
    const metadata = typeof event!.metadata === "string"
      ? JSON.parse(event!.metadata) as { previousVoteCount: number; ballotReceiptsInvalidated: boolean }
      : event!.metadata as unknown as { previousVoteCount: number; ballotReceiptsInvalidated: boolean };
    assert.equal(metadata.previousVoteCount,1);
    assert.equal(metadata.ballotReceiptsInvalidated,true);

    const cancelledId=await createCouncilProposal({
      guildId,ownerId,title:"Cancelled proposal",description:"A cancellation must include a reason.",
      options:["Keep","Remove"],
    });
    await assert.rejects(()=>advanceCouncilProposal({
      guildId,proposalId:cancelledId,ownerId:moderatorId,action:"cancel",
      canModerate:false,reason:"The request is no longer needed.",
    }),/server moderator/);
    await advanceCouncilProposal({
      guildId,proposalId:cancelledId,ownerId:moderatorId,action:"cancel",
      canModerate:true,reason:"The proposal is superseded by a newer policy.",
    });
    const cancelled=await getCouncilProposal(guildId,cancelledId);
    assert.equal(cancelled?.proposal.status,"cancelled");
    const cancellationEvent=cancelled?.audit.find(entry=>entry.action==="proposal.cancelled");
    assert.ok(cancellationEvent);
    assert.equal(cancellationEvent?.reason,"The proposal is superseded by a newer policy.");
    assert.equal((await listCouncilProposals(guildId)).some(proposal=>proposal.id===cancelledId),true);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});
