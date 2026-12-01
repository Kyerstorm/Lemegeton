import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { closeDatabase, initDatabase, query } from "../src/utility/database/libsql/database.js";
import {
  advanceCouncilProposal,closeCouncilVoting,closeExpiredCouncilProposals,createCouncilProposal,getCouncilProposal,
  reviewCouncilAmendment,setCouncilEligibleRole,submitCouncilAmendment,submitCouncilVote,verifyCouncilReceipt,
} from "../helpers/community/council.js";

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
    await reviewCouncilAmendment({guildId:"111111111111111111",proposalId,amendmentId,reviewerId:"222222222222222222",accept:true});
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
    await assert.rejects(()=>closeCouncilVoting({guildId:"111111111111111111",proposalId,actorId:"222222222222222222"}),/has not ended/);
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
    await assert.rejects(()=>advanceCouncilProposal({guildId:"222222222222222222",proposalId,ownerId:"222222222222222222",action:"deliberation"}),/Only the proposal owner/);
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
    assert.equal(await closeExpiredCouncilProposals(),1);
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
    const phase=await query<{status:string}>(
      "SELECT status FROM council_proposals WHERE id=$1 AND guild_id=$2",[proposalId,guildId],
    );
    assert.equal(phase[0]?.status,"review");
    await query(
      "UPDATE council_proposals SET status='voting',ends_at='2099-01-01 00:00:00' WHERE id=$1 AND guild_id=$2",
      [proposalId,guildId],
    );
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
    const phase=await query<{status:string}>(
      "SELECT status FROM council_proposals WHERE id=$1 AND guild_id=$2",[proposalId,guildId],
    );
    assert.equal(phase[0]?.status,"review");
    await query(
      "UPDATE council_proposals SET status='voting',ends_at='2099-01-01 00:00:00' WHERE id=$1 AND guild_id=$2",
      [proposalId,guildId],
    );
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
