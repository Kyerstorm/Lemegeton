import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { closeDatabase, initDatabase } from "../src/utility/database/libsql/database.js";
import {
  addExpeditionStage,createExpedition,createExpeditionDispute,createExpeditionInvitation,editExpeditionStage,getExpedition,joinExpedition,
  listExpeditionAnnouncements,listExpeditionInvitations,listExpeditionStageRevisions,listExpeditions,publishExpedition,
  releaseDueExpeditionStages,reorderExpeditionStages,respondExpeditionInvitation,reviewExpeditionDispute,
  setExpeditionAnnouncement,submitExpeditionAnswer,updateExpeditionStageContent,
} from "../helpers/community/expedition.js";

test("Expedition stages keep answers private and advance participants independently",async()=>{
 const directory=await mkdtemp(join(tmpdir(),"lemegeton-expedition-"));
 await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
 try{
  const secret="a-long-test-secret-that-is-never-stored-in-the-database";
  const id=await createExpedition({guildId:"111111111111111111",ownerId:"222222222222222222",title:"Knowledge trail",description:"A safe, multi-step knowledge challenge."});
  assert.equal((await listExpeditions("111111111111111111","222222222222222222")).some(item=>item.id===id),true);
  assert.equal((await listExpeditions("111111111111111111","333333333333333333")).some(item=>item.id===id),false);
  assert.equal(await getExpedition("111111111111111111",id,"333333333333333333"),null);
  await addExpeditionStage({guildId:"111111111111111111",expeditionId:id,ownerId:"222222222222222222",title:"First clue",prompt:"What is the capital of France?",answer:"Paris",hint:"It is a European capital.",answerSecret:secret});
  await addExpeditionStage({guildId:"111111111111111111",expeditionId:id,ownerId:"222222222222222222",title:"Second clue",prompt:"Name the red planet.",answer:"Mars",answerSecret:secret});
  await publishExpedition({guildId:"111111111111111111",expeditionId:id,ownerId:"222222222222222222"});
  assert.equal((await getExpedition("111111111111111111",id,"333333333333333334"))?.stages.length,0);
  assert.equal(await joinExpedition("111111111111111111",id,"333333333333333333"),true);
  assert.equal((await getExpedition("111111111111111111",id,"333333333333333333"))?.stages.length,1);
  const wrong=await submitExpeditionAnswer({guildId:"111111111111111111",expeditionId:id,userId:"333333333333333333",answer:"London",answerSecret:secret});
  assert.equal(wrong.correct,false);
  const first=await submitExpeditionAnswer({guildId:"111111111111111111",expeditionId:id,userId:"333333333333333333",answer:"  PARIS ",answerSecret:secret});
  assert.equal(first.correct,true);assert.equal(first.nextStage,2);
  const second=await submitExpeditionAnswer({guildId:"111111111111111111",expeditionId:id,userId:"333333333333333333",answer:"Mars",answerSecret:secret});
  assert.equal(second.completed,true);
  const loaded=await getExpedition("111111111111111111",id,"333333333333333333");
  assert.equal(loaded?.viewerProgress?.status,"completed");
  assert.equal(loaded?.expedition.status,"completed");
  assert.equal(loaded?.stages[0]?.prompt,"What is the capital of France?");
  assert.equal("answer_hash" in (loaded?.stages[0]??{}),false);
  assert.equal(await getExpedition("222222222222222222",id),null);
 }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("Expedition answer guesses are rate limited per participant and stage",async()=>{
 const directory=await mkdtemp(join(tmpdir(),"lemegeton-expedition-attempts-"));
 await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
 try{
  const secret="a-long-test-secret-for-expedition-rate-limits";
  const id=await createExpedition({
   guildId:"111111111111111111",ownerId:"222222222222222222",
   title:"Rate limited trail",description:"A bounded answer challenge.",
  });
  await addExpeditionStage({
   guildId:"111111111111111111",expeditionId:id,ownerId:"222222222222222222",
   title:"First stage",prompt:"A simple clue.",answer:"Correct",answerSecret:secret,
  });
  await publishExpedition({guildId:"111111111111111111",expeditionId:id,ownerId:"222222222222222222"});
  await joinExpedition("111111111111111111",id,"333333333333333333");
  for(let attempt=0;attempt<5;attempt+=1){
   const result=await submitExpeditionAnswer({
    guildId:"111111111111111111",expeditionId:id,userId:"333333333333333333",
    answer:"Wrong answer "+attempt,answerSecret:secret,
   });
   assert.equal(result.correct,false);
  }
  await assert.rejects(()=>submitExpeditionAnswer({
   guildId:"111111111111111111",expeditionId:id,userId:"333333333333333333",
   answer:"Correct",answerSecret:secret,
  }),/attempt limit/);
 }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});



test("Expedition team branches, timed stages and invitations remain guild-scoped",async()=>{
 const directory=await mkdtemp(join(tmpdir(),"lemegeton-expedition-teams-"));
 await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
 try{
  const guildId="111111111111111111",otherGuild="999999999999999999";
  const ownerId="222222222222222222",redMember="333333333333333333",teammate="444444444444444444",invitee="555555555555555555";
  const secret="a-long-team-expedition-secret-never-stored";
  const expeditionId=await createExpedition({
   guildId,ownerId,title:"Branching expedition",description:"A server-scoped team challenge.",
   teamMode:"versus",teamNames:["Red","Blue"],
  });
  const firstStage=await addExpeditionStage({
   guildId,expeditionId,ownerId,title:"Choose a route",prompt:"Which route continues?",answer:"continue",
   answerSecret:secret,
  });
  const secondStage=await addExpeditionStage({
   guildId,expeditionId,ownerId,title:"Timed clue",prompt:"This clue remains hidden until its scheduled release.",
   answer:"comet",hint:"It travels around the sun.",answerSecret:secret,
   opensAt:new Date(Date.now()+60*60*1000).toISOString(),
  });
  await editExpeditionStage({
   guildId,expeditionId,ownerId,stageId:firstStage,title:"Choose a route",prompt:"Which route continues?",
   answer:"continue",answerSecret:secret,stageType:"choice",
   options:[
    {key:"continue",label:"Continue to the next clue",targetStageId:secondStage},
    {key:"finish",label:"End the expedition",finish:true},
   ],
  });
  await publishExpedition({guildId,expeditionId,ownerId});
  const owner=await getExpedition(guildId,expeditionId,ownerId);
  assert.equal(owner?.teams.length,2);
  const red=owner?.teams.find(team=>team.name==="Red");
  const blue=owner?.teams.find(team=>team.name==="Blue");
  assert.ok(red?.id);assert.ok(blue?.id);
  assert.equal(await joinExpedition(guildId,expeditionId,redMember,red!.id),true);
  assert.equal(await joinExpedition(guildId,expeditionId,teammate,red!.id),true);
  const player=await getExpedition(guildId,expeditionId,redMember);
  assert.deepEqual(player?.stages[0]?.options.map(option=>option.key),["continue","finish"]);
  const answer=await submitExpeditionAnswer({
   guildId,expeditionId,userId:redMember,answer:"continue",answerSecret:secret,
  });
  assert.equal(answer.correct,true);assert.equal(answer.nextStage,2);
  const teammateProgress=await getExpedition(guildId,expeditionId,teammate);
  assert.equal(teammateProgress?.stageCount,2);
  assert.equal(teammateProgress?.viewerProgress?.current_stage,2);
  assert.equal(teammateProgress?.stages[0]?.prompt,"This stage opens later. Its clues and choices are hidden until then.");
  assert.equal(teammateProgress?.stages[0]?.hint,null);
  assert.equal(teammateProgress?.stages[0]?.options.length,0);
  assert.doesNotMatch(teammateProgress?.stages[0]?.prompt??"",/This clue remains hidden|travels around the sun/i);
  await assert.rejects(()=>submitExpeditionAnswer({
   guildId,expeditionId,userId:redMember,answer:"comet",answerSecret:secret,
  }),/opens at/);
  const invitationId=await createExpeditionInvitation({
   guildId,expeditionId,inviterId:ownerId,inviteeId:invitee,teamId:blue!.id,
  });
  assert.equal((await listExpeditionInvitations(guildId,invitee)).length,1);
  assert.equal((await listExpeditionInvitations(otherGuild,invitee)).length,0);
  await respondExpeditionInvitation({guildId,invitationId,userId:invitee,accept:true});
  assert.equal((await getExpedition(guildId,expeditionId,invitee))?.viewerProgress?.team_id,blue!.id);
  const wrongChoice=await submitExpeditionAnswer({
   guildId,expeditionId,userId:invitee,answer:"finish",answerSecret:secret,
  });
  assert.equal(wrongChoice.correct,false);
  const disputeId=await createExpeditionDispute({
   guildId,expeditionId,submissionId:wrongChoice.submissionId,userId:invitee,
   reason:"The correct answer should be reviewed.",
  });
  await reviewExpeditionDispute({
   guildId,expeditionId,disputeId,reviewerId:ownerId,decision:"accept",
   reason:"The selected finish route is accepted after review.",
  });
  const correctedProgress=await getExpedition(guildId,expeditionId,invitee);
  assert.equal(correctedProgress?.viewerProgress?.status,"completed");
  const finalTeams=(await getExpedition(guildId,expeditionId,ownerId))?.teams;
  assert.equal(finalTeams?.find(team=>team.id===blue!.id)?.status,"completed");
  assert.equal(finalTeams?.find(team=>team.id===red!.id)?.status,"active");
  assert.equal(await getExpedition(otherGuild,expeditionId,invitee),null);
 }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("Expedition stage reordering and published clue corrections preserve answer revisions",async()=>{
 const directory=await mkdtemp(join(tmpdir(),"lemegeton-expedition-revisions-"));
 await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
 try{
  const guildId="111111111111111111",ownerId="222222222222222222",memberId="333333333333333333";
  const secret="a-long-expedition-revision-secret-never-stored";
  const expeditionId=await createExpedition({
   guildId,ownerId,title:"Revision trail",description:"A draft whose answer history remains intact.",
  });
  const first=await addExpeditionStage({
   guildId,expeditionId,ownerId,title:"First",prompt:"Original clue one",answer:"alpha",answerSecret:secret,
  });
  const second=await addExpeditionStage({
   guildId,expeditionId,ownerId,title:"Second",prompt:"Original clue two",answer:"beta",answerSecret:secret,
  });
  await reorderExpeditionStages({guildId,expeditionId,ownerId,stageIds:[second,first]});
  const reordered=await getExpedition(guildId,expeditionId,ownerId);
  assert.deepEqual(reordered?.stages.map(stage=>stage.id),[second,first]);
  await publishExpedition({guildId,expeditionId,ownerId});
  await updateExpeditionStageContent({
   guildId,expeditionId,stageId:second,ownerId,title:"Corrected second",
   prompt:"The corrected clue text.",hint:"A refreshed hint.",
  });
  const revisions=await listExpeditionStageRevisions({guildId,expeditionId,stageId:second,ownerId});
  assert.equal(revisions.length,2);
  assert.equal(revisions[0]?.title,"Second");
  assert.equal(revisions[0]?.prompt,"Original clue two");
  const ownerView=await getExpedition(guildId,expeditionId,ownerId);
  assert.equal(ownerView?.stages[0]?.title,"Corrected second");
  assert.equal(ownerView?.stages[0]?.prompt,"The corrected clue text.");
  assert.equal(await joinExpedition(guildId,expeditionId,memberId),true);
  const memberView=await getExpedition(guildId,expeditionId,memberId);
  assert.equal(memberView?.stages[0]?.title,"Corrected second");
  assert.equal(memberView?.stages[0]?.prompt,"The corrected clue text.");
  const result=await submitExpeditionAnswer({
   guildId,expeditionId,userId:memberId,answer:"beta",answerSecret:secret,
  });
  assert.equal(result.correct,true);
  assert.equal(result.nextStage,1);
 }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});


test("Expedition scheduled stages update the linked public announcement summary",async()=>{
 const directory=await mkdtemp(join(tmpdir(),"lemegeton-expedition-release-"));
 await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
 try{
  const guildId="111111111111111111",ownerId="222222222222222222";
  const expeditionId=await createExpedition({
   guildId,ownerId,title:"Scheduled release",description:"A stage with a public release update.",
  });
  await addExpeditionStage({
   guildId,expeditionId,ownerId,title:"Released clue",prompt:"This clue is now available.",
   answer:"open",answerSecret:"a-long-scheduled-expedition-test-secret",
   opensAt:new Date(Date.now()-60_000).toISOString(),
  });
  await publishExpedition({guildId,expeditionId,ownerId});
  await setExpeditionAnnouncement({
   guildId,expeditionId,ownerId,
   channelId:"666666666666666666",messageId:"777777777777777777",
  });
  assert.equal(await releaseDueExpeditionStages(),1);
  const announcements=await listExpeditionAnnouncements();
  assert.equal(announcements.length,1);
  assert.match(announcements[0]?.released_stage_summary??"",/Stage 1 · Released clue/);
 }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});
