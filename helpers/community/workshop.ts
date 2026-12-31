import { query, queryOne, transaction } from "@/src/utility/database/libsql/database.js";
import { cleanText, isDiscordSnowflake } from "@/helpers/security/security.js";

export interface WorkshopProject {
  id:string;guild_id:string;owner_id:string;title:string;description:string;
  status:"draft"|"open"|"paused"|"completed"|"archived"|"cancelled";created_at:string;
  archive_export_status:"none"|"submitting"|"submitted"|"failed";archive_entry_id:string|null;
}
export interface WorkshopSection {
  id:string;project_id:string;guild_id:string;title:string;description:string;
  assigned_to:string|null;reviewer_id:string|null;status:"open"|"in_review"|"approved"|"changes_requested"|"rejected";position:number;
}
export interface WorkshopRevision {
  id:string;section_id:string;project_id:string;author_id:string;content:string;
  status:"pending"|"approved"|"changes_requested"|"rejected";reviewer_id:string|null;review_note:string|null;created_at:string;
  is_hidden:number;hidden_by:string|null;hide_note:string|null;
}
export interface WorkshopMember {project_id:string;user_id:string;role:"editor"|"contributor"|"reviewer";status:"invited"|"active"|"removed";invited_by:string;created_at:string;accepted_at:string|null;}
export interface WorkshopMilestone {id:string;project_id:string;title:string;description:string;due_at:string|null;status:"open"|"completed";created_by:string;created_at:string;completed_at:string|null;}
export interface WorkshopDependency {section_id:string;depends_on_section_id:string;}
export interface WorkshopDetails {
  project:WorkshopProject;sections:WorkshopSection[];revisions:WorkshopRevision[];
  members:WorkshopMember[];milestones:WorkshopMilestone[];dependencies:WorkshopDependency[];
}

export async function createWorkshopProject(input:{guildId:string;ownerId:string;title:string;description:string}):Promise<string>{
  const title=cleanText(input.title,180),description=cleanText(input.description,1_000);
  if(!title||!description)throw new Error("Provide a project title and description.");
  const row=await queryOne<{id:string}>(
    "INSERT INTO workshop_projects (guild_id,owner_id,title,description,status) VALUES ($1,$2,$3,$4,'open') RETURNING id::text AS id",
    [input.guildId,input.ownerId,title,description],
  );
  if(!row)throw new Error("The project could not be created.");
  return row.id;
}

export async function listWorkshopProjects(guildId:string,limit=15):Promise<Array<{id:string;title:string;status:string;section_count:number}>>{
  return query(
    `SELECT p.id::text AS id,p.title,p.status,
      (SELECT COUNT(*) FROM workshop_sections s WHERE s.project_id=p.id)::INT AS section_count
     FROM workshop_projects p WHERE p.guild_id=$1 AND p.status IN ('open','paused','draft','completed')
     ORDER BY p.created_at DESC LIMIT $2`,
    [guildId,Math.max(1,Math.min(25,Math.floor(limit)))],
  );
}

export async function getWorkshopProject(guildId:string,projectId:string):Promise<WorkshopDetails|null>{
  const project=await queryOne<WorkshopProject>(
    "SELECT id::text,guild_id::text,owner_id::text,title,description,status,created_at,archive_export_status,archive_entry_id::text FROM workshop_projects WHERE id=$1 AND guild_id=$2",
    [projectId,guildId],
  );
  if(!project)return null;
  const [sections,revisions,members,milestones,dependencies]=await Promise.all([
    query<WorkshopSection>(
      "SELECT id::text,project_id::text,guild_id::text,title,description,assigned_to::text,reviewer_id::text,status,position FROM workshop_sections WHERE project_id=$1 AND guild_id=$2 ORDER BY position,id LIMIT 25",
      [projectId,guildId],
    ),
    query<WorkshopRevision>(
      "SELECT id::text,section_id::text,project_id::text,author_id::text,content,status,reviewer_id::text,review_note,created_at,is_hidden,hidden_by::text,hide_note FROM workshop_revisions WHERE project_id=$1 AND guild_id=$2 ORDER BY created_at DESC LIMIT 50",
      [projectId,guildId],
    ),
    query<WorkshopMember>(
      "SELECT project_id::text,user_id::text,role,status,invited_by::text,created_at,accepted_at FROM workshop_members WHERE project_id=$1 AND guild_id=$2 AND status<>'removed' ORDER BY status,role,user_id LIMIT 50",
      [projectId,guildId],
    ),
    query<WorkshopMilestone>(
      "SELECT id::text,project_id::text,title,description,due_at,status,created_by::text,created_at,completed_at FROM workshop_milestones WHERE project_id=$1 AND guild_id=$2 ORDER BY due_at,id LIMIT 25",
      [projectId,guildId],
    ),
    query<WorkshopDependency>(
      "SELECT section_id::text,depends_on_section_id::text FROM workshop_section_dependencies WHERE project_id=$1 AND guild_id=$2 ORDER BY section_id,depends_on_section_id",
      [projectId,guildId],
    ),
  ]);
  return {project,sections,revisions,members,milestones,dependencies};
}

async function getWorkshopRole(guildId:string,projectId:string,userId:string):Promise<"owner"|"editor"|"contributor"|"reviewer"|null>{
  const project=await queryOne<{owner_id:string}>(
    "SELECT owner_id::text FROM workshop_projects WHERE id=$1 AND guild_id=$2",
    [projectId,guildId],
  );
  if(!project)return null;
  if(project.owner_id===userId)return "owner";
  const member=await queryOne<{role:"editor"|"contributor"|"reviewer";status:string}>(
    "SELECT role,status FROM workshop_members WHERE project_id=$1 AND guild_id=$2 AND user_id=$3",
    [projectId,guildId,userId],
  );
  return member?.status==="active"?member.role:null;
}

async function requireWorkshopManager(guildId:string,projectId:string,actorId:string):Promise<void>{
  const role=await getWorkshopRole(guildId,projectId,actorId);
  if(role!=="owner"&&role!=="editor")throw new Error("The project owner or an invited editor is required for this action.");
}

async function validateWorkshopDependencies(
  guildId:string,projectId:string,sectionId:string,dependencyIds:string[],
):Promise<void>{
  const unique=[...new Set(dependencyIds.map(value=>value.trim()).filter(Boolean))];
  if(unique.length>10)throw new Error("A section can depend on no more than ten other sections.");
  if(unique.includes(sectionId))throw new Error("A section cannot depend on itself.");
  if(unique.some(value=>!/^\d+$/.test(value)))throw new Error("Enter valid section IDs for dependencies.");
  if(unique.length){
    const existing=await query<{id:string}>(
      "SELECT id::text AS id FROM workshop_sections WHERE project_id=$1 AND guild_id=$2 AND id IN ("+unique.map((_,index)=>"$"+(index+3)).join(",")+")",
      [projectId,guildId, ...unique],
    );
    if(existing.length!==unique.length)throw new Error("Every dependency must be a section in this project.");
  }
  const edges=await query<{section_id:string;depends_on_section_id:string}>(
    "SELECT section_id::text,depends_on_section_id::text FROM workshop_section_dependencies WHERE project_id=$1 AND guild_id=$2 AND section_id<>$3",
    [projectId,guildId,sectionId],
  );
  const graph=new Map<string,string[]>();
  for(const edge of edges)graph.set(edge.section_id,[...(graph.get(edge.section_id)??[]),edge.depends_on_section_id]);
  graph.set(sectionId,unique);
  const reaches=(node:string,target:string,seen:Set<string>):boolean=>{
    if(node===target)return true;
    if(seen.has(node))return false;
    seen.add(node);
    return (graph.get(node)??[]).some(next=>reaches(next,target,seen));
  };
  for(const dependency of unique){
    if(reaches(dependency,sectionId,new Set()))throw new Error("That dependency would create a cycle.");
  }
}

export async function inviteWorkshopMember(input:{
  guildId:string;projectId:string;actorId:string;userId:string;role:"editor"|"contributor"|"reviewer";
}):Promise<void>{
  if(!isDiscordSnowflake(input.userId))throw new Error("Enter a valid Discord user ID.");
  if(input.userId===input.actorId)throw new Error("You cannot invite yourself to your own Workshop.");
  await requireWorkshopManager(input.guildId,input.projectId,input.actorId);
  const project=await queryOne<{status:string;owner_id:string}>(
    "SELECT status,owner_id::text FROM workshop_projects WHERE id=$1 AND guild_id=$2",
    [input.projectId,input.guildId],
  );
  if(!project||!["open","paused"].includes(project.status))throw new Error("Only an open or paused Workshop can invite collaborators.");
  if(project.owner_id===input.userId)throw new Error("The project owner already has full access.");
  await query(
    `INSERT INTO workshop_members (project_id,guild_id,user_id,role,status,invited_by)
     VALUES ($1,$2,$3,$4,'invited',$5)
     ON CONFLICT (project_id,user_id) DO UPDATE SET
       role=excluded.role,status='invited',invited_by=excluded.invited_by,created_at=CURRENT_TIMESTAMP,accepted_at=NULL`,
    [input.projectId,input.guildId,input.userId,input.role,input.actorId],
  );
}

export async function acceptWorkshopInvitation(input:{guildId:string;projectId:string;userId:string}):Promise<void>{
  const accepted=await queryOne<{project_id:string}>(
    `UPDATE workshop_members SET status='active',accepted_at=CURRENT_TIMESTAMP
     WHERE project_id=$1 AND guild_id=$2 AND user_id=$3 AND status='invited'
       AND EXISTS (SELECT 1 FROM workshop_projects p WHERE p.id=$1 AND p.guild_id=$2 AND p.status IN ('open','paused'))
     RETURNING project_id::text AS project_id`,
    [input.projectId,input.guildId,input.userId],
  );
  if(!accepted)throw new Error("That Workshop invitation is no longer available.");
}

export async function listWorkshopInvitations(guildId:string,userId:string):Promise<Array<{project_id:string;title:string;role:string;invited_by:string}>>{
  return query(
    `SELECT m.project_id::text,p.title,m.role,m.invited_by::text
     FROM workshop_members m JOIN workshop_projects p ON p.id=m.project_id AND p.guild_id=m.guild_id
     WHERE m.guild_id=$1 AND m.user_id=$2 AND m.status='invited' AND p.status IN ('open','paused')
     ORDER BY m.created_at DESC LIMIT 10`,
    [guildId,userId],
  );
}

export async function createWorkshopSection(input:{
  guildId:string;projectId:string;ownerId:string;title:string;description?:string;assignedTo?:string;reviewerId?:string;dependsOn?:string[];
}):Promise<string>{
  const title=cleanText(input.title,180);
  if(!title)throw new Error("A section needs a title.");
  const assignedTo=input.assignedTo?.trim()||null;
  const reviewerId=input.reviewerId?.trim()||null;
  if(assignedTo&&!isDiscordSnowflake(assignedTo))throw new Error("Enter a valid Discord user ID for the assignment.");
  if(reviewerId&&!isDiscordSnowflake(reviewerId))throw new Error("Enter a valid Discord user ID for the reviewer.");
  await requireWorkshopManager(input.guildId,input.projectId,input.ownerId);
  const project=await queryOne<{status:string}>(
    "SELECT status FROM workshop_projects WHERE id=$1 AND guild_id=$2",
    [input.projectId,input.guildId],
  );
  if(!project||project.status!=="open")throw new Error("Only an open project can add sections.");
  if(assignedTo&&await getWorkshopRole(input.guildId,input.projectId,assignedTo)!=="contributor"
    &&await getWorkshopRole(input.guildId,input.projectId,assignedTo)!=="editor")throw new Error("The assigned member must accept a contributor or editor invitation first.");
  if(reviewerId&&await getWorkshopRole(input.guildId,input.projectId,reviewerId)!=="reviewer")throw new Error("The reviewer must accept a reviewer invitation first.");
  const position=await queryOne<{next_position:number}>(
    "SELECT COALESCE(MAX(position),-1)+1 AS next_position FROM workshop_sections WHERE project_id=$1 AND guild_id=$2",
    [input.projectId,input.guildId],
  );
  const row=await queryOne<{id:string}>(
    "INSERT INTO workshop_sections (project_id,guild_id,title,description,assigned_to,reviewer_id,position) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id::text AS id",
    [input.projectId,input.guildId,title,cleanText(input.description,500),assignedTo,reviewerId,position?.next_position??0],
  );
  if(!row)throw new Error("The section could not be created.");
  if(input.dependsOn?.length){
    try{
      await setWorkshopSectionDependencies({guildId:input.guildId,projectId:input.projectId,sectionId:row.id,actorId:input.ownerId,dependsOn:input.dependsOn});
    }catch(error){
      await query("DELETE FROM workshop_sections WHERE id=$1 AND project_id=$2 AND guild_id=$3",[row.id,input.projectId,input.guildId]);
      throw error;
    }
  }
  return row.id;
}

export async function submitWorkshopRevision(input:{
  guildId:string;projectId:string;sectionId:string;authorId:string;content:string;
}):Promise<string>{
  const content=cleanText(input.content,4_000);
  if(!content)throw new Error("A revision cannot be empty.");
  return transaction(async client=>{
    const result=await client.query(
      `SELECT p.owner_id::text,s.assigned_to::text,s.status,p.status AS project_status
       FROM workshop_sections s JOIN workshop_projects p ON p.id=s.project_id
       WHERE s.id=$1 AND s.project_id=$2 AND s.guild_id=$3 FOR UPDATE`,
      [input.sectionId,input.projectId,input.guildId],
    );
    const section=result.rows[0] as {owner_id:string;assigned_to:string|null;status:string;project_status:string}|undefined;
    if(!section||section.project_status!=="open")throw new Error("That section is not in an open project.");
    const membership=section.owner_id===input.authorId?null:await client.query<{role:string;status:string}>(
      "SELECT role,status FROM workshop_members WHERE project_id=$1 AND guild_id=$2 AND user_id=$3",
      [input.projectId,input.guildId,input.authorId],
    );
    const role=section.owner_id===input.authorId?"owner":membership?.rows[0]?.status==="active"?membership.rows[0].role:null;
    if(role!=="owner"&&role!=="editor"&&role!=="contributor")throw new Error("Accept a contributor invitation before submitting a revision.");
    const assignedTo = section.assigned_to == null ? null : String(section.assigned_to);
    if(assignedTo && assignedTo !== input.authorId)throw new Error("This section is assigned to another contributor.");
    const blocked=await client.query<{id:string}>(
      "SELECT d.depends_on_section_id::text AS id FROM workshop_section_dependencies d JOIN workshop_sections s ON s.id=d.depends_on_section_id AND s.project_id=d.project_id AND s.guild_id=d.guild_id WHERE d.project_id=$1 AND d.guild_id=$2 AND d.section_id=$3 AND s.status<>'approved' LIMIT 1",
      [input.projectId,input.guildId,input.sectionId],
    );
    if(blocked.rows[0])throw new Error("Complete and approve the prerequisite section before submitting this revision.");
    if(section.status==="approved")throw new Error("This section is already approved.");
    if(section.status==="in_review")throw new Error("A revision for this section is already awaiting review.");
    const inserted=await client.query<{id:string}>(
      "INSERT INTO workshop_revisions (section_id,project_id,guild_id,author_id,content,status) VALUES ($1,$2,$3,$4,$5,'pending') RETURNING id::text AS id",
      [input.sectionId,input.projectId,input.guildId,input.authorId,content],
    );
    const id=inserted.rows[0]?.id;
    if(!id)throw new Error("The revision could not be saved.");
    await client.query("UPDATE workshop_sections SET status='in_review' WHERE id=$1 AND project_id=$2 AND guild_id=$3",[input.sectionId,input.projectId,input.guildId]);
    return id;
  });
}

export async function reviewWorkshopRevision(input:{
  guildId:string;projectId:string;sectionId:string;revisionId:string;reviewerId:string;approve:boolean;reject?:boolean;note?:string;
}):Promise<void>{
  await transaction(async client=>{
    const result=await client.query(
`SELECT p.owner_id::text,p.status AS project_status,s.reviewer_id::text,s.id::text,r.id::text,r.status,r.author_id::text
       FROM workshop_projects p JOIN workshop_sections s ON s.project_id=p.id
       JOIN workshop_revisions r ON r.section_id=s.id AND r.project_id=p.id
       WHERE p.id=$1 AND p.guild_id=$2 AND s.id=$3 AND r.id=$4 FOR UPDATE`,
      [input.projectId,input.guildId,input.sectionId,input.revisionId],
    );
    const row=result.rows[0] as {owner_id:string;project_status:string;reviewer_id:string|null;status:string;author_id:string}|undefined;
    if(!row||row.status!=="pending")throw new Error("That pending revision was not found.");
    const membership=row.owner_id===input.reviewerId?null:await client.query<{role:string;status:string}>(
      "SELECT role,status FROM workshop_members WHERE project_id=$1 AND guild_id=$2 AND user_id=$3",
      [input.projectId,input.guildId,input.reviewerId],
    );
    const role=row.owner_id===input.reviewerId?"owner":membership?.rows[0]?.status==="active"?membership.rows[0].role:null;
    const manager=role==="owner"||role==="editor";
    if(!manager&&(role!=="reviewer"|| (row.reviewer_id&&row.reviewer_id!==input.reviewerId)))throw new Error("Only the owner, an editor or the assigned reviewer can review this revision.");
    if(row.project_status!=="open")throw new Error("Revisions can only be reviewed while the project is open.");
    if(row.author_id===input.reviewerId)throw new Error("A contributor cannot review their own revision.");
    if(input.approve&&input.reject)throw new Error("Choose only one review decision.");
    const reviewNote=cleanText(input.note,500)||null;
    if(input.reject&&!reviewNote)throw new Error("A rejection reason is required.");
    const status=input.approve?"approved":input.reject?"rejected":"changes_requested";
    await client.query(
      "UPDATE workshop_revisions SET status=$1,reviewer_id=$2,review_note=$3 WHERE id=$4 AND guild_id=$5",
      [status,input.reviewerId,reviewNote,input.revisionId,input.guildId],
    );
    await client.query(
      "UPDATE workshop_sections SET status=$1 WHERE id=$2 AND project_id=$3 AND guild_id=$4",
      [status,input.sectionId,input.projectId,input.guildId],
    );
  });
}


export async function setWorkshopSectionDependencies(input:{
  guildId:string;projectId:string;sectionId:string;actorId:string;dependsOn:string[];
}):Promise<void>{
  await requireWorkshopManager(input.guildId,input.projectId,input.actorId);
  const section=await queryOne<{id:string}>(
    "SELECT s.id::text AS id FROM workshop_sections s JOIN workshop_projects p ON p.id=s.project_id AND p.guild_id=s.guild_id WHERE s.id=$1 AND s.project_id=$2 AND s.guild_id=$3 AND p.status IN ('open','paused')",
    [input.sectionId,input.projectId,input.guildId],
  );
  if(!section)throw new Error("That section is not in an open or paused project.");
  const dependencies=[...new Set(input.dependsOn.map(value=>value.trim()).filter(Boolean))];
  await validateWorkshopDependencies(input.guildId,input.projectId,input.sectionId,dependencies);
  await transaction(async client=>{
    await client.query("DELETE FROM workshop_section_dependencies WHERE project_id=$1 AND guild_id=$2 AND section_id=$3",[input.projectId,input.guildId,input.sectionId]);
    for(const dependencyId of dependencies) await client.query(
      "INSERT INTO workshop_section_dependencies (project_id,guild_id,section_id,depends_on_section_id,created_by) VALUES ($1,$2,$3,$4,$5)",
      [input.projectId,input.guildId,input.sectionId,dependencyId,input.actorId],
    );
  });
}

export async function setWorkshopSectionReviewer(input:{
  guildId:string;projectId:string;sectionId:string;actorId:string;reviewerId:string|null;
}):Promise<void>{
  await requireWorkshopManager(input.guildId,input.projectId,input.actorId);
  const reviewerId=input.reviewerId?.trim()||null;
  if(reviewerId){
    if(!isDiscordSnowflake(reviewerId))throw new Error("Enter a valid Discord user ID for the reviewer.");
    if(await getWorkshopRole(input.guildId,input.projectId,reviewerId)!=="reviewer")throw new Error("The reviewer must accept a reviewer invitation first.");
  }
  const updated=await queryOne<{id:string}>(
    "UPDATE workshop_sections SET reviewer_id=$1 WHERE id=$2 AND project_id=$3 AND guild_id=$4 AND EXISTS (SELECT 1 FROM workshop_projects p WHERE p.id=$3 AND p.guild_id=$4 AND p.status IN ('open','paused')) RETURNING id::text AS id",
    [reviewerId,input.sectionId,input.projectId,input.guildId],
  );
  if(!updated)throw new Error("That section is not in an open or paused project.");
}

export async function createWorkshopMilestone(input:{
  guildId:string;projectId:string;actorId:string;title:string;description?:string;dueAt?:string;
}):Promise<string>{
  await requireWorkshopManager(input.guildId,input.projectId,input.actorId);
  const title=cleanText(input.title,160);
  if(!title)throw new Error("A milestone needs a title.");
  const dueAt=input.dueAt?.trim()||null;
  if(dueAt&&(!/^\d{4}-\d{2}-\d{2}(?:T.*(?:Z|[+-]\d{2}:\d{2}))?$/.test(dueAt)||!Number.isFinite(Date.parse(dueAt)))) {
    throw new Error("Use a valid ISO date or an ISO date-time with an explicit timezone.");
  }
  const row=await queryOne<{id:string}>(
    "INSERT INTO workshop_milestones (project_id,guild_id,title,description,due_at,created_by) SELECT id,guild_id,$3,$4,$5,$6 FROM workshop_projects WHERE id=$1 AND guild_id=$2 AND status IN ('open','paused') RETURNING id::text AS id",
    [input.projectId,input.guildId,title,cleanText(input.description,500),dueAt?new Date(dueAt).toISOString():null,input.actorId],
  );
  if(!row)throw new Error("The milestone could not be added to this project.");
  return row.id;
}

export async function setWorkshopMilestoneStatus(input:{
  guildId:string;projectId:string;milestoneId:string;actorId:string;completed:boolean;
}):Promise<void>{
  await requireWorkshopManager(input.guildId,input.projectId,input.actorId);
  const updated=await queryOne<{id:string}>(
    "UPDATE workshop_milestones SET status=$1,completed_at=$2 WHERE id=$3 AND project_id=$4 AND guild_id=$5 AND EXISTS (SELECT 1 FROM workshop_projects p WHERE p.id=$4 AND p.guild_id=$5 AND p.status IN ('open','paused')) RETURNING id::text AS id",
    [input.completed?"completed":"open",input.completed?new Date().toISOString():null,input.milestoneId,input.projectId,input.guildId],
  );
  if(!updated)throw new Error("That milestone is not in this project.");
}

export async function compareWorkshopRevisions(guildId:string,projectId:string,sectionId:string):Promise<{previous:WorkshopRevision;latest:WorkshopRevision}|null>{
  const revisions=await query<WorkshopRevision>(
    "SELECT id::text,section_id::text,project_id::text,author_id::text,content,status,reviewer_id::text,review_note,created_at,is_hidden,hidden_by::text,hide_note FROM workshop_revisions WHERE project_id=$1 AND section_id=$2 AND guild_id=$3 AND is_hidden=0 ORDER BY created_at DESC,id DESC LIMIT 2",
    [projectId,sectionId,guildId],
  );
  if(revisions.length<2)return null;
  return {previous:revisions[1]!,latest:revisions[0]!};
}

export interface WorkshopRevisionReport {
  id:string;project_id:string;section_id:string;revision_id:string;project_title:string;section_title:string;
  reported_by:string;reason:string;status:"pending"|"dismissed"|"hidden";
  reviewed_by:string|null;review_note:string|null;created_at:string;
}

export async function reportWorkshopRevision(input:{
  guildId:string;projectId:string;sectionId:string;revisionId:string;reportedBy:string;reason:string;
}):Promise<string>{
  const reason=cleanText(input.reason,500);
  if(!reason)throw new Error("A report reason is required.");
  const row=await queryOne<{id:string}>(
    `INSERT INTO workshop_revision_reports (guild_id,project_id,section_id,revision_id,reported_by,reason)
     SELECT r.guild_id,r.project_id,r.section_id,r.id,$5,$6
     FROM workshop_revisions r JOIN workshop_projects p ON p.id=r.project_id AND p.guild_id=r.guild_id
     WHERE r.id=$1 AND r.project_id=$2 AND r.section_id=$3 AND r.guild_id=$4 AND r.is_hidden=0
     ON CONFLICT (guild_id,revision_id,reported_by) DO NOTHING
     RETURNING id::text AS id`,
    [input.revisionId,input.projectId,input.sectionId,input.guildId,input.reportedBy,reason],
  );
  if(!row)throw new Error("That revision is unavailable or you have already reported it.");
  return row.id;
}

export async function listWorkshopRevisionReports(guildId:string,limit=20):Promise<WorkshopRevisionReport[]>{
  return query(
    `SELECT report.id::text,report.project_id::text,report.section_id::text,report.revision_id::text,
       project.title AS project_title,section.title AS section_title,report.reported_by::text,report.reason,
       report.status,report.reviewed_by::text,report.review_note,report.created_at
     FROM workshop_revision_reports report
     JOIN workshop_projects project ON project.id=report.project_id AND project.guild_id=report.guild_id
     JOIN workshop_sections section ON section.id=report.section_id AND section.project_id=report.project_id AND section.guild_id=report.guild_id
     WHERE report.guild_id=$1 AND report.status='pending'
     ORDER BY report.created_at ASC,report.id ASC LIMIT $2`,
    [guildId,Math.max(1,Math.min(25,Math.floor(limit)))],
  );
}

export async function getWorkshopRevisionReport(guildId:string,reportId:string):Promise<WorkshopRevisionReport|null>{
  return queryOne(
    `SELECT report.id::text,report.project_id::text,report.section_id::text,report.revision_id::text,
       project.title AS project_title,section.title AS section_title,report.reported_by::text,report.reason,
       report.status,report.reviewed_by::text,report.review_note,report.created_at
     FROM workshop_revision_reports report
     JOIN workshop_projects project ON project.id=report.project_id AND project.guild_id=report.guild_id
     JOIN workshop_sections section ON section.id=report.section_id AND section.project_id=report.project_id AND section.guild_id=report.guild_id
     WHERE report.guild_id=$1 AND report.id=$2`,
    [guildId,reportId],
  );
}

export async function reviewWorkshopRevisionReport(input:{
  guildId:string;reportId:string;reviewerId:string;decision:"dismiss"|"hide";reviewNote?:string;canModerate:boolean;
}):Promise<boolean>{
  if(!input.canModerate)throw new Error("Manage Messages or Manage Server permission is required to review Workshop reports.");
  const note=cleanText(input.reviewNote,500)||null;
  return transaction(async client=>{
    const selected=await client.query<{revision_id:string;reported_by:string;author_id:string;status:string;project_id:string;section_id:string}>(
      `SELECT report.revision_id::text,report.reported_by::text,revision.author_id::text,report.status,
         report.project_id::text,report.section_id::text
       FROM workshop_revision_reports report
       JOIN workshop_revisions revision ON revision.id=report.revision_id AND revision.project_id=report.project_id AND revision.guild_id=report.guild_id
       WHERE report.id=$1 AND report.guild_id=$2 FOR UPDATE`,
      [input.reportId,input.guildId],
    );
    const report=selected.rows[0];
    if(!report||report.status!=="pending")return false;
    if(report.reported_by===input.reviewerId||report.author_id===input.reviewerId)throw new Error("A reporter or revision author cannot review their own report.");
    if(input.decision==="hide"){
      const hidden=await client.query(
        "UPDATE workshop_revisions SET is_hidden=1,hidden_by=$1,hide_note=$2,status='rejected' WHERE id=$3 AND project_id=$4 AND guild_id=$5 AND is_hidden=0",
        [input.reviewerId,note??"Hidden by a server moderator.",report.revision_id,report.project_id,input.guildId],
      );
      if(hidden.rowCount!==1)throw new Error("That revision is already hidden or no longer available.");
      await client.query(
        "UPDATE workshop_sections SET status='rejected' WHERE id=$1 AND project_id=$2 AND guild_id=$3 AND status='in_review'",
        [report.section_id,report.project_id,input.guildId],
      );
    }
    const updated=await client.query(
      "UPDATE workshop_revision_reports SET status=$1,reviewed_by=$2,review_note=$3,reviewed_at=CURRENT_TIMESTAMP WHERE id=$4 AND guild_id=$5 AND status='pending'",
      [input.decision==="hide"?"hidden":"dismissed",input.reviewerId,note,input.reportId,input.guildId],
    );
    return updated.rowCount===1;
  });
}

export async function compileWorkshopMarkdown(input:{guildId:string;projectId:string;ownerId:string;maximum?:number}):Promise<string>{
  const project=await queryOne<{owner_id:string;title:string;description:string;status:string}>(
    "SELECT owner_id::text,title,description,status FROM workshop_projects WHERE id=$1 AND guild_id=$2",
    [input.projectId,input.guildId],
  );
  if(!project||project.owner_id!==input.ownerId)throw new Error("Only the project owner can export this Workshop.");
  if(project.status!=="completed")throw new Error("Complete the Workshop before exporting its approved compilation.");
  const sections=await query<{
    id:string;title:string;description:string;position:number;content:string;author_id:string;created_at:string;
  }>(
    `SELECT section.id::text,section.title,section.description,section.position,revision.content,
       revision.author_id::text,revision.created_at
     FROM workshop_sections section
     JOIN workshop_revisions revision ON revision.id=(
       SELECT r.id FROM workshop_revisions r
       WHERE r.section_id=section.id AND r.project_id=section.project_id AND r.guild_id=section.guild_id
         AND r.status='approved' AND r.is_hidden=0
       ORDER BY r.created_at DESC,r.id DESC LIMIT 1
     )
     WHERE section.project_id=$1 AND section.guild_id=$2 AND section.status='approved'
     ORDER BY section.position,section.id`,
    [input.projectId,input.guildId],
  );
  const counts=await queryOne<{total:number;approved:number}>(
    "SELECT COUNT(*)::INT AS total,COALESCE(SUM(CASE WHEN status='approved' THEN 1 ELSE 0 END),0)::INT AS approved FROM workshop_sections WHERE project_id=$1 AND guild_id=$2",
    [input.projectId,input.guildId],
  );
  if(!counts||counts.total===0||counts.total!==counts.approved||sections.length!==counts.total) {
    throw new Error("Every project section must have an approved, visible revision before export.");
  }
  const markdown=[
    "# "+project.title,
    "",
    project.description,
    "",
    ...sections.flatMap((section,index)=>[
      "## "+(index+1)+". "+section.title,
      "",
      ...(section.description?[section.description,""]:[]),
      section.content,
      "",
      "_Submitted by <@"+section.author_id+"> · "+new Date(section.created_at).toISOString()+"_",
      "",
    ]),
  ].join("\n").trim()+"\n";
  const maximum=Math.max(3_000,Math.min(60_000,Math.floor(input.maximum??60_000)));
  if(markdown.length>maximum)throw new Error("The approved compilation exceeds the export size limit. Split the project into smaller Workshops.");
  return markdown;
}

export async function reserveWorkshopArchiveExport(input:{guildId:string;projectId:string;ownerId:string}):Promise<boolean>{
  const reserved=await queryOne<{id:string}>(
    `UPDATE workshop_projects SET archive_export_status='submitting',updated_at=CURRENT_TIMESTAMP
     WHERE id=$1 AND guild_id=$2 AND owner_id=$3 AND status='completed'
       AND (archive_export_status IN ('none','failed')
         OR (archive_export_status='submitting' AND datetime(updated_at)<=datetime('now','-10 minutes')))
     RETURNING id::text AS id`,
    [input.projectId,input.guildId,input.ownerId],
  );
  return Boolean(reserved);
}

export async function finishWorkshopArchiveExport(input:{guildId:string;projectId:string;ownerId:string;archiveEntryId:string}):Promise<void>{
  const saved=await queryOne<{id:string}>(
    `UPDATE workshop_projects SET archive_export_status='submitted',archive_entry_id=$1,updated_at=CURRENT_TIMESTAMP
     WHERE id=$2 AND guild_id=$3 AND owner_id=$4 AND archive_export_status='submitting'
     RETURNING id::text AS id`,
    [input.archiveEntryId,input.projectId,input.guildId,input.ownerId],
  );
  if(!saved)throw new Error("The Archive submission state changed before it could be saved.");
}

export async function failWorkshopArchiveExport(input:{guildId:string;projectId:string;ownerId:string}):Promise<void>{
  await query(
    "UPDATE workshop_projects SET archive_export_status='failed',updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND guild_id=$2 AND owner_id=$3 AND archive_export_status='submitting'",
    [input.projectId,input.guildId,input.ownerId],
  );
}

export async function setWorkshopProjectStatus(input:{
  guildId:string;projectId:string;actorId:string;status:"paused"|"open"|"completed"|"archived"|"cancelled";
}):Promise<void>{
  await requireWorkshopManager(input.guildId,input.projectId,input.actorId);
  const row=await queryOne<{status:string}>(
    "SELECT status FROM workshop_projects WHERE id=$1 AND guild_id=$2",
    [input.projectId,input.guildId],
  );
  if(!row)throw new Error("That Workshop project was not found.");
  if(input.status==="open"&&!["paused","draft","open"].includes(row.status))throw new Error("This project cannot be reopened.");
  if(input.status==="paused"&&row.status!=="open")throw new Error("Only an open project can be paused.");
  if(["completed","archived","cancelled"].includes(input.status)&&!["open","paused","draft","completed"].includes(row.status))throw new Error("This project is already closed.");
  if(input.status==="completed"){
    const completion=await queryOne<{total:number;approved:number;open_milestones:number}>(
      "SELECT (SELECT COUNT(*) FROM workshop_sections WHERE project_id=$1 AND guild_id=$2)::INT AS total,(SELECT COUNT(*) FROM workshop_sections WHERE project_id=$1 AND guild_id=$2 AND status='approved')::INT AS approved,(SELECT COUNT(*) FROM workshop_milestones WHERE project_id=$1 AND guild_id=$2 AND status='open')::INT AS open_milestones",
      [input.projectId,input.guildId],
    );
    if(!completion||completion.total===0||completion.total!==completion.approved)throw new Error("Approve every section before completing this Workshop.");
    if(completion.open_milestones>0)throw new Error("Complete every Workshop milestone before completing the project.");
  }
  await query("UPDATE workshop_projects SET status=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND guild_id=$3",[input.status,input.projectId,input.guildId]);
}
