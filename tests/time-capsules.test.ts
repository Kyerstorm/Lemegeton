import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { closeDatabase, initDatabase, query } from "../src/utility/database/libsql/database.js";
import {
  cancelTimeCapsule, claimDueTimeCapsules, contributeToTimeCapsule, createTimeCapsule,
  finishTimeCapsuleReveal, getTimeCapsule, listTimeCapsules, markFailedTimeCapsuleDelivered,
  markStaleTimeCapsuleClaimsFailed, moveTimeCapsuleDestination, retryFailedTimeCapsule, sealTimeCapsule, updateTimeCapsuleDetails,
  withdrawTimeCapsuleContribution, zonedDateTimeToIso,
} from "../helpers/community/time-capsules.js";

test("capsules resolve local times in the selected IANA zone and reject daylight-saving gaps and overlaps",async()=>{
  assert.equal(zonedDateTimeToIso("2027-01-05 13:30","Europe/Copenhagen"),"2027-01-05T12:30:00.000Z");
  assert.equal(zonedDateTimeToIso("2027-07-05 13:30","Europe/Copenhagen"),"2027-07-05T11:30:00.000Z");
  assert.throws(()=>zonedDateTimeToIso("2027-03-28 02:30","Europe/Copenhagen"),/does not exist/);
  assert.throws(()=>zonedDateTimeToIso("2027-10-31 02:30","Europe/Copenhagen"),/occurs twice/);
  assert.throws(()=>zonedDateTimeToIso("2027-02-29 12:00","UTC"),/real calendar date/);
  assert.throws(()=>zonedDateTimeToIso("2027-01-05 12:00","Not/A_Timezone"),/valid IANA time zone/);
});

test("capsules persist the selected time zone alongside the UTC reveal instant",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsule-timezone-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const ownerId="222222222222222222";
    const releaseAt=(new Date().getUTCFullYear()+1)+"-01-05 13:30";
    const expectedUtc=zonedDateTimeToIso(releaseAt,"Europe/Copenhagen");
    const id=await createTimeCapsule({
      guildId,ownerId,channelId:"333333333333333333",title:"Timezone-aware capsule",
      releaseAt,timeZone:"Europe/Copenhagen",audience:"owner",
    });
    const details=await getTimeCapsule(guildId,id,ownerId);
    assert.equal(details?.capsule.release_at,expectedUtc);
    assert.equal(details?.capsule.time_zone,"Europe/Copenhagen");
    const listed=await listTimeCapsules(guildId,15,ownerId);
    assert.equal(listed.find(capsule=>capsule.id===id)?.time_zone,"Europe/Copenhagen");
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("time capsules collect one revision per contributor and release only after owner sealing",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsules-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const id=await createTimeCapsule({
      guildId:"111111111111111111",ownerId:"222222222222222222",channelId:"333333333333333333",
      title:"Future message",description:"A note for later",releaseAt:new Date(Date.now()+60*60_000).toISOString(),
      audience:"guild",
    });
    await contributeToTimeCapsule({guildId:"111111111111111111",capsuleId:id,contributorId:"222222222222222222",content:"First version"});
    await contributeToTimeCapsule({guildId:"111111111111111111",capsuleId:id,contributorId:"222222222222222222",content:"Final version"});
    const details=await getTimeCapsule("111111111111111111",id,"222222222222222222");
    assert.equal(details?.capsule.contribution_count,1);
    assert.equal(details?.contributions[0]?.content,"Final version");
    await assert.rejects(()=>sealTimeCapsule({guildId:"111111111111111111",capsuleId:id,ownerId:"444444444444444444"}),/Only the capsule owner/);
    await sealTimeCapsule({guildId:"111111111111111111",capsuleId:id,ownerId:"222222222222222222"});
    assert.equal((await getTimeCapsule("111111111111111111",id,"222222222222222222"))?.capsule.status,"sealed");
    const sealedForOther=await getTimeCapsule("111111111111111111",id,"666666666666666666");
    assert.equal(sealedForOther?.capsule.description,"");
    assert.equal(sealedForOther?.contributions[0]?.content,"");
    await query("UPDATE time_capsules SET release_at='2000-01-01T00:00:00.000Z' WHERE id=$1",[id]);
    const due=await claimDueTimeCapsules();
    assert.equal(due.length,1);
    assert.equal(due[0]?.id,id);
    assert.equal(await finishTimeCapsuleReveal({
      guildId:"111111111111111111",capsuleId:id,claimToken:due[0]!.claim_token,messageId:"555555555555555555",
    }),true);
    assert.equal((await getTimeCapsule("111111111111111111",id,"222222222222222222"))?.capsule.status,"revealed");
    assert.equal((await listTimeCapsules("111111111111111111",15,"666666666666666666")).some(item=>item.id===id),true);
    const revealedForMember=await getTimeCapsule("111111111111111111",id,"666666666666666666");
    assert.equal(revealedForMember?.capsule.description,"A note for later");
    assert.equal(revealedForMember?.contributions[0]?.content,"Final version");
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("capsules are isolated by guild and can be cancelled by their owner",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsule-cancel-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const id=await createTimeCapsule({
      guildId:"111111111111111111",ownerId:"222222222222222222",channelId:"333333333333333333",
      title:"Private note",releaseAt:new Date(Date.now()+60*60_000).toISOString(),audience:"owner",
    });
    assert.equal(await getTimeCapsule("222222222222222222",id),null);
    await cancelTimeCapsule({guildId:"111111111111111111",capsuleId:id,ownerId:"222222222222222222"});
    assert.equal((await getTimeCapsule("111111111111111111",id,"222222222222222222"))?.capsule.status,"cancelled");
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("owner-audience capsules stay private and accept contributions only from their owner",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsule-owner-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const id=await createTimeCapsule({
      guildId:"111111111111111111",ownerId:"222222222222222222",channelId:"333333333333333333",
      title:"Personal capsule",releaseAt:new Date(Date.now()+60*60_000).toISOString(),audience:"owner",
    });
    assert.equal(await getTimeCapsule("111111111111111111",id,"444444444444444444"),null);
    assert.equal((await getTimeCapsule("111111111111111111",id,"222222222222222222"))?.capsule.status,"collecting");
    assert.equal((await listTimeCapsules("111111111111111111",15,"444444444444444444")).some(item=>item.id===id),false);
    assert.equal((await listTimeCapsules("111111111111111111",15,"222222222222222222")).some(item=>item.id===id),true);
    await assert.rejects(()=>contributeToTimeCapsule({
      guildId:"111111111111111111",capsuleId:id,contributorId:"444444444444444444",content:"Not my capsule",
    }),/not accepting contributions/);
    await contributeToTimeCapsule({
      guildId:"111111111111111111",capsuleId:id,contributorId:"222222222222222222",content:"Owner-only contribution",
    });
    await sealTimeCapsule({guildId:"111111111111111111",capsuleId:id,ownerId:"222222222222222222"});
    await query("UPDATE time_capsules SET status='revealed' WHERE id=$1",[id]);
    assert.equal((await listTimeCapsules("111111111111111111",15,"222222222222222222")).some(item=>item.id===id),true);
    assert.equal((await listTimeCapsules("111111111111111111",15,"444444444444444444")).some(item=>item.id===id),false);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("contributor-audience capsule content is visible only to contributors after reveal",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsule-contributors-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const id=await createTimeCapsule({
      guildId:"111111111111111111",ownerId:"222222222222222222",channelId:"333333333333333333",
      title:"Group capsule",description:"A group message",releaseAt:new Date(Date.now()+60*60_000).toISOString(),
      audience:"contributors",
    });
    await contributeToTimeCapsule({guildId:"111111111111111111",capsuleId:id,contributorId:"222222222222222222",content:"Owner contribution"});
    await contributeToTimeCapsule({guildId:"111111111111111111",capsuleId:id,contributorId:"444444444444444444",content:"Member contribution"});
    const preRevealOwner=await getTimeCapsule("111111111111111111",id,"222222222222222222");
    assert.deepEqual(preRevealOwner?.contributions.map(item=>item.content),["Owner contribution","Member contribution"]);
    const preRevealContributor=await getTimeCapsule("111111111111111111",id,"444444444444444444");
    assert.deepEqual(preRevealContributor?.contributions.map(item=>item.content),["","Member contribution"]);
    assert.deepEqual(preRevealContributor?.contributions.map(item=>item.contributor_id),["","444444444444444444"]);
    assert.equal(preRevealContributor?.contributions[0]?.id,"");
    assert.ok(preRevealContributor?.contributions[1]?.id);
    assert.equal(preRevealContributor?.contributions[0]?.created_at,"");
    assert.ok(preRevealContributor?.contributions[1]?.created_at);
    const preRevealOutsider=await getTimeCapsule("111111111111111111",id,"555555555555555555");
    assert.equal(preRevealOutsider?.capsule.owner_id,"");
    assert.equal(preRevealOutsider?.capsule.channel_id,"");
    assert.deepEqual(preRevealOutsider?.contributions.map(item=>item.contributor_id),["",""]);
    assert.deepEqual(preRevealOutsider?.contributions.map(item=>item.content),["",""]);
    await sealTimeCapsule({guildId:"111111111111111111",capsuleId:id,ownerId:"222222222222222222"});
    await query("UPDATE time_capsules SET release_at='2000-01-01T00:00:00.000Z' WHERE id=$1",[id]);
    const [due]=await claimDueTimeCapsules();
    assert.equal(due?.id,id);
    assert.equal(await finishTimeCapsuleReveal({
      guildId:"111111111111111111",capsuleId:id,claimToken:due!.claim_token,
    }),true);
    const outsider=await getTimeCapsule("111111111111111111",id,"555555555555555555");
    assert.equal(outsider,null,"revealed contributor-audience capsules are not addressable by non-participants");
    assert.equal((await listTimeCapsules("111111111111111111",15,"555555555555555555")).some(item=>item.id===id),false);
    assert.equal((await listTimeCapsules("111111111111111111",15,"444444444444444444")).some(item=>item.id===id),true);
    assert.equal((await listTimeCapsules("111111111111111111",15,"222222222222222222")).some(item=>item.id===id),true);
    const contributor=await getTimeCapsule("111111111111111111",id,"444444444444444444");
    assert.equal(contributor?.capsule.description,"A group message");
    assert.equal(contributor?.capsule.owner_id,"");
    assert.equal(contributor?.capsule.channel_id,"");
    assert.equal((await listTimeCapsules("111111111111111111",15,"444444444444444444"))
      .find(item=>item.id===id)?.owner_id,"");
    assert.deepEqual(contributor?.contributions.map(item=>item.content),["Owner contribution","Member contribution"]);
    assert.deepEqual(contributor?.contributions.map(item=>item.contributor_id),["222222222222222222","444444444444444444"]);
    assert.ok(contributor?.contributions.every(item=>item.id.length>0&&Boolean(item.created_at)));
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("stale capsule worker claims become owner-recoverable failures without automatic resend",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsule-stale-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const id=await createTimeCapsule({
      guildId:"111111111111111111",ownerId:"222222222222222222",channelId:"333333333333333333",
      title:"Interrupted delivery",description:"Do not duplicate this reveal",
      releaseAt:new Date(Date.now()-60_000).toISOString(),audience:"guild",
    });
    await contributeToTimeCapsule({
      guildId:"111111111111111111",capsuleId:id,contributorId:"222222222222222222",content:"Stored contribution",
    });
    await sealTimeCapsule({guildId:"111111111111111111",capsuleId:id,ownerId:"222222222222222222"});
    await query(
      "UPDATE time_capsules SET status='revealing',claim_token='expired-claim',claimed_at=datetime('now','-10 minutes') WHERE id=$1",
      [id],
    );
    const stale=await markStaleTimeCapsuleClaimsFailed();
    assert.equal(stale.length,1);
    assert.equal(stale[0]?.id,id);
    assert.equal(stale[0]?.owner_id,"222222222222222222");
    const due=await claimDueTimeCapsules();
    assert.equal(due.length,0);
    const status=await query("SELECT status,delivery_error,claim_token FROM time_capsules WHERE id=$1 AND guild_id=$2",[id,"111111111111111111"]);
    assert.equal(status[0]?.status,"failed");
    assert.match(String(status[0]?.delivery_error),/status unknown/i);
    assert.equal(status[0]?.claim_token,null);
    assert.equal((await markStaleTimeCapsuleClaimsFailed()).length,0);
    assert.equal((await claimDueTimeCapsules()).length,0);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});



test("capsule owners can edit title, reveal text and future time zone while collecting",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsule-edit-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const ownerId="222222222222222222";
    const id=await createTimeCapsule({
      guildId,ownerId,channelId:"333333333333333333",title:"Original title",
      description:"Original text",releaseAt:new Date(Date.now()+60*60_000).toISOString(),
    });
    const year=new Date().getUTCFullYear()+1;
    const localRelease=String(year)+"-01-05 13:30";
    await assert.rejects(()=>updateTimeCapsuleDetails({
      guildId,capsuleId:id,ownerId:"444444444444444444",title:"Unauthorized",
      releaseAt:localRelease,timeZone:"Europe/Copenhagen",
    }),/Only the capsule owner/);
    await updateTimeCapsuleDetails({
      guildId,capsuleId:id,ownerId,title:"Updated title",description:"Updated reveal text",
      releaseAt:localRelease,timeZone:"Europe/Copenhagen",
    });
    const item=await getTimeCapsule(guildId,id,ownerId);
    assert.equal(item?.capsule.title,"Updated title");
    assert.equal(item?.capsule.description,"Updated reveal text");
    assert.equal(item?.capsule.time_zone,"Europe/Copenhagen");
    assert.equal(item?.capsule.release_at,zonedDateTimeToIso(localRelease,"Europe/Copenhagen"));
    await sealTimeCapsule({guildId,capsuleId:id,ownerId});
    await assert.rejects(()=>updateTimeCapsuleDetails({
      guildId,capsuleId:id,ownerId,title:"Too late",releaseAt:localRelease,timeZone:"UTC",
    }),/only be edited while it is collecting/);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("contributors can withdraw only their own capsule entry before sealing",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsule-withdraw-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const id=await createTimeCapsule({
      guildId,ownerId:"222222222222222222",channelId:"333333333333333333",
      title:"Shared notes",releaseAt:new Date(Date.now()+60*60_000).toISOString(),audience:"guild",
    });
    await contributeToTimeCapsule({guildId,capsuleId:id,contributorId:"444444444444444444",content:"Keep this entry"});
    await contributeToTimeCapsule({guildId,capsuleId:id,contributorId:"555555555555555555",content:"Withdraw this entry"});
    assert.equal(await withdrawTimeCapsuleContribution({
      guildId,capsuleId:id,contributorId:"666666666666666666",
    }),false);
    assert.equal(await withdrawTimeCapsuleContribution({
      guildId:"777777777777777777",capsuleId:id,contributorId:"555555555555555555",
    }),false);
    assert.equal(await withdrawTimeCapsuleContribution({
      guildId,capsuleId:id,contributorId:"555555555555555555",
    }),true);
    const item=await getTimeCapsule(guildId,id,"222222222222222222");
    assert.deepEqual(item?.contributions.map(entry=>entry.content),["Keep this entry"]);
    await sealTimeCapsule({guildId,capsuleId:id,ownerId:"222222222222222222"});
    assert.equal(await withdrawTimeCapsuleContribution({
      guildId,capsuleId:id,contributorId:"444444444444444444",
    }),false);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("capsule owners can move an undelivered guild reveal without crossing guild or audience boundaries",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsule-destination-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const ownerId="222222222222222222";
    const firstChannel="333333333333333333";
    const secondChannel="444444444444444444";
    const id=await createTimeCapsule({
      guildId,ownerId,channelId:firstChannel,title:"Moveable reveal",
      releaseAt:new Date(Date.now()+60*60_000).toISOString(),audience:"guild",
    });
    await assert.rejects(()=>moveTimeCapsuleDestination({
      guildId,capsuleId:id,ownerId:"555555555555555555",channelId:secondChannel,
    }),/Only the capsule owner/);
    await assert.rejects(()=>moveTimeCapsuleDestination({
      guildId:"666666666666666666",capsuleId:id,ownerId,channelId:secondChannel,
    }),/Only the capsule owner/);
    await moveTimeCapsuleDestination({guildId,capsuleId:id,ownerId,channelId:secondChannel});
    assert.equal((await getTimeCapsule(guildId,id,ownerId))?.capsule.channel_id,secondChannel);
    await sealTimeCapsule({guildId,capsuleId:id,ownerId});
    await moveTimeCapsuleDestination({guildId,capsuleId:id,ownerId,channelId:firstChannel});
    assert.equal((await getTimeCapsule(guildId,id,ownerId))?.capsule.channel_id,firstChannel);
    const privateId=await createTimeCapsule({
      guildId,ownerId,channelId:firstChannel,title:"Private reveal",
      releaseAt:new Date(Date.now()+60*60_000).toISOString(),audience:"owner",
    });
    await assert.rejects(()=>moveTimeCapsuleDestination({
      guildId,capsuleId:privateId,ownerId,channelId:secondChannel,
    }),/Only guild-audience capsules/);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("failed capsule delivery can be reconciled as delivered only by its owner",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsule-reconcile-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const ownerId="222222222222222222";
    const id=await createTimeCapsule({
      guildId,ownerId,channelId:"333333333333333333",title:"Delivered reveal",
      releaseAt:new Date(Date.now()+60*60_000).toISOString(),audience:"guild",
    });
    await query("UPDATE time_capsules SET status='failed',delivery_error='Worker acknowledgement failed' WHERE id=$1 AND guild_id=$2",[id,guildId]);
    await assert.rejects(()=>markFailedTimeCapsuleDelivered({
      guildId,capsuleId:id,ownerId:"444444444444444444",confirmation:"DELIVERED",messageId:"555555555555555555",
    }),/Only the capsule owner/);
    await assert.rejects(()=>markFailedTimeCapsuleDelivered({
      guildId,capsuleId:id,ownerId,confirmation:"yes",messageId:"555555555555555555",
    }),/Type DELIVERED/);
    await assert.rejects(()=>markFailedTimeCapsuleDelivered({
      guildId,capsuleId:id,ownerId,confirmation:"DELIVERED",
    }),/message ID/);
    assert.equal(await markFailedTimeCapsuleDelivered({
      guildId,capsuleId:id,ownerId,confirmation:"DELIVERED",messageId:"555555555555555555",
    }),true);
    const item=await getTimeCapsule(guildId,id,ownerId);
    assert.equal(item?.capsule.status,"revealed");
    assert.equal(item?.capsule.delivery_error,null);
    const stored=await query("SELECT revealed_message_id::text AS message_id FROM time_capsules WHERE id=$1 AND guild_id=$2",[id,guildId]);
    assert.equal(stored[0]?.message_id,"555555555555555555");
    assert.equal(await markFailedTimeCapsuleDelivered({
      guildId,capsuleId:id,ownerId,confirmation:"DELIVERED",messageId:"555555555555555555",
    }),false);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("failed capsule deliveries require owner verification before retry and never auto-requeue",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsule-retry-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const ownerId="222222222222222222";
    const id=await createTimeCapsule({
      guildId,ownerId,channelId:"333333333333333333",title:"Retryable reveal",
      releaseAt:new Date(Date.now()+60*60_000).toISOString(),audience:"guild",
    });
    await contributeToTimeCapsule({guildId,capsuleId:id,contributorId:ownerId,content:"A single reveal"});
    await sealTimeCapsule({guildId,capsuleId:id,ownerId});
    await query("UPDATE time_capsules SET status='failed',delivery_error='Delivery status unknown',release_at='2000-01-01T00:00:00.000Z' WHERE id=$1 AND guild_id=$2",[id,guildId]);
    assert.equal((await claimDueTimeCapsules()).length,0);
    await assert.rejects(()=>retryFailedTimeCapsule({
      guildId,capsuleId:id,ownerId:"444444444444444444",confirmation:"NO MESSAGE WAS POSTED",
    }),/Only the capsule owner/);
    await assert.rejects(()=>retryFailedTimeCapsule({
      guildId,capsuleId:id,ownerId,confirmation:"YES",
    }),/confirm the destination was checked/);
    assert.equal(await retryFailedTimeCapsule({
      guildId,capsuleId:id,ownerId,confirmation:"NO MESSAGE WAS POSTED",
    }),true);
    const item=await getTimeCapsule(guildId,id,ownerId);
    assert.equal(item?.capsule.status,"sealed");
    assert.equal(item?.capsule.delivery_error,null);
    const due=await claimDueTimeCapsules();
    assert.equal(due.length,1);
    assert.equal(due[0]?.id,id);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});


test("failed capsules remain browseable only by their owner for delivery recovery",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsule-failed-browse-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const otherGuildId="999999999999999999";
    const ownerId="222222222222222222";
    const outsiderId="444444444444444444";
    const id=await createTimeCapsule({
      guildId,ownerId,channelId:"333333333333333333",title:"Failed reveal recovery",
      releaseAt:new Date(Date.now()+60*60_000).toISOString(),audience:"contributors",
    });
    await contributeToTimeCapsule({
      guildId,capsuleId:id,contributorId:ownerId,content:"Owner contribution",
    });
    await sealTimeCapsule({guildId,capsuleId:id,ownerId});
    await query(
      "UPDATE time_capsules SET status='failed',delivery_error='Delivery status unknown' WHERE id=$1 AND guild_id=$2",
      [id,guildId],
    );

    const ownerCapsules=await listTimeCapsules(guildId,15,ownerId);
    assert.equal(ownerCapsules.find(item=>item.id===id)?.status,"failed");
    assert.equal((await listTimeCapsules(guildId,15,outsiderId)).some(item=>item.id===id),false);
    assert.equal(await getTimeCapsule(guildId,id,outsiderId),null);
    assert.equal((await listTimeCapsules(otherGuildId,15,ownerId)).some(item=>item.id===id),false);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});


test("failed guild reveals can move only after the owner confirms no post was sent",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsule-failed-move-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const ownerId="222222222222222222";
    const originalChannel="333333333333333333";
    const replacementChannel="444444444444444444";
    const id=await createTimeCapsule({
      guildId,ownerId,channelId:originalChannel,title:"Recoverable reveal",
      releaseAt:new Date(Date.now()+60*60_000).toISOString(),audience:"guild",
    });
    await contributeToTimeCapsule({guildId,capsuleId:id,contributorId:ownerId,content:"Complete reveal"});
    await sealTimeCapsule({guildId,capsuleId:id,ownerId});
    await query(
      "UPDATE time_capsules SET status='failed',delivery_error='Destination unavailable' WHERE id=$1 AND guild_id=$2",
      [id,guildId],
    );

    await assert.rejects(()=>moveTimeCapsuleDestination({
      guildId,capsuleId:id,ownerId:"555555555555555555",channelId:replacementChannel,
      confirmation:"NO MESSAGE WAS POSTED",
    }),/Only the capsule owner/);
    await assert.rejects(()=>moveTimeCapsuleDestination({
      guildId,capsuleId:id,ownerId,channelId:replacementChannel,
      confirmation:"maybe",
    }),/type NO MESSAGE WAS POSTED/);

    await moveTimeCapsuleDestination({
      guildId,capsuleId:id,ownerId,channelId:replacementChannel,
      confirmation:"NO MESSAGE WAS POSTED",
    });
    const recovered=await getTimeCapsule(guildId,id,ownerId);
    assert.equal(recovered?.capsule.channel_id,replacementChannel);
    assert.equal(recovered?.capsule.status,"sealed");
    assert.equal(recovered?.capsule.delivery_error,null);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});

test("contributor-audience delivery retry explicitly warns that already delivered DMs can repeat",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsule-partial-dm-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const ownerId="222222222222222222";
    const contributorId="333333333333333333";
    const id=await createTimeCapsule({
      guildId,ownerId,channelId:"444444444444444444",title:"Private reveal retry",
      releaseAt:new Date(Date.now()+60*60_000).toISOString(),audience:"contributors",
    });
    await contributeToTimeCapsule({guildId,capsuleId:id,contributorId,content:"Shared later"});
    await sealTimeCapsule({guildId,capsuleId:id,ownerId});
    await query(
      "UPDATE time_capsules SET status='failed',delivery_error='A recipient DM may already have succeeded' WHERE id=$1 AND guild_id=$2",
      [id,guildId],
    );
    await assert.rejects(()=>retryFailedTimeCapsule({
      guildId,capsuleId:id,ownerId,confirmation:"NO RECIPIENT RECEIVED IT",
    }),/RETRY MAY DUPLICATE RECEIVED DMS/);
    assert.equal(await retryFailedTimeCapsule({
      guildId,capsuleId:id,ownerId,confirmation:"RETRY MAY DUPLICATE RECEIVED DMS",
    }),true);
    assert.equal((await getTimeCapsule(guildId,id,ownerId))?.capsule.status,"sealed");
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});


test("capsules enforce the nine-upload slot limit and 18 MB combined attachment budget",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-capsule-attachment-budget-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const ownerId="222222222222222222";
    const namespace="time-capsules/"+guildId;
    let assetNumber=0;
    async function attachment(contributorId:string,sizeBytes:number){
      assetNumber+=1;
      const objectKey=namespace+"/budget-"+assetNumber+".mp3";
      await query(
        "INSERT INTO media_assets (provider,namespace,bucket_name,object_key,content_type,size_bytes,sha256,is_private,uploaded_by,guild_id) " +
        "VALUES ('rocksdb',$1,'local',$2,'audio/mpeg',$3,$4,TRUE,$5,$6)",
        [namespace,objectKey,sizeBytes,"a".repeat(64),contributorId,guildId],
      );
      return {objectKey,name:"budget-"+assetNumber+".mp3",contentType:"audio/mpeg",sizeBytes};
    }

    const countCapsule=await createTimeCapsule({
      guildId,ownerId,channelId:"333333333333333333",title:"Attachment count",
      releaseAt:new Date(Date.now()+60*60_000).toISOString(),
    });
    for(let i=0;i<9;i++){
      const contributorId=String(300000000000000000n+BigInt(i+1));
      await contributeToTimeCapsule({
        guildId,capsuleId:countCapsule,contributorId,content:"",
        attachment:await attachment(contributorId,1),
      });
    }
    const tenthId="300000000000000010";
    const tenthAttachment=await attachment(tenthId,1);
    await assert.rejects(()=>contributeToTimeCapsule({
      guildId,capsuleId:countCapsule,contributorId:tenthId,content:"",
      attachment:tenthAttachment,
    }),/at most 9 uploaded files/);

    const sizeCapsule=await createTimeCapsule({
      guildId,ownerId,channelId:"333333333333333333",title:"Attachment budget",
      releaseAt:new Date(Date.now()+60*60_000).toISOString(),
    });
    const sizes=[8*1024*1024,8*1024*1024,2*1024*1024];
    for(let i=0;i<sizes.length;i++){
      const contributorId=String(400000000000000000n+BigInt(i+1));
      await contributeToTimeCapsule({
        guildId,capsuleId:sizeCapsule,contributorId,content:"",
        attachment:await attachment(contributorId,sizes[i]!),
      });
    }
    const overBudgetId="400000000000000004";
    const overBudgetAttachment=await attachment(overBudgetId,1);
    await assert.rejects(()=>contributeToTimeCapsule({
      guildId,capsuleId:sizeCapsule,contributorId:overBudgetId,content:"",
      attachment:overBudgetAttachment,
    }),/18 MB or less/);
  }finally{await closeDatabase();await rm(directory,{recursive:true,force:true});}
});
