import {
  ActionRowBuilder,AttachmentBuilder,ButtonBuilder,ButtonStyle,EmbedBuilder,MessageFlags,ModalBuilder,
  PermissionFlagsBits,SlashCommandBuilder,StringSelectMenuBuilder,TextInputBuilder,TextInputStyle,
  type ButtonInteraction,type ChatInputCommandInteraction,type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import type {FeatureCommand} from "../../helpers/commands/command.js";
import {EMBED_COLOURS} from "../../helpers/embeds/core.js";
import {submitArchiveEntry} from "../../helpers/archive/archive.js";
import {
  acceptWorkshopInvitation,compareWorkshopRevisions,compileWorkshopMarkdown,createWorkshopMilestone,
  createWorkshopProject,createWorkshopSection,failWorkshopArchiveExport,finishWorkshopArchiveExport,
  getWorkshopProject,getWorkshopRevisionReport,inviteWorkshopMember,listWorkshopInvitations,
  listWorkshopProjects,listWorkshopRevisionReports,reportWorkshopRevision,reserveWorkshopArchiveExport,
  reviewWorkshopRevision,reviewWorkshopRevisionReport,setWorkshopMilestoneStatus,
  setWorkshopProjectStatus,setWorkshopSectionDependencies,setWorkshopSectionReviewer,
  submitWorkshopRevision,
} from "../../helpers/community/workshop.js";

type WorkshopDetails=NonNullable<Awaited<ReturnType<typeof getWorkshopProject>>>;

function workshopModal(customId:string,title:string,fields:Array<{
  id:string;label:string;paragraph?:boolean;required?:boolean;max?:number;placeholder?:string;
}>):ModalBuilder{
  const result=new ModalBuilder().setCustomId(customId).setTitle(title.slice(0,45));
  for(const field of fields.slice(0,5)){
    result.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId(field.id).setLabel(field.label.slice(0,45))
        .setStyle(field.paragraph?TextInputStyle.Paragraph:TextInputStyle.Short)
        .setMaxLength(field.max??200).setRequired(field.required??false)
        .setPlaceholder(field.placeholder??"Optional"),
    ));
  }
  return result;
}

function isManager(interaction:ButtonInteraction|StringSelectMenuInteraction|ModalSubmitInteraction|ChatInputCommandInteraction):boolean{
  return Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
    ||interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)
    ||interaction.memberPermissions?.has(PermissionFlagsBits.Administrator));
}

function workshopRole(item:WorkshopDetails,userId:string):string|null{
  if(item.project.owner_id===userId)return "owner";
  const member=item.members.find(entry=>entry.user_id===userId&&entry.status==="active");
  return member?.role??null;
}

function canManageProject(item:WorkshopDetails,userId:string):boolean{
  const role=workshopRole(item,userId);
  return role==="owner"||role==="editor";
}

function canContribute(item:WorkshopDetails,userId:string):boolean{
  const role=workshopRole(item,userId);
  return role==="owner"||role==="editor"||role==="contributor";
}

export class WorkshopCommand implements FeatureCommand{
  readonly data=new SlashCommandBuilder().setName("workshop")
    .setDescription("Build collaborative projects through invited roles, reviewed sections and milestones.");

  async execute(interaction:ChatInputCommandInteraction):Promise<void>{
    if(!interaction.guildId){
      await interaction.reply({content:"Workshop projects are available inside a server.",flags:MessageFlags.Ephemeral});
      return;
    }
    await interaction.reply({...this.homePayload(isManager(interaction)),flags:MessageFlags.Ephemeral});
  }

  async handleButton(interaction:ButtonInteraction):Promise<boolean>{
    if(!interaction.customId.startsWith("workshop:"))return false;
    const [,action,projectId,sectionId,revisionId]=interaction.customId.split(":");
    if(!interaction.guildId){
      await interaction.reply({content:"Workshop projects are available inside a server.",flags:MessageFlags.Ephemeral});
      return true;
    }
    if(action==="home"){await interaction.update(this.homePayload(isManager(interaction)));return true;}
    if(action==="create"){
      await interaction.showModal(workshopModal("workshop:create-submit","Create a Workshop",[
        {id:"title",label:"Project title",required:true,max:180},
        {id:"description",label:"Project description",required:true,paragraph:true,max:1_000},
      ]));
      return true;
    }
    if(action==="browse"){
      await interaction.deferUpdate();
      await interaction.editReply(await this.browsePayload(interaction.guildId));
      return true;
    }
    if(action==="invitations"){
      await interaction.update(await this.invitationsPayload(interaction.guildId,interaction.user.id));
      return true;
    }
    if(action==="reports"){
      if(!isManager(interaction)){
        await interaction.reply({content:"Manage Messages or Manage Server permission is required to review Workshop reports.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.update(await this.reportQueuePayload(interaction.guildId));
      return true;
    }
    if(action==="report-hide"||action==="report-dismiss"){
      if(!projectId||!isManager(interaction)){
        await interaction.reply({content:"Manage Messages or Manage Server permission is required to review Workshop reports.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const report=await getWorkshopRevisionReport(interaction.guildId,projectId);
      if(!report||report.status!=="pending"){
        await interaction.reply({content:"That Workshop report is no longer pending.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(workshopModal(
        "workshop:report-review-submit:"+(action==="report-hide"?"hide":"dismiss")+":"+report.id,
        "Review Workshop report",
        [{id:"note",label:"Moderator review note (optional)",paragraph:true,max:500}],
      ));
      return true;
    }
    if(action==="accept"){
      if(!projectId)return false;
      try{
        await acceptWorkshopInvitation({guildId:interaction.guildId,projectId,userId:interaction.user.id});
        const item=await getWorkshopProject(interaction.guildId,projectId);
        await interaction.update(item?this.projectPayload(item,interaction.user.id):this.homePayload(isManager(interaction)));
      }catch(error){
        await interaction.reply({content:error instanceof Error?error.message:"The invitation could not be accepted.",flags:MessageFlags.Ephemeral});
      }
      return true;
    }
    if(!projectId)return false;
    const item=await getWorkshopProject(interaction.guildId,projectId);
    if(!item){
      await interaction.reply({content:"That project was not found in this server.",flags:MessageFlags.Ephemeral});
      return true;
    }
    if(action==="view"){await interaction.update(this.projectPayload(item,interaction.user.id));return true;}
    if(action==="section"){
      if(!canManageProject(item,interaction.user.id)){
        await interaction.reply({content:"The project owner or an invited editor can add sections.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(workshopModal("workshop:section-submit:"+projectId,"Add project section",[
        {id:"title",label:"Section title",required:true,max:180},
        {id:"description",label:"Section scope",paragraph:true,max:500},
        {id:"assigned",label:"Contributor Discord user ID",max:20},
        {id:"reviewer",label:"Reviewer Discord user ID",max:20},
        {id:"dependencies",label:"Prerequisite section IDs, comma-separated",max:150},
      ]));
      return true;
    }
    if(action==="invite"){
      if(!canManageProject(item,interaction.user.id)){
        await interaction.reply({content:"The project owner or an invited editor can invite collaborators.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(workshopModal("workshop:invite-submit:"+projectId,"Invite a collaborator",[
        {id:"user_id",label:"Discord user ID",required:true,max:20},
        {id:"role",label:"Role: editor, contributor or reviewer",required:true,max:20},
      ]));
      return true;
    }
    if(action==="milestone"){
      if(!canManageProject(item,interaction.user.id)){
        await interaction.reply({content:"The project owner or an invited editor can add milestones.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(workshopModal("workshop:milestone-submit:"+projectId,"Add a milestone",[
        {id:"title",label:"Milestone title",required:true,max:160},
        {id:"description",label:"Milestone details",paragraph:true,max:500},
        {id:"due_at",label:"Optional ISO date or date-time with timezone",max:40},
      ]));
      return true;
    }
    if(action==="reviewer"){
      if(!sectionId||!canManageProject(item,interaction.user.id)){
        await interaction.reply({content:"The project owner or an invited editor can assign reviewers.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(workshopModal("workshop:reviewer-submit:"+projectId+":"+sectionId,"Assign section reviewer",[
        {id:"reviewer_id",label:"Reviewer Discord user ID (blank clears)",max:20},
      ]));
      return true;
    }
    if(action==="dependencies"){
      if(!sectionId||!canManageProject(item,interaction.user.id)){
        await interaction.reply({content:"The project owner or an invited editor can change section dependencies.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const current=item.dependencies.filter(entry=>entry.section_id===sectionId).map(entry=>entry.depends_on_section_id).join(", ");
      await interaction.showModal(workshopModal("workshop:dependencies-submit:"+projectId+":"+sectionId,"Set section prerequisites",[
        {id:"dependencies",label:"Prerequisite section IDs, comma-separated",max:150,placeholder:current||"No prerequisites"},
      ]));
      return true;
    }
    if(action==="revision"){
      if(!sectionId||!canContribute(item,interaction.user.id)){
        await interaction.reply({content:"Accept a contributor invitation before submitting a revision.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const section=item.sections.find(entry=>entry.id===sectionId);
      if(!section){await interaction.reply({content:"That section was not found.",flags:MessageFlags.Ephemeral});return true;}
      await interaction.showModal(workshopModal("workshop:revision-submit:"+projectId+":"+sectionId,"Submit section revision",[
        {id:"content",label:"Revision content",required:true,paragraph:true,max:4_000},
      ]));
      return true;
    }
    if(action==="compare"){
      if(!sectionId)return false;
      const comparison=await compareWorkshopRevisions(interaction.guildId,projectId,sectionId);
      await interaction.update(comparison?this.comparisonPayload(item,sectionId,comparison):this.sectionPayload(item,sectionId,interaction.user.id));
      return true;
    }
    if(action==="report"){
      if(!sectionId||!revisionId)return false;
      await interaction.showModal(workshopModal("workshop:report-submit:"+projectId+":"+sectionId+":"+revisionId,"Report a Workshop revision",[
        {id:"reason",label:"Why should moderators review this revision?",required:true,paragraph:true,max:500},
      ]));
      return true;
    }
    if(action==="reject"){
      if(!sectionId||!revisionId){await interaction.reply({content:"That revision is not available.",flags:MessageFlags.Ephemeral});return true;}
      await interaction.showModal(workshopModal(
        "workshop:review-submit:reject:"+projectId+":"+sectionId+":"+revisionId,
        "Reject section revision",
        [{id:"note",label:"Why is this revision rejected?",required:true,paragraph:true,max:500}],
      ));
      return true;
    }
    if(action==="changes"){
      if(!sectionId||!revisionId){await interaction.reply({content:"That revision is not available.",flags:MessageFlags.Ephemeral});return true;}
      await interaction.showModal(workshopModal(
        "workshop:review-submit:changes:"+projectId+":"+sectionId+":"+revisionId,
        "Request revision changes",
        [{id:"note",label:"What should the contributor change?",required:true,paragraph:true,max:500}],
      ));
      return true;
    }
    if(action==="approve"){
      if(!sectionId||!revisionId){await interaction.reply({content:"That revision is not available.",flags:MessageFlags.Ephemeral});return true;}
      try{
        await reviewWorkshopRevision({
          guildId:interaction.guildId,projectId,sectionId,revisionId,reviewerId:interaction.user.id,
          approve:true,
        });
        const refreshed=await getWorkshopProject(interaction.guildId,projectId);
        if(!refreshed)throw new Error("The project is no longer available.");
        await interaction.update(this.sectionPayload(refreshed,sectionId,interaction.user.id));
      }catch(error){
        await interaction.reply({content:error instanceof Error?error.message:"The revision could not be reviewed.",flags:MessageFlags.Ephemeral});
      }
      return true;
    }
    if(action==="milestone-complete"||action==="milestone-reopen"){
      if(!sectionId||!canManageProject(item,interaction.user.id)){
        await interaction.reply({content:"The project owner or an invited editor can update milestones.",flags:MessageFlags.Ephemeral});
        return true;
      }
      try{
        await setWorkshopMilestoneStatus({
          guildId:interaction.guildId,projectId,milestoneId:sectionId,actorId:interaction.user.id,
          completed:action==="milestone-complete",
        });
        const refreshed=await getWorkshopProject(interaction.guildId,projectId);
        await interaction.update(refreshed?this.projectPayload(refreshed,interaction.user.id):this.homePayload(isManager(interaction)));
      }catch(error){
        await interaction.reply({content:error instanceof Error?error.message:"The milestone could not be updated.",flags:MessageFlags.Ephemeral});
      }
      return true;
    }
    if(action==="export"){
      if(item.project.owner_id!==interaction.user.id){
        await interaction.reply({content:"Only the project owner can export the final compilation.",flags:MessageFlags.Ephemeral});
        return true;
      }
      try{
        const markdown=await compileWorkshopMarkdown({guildId:interaction.guildId,projectId,ownerId:interaction.user.id});
        await interaction.reply({
          content:"Approved Workshop compilation.",
          files:[new AttachmentBuilder(Buffer.from(markdown,"utf8"),{name:"workshop-"+projectId+".md"})],
          flags:MessageFlags.Ephemeral,
        });
      }catch(error){
        await interaction.reply({content:error instanceof Error?error.message:"The Workshop compilation could not be generated.",flags:MessageFlags.Ephemeral});
      }
      return true;
    }
    if(action==="archive-export"){
      if(item.project.owner_id!==interaction.user.id){
        await interaction.reply({content:"Only the project owner can submit a Workshop to Archive.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.deferReply({flags:MessageFlags.Ephemeral});
      let reserved=false;
      try{
        reserved=await reserveWorkshopArchiveExport({guildId:interaction.guildId,projectId,ownerId:interaction.user.id});
        if(!reserved){
          const refreshed=await getWorkshopProject(interaction.guildId,projectId);
          await interaction.editReply(refreshed?.project.archive_export_status==="submitted"
            ?"This Workshop has already been submitted to Archive as entry #"+refreshed.project.archive_entry_id+"."
            :"An Archive submission is already being processed or this Workshop is not complete.");
          return true;
        }
        const markdown=await compileWorkshopMarkdown({guildId:interaction.guildId,projectId,ownerId:interaction.user.id,maximum:3_000});
        const archiveEntryId=await submitArchiveEntry({
          guildId:interaction.guildId,userId:interaction.user.id,category:"recommendation-board",
          title:item.project.title+" — Workshop compilation",content:markdown,
          sourceTitle:"Workshop #"+projectId,mediaType:"Other",tags:["workshop","community"],
          spoiler:false,visibility:"server",needsUpload:false,
        });
        await finishWorkshopArchiveExport({guildId:interaction.guildId,projectId,ownerId:interaction.user.id,archiveEntryId});
        await interaction.editReply("Workshop submitted to the server Archive as pending entry #"+archiveEntryId+". Archive moderators must approve it before it becomes visible.");
      }catch(error){
        if(reserved)await failWorkshopArchiveExport({guildId:interaction.guildId,projectId,ownerId:interaction.user.id}).catch(()=>undefined);
        await interaction.editReply(error instanceof Error?error.message:"The Workshop could not be submitted to Archive.");
      }
      return true;
    }
    if(["pause","resume","complete","archive","cancel"].includes(action??"")){
      try{
        const status=action==="pause"?"paused":action==="resume"?"open":action==="complete"?"completed":action==="archive"?"archived":"cancelled";
        await setWorkshopProjectStatus({guildId:interaction.guildId,projectId,actorId:interaction.user.id,status});
        const refreshed=await getWorkshopProject(interaction.guildId,projectId);
        if(!refreshed)throw new Error("The project is no longer available.");
        await interaction.update(this.projectPayload(refreshed,interaction.user.id));
      }catch(error){
        await interaction.reply({content:error instanceof Error?error.message:"The project status could not be updated.",flags:MessageFlags.Ephemeral});
      }
      return true;
    }
    return false;
  }

  async handleSelect(interaction:StringSelectMenuInteraction):Promise<boolean>{
    if(!interaction.customId.startsWith("workshop:"))return false;
    if(!interaction.guildId){
      await interaction.reply({content:"Workshop projects are available inside a server.",flags:MessageFlags.Ephemeral});
      return true;
    }
    if(interaction.customId==="workshop:invitation-list"){
      const projectId=interaction.values[0];
      if(!projectId){await interaction.reply({content:"Choose a Workshop invitation.",flags:MessageFlags.Ephemeral});return true;}
      try{
        await acceptWorkshopInvitation({guildId:interaction.guildId,projectId,userId:interaction.user.id});
        const item=await getWorkshopProject(interaction.guildId,projectId);
        await interaction.update(item?this.projectPayload(item,interaction.user.id):this.homePayload(isManager(interaction)));
      }catch(error){
        await interaction.reply({content:error instanceof Error?error.message:"The invitation could not be accepted.",flags:MessageFlags.Ephemeral});
      }
      return true;
    }
    if(interaction.customId.startsWith("workshop:milestone-list:")){
      const projectId=interaction.customId.slice("workshop:milestone-list:".length);
      const item=await getWorkshopProject(interaction.guildId,projectId);
      if(!item||!canManageProject(item,interaction.user.id)){
        await interaction.reply({content:"The project owner or an invited editor can update milestones.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const [milestoneId,action]=String(interaction.values[0]??"").split("|");
      if(!milestoneId||!(action==="complete"||action==="reopen")){
        await interaction.reply({content:"Choose a valid milestone action.",flags:MessageFlags.Ephemeral});
        return true;
      }
      try{
        await setWorkshopMilestoneStatus({guildId:interaction.guildId,projectId,milestoneId,actorId:interaction.user.id,completed:action==="complete"});
        const refreshed=await getWorkshopProject(interaction.guildId,projectId);
        await interaction.update(refreshed?this.projectPayload(refreshed,interaction.user.id):this.homePayload(isManager(interaction)));
      }catch(error){
        await interaction.reply({content:error instanceof Error?error.message:"The milestone could not be updated.",flags:MessageFlags.Ephemeral});
      }
      return true;
    }
    if(interaction.customId==="workshop:report-list"){
      if(!isManager(interaction)){
        await interaction.reply({content:"Manage Messages or Manage Server permission is required to inspect Workshop reports.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const reportId=interaction.values[0];
      const report=reportId?await getWorkshopRevisionReport(interaction.guildId,reportId):null;
      if(!report||report.status!=="pending"){
        await interaction.reply({content:"That Workshop report is no longer pending.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.update(this.reportDetailPayload(report));
      return true;
    }
    if(interaction.customId==="workshop:project-list"){
      const projectId=interaction.values[0];
      const item=projectId?await getWorkshopProject(interaction.guildId,projectId):null;
      if(!item){await interaction.reply({content:"That project is no longer available.",flags:MessageFlags.Ephemeral});return true;}
      await interaction.update(this.projectPayload(item,interaction.user.id));
      return true;
    }
    if(interaction.customId.startsWith("workshop:section-list:")){
      const projectId=interaction.customId.slice("workshop:section-list:".length);
      const sectionId=interaction.values[0];
      const item=await getWorkshopProject(interaction.guildId,projectId);
      const section=item?.sections.find(entry=>entry.id===sectionId);
      if(!item||!section){await interaction.reply({content:"That section is no longer available.",flags:MessageFlags.Ephemeral});return true;}
      await interaction.update(this.sectionPayload(item,section.id,interaction.user.id));
      return true;
    }
    return false;
  }

  async handleModal(interaction:ModalSubmitInteraction):Promise<boolean>{
    if(!interaction.customId.startsWith("workshop:"))return false;
    if(!interaction.guildId){
      await interaction.reply({content:"Workshop projects are available inside a server.",flags:MessageFlags.Ephemeral});
      return true;
    }
    try{
      if(interaction.customId==="workshop:create-submit"){
        const id=await createWorkshopProject({
          guildId:interaction.guildId,ownerId:interaction.user.id,
          title:interaction.fields.getTextInputValue("title"),
          description:interaction.fields.getTextInputValue("description"),
        });
        await interaction.reply({
          content:"Workshop project **#"+id+"** created.",
          components:[new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("workshop:view:"+id).setLabel("Open project").setStyle(ButtonStyle.Primary))],
          flags:MessageFlags.Ephemeral,
        });
        return true;
      }
      const [,action,projectId,sectionId,revisionId]=interaction.customId.split(":");
      if(action==="invite-submit"&&projectId){
        const roleText=interaction.fields.getTextInputValue("role").trim().toLowerCase();
        if(roleText!=="editor"&&roleText!=="contributor"&&roleText!=="reviewer")throw new Error("Choose editor, contributor or reviewer.");
        await inviteWorkshopMember({
          guildId:interaction.guildId,projectId,actorId:interaction.user.id,
          userId:interaction.fields.getTextInputValue("user_id").trim(),role:roleText,
        });
        await interaction.reply({content:"Workshop invitation sent. The invited member must accept it before contributing or reviewing.",components:[
          new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("workshop:view:"+projectId).setLabel("Open project").setStyle(ButtonStyle.Primary)),
        ],flags:MessageFlags.Ephemeral});
        return true;
      }
      if(action==="section-submit"&&projectId){
        const dependencies=interaction.fields.getTextInputValue("dependencies").split(",").map(value=>value.trim()).filter(Boolean);
        const id=await createWorkshopSection({
          guildId:interaction.guildId,projectId,ownerId:interaction.user.id,
          title:interaction.fields.getTextInputValue("title"),
          description:interaction.fields.getTextInputValue("description"),
          assignedTo:interaction.fields.getTextInputValue("assigned").trim()||undefined,
          reviewerId:interaction.fields.getTextInputValue("reviewer").trim()||undefined,
          dependsOn:dependencies,
        });
        await interaction.reply({content:"Section **#"+id+"** added.",components:[
          new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("workshop:view:"+projectId).setLabel("Open project").setStyle(ButtonStyle.Primary)),
        ],flags:MessageFlags.Ephemeral});
        return true;
      }
      if(action==="reviewer-submit"&&projectId&&sectionId){
        await setWorkshopSectionReviewer({
          guildId:interaction.guildId,projectId,sectionId,actorId:interaction.user.id,
          reviewerId:interaction.fields.getTextInputValue("reviewer_id").trim()||null,
        });
        await interaction.reply({content:"Section reviewer updated.",components:[
          new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("workshop:view:"+projectId).setLabel("Open project").setStyle(ButtonStyle.Primary)),
        ],flags:MessageFlags.Ephemeral});
        return true;
      }
      if(action==="dependencies-submit"&&projectId&&sectionId){
        await setWorkshopSectionDependencies({
          guildId:interaction.guildId,projectId,sectionId,actorId:interaction.user.id,
          dependsOn:interaction.fields.getTextInputValue("dependencies").split(",").map(value=>value.trim()).filter(Boolean),
        });
        await interaction.reply({content:"Section prerequisites updated. New revisions remain blocked until every prerequisite is approved.",components:[
          new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("workshop:view:"+projectId).setLabel("Open project").setStyle(ButtonStyle.Primary)),
        ],flags:MessageFlags.Ephemeral});
        return true;
      }
      if(action==="milestone-submit"&&projectId){
        const id=await createWorkshopMilestone({
          guildId:interaction.guildId,projectId,actorId:interaction.user.id,
          title:interaction.fields.getTextInputValue("title"),
          description:interaction.fields.getTextInputValue("description"),
          dueAt:interaction.fields.getTextInputValue("due_at"),
        });
        await interaction.reply({content:"Milestone **#"+id+"** added.",components:[
          new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("workshop:view:"+projectId).setLabel("Open project").setStyle(ButtonStyle.Primary)),
        ],flags:MessageFlags.Ephemeral});
        return true;
      }
      if(action==="report-submit"&&projectId&&sectionId&&revisionId){
        const reportId=await reportWorkshopRevision({
          guildId:interaction.guildId,projectId,sectionId,revisionId,reportedBy:interaction.user.id,
          reason:interaction.fields.getTextInputValue("reason"),
        });
        await interaction.reply({content:"Workshop report #"+reportId+" was sent to this server's moderators.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const revisionRejectMatch=/^workshop:review-submit:reject:([0-9]+):([0-9]+):([0-9]+)$/.exec(interaction.customId);
      if(revisionRejectMatch){
        await reviewWorkshopRevision({
          guildId:interaction.guildId,projectId:revisionRejectMatch[1]!,sectionId:revisionRejectMatch[2]!,
          revisionId:revisionRejectMatch[3]!,reviewerId:interaction.user.id,approve:false,reject:true,
          note:interaction.fields.getTextInputValue("note"),
        });
        await interaction.reply({
          content:"The revision was rejected with your reason.",
          components:[new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder()
            .setCustomId("workshop:view:"+revisionRejectMatch[1]).setLabel("Open project").setStyle(ButtonStyle.Primary))],
          flags:MessageFlags.Ephemeral,
        });
        return true;
      }
      const revisionReviewMatch=/^workshop:review-submit:changes:([0-9]+):([0-9]+):([0-9]+)$/.exec(interaction.customId);
      if(revisionReviewMatch){
        await reviewWorkshopRevision({
          guildId:interaction.guildId,projectId:revisionReviewMatch[1]!,sectionId:revisionReviewMatch[2]!,
          revisionId:revisionReviewMatch[3]!,reviewerId:interaction.user.id,approve:false,
          note:interaction.fields.getTextInputValue("note"),
        });
        await interaction.reply({
          content:"Changes were requested with your review note.",
          components:[new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder()
            .setCustomId("workshop:view:"+revisionReviewMatch[1]).setLabel("Open project").setStyle(ButtonStyle.Primary))],
          flags:MessageFlags.Ephemeral,
        });
        return true;
      }
      const reviewMatch=/^workshop:report-review-submit:(hide|dismiss):([0-9]+)$/.exec(interaction.customId);
      if(reviewMatch){
        if(!isManager(interaction)){
          await interaction.reply({content:"Manage Messages or Manage Server permission is required to review Workshop reports.",flags:MessageFlags.Ephemeral});
          return true;
        }
        const reviewed=await reviewWorkshopRevisionReport({
          guildId:interaction.guildId,reportId:reviewMatch[2]!,reviewerId:interaction.user.id,
          decision:reviewMatch[1]==="hide"?"hide":"dismiss",
          reviewNote:interaction.fields.getTextInputValue("note"),canModerate:true,
        });
        await interaction.reply({
          content:!reviewed?"That report was already reviewed.":reviewMatch[1]==="hide"?"The reported revision was hidden from Workshop views.":"The Workshop report was dismissed.",
          flags:MessageFlags.Ephemeral,
        });
        return true;
      }
      if(action==="revision-submit"&&projectId&&sectionId){
        const id=await submitWorkshopRevision({
          guildId:interaction.guildId,projectId,sectionId,authorId:interaction.user.id,
          content:interaction.fields.getTextInputValue("content"),
        });
        await interaction.reply({
          content:"Revision **#"+id+"** submitted for review.",
          components:[new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("workshop:view:"+projectId).setLabel("Open project").setStyle(ButtonStyle.Primary))],
          flags:MessageFlags.Ephemeral,
        });
        return true;
      }
    }catch(error){
      await interaction.reply({content:error instanceof Error?error.message:"The Workshop action could not be completed.",flags:MessageFlags.Ephemeral});
      return true;
    }
    return false;
  }

  private homePayload(canModerate:boolean){
    const embed=new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Workshop")
      .setDescription("Build a shared project with invited editors, contributors and reviewers. Submit sections independently, track prerequisites and milestones, then export the approved compilation.");
    const rows=[new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("workshop:create").setLabel("Create project").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId("workshop:browse").setLabel("Browse projects").setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId("workshop:invitations").setLabel("My invitations").setStyle(ButtonStyle.Secondary),
    )];
    if(canModerate)rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("workshop:reports").setLabel("Review reports").setStyle(ButtonStyle.Secondary),
    ));
    return {embeds:[embed],components:rows};
  }

  private async browsePayload(guildId:string){
    const projects=await listWorkshopProjects(guildId);
    const embed=new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Workshop projects")
      .setDescription(projects.map(item=>"**#"+item.id+" · "+item.title+"**\n"+item.status+" · "+item.section_count+" section(s)").join("\n\n").slice(0,3_900)
        ||"There are no open or completed Workshop projects in this server.");
    if(!projects.length)return {embeds:[embed],components:[new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("workshop:home").setLabel("Back").setStyle(ButtonStyle.Secondary))]};
    const select=new StringSelectMenuBuilder().setCustomId("workshop:project-list").setPlaceholder("Open a project")
      .addOptions(projects.slice(0,25).map(item=>({label:("#"+item.id+" · "+item.title).slice(0,100),value:item.id})));
    return {embeds:[embed],components:[
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),
      new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("workshop:home").setLabel("Back").setStyle(ButtonStyle.Secondary)),
    ]};
  }

  private async invitationsPayload(guildId:string,userId:string){
    const invitations=await listWorkshopInvitations(guildId,userId);
    const embed=new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Workshop invitations")
      .setDescription(invitations.map(item=>"**"+item.title+"** · "+item.role+" · invited by <@"+item.invited_by+">").join("\n\n").slice(0,3_700)
        ||"You have no pending Workshop invitations.");
    const components:Array<ActionRowBuilder<StringSelectMenuBuilder>|ActionRowBuilder<ButtonBuilder>>=[];
    if(invitations.length)components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId("workshop:invitation-list").setPlaceholder("Accept an invitation")
        .addOptions(invitations.slice(0,25).map(item=>({label:(item.title+" · "+item.role).slice(0,100),value:item.project_id}))),
    ));
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("workshop:home").setLabel("Back").setStyle(ButtonStyle.Secondary)));
    return {embeds:[embed],components};
  }

  private projectPayload(item:WorkshopDetails,viewerId:string){
    const project=item.project;
    const canManage=canManageProject(item,viewerId);
    const sectionStatus=item.sections.filter(section=>section.status==="approved").length+"/"+item.sections.length+" approved";
    const embed=new EmbedBuilder().setColor(project.status==="completed"?EMBED_COLOURS.success:EMBED_COLOURS.primary)
      .setTitle("#"+project.id+" · "+project.title).setDescription(project.description.slice(0,1_800))
      .addFields(
        {name:"Status",value:project.status,inline:true},
        {name:"Sections",value:sectionStatus,inline:true},
        {name:"Milestones",value:item.milestones.filter(value=>value.status==="completed").length+"/"+item.milestones.length+" completed",inline:true},
      );
    if(item.sections.length){
      embed.addFields({name:"Project sections",value:item.sections.map(section=>
        "**#"+section.id+" · "+section.title+"** · "+section.status
          +(section.assigned_to?" · contributor <@"+section.assigned_to+">":"")
          +(section.reviewer_id?" · reviewer <@"+section.reviewer_id+">":""),
      ).join("\n").slice(0,1_000)});
    }
    if(item.members.length){
      embed.addFields({name:"Collaborators",value:item.members.slice(0,12).map(member=>
        "<@"+member.user_id+"> · "+member.role+" · "+member.status,
      ).join("\n").slice(0,1_000)});
    }
    if(item.milestones.length){
      embed.addFields({name:"Milestones",value:item.milestones.slice(0,8).map(milestone=>
        "**#"+milestone.id+" · "+milestone.title+"** · "+milestone.status
          +(milestone.due_at?" · <t:"+Math.floor(new Date(milestone.due_at).getTime()/1_000)+":R>":""),
      ).join("\n").slice(0,1_000)});
    }
    const rows:Array<ActionRowBuilder<ButtonBuilder>|ActionRowBuilder<StringSelectMenuBuilder>>=[];
    if(item.sections.length)rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId("workshop:section-list:"+project.id).setPlaceholder("Open a section")
        .addOptions(item.sections.slice(0,25).map(section=>({label:("#"+section.id+" · "+section.title).slice(0,100),value:section.id}))),
    ));
    if(canManage&&["open","paused"].includes(project.status)){
      const controls:ButtonBuilder[]=[];
      if(project.status==="open"){
        controls.push(
          new ButtonBuilder().setCustomId("workshop:section:"+project.id).setLabel("Add section").setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId("workshop:invite:"+project.id).setLabel("Invite").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId("workshop:milestone:"+project.id).setLabel("Add milestone").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId("workshop:pause:"+project.id).setLabel("Pause").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId("workshop:complete:"+project.id).setLabel("Complete").setStyle(ButtonStyle.Success),
        );
      }else{
        controls.push(
          new ButtonBuilder().setCustomId("workshop:resume:"+project.id).setLabel("Resume").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId("workshop:archive:"+project.id).setLabel("Archive project").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId("workshop:cancel:"+project.id).setLabel("Cancel project").setStyle(ButtonStyle.Danger),
        );
      }
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(controls));
    }
    if(canManage&&item.milestones.length){
      const options=item.milestones.slice(0,25).map(milestone=>({
        label:((milestone.status==="open"?"Complete: ":"Reopen: ")+milestone.title).slice(0,100),
        value:milestone.id+"|"+(milestone.status==="open"?"complete":"reopen"),
        description:("Milestone #"+milestone.id+" · "+milestone.status).slice(0,100),
      }));
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("workshop:milestone-list:"+project.id).setPlaceholder("Update a milestone").addOptions(options),
      ));
    }
    if(project.status==="completed"&&project.owner_id===viewerId){
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("workshop:export:"+project.id).setLabel("Export Markdown").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("workshop:archive-export:"+project.id)
          .setLabel(project.archive_export_status==="submitted"?"In Archive #"+project.archive_entry_id:project.archive_export_status==="submitting"?"Archive submission in progress":"Submit to Archive")
          .setStyle(project.archive_export_status==="submitted"?ButtonStyle.Secondary:ButtonStyle.Success)
          .setDisabled(project.archive_export_status==="submitted"),
        new ButtonBuilder().setCustomId("workshop:archive:"+project.id).setLabel("Archive project").setStyle(ButtonStyle.Secondary),
      ));
    }
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("workshop:browse").setLabel("Browse").setStyle(ButtonStyle.Secondary)));
    return {embeds:[embed],components:rows};
  }

  private sectionPayload(item:WorkshopDetails,sectionId:string,viewerId:string){
    const section=item.sections.find(entry=>entry.id===sectionId)!;
    const revisions=item.revisions.filter(revision=>revision.section_id===sectionId);
    const dependencies=item.dependencies.filter(entry=>entry.section_id===sectionId).map(entry=>"#"+entry.depends_on_section_id);
    const canManage=canManageProject(item,viewerId);
    const role=workshopRole(item,viewerId);
    const canReview=canManage||(role==="reviewer"&&(!section.reviewer_id||section.reviewer_id===viewerId));
    const latest=revisions[0];
    const embed=new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle(section.title)
      .setDescription(section.description||"No section description.")
      .addFields(
        {name:"Status",value:section.status,inline:true},
        {name:"Contributor",value:section.assigned_to?"<@"+section.assigned_to+">":"Any invited contributor",inline:true},
        {name:"Reviewer",value:section.reviewer_id?"<@"+section.reviewer_id+">":"Project reviewers",inline:true},
        {name:"Prerequisites",value:dependencies.join(", ")||"None",inline:false},
      );
    if(revisions.length)embed.addFields({name:"Revision history",value:revisions.slice(0,7).map(revision=>
      "**#"+revision.id+" · "+revision.status+"** by <@"+revision.author_id+">\n"
        +(revision.is_hidden?"[Hidden by a server moderator]":revision.content.slice(0,180))
        +(revision.review_note?"\nReview: "+revision.review_note.slice(0,100):""),
    ).join("\n\n").slice(0,950)});
    const rows:Array<ActionRowBuilder<ButtonBuilder>>=[];
    const controls:ButtonBuilder[]=[];
    if(item.project.status==="open"&&section.status!=="approved"&&canContribute(item,viewerId)){
      controls.push(new ButtonBuilder().setCustomId("workshop:revision:"+item.project.id+":"+sectionId).setLabel("Submit revision").setStyle(ButtonStyle.Primary));
    }
    if(canManage&&item.project.status==="open"){
      controls.push(
        new ButtonBuilder().setCustomId("workshop:reviewer:"+item.project.id+":"+sectionId).setLabel("Assign reviewer").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("workshop:dependencies:"+item.project.id+":"+sectionId).setLabel("Prerequisites").setStyle(ButtonStyle.Secondary),
      );
    }
    if(revisions.filter(value=>!value.is_hidden).length>=2){
      controls.push(new ButtonBuilder().setCustomId("workshop:compare:"+item.project.id+":"+sectionId).setLabel("Compare revisions").setStyle(ButtonStyle.Secondary));
    }
    if(controls.length)rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(controls));
    const pending=revisions.find(revision=>revision.status==="pending"&&!revision.is_hidden);
    if(pending&&canReview&&item.project.status==="open"){
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("workshop:approve:"+item.project.id+":"+sectionId+":"+pending.id).setLabel("Approve latest").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("workshop:changes:"+item.project.id+":"+sectionId+":"+pending.id).setLabel("Request changes").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("workshop:reject:"+item.project.id+":"+sectionId+":"+pending.id).setLabel("Reject").setStyle(ButtonStyle.Danger),
      ));
    }
    if(latest&&!latest.is_hidden){
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("workshop:report:"+item.project.id+":"+sectionId+":"+latest.id).setLabel("Report latest revision").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId("workshop:view:"+item.project.id).setLabel("Back to project").setStyle(ButtonStyle.Secondary),
      ));
    }else{
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("workshop:view:"+item.project.id).setLabel("Back to project").setStyle(ButtonStyle.Secondary)));
    }
    return {embeds:[embed],components:rows};
  }

  private comparisonPayload(item:WorkshopDetails,sectionId:string,comparison:Awaited<ReturnType<typeof compareWorkshopRevisions>>){
    if(!comparison)return this.sectionPayload(item,sectionId,item.project.owner_id);
    const embed=new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle("Revision comparison · "+item.sections.find(section=>section.id===sectionId)?.title)
      .setDescription("Previous and latest revisions are shown separately to preserve the submitted source text.")
      .addFields(
        {name:"Previous · #"+comparison.previous.id,value:comparison.previous.content.slice(0,1_000)||"Empty",inline:false},
        {name:"Latest · #"+comparison.latest.id,value:comparison.latest.content.slice(0,1_000)||"Empty",inline:false},
      );
    return {embeds:[embed],components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("workshop:view:"+item.project.id).setLabel("Back to project").setStyle(ButtonStyle.Secondary),
    )]};
  }

  private async reportQueuePayload(guildId:string){
    const reports=await listWorkshopRevisionReports(guildId);
    const embed=new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Pending Workshop reports")
      .setDescription(reports.map(report=>
        "**#"+report.id+" · "+report.project_title+" / "+report.section_title+"**\n"
          +"Revision #"+report.revision_id+" · "+report.reason.slice(0,180)+" · reported by <@"+report.reported_by+">",
      ).join("\n\n").slice(0,3_800)||"There are no pending Workshop revision reports in this server.");
    const rows:Array<ActionRowBuilder<StringSelectMenuBuilder>|ActionRowBuilder<ButtonBuilder>>=[];
    if(reports.length)rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId("workshop:report-list").setPlaceholder("Inspect a report")
        .addOptions(reports.slice(0,25).map(report=>({
          label:("#"+report.id+" · "+report.project_title).slice(0,100),
          description:(report.section_title+" · revision #"+report.revision_id).slice(0,100),
          value:report.id,
        }))),
    ));
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("workshop:home").setLabel("Back").setStyle(ButtonStyle.Secondary)));
    return {embeds:[embed],components:rows};
  }

  private reportDetailPayload(report:NonNullable<Awaited<ReturnType<typeof getWorkshopRevisionReport>>>){
    const embed=new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle("Workshop report #"+report.id)
      .setDescription("**"+report.project_title+" / "+report.section_title+"**\nRevision #"+report.revision_id+"\n"+report.reason+"\nReported by <@"+report.reported_by+">")
      .addFields({name:"Status",value:report.status,inline:true});
    if(report.reviewed_by)embed.addFields({name:"Reviewed by",value:"<@"+report.reviewed_by+">",inline:true});
    if(report.review_note)embed.addFields({name:"Moderator note",value:report.review_note.slice(0,500)});
    const actions=new ActionRowBuilder<ButtonBuilder>();
    if(report.status==="pending")actions.addComponents(
      new ButtonBuilder().setCustomId("workshop:report-hide:"+report.id).setLabel("Hide revision").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId("workshop:report-dismiss:"+report.id).setLabel("Dismiss").setStyle(ButtonStyle.Secondary),
    );
    actions.addComponents(new ButtonBuilder().setCustomId("workshop:reports").setLabel("Back to queue").setStyle(ButtonStyle.Secondary));
    return {embeds:[embed],components:[actions]};
  }
}
