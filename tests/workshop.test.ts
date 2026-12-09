import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {closeDatabase,initDatabase} from "../src/utility/database/libsql/database.js";
import {
  acceptWorkshopInvitation,compareWorkshopRevisions,compileWorkshopMarkdown,createWorkshopMilestone,
  createWorkshopProject,createWorkshopSection,failWorkshopArchiveExport,getWorkshopProject,getWorkshopRevisionReport,
  inviteWorkshopMember,listWorkshopInvitations,listWorkshopRevisionReports,reportWorkshopRevision,
  reserveWorkshopArchiveExport,reviewWorkshopRevision,reviewWorkshopRevisionReport,
  setWorkshopMilestoneStatus,setWorkshopProjectStatus,setWorkshopSectionDependencies,
  setWorkshopSectionReviewer,submitWorkshopRevision,finishWorkshopArchiveExport,
} from "../helpers/community/workshop.js";

const GUILD="111111111111111111";
const OTHER_GUILD="999999999999999999";
const OWNER="222222222222222222";
const CONTRIBUTOR="333333333333333333";
const REVIEWER="444444444444444444";
const MODERATOR="555555555555555555";
const OUTSIDER="666666666666666666";

test("Workshop invitations, role-scoped reviews, dependencies, milestones and approved export persist by guild",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-workshop-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const projectId=await createWorkshopProject({
      guildId:GUILD,ownerId:OWNER,title:"Community guide",
      description:"Build a shared guide in independently reviewed sections.",
    });
    await inviteWorkshopMember({guildId:GUILD,projectId,actorId:OWNER,userId:CONTRIBUTOR,role:"contributor"});
    await inviteWorkshopMember({guildId:GUILD,projectId,actorId:OWNER,userId:REVIEWER,role:"reviewer"});
    const invitations=await listWorkshopInvitations(GUILD,CONTRIBUTOR);
    assert.equal(invitations.length,1);
    assert.equal(invitations[0]?.project_id,projectId);
    await assert.rejects(()=>submitWorkshopRevision({
      guildId:GUILD,projectId,sectionId:"1",authorId:CONTRIBUTOR,content:"Before accepting.",
    }),/not in an open project|Accept a contributor invitation/);
    await acceptWorkshopInvitation({guildId:GUILD,projectId,userId:CONTRIBUTOR});
    await acceptWorkshopInvitation({guildId:GUILD,projectId,userId:REVIEWER});
    await assert.rejects(()=>acceptWorkshopInvitation({guildId:GUILD,projectId,userId:OUTSIDER}),/invitation is no longer available/);

    const introduction=await createWorkshopSection({
      guildId:GUILD,projectId,ownerId:OWNER,title:"Introduction",
      description:"Opening section",assignedTo:CONTRIBUTOR,reviewerId:REVIEWER,
    });
    const second=await createWorkshopSection({
      guildId:GUILD,projectId,ownerId:OWNER,title:"Research",
      description:"Evidence and references",assignedTo:CONTRIBUTOR,reviewerId:REVIEWER,
      dependsOn:[introduction],
    });
    await assert.rejects(()=>submitWorkshopRevision({
      guildId:GUILD,projectId,sectionId:second,authorId:CONTRIBUTOR,content:"Cannot start early.",
    }),/prerequisite section/);
    await assert.rejects(()=>setWorkshopSectionDependencies({
      guildId:GUILD,projectId,sectionId:introduction,actorId:OWNER,dependsOn:[second],
    }),/cycle/);

    const introRevision=await submitWorkshopRevision({
      guildId:GUILD,projectId,sectionId:introduction,authorId:CONTRIBUTOR,
      content:"First version of the introduction.",
    });
    await assert.rejects(()=>submitWorkshopRevision({
      guildId:GUILD,projectId,sectionId:introduction,authorId:CONTRIBUTOR,
      content:"A second pending version.",
    }),/already awaiting review/);
    await assert.rejects(()=>submitWorkshopRevision({
      guildId:GUILD,projectId,sectionId:introduction,authorId:OUTSIDER,
      content:"Unauthorized revision.",
    }),/Accept a contributor invitation/);
    await assert.rejects(()=>reviewWorkshopRevision({
      guildId:GUILD,projectId,sectionId:introduction,revisionId:introRevision,
      reviewerId:OUTSIDER,approve:true,
    }),/Only the owner, an editor or the assigned reviewer/);
    await assert.rejects(()=>reviewWorkshopRevision({
      guildId:GUILD,projectId,sectionId:introduction,revisionId:introRevision,
      reviewerId:CONTRIBUTOR,approve:true,
    }),/assigned reviewer/);
    await reviewWorkshopRevision({
      guildId:GUILD,projectId,sectionId:introduction,revisionId:introRevision,
      reviewerId:REVIEWER,approve:true,note:"Reviewed.",
    });
    await assert.rejects(()=>submitWorkshopRevision({
      guildId:GUILD,projectId,sectionId:introduction,authorId:CONTRIBUTOR,
      content:"Approved sections are immutable.",
    }),/already approved/);

    const firstResearchRevision=await submitWorkshopRevision({
      guildId:GUILD,projectId,sectionId:second,authorId:CONTRIBUTOR,
      content:"Initial research notes.",
    });
    await reviewWorkshopRevision({
      guildId:GUILD,projectId,sectionId:second,revisionId:firstResearchRevision,
      reviewerId:REVIEWER,approve:false,note:"Add one more source.",
    });
    const secondResearchRevision=await submitWorkshopRevision({
      guildId:GUILD,projectId,sectionId:second,authorId:CONTRIBUTOR,
      content:"Revised research notes with a source.",
    });
    const comparison=await compareWorkshopRevisions(GUILD,projectId,second);
    assert.equal(comparison?.previous.id,firstResearchRevision);
    assert.equal(comparison?.latest.id,secondResearchRevision);
    await reviewWorkshopRevision({
      guildId:GUILD,projectId,sectionId:second,revisionId:secondResearchRevision,
      reviewerId:REVIEWER,approve:true,
    });

    const rejectedSection=await createWorkshopSection({
      guildId:GUILD,projectId,ownerId:OWNER,title:"Editorial note",assignedTo:CONTRIBUTOR,reviewerId:REVIEWER,
    });
    const rejectedRevision=await submitWorkshopRevision({
      guildId:GUILD,projectId,sectionId:rejectedSection,authorId:CONTRIBUTOR,content:"A draft that does not fit.",
    });
    await assert.rejects(()=>reviewWorkshopRevision({
      guildId:GUILD,projectId,sectionId:rejectedSection,revisionId:rejectedRevision,
      reviewerId:REVIEWER,approve:false,reject:true,
    }),/rejection reason is required/);
    await reviewWorkshopRevision({
      guildId:GUILD,projectId,sectionId:rejectedSection,revisionId:rejectedRevision,
      reviewerId:REVIEWER,approve:false,reject:true,note:"Outside this project's scope.",
    });
    const rejectedState=await getWorkshopProject(GUILD,projectId);
    assert.equal(rejectedState?.sections.find(section=>section.id===rejectedSection)?.status,"rejected");
    assert.equal(rejectedState?.revisions.find(revision=>revision.id===rejectedRevision)?.review_note,"Outside this project's scope.");
    const correctedRevision=await submitWorkshopRevision({
      guildId:GUILD,projectId,sectionId:rejectedSection,authorId:CONTRIBUTOR,content:"A corrected section within scope.",
    });
    await reviewWorkshopRevision({
      guildId:GUILD,projectId,sectionId:rejectedSection,revisionId:correctedRevision,
      reviewerId:REVIEWER,approve:true,
    });

    const milestoneId=await createWorkshopMilestone({
      guildId:GUILD,projectId,actorId:OWNER,title:"Editorial review",
      description:"Check the approved material",dueAt:"2027-01-15",
    });
    await assert.rejects(()=>setWorkshopProjectStatus({
      guildId:GUILD,projectId,actorId:OWNER,status:"completed",
    }),/Complete every Workshop milestone/);
    await setWorkshopMilestoneStatus({guildId:GUILD,projectId,milestoneId,actorId:OWNER,completed:true});
    await setWorkshopProjectStatus({guildId:GUILD,projectId,actorId:OWNER,status:"completed"});

    const markdown=await compileWorkshopMarkdown({guildId:GUILD,projectId,ownerId:OWNER});
    assert.match(markdown,/Community guide/);
    assert.match(markdown,/First version of the introduction/);
    assert.match(markdown,/Revised research notes with a source/);
    assert.match(markdown,/A corrected section within scope/);
    assert.doesNotMatch(markdown,/A draft that does not fit/);
    assert.doesNotMatch(markdown,/Initial research notes/);
    assert.equal(await reserveWorkshopArchiveExport({guildId:GUILD,projectId,ownerId:OWNER}),true);
    assert.equal(await reserveWorkshopArchiveExport({guildId:GUILD,projectId,ownerId:OWNER}),false);
    await failWorkshopArchiveExport({guildId:GUILD,projectId,ownerId:OWNER});
    assert.equal(await reserveWorkshopArchiveExport({guildId:GUILD,projectId,ownerId:OWNER}),true);
    await finishWorkshopArchiveExport({guildId:GUILD,projectId,ownerId:OWNER,archiveEntryId:"98765"});
    const loaded=await getWorkshopProject(GUILD,projectId);
    assert.equal(loaded?.sections.filter(section=>section.status==="approved").length,3);
    assert.equal(loaded?.revisions.find(revision=>revision.id===secondResearchRevision)?.status,"approved");
    assert.equal(loaded?.project.archive_export_status,"submitted");
    assert.equal(loaded?.project.archive_entry_id,"98765");
    assert.equal(loaded?.milestones[0]?.status,"completed");
    assert.equal(loaded?.dependencies.some(edge=>edge.section_id===second&&edge.depends_on_section_id===introduction),true);
    assert.equal(await getWorkshopProject(OTHER_GUILD,projectId),null);
  }finally{
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});

test("Workshop revision reports hide content locally and retain review decisions",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"lemegeton-workshop-reports-"));
  await initDatabase({path:join(directory,"bot.db"),primaryGuildId:null});
  try{
    const projectId=await createWorkshopProject({
      guildId:GUILD,ownerId:OWNER,title:"Moderation sample",description:"A reportable project.",
    });
    await inviteWorkshopMember({guildId:GUILD,projectId,actorId:OWNER,userId:CONTRIBUTOR,role:"contributor"});
    await acceptWorkshopInvitation({guildId:GUILD,projectId,userId:CONTRIBUTOR});
    const sectionId=await createWorkshopSection({
      guildId:GUILD,projectId,ownerId:OWNER,title:"Public text",assignedTo:CONTRIBUTOR,
    });
    const revisionId=await submitWorkshopRevision({
      guildId:GUILD,projectId,sectionId,authorId:CONTRIBUTOR,content:"Text that moderators need to review.",
    });
    const reportId=await reportWorkshopRevision({
      guildId:GUILD,projectId,sectionId,revisionId,reportedBy:OWNER,reason:"This needs moderator review.",
    });
    assert.equal((await listWorkshopRevisionReports(GUILD)).length,1);
    await assert.rejects(()=>reviewWorkshopRevisionReport({
      guildId:GUILD,reportId,reviewerId:OWNER,decision:"hide",canModerate:true,
    }),/cannot review their own report/);
    assert.equal(await reviewWorkshopRevisionReport({
      guildId:GUILD,reportId,reviewerId:MODERATOR,decision:"hide",
      reviewNote:"Hidden after moderator review.",canModerate:true,
    }),true);
    const report=await getWorkshopRevisionReport(GUILD,reportId);
    assert.equal(report?.status,"hidden");
    assert.equal(report?.reviewed_by,MODERATOR);
    const loaded=await getWorkshopProject(GUILD,projectId);
    assert.equal(loaded?.revisions[0]?.is_hidden,1);
    assert.equal(loaded?.revisions[0]?.hidden_by,MODERATOR);
    assert.equal(loaded?.sections[0]?.status,"rejected");
    assert.equal(await reviewWorkshopRevisionReport({
      guildId:GUILD,reportId,reviewerId:MODERATOR,decision:"dismiss",canModerate:true,
    }),false);
  }finally{
    await closeDatabase();
    await rm(directory,{recursive:true,force:true});
  }
});
