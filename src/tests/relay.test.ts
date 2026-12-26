import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { closeDatabase, initDatabase } from "../utility/database/libsql/database.js";
import { submitArchiveEntry } from "../../helpers/archive/archive.js";
import {
  createRelayBranch, createRelayChain, createRelayInvitation, finishRelayArchivePublication,
  formatRelayCompilation, getRelayChain, hideRelayContribution, joinRelayChain, listRelayChains, reserveRelayArchivePublication,
  parseRelayInvitationResponse, respondRelayInvitation, reviewRelayContribution, submitRelayContribution, voteRelayContribution,
  type RelayDetails,
} from "../../helpers/community/relay.js";

test("Relay invitation response IDs are strictly scoped to an action, guild and invitation", () => {
  const guildId = "111111111111111111";
  assert.deepEqual(parseRelayInvitationResponse("relay:invite-accept:" + guildId + ":42"), {
    action: "accept", guildId, invitationId: "42",
  });
  assert.deepEqual(parseRelayInvitationResponse("relay:invite-decline:" + guildId + ":42"), {
    action: "decline", guildId, invitationId: "42",
  });
  for (const customId of [
    "relay:invite-accept:123:42",
    "relay:invite-accept:" + guildId + ":not-a-number",
    "relay:invite-other:" + guildId + ":42",
    "relay:invite-accept:" + guildId + ":42:extra",
    "other:invite-accept:" + guildId + ":42",
  ]) {
    assert.equal(parseRelayInvitationResponse(customId), null);
  }
});

test("Relay Markdown export includes completed accepted turns only and keeps turn order", () => {
  const details: RelayDetails = {
    chain: {
      id: "relay-1", guild_id: "111111111111111111", owner_id: "222222222222222222",
      title: "Shared universe", premise: "A story begins.\r\nMembers continue it.",
      contribution_limit: 3, review_mode: "owner", join_policy: "open", status: "completed", current_turn: 4,
      created_at: "2026-11-30T00:00:00.000Z",
    },
    members: [],
    contributions: [
      { branch_id: null, id: "3", turn_number: 3, author_id: "444444444444444444", parent_contribution_id: "2", content: "Third accepted turn.", status: "accepted", created_at: "", review_note: null, is_hidden: 0, hidden_by: null, hidden_at: null, hide_note: null },
      { branch_id: null, id: "2", turn_number: 2, author_id: "333333333333333333", parent_contribution_id: "1", content: "Rejected turn.", status: "rejected", created_at: "", review_note: "Out of scope", is_hidden: 0, hidden_by: null, hidden_at: null, hide_note: null },
      { branch_id: null, id: "1", turn_number: 1, author_id: "222222222222222222", parent_contribution_id: null, content: "First accepted turn.", status: "accepted", created_at: "", review_note: null, is_hidden: 0, hidden_by: null, hidden_at: null, hide_note: null },
      { branch_id: null, id: "4", turn_number: 4, author_id: "555555555555555555", parent_contribution_id: "3", content: "Pending turn.", status: "pending", created_at: "", review_note: null, is_hidden: 0, hidden_by: null, hidden_at: null, hide_note: null },
    ],
    revisions: [],
    next_contributor_id: "222222222222222222",
  };

  const markdown = formatRelayCompilation(details);
  assert.ok(markdown.startsWith("# Shared universe\n"));
  assert.ok(markdown.includes("> A story begins.\n> Members continue it."));
  assert.ok(markdown.indexOf("## Turn 1") < markdown.indexOf("## Turn 3"));
  assert.ok(markdown.includes("First accepted turn."));
  assert.ok(markdown.includes("Third accepted turn."));
  assert.ok(!markdown.includes("Rejected turn."));
  assert.ok(!markdown.includes("Pending turn."));
  assert.throws(() => formatRelayCompilation({
    ...details,
    chain: { ...details.chain, status: "open" },
  }), /Only completed Relay branches/);
});

test("Relay rotates turns, advances rejected contributions and remains guild-isolated", async () => {
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-relay-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const chainId=await createRelayChain({
      guildId:"111111111111111111",ownerId:"222222222222222222",
      title:"Shared universe",premise:"Each person adds one paragraph.",contributionLimit:3,reviewMode:"owner",
    });
    await joinRelayChain("111111111111111111",chainId,"333333333333333333");
    await joinRelayChain("111111111111111111",chainId,"444444444444444444");
    await assert.rejects(()=>submitRelayContribution({
      guildId:"222222222222222222",chainId,authorId:"222222222222222222",content:"Wrong server",
    }),/not open/);

    await assert.rejects(()=>submitRelayContribution({
      guildId:"111111111111111111",chainId,authorId:"333333333333333333",content:"Skipping the owner turn",
    }),/It is not your turn/);
    const first=await submitRelayContribution({
      guildId:"111111111111111111",chainId,authorId:"222222222222222222",content:"The first chapter.",
    });
    assert.equal(first.status,"pending");
    await reviewRelayContribution({
      guildId:"111111111111111111",chainId,contributionId:first.id,
      reviewerId:"222222222222222222",approve:true,
    });

    const second=await submitRelayContribution({
      guildId:"111111111111111111",chainId,authorId:"333333333333333333",content:"A new city appeared.",
    });
    await reviewRelayContribution({
      guildId:"111111111111111111",chainId,contributionId:second.id,
      reviewerId:"222222222222222222",approve:true,
    });

    const third=await submitRelayContribution({
      guildId:"111111111111111111",chainId,authorId:"444444444444444444",content:"A disallowed contribution.",
    });
    await reviewRelayContribution({
      guildId:"111111111111111111",chainId,contributionId:third.id,
      reviewerId:"222222222222222222",approve:false,
    });
    const details=await getRelayChain("111111111111111111",chainId);
    assert.equal(details?.chain.current_turn,4);
    assert.equal(details?.chain.status,"completed");
    assert.deepEqual(details?.contributions.map(item=>item.status),["accepted","accepted","rejected"]);
    assert.equal(await getRelayChain("222222222222222222",chainId),null);
  }finally{
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});

test("Relay moderators can hide accepted contributions without exposing them in exports", async () => {
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-relay-moderation-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const chainId=await createRelayChain({
      guildId,ownerId:"222222222222222222",title:"Moderated chain",
      premise:"A chain with one contribution removed from public view.",contributionLimit:2,reviewMode:"owner",
    });
    await joinRelayChain(guildId,chainId,"333333333333333333");
    const first=await submitRelayContribution({guildId,chainId,authorId:"222222222222222222",content:"Visible opening turn."});
    await reviewRelayContribution({
      guildId,chainId,contributionId:first.id,reviewerId:"222222222222222222",approve:true,
    });
    const second=await submitRelayContribution({guildId,chainId,authorId:"333333333333333333",content:"Disallowed contribution."});
    await reviewRelayContribution({
      guildId,chainId,contributionId:second.id,reviewerId:"222222222222222222",approve:true,
    });

    await assert.rejects(()=>hideRelayContribution({
      guildId:"999999999999999999",chainId,contributionId:second.id,
      moderatorId:"444444444444444444",note:"Wrong guild",
    }),/unavailable/);
    await hideRelayContribution({
      guildId,chainId,contributionId:second.id,moderatorId:"444444444444444444",
      note:"Contains disallowed content.",
    });
    const details=await getRelayChain(guildId,chainId);
    const hidden=details?.contributions.find(row=>row.id===second.id);
    assert.equal(hidden?.is_hidden,1);
    assert.equal(hidden?.hidden_by,"444444444444444444");
    assert.ok(hidden?.hidden_at);
    assert.equal(hidden?.hide_note,"Contains disallowed content.");
    assert.equal(formatRelayCompilation(details!).includes("Disallowed contribution."),false);
    assert.equal(formatRelayCompilation(details!).includes("Visible opening turn."),true);
    await assert.rejects(()=>hideRelayContribution({
      guildId,chainId,contributionId:second.id,moderatorId:"444444444444444444",
      note:"Duplicate moderation",
    }),/already hidden/);
  }finally{
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});

test("Relay revision requests preserve the previous version and only the author can resubmit", async () => {
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-relay-revision-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const chainId=await createRelayChain({
      guildId:"111111111111111111",ownerId:"222222222222222222",
      title:"Mystery trail",premise:"Add a clue per turn.",contributionLimit:2,reviewMode:"owner",
    });
    await joinRelayChain("111111111111111111",chainId,"333333333333333333");
    await joinRelayChain("111111111111111111",chainId,"444444444444444444");
    const first=await submitRelayContribution({
      guildId:"111111111111111111",chainId,authorId:"222222222222222222",content:"Opening clue",
    });
    await reviewRelayContribution({
      guildId:"111111111111111111",chainId,contributionId:first.id,
      reviewerId:"222222222222222222",approve:true,
    });
    const pending=await submitRelayContribution({
      guildId:"111111111111111111",chainId,authorId:"333333333333333333",content:"First version",
    });
    await reviewRelayContribution({
      guildId:"111111111111111111",chainId,contributionId:pending.id,
      reviewerId:"222222222222222222",approve:false,requestRevision:true,note:"Clarify the clue",
    });
    await assert.rejects(()=>submitRelayContribution({
      guildId:"111111111111111111",chainId,authorId:"444444444444444444",content:"Attempted overwrite",
    }),/original contributor/);
    const revised=await submitRelayContribution({
      guildId:"111111111111111111",chainId,authorId:"333333333333333333",content:"Revised version",
    });
    assert.equal(revised.id,pending.id);
    assert.equal(revised.turn,2);
    const details=await getRelayChain("111111111111111111",chainId);
    assert.equal(details?.revisions.length,1);
    assert.equal(details?.revisions[0]?.content,"First version");
    assert.equal(details?.revisions[0]?.status,"revision_requested");
    assert.equal(details?.revisions[0]?.review_note,"Clarify the clue");
    assert.equal(details?.next_contributor_id,"333333333333333333");
    await assert.rejects(()=>reviewRelayContribution({
      guildId:"111111111111111111",chainId,contributionId:pending.id,
      reviewerId:"333333333333333333",approve:true,
    }),/Only the chain owner/);
  }finally{
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});


test("Relay branches fork accepted turns and keep their own turn sequence", async () => {
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-relay-branch-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const chainId=await createRelayChain({
      guildId,ownerId:"222222222222222222",title:"Branching tale",
      premise:"A contributor changes the direction of the story.",contributionLimit:2,reviewMode:"automatic",
    });
    await joinRelayChain(guildId,chainId,"333333333333333333");
    await joinRelayChain(guildId,chainId,"444444444444444444");
    const first=await submitRelayContribution({guildId,chainId,authorId:"222222222222222222",content:"The door opens."});
    assert.equal(first.status,"accepted");
    const second=await submitRelayContribution({guildId,chainId,authorId:"333333333333333333",content:"A hidden stairway appears."});
    assert.equal(second.status,"accepted");
    assert.equal((await getRelayChain(guildId,chainId))?.chain.status,"completed");
    const completedChains=await listRelayChains(guildId);
    assert.deepEqual(completedChains.map(item=>({id:item.id,status:item.status,branches:item.branches,members:item.members})),[
      {id:chainId,status:"completed",branches:1,members:3},
    ]);
    assert.deepEqual(await listRelayChains("999999999999999999"),[]);
    const branchId=await createRelayBranch({
      guildId,chainId,actorId:"444444444444444444",parentContributionId:second.id,name:"The other side",
    });
    const firstBranchTurn=await submitRelayContribution({
      guildId,chainId,branchId,authorId:"444444444444444444",content:"A different world waits beyond it.",
    });
    assert.equal(firstBranchTurn.turn,1);
    const secondBranchTurn=await submitRelayContribution({
      guildId,chainId,branchId,authorId:"222222222222222222",content:"The world begins to change.",
    });
    assert.equal(secondBranchTurn.turn,2);
    const branch=await getRelayChain(guildId,chainId,branchId);
    assert.equal(branch?.branch?.name,"The other side");
    assert.equal(branch?.branch?.status,"completed");
    assert.equal(branch?.parentContribution?.id,second.id);
    assert.deepEqual(branch?.contributions.map(row=>row.turn_number),[1,2]);
    const markdown=formatRelayCompilation(branch!);
    assert.ok(markdown.includes("Forked after turn 2"));
    assert.ok(markdown.includes("A hidden stairway appears."));
    assert.ok(markdown.indexOf("A different world waits beyond it.")<markdown.indexOf("The world begins to change."));
    const main=await getRelayChain(guildId,chainId);
    assert.equal(main?.contributions.length,2);
    assert.equal(main?.branch?.name,"Main");
    assert.equal(main?.branch?.status,"completed");
  }finally{
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});

test("Relay invitations are guild-scoped, expire and add only the invited member", async () => {
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-relay-invite-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const chainId=await createRelayChain({
      guildId,ownerId:"222222222222222222",title:"Invitation chain",
      premise:"Only invited members may contribute.",contributionLimit:3,joinPolicy:"invited",
    });
    assert.equal(await joinRelayChain(guildId,chainId,"333333333333333333"),false);
    const invitationId=await createRelayInvitation({
      guildId,chainId,inviterId:"222222222222222222",inviteeId:"333333333333333333",
    });
    assert.equal(await createRelayInvitation({
      guildId,chainId,inviterId:"222222222222222222",inviteeId:"333333333333333333",
    }),invitationId);
    await assert.rejects(()=>respondRelayInvitation({
      guildId,invitationId,userId:"444444444444444444",accept:true,
    }),/does not belong to you/);
    const acceptedChain=await respondRelayInvitation({guildId,invitationId,userId:"333333333333333333",accept:true});
    assert.equal(acceptedChain,chainId);
    const details=await getRelayChain(guildId,chainId);
    assert.ok(details?.members.some(member=>member.user_id==="333333333333333333"));
    assert.equal(await getRelayChain("999999999999999999",chainId),null);
    await assert.rejects(()=>createRelayInvitation({
      guildId,chainId,inviterId:"333333333333333333",inviteeId:"555555555555555555",
    }),/chain owner/);
  }finally{
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});

test("Relay community review requires a member vote and holds the turn for requested revisions", async () => {
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-relay-community-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const chainId=await createRelayChain({
      guildId,ownerId:"222222222222222222",title:"Community story",
      premise:"Members decide what becomes canonical.",contributionLimit:3,reviewMode:"community",
    });
    await joinRelayChain(guildId,chainId,"333333333333333333");
    const first=await submitRelayContribution({
      guildId,chainId,authorId:"222222222222222222",content:"The group finds a map.",
    });
    assert.equal(first.status,"pending");
    await assert.rejects(()=>voteRelayContribution({
      guildId,chainId,contributionId:first.id,voterId:"222222222222222222",vote:"accept",
    }),/own contribution/);
    assert.equal(await voteRelayContribution({
      guildId,chainId,contributionId:first.id,voterId:"333333333333333333",vote:"accept",
    }),"accepted");
    const second=await submitRelayContribution({
      guildId,chainId,authorId:"333333333333333333",content:"The map points north.",
    });
    assert.equal(await voteRelayContribution({
      guildId,chainId,contributionId:second.id,voterId:"222222222222222222",vote:"revision",
    }),"revision_requested");
    const details=await getRelayChain(guildId,chainId);
    assert.equal(details?.branch?.current_turn,2);
    assert.equal(details?.contributions.find(row=>row.id===second.id)?.status,"revision_requested");
    await assert.rejects(()=>reviewRelayContribution({
      guildId,chainId,contributionId:second.id,reviewerId:"222222222222222222",approve:true,
    }),/community review/);
    const revised=await submitRelayContribution({
      guildId,chainId,authorId:"333333333333333333",content:"The map points to the northern pass.",
    });
    assert.equal(revised.id,second.id);
    const afterRevision=await getRelayChain(guildId,chainId);
    assert.equal(afterRevision?.revisions[0]?.content,"The map points north.");
  }finally{
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});

test("Relay Archive publication reservation is owner-only and idempotent", async () => {
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-relay-archive-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const chainId=await createRelayChain({
      guildId,ownerId:"222222222222222222",title:"Archive-ready chain",
      premise:"A short completed story.",contributionLimit:2,reviewMode:"owner",
    });
    await joinRelayChain(guildId,chainId,"333333333333333333");
    const first=await submitRelayContribution({guildId,chainId,authorId:"222222222222222222",content:"Beginning."});
    await reviewRelayContribution({guildId,chainId,contributionId:first.id,reviewerId:"222222222222222222",approve:true});
    const second=await submitRelayContribution({guildId,chainId,authorId:"333333333333333333",content:"Ending."});
    await reviewRelayContribution({guildId,chainId,contributionId:second.id,reviewerId:"222222222222222222",approve:true});
    const reservationDetails=await getRelayChain(guildId,chainId);
    const branchId=reservationDetails?.branch?.id;
    assert.ok(branchId);
    assert.equal(await reserveRelayArchivePublication({
      guildId,chainId,branchId:branchId!,ownerId:"333333333333333333",
    }),false);
    assert.equal(await reserveRelayArchivePublication({
      guildId,chainId,branchId:branchId!,ownerId:"222222222222222222",
    }),true);
    assert.equal(await reserveRelayArchivePublication({
      guildId,chainId,branchId:branchId!,ownerId:"222222222222222222",
    }),false);
    const publishedDetails=await getRelayChain(guildId,chainId);
    assert.ok(publishedDetails);
    const archiveEntryId=await submitArchiveEntry({
      guildId,userId:"222222222222222222",category:"scenes",
      title:"Relay · Archive-ready chain · Main",content:formatRelayCompilation(publishedDetails),
      sourceTitle:publishedDetails.chain.title,mediaType:"Other",tags:["relay","collaborative"],
      spoiler:false,visibility:"server",needsUpload:false,
    });
    await finishRelayArchivePublication({
      guildId,chainId,branchId:branchId!,ownerId:"222222222222222222",archiveEntryId,
    });
    assert.equal(await reserveRelayArchivePublication({
      guildId,chainId,branchId:branchId!,ownerId:"222222222222222222",
    }),false);
    assert.equal((await getRelayChain(guildId,chainId))?.branch?.archive_entry_id,archiveEntryId);
  }finally{
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});


test("Relay turn rotation continues after a rejected contribution", async () => {
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-relay-rejection-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const chainId=await createRelayChain({
      guildId,ownerId:"222222222222222222",title:"Rotation after rejection",
      premise:"Rejected turns still consume their contributor's slot.",contributionLimit:3,reviewMode:"owner",
    });
    await joinRelayChain(guildId,chainId,"333333333333333333");
    await joinRelayChain(guildId,chainId,"444444444444444444");
    const first=await submitRelayContribution({guildId,chainId,authorId:"222222222222222222",content:"Opening."});
    await reviewRelayContribution({guildId,chainId,contributionId:first.id,reviewerId:"222222222222222222",approve:true});
    const rejected=await submitRelayContribution({guildId,chainId,authorId:"333333333333333333",content:"Rejected turn."});
    await reviewRelayContribution({guildId,chainId,contributionId:rejected.id,reviewerId:"222222222222222222",approve:false});
    const next=await submitRelayContribution({guildId,chainId,authorId:"444444444444444444",content:"The next member continues."});
    assert.equal(next.turn,3);
    await reviewRelayContribution({guildId,chainId,contributionId:next.id,reviewerId:"222222222222222222",approve:true});
    const details=await getRelayChain(guildId,chainId);
    assert.equal(details?.next_contributor_id,"222222222222222222");
    assert.deepEqual(details?.contributions.map(row=>row.author_id),[
      "222222222222222222","333333333333333333","444444444444444444",
    ]);
  }finally{
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});


test("Relay hiding a pending contribution advances the turn without blocking the next member", async () => {
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-relay-hide-pending-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const guildId="111111111111111111";
    const chainId=await createRelayChain({
      guildId,ownerId:"222222222222222222",title:"Moderated turn",
      premise:"A hidden pending turn should not block the branch.",contributionLimit:3,reviewMode:"owner",
    });
    await joinRelayChain(guildId,chainId,"333333333333333333");
    await joinRelayChain(guildId,chainId,"444444444444444444");
    const first=await submitRelayContribution({guildId,chainId,authorId:"222222222222222222",content:"Opening."});
    await reviewRelayContribution({guildId,chainId,contributionId:first.id,reviewerId:"222222222222222222",approve:true});
    const pending=await submitRelayContribution({guildId,chainId,authorId:"333333333333333333",content:"Hidden pending turn."});
    await hideRelayContribution({
      guildId,chainId,contributionId:pending.id,moderatorId:"555555555555555555",note:"Removed by moderation.",
    });
    const details=await getRelayChain(guildId,chainId);
    assert.equal(details?.branch?.current_turn,3);
    assert.equal(details?.contributions.find(row=>row.id===pending.id)?.status,"rejected");
    assert.equal(details?.contributions.find(row=>row.id===pending.id)?.is_hidden,1);
    assert.equal(details?.next_contributor_id,"444444444444444444");
    const next=await submitRelayContribution({
      guildId,chainId,authorId:"444444444444444444",content:"The next member continues.",
    });
    assert.equal(next.turn,3);
  }finally{
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});
