import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, ModalBuilder,
  PermissionFlagsBits, SlashCommandBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
  type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import type { FeatureCommand } from "../../helpers/commands/command.js";
import { EMBED_COLOURS } from "../../helpers/embeds/core.js";
import {
  ARCHIVE_CATEGORIES, getArchiveSettings, submitArchiveEntry,
  type ArchiveCategory,
} from "../../helpers/archive/archive.js";
import {
  createRelayBranch, createRelayChain, createRelayInvitation, failRelayArchivePublication,
  finishRelayArchivePublication, formatRelayCompilation, getRelayChain, joinRelayChain,
  listRelayBranchParents, listRelayChains, reserveRelayArchivePublication,
  respondRelayInvitation, hideRelayContribution, reviewRelayContribution, setRelayChainStatus,
  setRelayJoinPolicy, submitRelayContribution, voteRelayContribution,
} from "../../helpers/community/relay.js";

function isRelayModerator(interaction:ButtonInteraction|StringSelectMenuInteraction|ModalSubmitInteraction):boolean{
  return Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)
    ||interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
    ||interaction.memberPermissions?.has(PermissionFlagsBits.Administrator));
}

function relayModal(customId:string,title:string,fields:Array<{
  id:string;label:string;paragraph?:boolean;required?:boolean;max?:number;
}>):ModalBuilder{
  const result=new ModalBuilder().setCustomId(customId).setTitle(title.slice(0,45));
  for(const field of fields.slice(0,5)){
    result.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId(field.id).setLabel(field.label.slice(0,45))
        .setStyle(field.paragraph?TextInputStyle.Paragraph:TextInputStyle.Short)
        .setMaxLength(field.max??200).setRequired(field.required??false).setPlaceholder("Optional"),
    ));
  }
  return result;
}

export class RelayCommand implements FeatureCommand{
  readonly data=new SlashCommandBuilder().setName("relay")
    .setDescription("Create branching, turn-based collaborative works with review and Archive publication.");

  async execute(interaction:ChatInputCommandInteraction):Promise<void>{
    if(!interaction.guildId){
      await interaction.reply({content:"Relay chains are available inside a server.",flags:MessageFlags.Ephemeral});
      return;
    }
    await interaction.reply({...this.homePayload(),flags:MessageFlags.Ephemeral});
  }

  async handleButton(interaction:ButtonInteraction):Promise<boolean>{
    if(!interaction.customId.startsWith("relay:"))return false;
    const parts=interaction.customId.split(":");
    const action=parts[1]??"";

    if(action==="invite-accept"||action==="invite-decline"){
      const guildId=parts[2],invitationId=parts[3];
      if(!guildId||!invitationId){await interaction.update({content:"This Relay invitation is invalid.",components:[]});return true;}
      try{
        if(action==="invite-accept"){
          const guild=await interaction.client.guilds.fetch(guildId);
          await guild.members.fetch(interaction.user.id);
        }
        const chainId=await respondRelayInvitation({
          guildId,invitationId,userId:interaction.user.id,accept:action==="invite-accept",
        });
        await interaction.update({
          content:action==="invite-accept"
            ?"Invitation accepted. You are now a member of Relay chain #"+chainId+"."
            :"Relay invitation declined.",
          components:[],
        });
      }catch(error){
        await interaction.update({
          content:error instanceof Error?error.message:"This invitation could not be processed.",
          components:[],
        });
      }
      return true;
    }

    if(!interaction.guildId){
      await interaction.reply({content:"Relay chains are available inside a server.",flags:MessageFlags.Ephemeral});
      return true;
    }
    if(action==="home"){await interaction.update(this.homePayload());return true;}
    if(action==="create"){
      await interaction.showModal(relayModal("relay:create-submit","Create a Relay chain",[
        {id:"title",label:"Chain title",required:true,max:180},
        {id:"premise",label:"Premise and contribution rules",required:true,paragraph:true,max:1_000},
        {id:"limit",label:"Maximum turns per branch (2–100)",max:3},
        {id:"review",label:"Review: owner, automatic or community",max:20},
        {id:"access",label:"Participation: open or invited",max:20},
      ]));
      return true;
    }
    if(action==="browse"){
      await interaction.deferUpdate();
      await interaction.editReply(await this.browsePayload(interaction.guildId));
      return true;
    }

    const chainId=parts[2];
    const branchId=parts[3];
    if(!chainId)return false;
    const details=await getRelayChain(interaction.guildId,chainId,branchId,interaction.user.id);
    if(!details){
      await interaction.reply({content:"That Relay chain or branch was not found in this server.",flags:MessageFlags.Ephemeral});
      return true;
    }

    if(action==="view"){
      await interaction.update(this.chainPayload(details,interaction.user.id,isRelayModerator(interaction)));
      return true;
    }
    if(action==="join"){
      try{
        const joined=await joinRelayChain(interaction.guildId,chainId,interaction.user.id);
        await interaction.reply({
          content:joined?"You joined the Relay chain.":"You are already a member, the chain is invitation-only, or it is no longer open.",
          flags:MessageFlags.Ephemeral,
        });
      }catch(error){
        await interaction.reply({content:error instanceof Error?error.message:"Could not join this chain.",flags:MessageFlags.Ephemeral});
      }
      return true;
    }
    if(action==="contribute"){
      if(details.branch?.status!=="open"){
        await interaction.reply({content:"This branch is not accepting contributions.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(relayModal("relay:contribute-submit:"+chainId+":"+details.branch.id,
        "Contribute to "+details.branch.name+" · turn "+details.branch.current_turn,[
          {id:"content",label:"Your contribution",required:true,paragraph:true,max:1_500},
        ]));
      return true;
    }
    if(action==="branch-create"){
      const parents=await listRelayBranchParents(interaction.guildId,chainId);
      if(!parents.length){
        await interaction.reply({content:"A branch needs a visible, accepted contribution as its starting point.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const select=new StringSelectMenuBuilder().setCustomId("relay:branch-parent:"+chainId)
        .setPlaceholder("Choose the contribution where the branch diverges")
        .addOptions(parents.map(parent=>({
          label:("Turn "+parent.turn_number+" · "+parent.branch_name).slice(0,100),
          description:(parent.content.replace(/\s+/g," ").slice(0,95)||"Accepted contribution"),
          value:parent.id,
        })));
      await interaction.update({
        embeds:[new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Create an alternate branch")
          .setDescription("Choose a visible accepted contribution. The new branch preserves that contribution as its fork point and starts a separate turn sequence.")],
        components:[
          new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),
          new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder()
            .setCustomId("relay:view:"+chainId+":"+details.branch?.id).setLabel("Back to chain").setStyle(ButtonStyle.Secondary)),
        ],
      });
      return true;
    }
    if(action==="invite"){
      if(details.chain.owner_id!==interaction.user.id){
        await interaction.reply({content:"Only the chain owner can invite members.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(relayModal("relay:invite-submit:"+chainId,"Invite a Relay member",[
        {id:"user",label:"Discord user ID",required:true,max:20},
      ]));
      return true;
    }
    if(action==="toggle-access"){
      if(details.chain.owner_id!==interaction.user.id){
        await interaction.reply({content:"Only the chain owner can change participation rules.",flags:MessageFlags.Ephemeral});
        return true;
      }
      try{
        await setRelayJoinPolicy({
          guildId:interaction.guildId,chainId,actorId:interaction.user.id,
          policy:details.chain.join_policy==="invited"?"open":"invited",
        });
        const latest=await getRelayChain(interaction.guildId,chainId,details.branch?.id,interaction.user.id);
        if(!latest)throw new Error("The Relay branch could not be reloaded.");
        await interaction.update(this.chainPayload(latest,interaction.user.id,isRelayModerator(interaction)));
      }catch(error){
        await interaction.reply({content:error instanceof Error?error.message:"Participation rules could not be changed.",flags:MessageFlags.Ephemeral});
      }
      return true;
    }
    if(action==="moderate"){
      const eligible=details.contributions.filter(row=>row.is_hidden===0
        &&["accepted","pending","revision_requested"].includes(row.status)).slice(-25);
      if(!isRelayModerator(interaction)||!eligible.length){
        await interaction.reply({content:"There are no contributions available for moderation.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const select=new StringSelectMenuBuilder().setCustomId("relay:moderate-select:"+chainId+":"+details.branch?.id)
        .setPlaceholder("Choose a contribution to hide")
        .addOptions(eligible.map(row=>({
          label:("Turn "+row.turn_number+" · "+row.author_id).slice(0,100),
          description:row.status+" contribution",
          value:row.id,
        })));
      await interaction.update({embeds:[new EmbedBuilder().setColor(EMBED_COLOURS.primary)
        .setTitle("Moderate Relay contribution").setDescription("Hiding removes the contribution from this branch view and all future compilations.")],
        components:[
          new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),
          new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder()
            .setCustomId("relay:view:"+chainId+":"+details.branch?.id).setLabel("Back to branch").setStyle(ButtonStyle.Secondary)),
        ]});
      return true;
    }
    if(action==="pause"||action==="resume"||action==="cancel"){
      try{
        const status=action==="pause"?"paused":action==="resume"?"open":"cancelled";
        await setRelayChainStatus({guildId:interaction.guildId,chainId,actorId:interaction.user.id,status});
        const latest=await getRelayChain(interaction.guildId,chainId,details.branch?.id,interaction.user.id);
        if(!latest)throw new Error("The Relay chain could not be reloaded.");
        await interaction.update(this.chainPayload(latest,interaction.user.id,isRelayModerator(interaction)));
      }catch(error){
        await interaction.reply({content:error instanceof Error?error.message:"Could not update the chain.",flags:MessageFlags.Ephemeral});
      }
      return true;
    }
    if(action==="review"||action==="vote"){
      const contributionId=parts[4],decision=parts[5];
      if(!contributionId||(decision!=="accept"&&decision!=="revision")){
        await interaction.reply({content:"That review action is invalid.",flags:MessageFlags.Ephemeral});
        return true;
      }
      try{
        if(action==="review"){
          await reviewRelayContribution({
            guildId:interaction.guildId,chainId,contributionId,reviewerId:interaction.user.id,
            approve:decision==="accept",requestRevision:decision==="revision",
            note:decision==="revision"?"Please revise this contribution before the branch can advance.":undefined,
          });
        }else{
          await voteRelayContribution({
            guildId:interaction.guildId,chainId,contributionId,voterId:interaction.user.id,
            vote:decision==="accept"?"accept":"revision",
          });
        }
        const latest=await getRelayChain(interaction.guildId,chainId,details.branch?.id,interaction.user.id);
        if(!latest)throw new Error("The Relay branch could not be reloaded.");
        await interaction.update(this.chainPayload(latest,interaction.user.id,isRelayModerator(interaction)));
      }catch(error){
        await interaction.reply({content:error instanceof Error?error.message:"The contribution could not be reviewed.",flags:MessageFlags.Ephemeral});
      }
      return true;
    }
    if(action==="compile"){
      if(details.branch?.status!=="completed"){
        await interaction.reply({content:"Only a completed branch can be exported.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const filename="relay-"+chainId+"-"+details.branch.id+".md";
      const file=new AttachmentBuilder(Buffer.from(formatRelayCompilation(details),"utf8"),{name:filename});
      await interaction.reply({
        content:"Completed "+details.branch.name+" compilation · accepted turns only.",
        files:[file],allowedMentions:{parse:[]},flags:MessageFlags.Ephemeral,
      });
      return true;
    }
    if(action==="publish"){
      if(details.chain.owner_id!==interaction.user.id||details.branch?.status!=="completed"){
        await interaction.reply({content:"Only the chain owner can publish a completed branch to Archive.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const settings=await getArchiveSettings(interaction.guildId);
      const publishable=ARCHIVE_CATEGORIES.filter(item=>
        ["scenes","theories","recommendation-board"].includes(item.value)
        &&settings.enabledCategories.includes(item.value));
      if(!publishable.length){
        await interaction.reply({content:"Enable Scenes, Theories or Recommendations in this server's Archive settings before publishing a Relay branch.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const select=new StringSelectMenuBuilder().setCustomId("relay:archive-category:"+chainId+":"+details.branch.id)
        .setPlaceholder("Choose an Archive category")
        .addOptions(publishable.map(item=>({label:item.label,value:item.value,emoji:item.emoji})));
      await interaction.reply({
        content:"Choose where the completed branch should be submitted. Archive moderation still applies; this does not publish an approved entry automatically.",
        components:[new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
        flags:MessageFlags.Ephemeral,
      });
      return true;
    }
    return false;
  }

  async handleSelect(interaction:StringSelectMenuInteraction):Promise<boolean>{
    if(!interaction.customId.startsWith("relay:"))return false;
    if(interaction.customId.startsWith("relay:invite-response:"))return false;
    if(!interaction.guildId){
      await interaction.reply({content:"Relay chains are available inside a server.",flags:MessageFlags.Ephemeral});
      return true;
    }
    const parts=interaction.customId.split(":");
    if(parts[1]==="chain-list"){
      const chainId=interaction.values[0];
      const details=chainId?await getRelayChain(interaction.guildId,chainId,undefined,interaction.user.id):null;
      if(!details){
        await interaction.reply({content:"That chain is no longer available.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.update(this.chainPayload(details,interaction.user.id,isRelayModerator(interaction)));
      return true;
    }
    if(parts[1]==="branch-list"){
      const chainId=parts[2],branchId=interaction.values[0];
      const details=chainId&&branchId?await getRelayChain(interaction.guildId,chainId,branchId,interaction.user.id):null;
      if(!details){
        await interaction.reply({content:"That branch is no longer available.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.update(this.chainPayload(details,interaction.user.id,isRelayModerator(interaction)));
      return true;
    }
    if(parts[1]==="branch-parent"){
      const chainId=parts[2],parentId=interaction.values[0];
      if(!chainId||!parentId){
        await interaction.reply({content:"Choose a valid branch point.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(relayModal("relay:branch-create-submit:"+chainId+":"+parentId,
        "Name the alternate branch",[
          {id:"name",label:"Branch name",required:true,max:80},
        ]));
      return true;
    }
    if(parts[1]==="moderate-select"){
      const chainId=parts[2],branchId=parts[3],contributionId=interaction.values[0];
      if(!isRelayModerator(interaction)){
        await interaction.reply({content:"Manage Messages or Manage Server permission is required to moderate Relay contributions.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const details=chainId&&branchId?await getRelayChain(interaction.guildId,chainId,branchId,interaction.user.id):null;
      const contribution=details?.contributions.find(row=>row.id===contributionId);
      if(!details||!contribution||contribution.is_hidden!==0
        ||!["accepted","pending","revision_requested"].includes(contribution.status)){
        await interaction.reply({content:"That contribution is no longer available for moderation.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(relayModal(
        "relay:moderate-submit:"+chainId+":"+branchId+":"+contributionId,
        "Hide Relay contribution",
        [{id:"reason",label:"Reason for hiding this contribution",paragraph:true,required:true,max:500}],
      ));
      return true;
    }
    if(parts[1]==="archive-category"){
      const chainId=parts[2],branchId=parts[3],category=interaction.values[0] as ArchiveCategory;
      if(!chainId||!branchId||!interaction.values[0]){
        await interaction.reply({content:"Choose a valid Archive category.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const details=await getRelayChain(interaction.guildId,chainId,branchId,interaction.user.id);
      if(!details||details.chain.owner_id!==interaction.user.id||details.branch?.status!=="completed"){
        await interaction.reply({content:"Only the owner can publish a completed branch.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const allowed=ARCHIVE_CATEGORIES.some(item=>item.value===category)
        &&["scenes","theories","recommendation-board"].includes(category);
      const settings=await getArchiveSettings(interaction.guildId);
      if(!allowed||!settings.enabledCategories.includes(category)){
        await interaction.reply({content:"That Archive category is unavailable in this server.",flags:MessageFlags.Ephemeral});
        return true;
      }
      let markdown:string;
      try{
        markdown=formatRelayCompilation(details);
        if(markdown.length>3_000){
          await interaction.reply({
            content:"This branch is "+markdown.length+" characters. Archive descriptions are limited to 3,000 characters; use Export .md for the full compilation.",
            flags:MessageFlags.Ephemeral,
          });
          return true;
        }
      }catch(error){
        await interaction.reply({content:error instanceof Error?error.message:"The branch could not be compiled.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.deferReply({flags:MessageFlags.Ephemeral});
      let reserved=false;
      try{
        reserved=await reserveRelayArchivePublication({
          guildId:interaction.guildId,chainId,branchId,ownerId:interaction.user.id,
        });
        if(!reserved){
          await interaction.editReply({content:"This branch is already being submitted or has already been submitted to Archive."});
          return true;
        }
        const entryId=await submitArchiveEntry({
          guildId:interaction.guildId,userId:interaction.user.id,category,title:("Relay · "+details.chain.title+" · "+details.branch.name).slice(0,200),
          content:markdown,sourceTitle:details.chain.title,mediaType:"Other",
          tags:["relay","collaborative"],spoiler:false,visibility:"server",needsUpload:false,
        });
        await finishRelayArchivePublication({
          guildId:interaction.guildId,chainId,branchId,ownerId:interaction.user.id,archiveEntryId:entryId,
        });
        await interaction.editReply({
          content:"The completed branch was submitted to Community Archive as pending entry #"+entryId+". It remains subject to the server's normal Archive moderation.",
        });
      }catch(error){
        if(reserved){
          try{await failRelayArchivePublication({guildId:interaction.guildId,chainId,branchId,ownerId:interaction.user.id});}
          catch{/* Preserve the original submission error. */}
        }
        await interaction.editReply({content:error instanceof Error?error.message:"The branch could not be submitted to Archive."});
      }
      return true;
    }
    return false;
  }

  async handleModal(interaction:ModalSubmitInteraction):Promise<boolean>{
    if(!interaction.customId.startsWith("relay:"))return false;
    if(!interaction.guildId){
      await interaction.reply({content:"Relay chains are available inside a server.",flags:MessageFlags.Ephemeral});
      return true;
    }
    try{
      const moderationMatch=/^relay:moderate-submit:([0-9]+):([0-9]+):([0-9]+)$/.exec(interaction.customId);
      if(moderationMatch){
        if(!isRelayModerator(interaction)){
          await interaction.reply({content:"Manage Messages or Manage Server permission is required to moderate Relay contributions.",flags:MessageFlags.Ephemeral});
          return true;
        }
        await hideRelayContribution({
          guildId:interaction.guildId,chainId:moderationMatch[1]!,contributionId:moderationMatch[3]!,
          moderatorId:interaction.user.id,note:interaction.fields.getTextInputValue("reason"),
        });
        await interaction.reply({
          content:"The Relay contribution was hidden from branch views and future Markdown/Archive compilations. Its moderation reason and actor were recorded.",
          components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("relay:view:"+moderationMatch[1]+":"+moderationMatch[2]).setLabel("Open branch").setStyle(ButtonStyle.Primary),
          )],
          flags:MessageFlags.Ephemeral,
        });
        return true;
      }
      if(interaction.customId==="relay:create-submit"){
        const rawLimit=interaction.fields.getTextInputValue("limit").trim();
        const limit=rawLimit?Number(rawLimit):20;
        const rawMode=interaction.fields.getTextInputValue("review").trim().toLowerCase();
        if(rawMode&&!["owner","automatic","community"].includes(rawMode)){
          await interaction.reply({content:"Review mode must be owner, automatic or community.",flags:MessageFlags.Ephemeral});
          return true;
        }
        const rawAccess=interaction.fields.getTextInputValue("access").trim().toLowerCase();
        if(rawAccess&&!["open","invited"].includes(rawAccess)){
          await interaction.reply({content:"Participation must be open or invited.",flags:MessageFlags.Ephemeral});
          return true;
        }
        const id=await createRelayChain({
          guildId:interaction.guildId,ownerId:interaction.user.id,title:interaction.fields.getTextInputValue("title"),
          premise:interaction.fields.getTextInputValue("premise"),contributionLimit:limit,
          reviewMode:(rawMode||"owner") as "owner"|"automatic"|"community",
          joinPolicy:(rawAccess||"open") as "open"|"invited",
        });
        await interaction.reply({
          content:"Relay chain **#"+id+"** is open with a Main branch. Members can create alternate branches from accepted turns.",
          components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("relay:view:"+id).setLabel("Open chain").setStyle(ButtonStyle.Primary),
          )],
          flags:MessageFlags.Ephemeral,
        });
        return true;
      }
      const branchMatch=/^relay:branch-create-submit:([0-9]+):([0-9]+)$/.exec(interaction.customId);
      if(branchMatch){
        const branchId=await createRelayBranch({
          guildId:interaction.guildId,chainId:branchMatch[1]!,actorId:interaction.user.id,
          parentContributionId:branchMatch[2]!,name:interaction.fields.getTextInputValue("name"),
        });
        await interaction.reply({
          content:"Alternate branch created.",
          components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("relay:view:"+branchMatch[1]+":"+branchId).setLabel("Open branch").setStyle(ButtonStyle.Primary),
          )],
          flags:MessageFlags.Ephemeral,
        });
        return true;
      }
      const inviteMatch=/^relay:invite-submit:([0-9]+)$/.exec(interaction.customId);
      if(inviteMatch){
        const inviteeId=interaction.fields.getTextInputValue("user").trim().replace(/^<@!?([0-9]+)>$/,"$1");
        const guild=await interaction.client.guilds.fetch(interaction.guildId);
        await guild.members.fetch(inviteeId);
        const invitationId=await createRelayInvitation({
          guildId:interaction.guildId,chainId:inviteMatch[1]!,inviterId:interaction.user.id,inviteeId,
        });
        const invitee=await interaction.client.users.fetch(inviteeId);
        try{
          await invitee.send({
            content:"You have been invited to join Relay chain #"+inviteMatch[1]+" in **"+guild.name+"**. Invitations expire in seven days.",
            components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder().setCustomId("relay:invite-accept:"+interaction.guildId+":"+invitationId)
                .setLabel("Accept").setStyle(ButtonStyle.Success),
              new ButtonBuilder().setCustomId("relay:invite-decline:"+interaction.guildId+":"+invitationId)
                .setLabel("Decline").setStyle(ButtonStyle.Secondary),
            )],
            allowedMentions:{parse:[]},
          });
          await interaction.reply({content:"Invitation sent to <@"+inviteeId+">. It expires in seven days.",flags:MessageFlags.Ephemeral});
        }catch{
          await interaction.reply({
            content:"The invitation was created, but Discord could not deliver the DM. The invitation remains pending for seven days; ask the member to enable server-member DMs.",
            flags:MessageFlags.Ephemeral,
          });
        }
        return true;
      }
      const contributeMatch=/^relay:contribute-submit:([0-9]+):([0-9]+)$/.exec(interaction.customId);
      if(contributeMatch){
        const result=await submitRelayContribution({
          guildId:interaction.guildId,chainId:contributeMatch[1]!,branchId:contributeMatch[2]!,
          authorId:interaction.user.id,content:interaction.fields.getTextInputValue("content"),
        });
        await interaction.reply({
          content:result.status==="accepted"
            ?"Turn "+result.turn+" was accepted automatically."
            :"Turn "+result.turn+" was submitted for "+((await getRelayChain(interaction.guildId,contributeMatch[1]!,contributeMatch[2]!,interaction.user.id))?.chain.review_mode==="community"?"community review.":"the chain owner's review."),
          components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("relay:view:"+contributeMatch[1]+":"+contributeMatch[2]).setLabel("Open branch").setStyle(ButtonStyle.Primary),
          )],
          flags:MessageFlags.Ephemeral,
        });
        return true;
      }
    }catch(error){
      await interaction.reply({content:error instanceof Error?error.message:"The Relay action could not be completed.",flags:MessageFlags.Ephemeral});
      return true;
    }
    return false;
  }

  private homePayload(){
    const embed=new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Relay")
      .setDescription("Create a collaborative work, continue it one turn at a time, fork alternate branches, and review contributions as a group. Completed branches can be exported or submitted to Community Archive.");
    return {embeds:[embed],components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("relay:create").setLabel("Create chain").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId("relay:browse").setLabel("Browse chains").setStyle(ButtonStyle.Secondary),
    )]};
  }

  private async browsePayload(guildId:string){
    const chains=await listRelayChains(guildId);
    const embed=new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Relay chains")
      .setDescription(chains.map(item=>"**#"+item.id+" · "+item.title+"**\n"+item.status+" · "+item.branches+" branches · "+item.members+" members").join("\n\n").slice(0,3_900)
        ||"There are no Relay chains in this server. Select a chain to view its branches and progress.");
    if(!chains.length)return {embeds:[embed],components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("relay:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    )]};
    const select=new StringSelectMenuBuilder().setCustomId("relay:chain-list").setPlaceholder("Open a chain")
      .addOptions(chains.map(item=>({label:("#"+item.id+" · "+item.title).slice(0,100),value:item.id})));
    return {embeds:[embed],components:[
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),
      new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("relay:home").setLabel("Back").setStyle(ButtonStyle.Secondary)),
    ]};
  }

  private chainPayload(item:NonNullable<Awaited<ReturnType<typeof getRelayChain>>>,viewerId:string,canModerate=false){
    const chain=item.chain,branch=item.branch;
    const status=branch?.status??chain.status;
    const embed=new EmbedBuilder().setColor(status==="completed"?EMBED_COLOURS.success:EMBED_COLOURS.primary)
      .setTitle("#"+chain.id+" · "+chain.title+" / "+(branch?.name??"Main"))
      .setDescription(chain.premise.slice(0,1_600))
      .addFields(
        {name:"Branch status",value:status,inline:true},
        {name:"Turn",value:(branch?.current_turn??chain.current_turn)+" / "+chain.contribution_limit,inline:true},
        {name:"Review",value:chain.review_mode==="owner"?"Owner":chain.review_mode==="community"?"Community":"Automatic",inline:true},
        {name:"Participation",value:chain.join_policy==="invited"?"Invitation only":"Open",inline:true},
      );
    if(item.parentContribution){
      embed.addFields({name:"Fork point",value:"After turn "+item.parentContribution.turn_number+" by <@"+item.parentContribution.author_id+">\n"+item.parentContribution.content.slice(0,400)});
    }
    const hiddenIds=new Set(item.contributions.filter(row=>row.is_hidden!==0).map(row=>row.id));
    const contributions=item.contributions.filter(row=>row.status==="accepted"&&row.is_hidden===0).slice(-8);
    if(contributions.length)embed.addFields({
      name:"Accepted branch",value:contributions.map(row=>"**"+row.turn_number+".** "+row.content.slice(0,220)).join("\n\n").slice(0,2_800),
    });
    if(hiddenIds.size)embed.addFields({name:"Moderation",value:hiddenIds.size+" contribution(s) hidden by a server moderator.",inline:true});
    const isMember=item.members.some(row=>row.user_id===viewerId);
    if(status==="open")embed.addFields({name:"Next contributor",value:"<@"+item.next_contributor_id+">",inline:true});
    const pending=item.contributions.find(row=>row.status==="pending"&&row.is_hidden===0);
    if(pending){
      const votes=item.voteSummaries?.find(row=>row.contribution_id===pending.id);
      const reviewLabel=chain.review_mode==="community"
        ?"\nVotes: "+(votes?.accept_count??0)+" accept · "+(votes?.revision_count??0)+" request revision"
        :"";
      embed.addFields({name:"Waiting for review",value:"Turn "+pending.turn_number+" by <@"+pending.author_id+">\n"+pending.content.slice(0,500)+reviewLabel});
    }
    const revisionRequest=item.contributions.find(row=>row.status==="revision_requested"&&row.is_hidden===0
      &&(row.author_id===viewerId||chain.owner_id===viewerId));
    if(revisionRequest)embed.addFields({
      name:"Revision requested",
      value:"Turn "+revisionRequest.turn_number+" · "+(revisionRequest.review_note??"The reviewers requested a revision.")+"\n"+revisionRequest.content.slice(0,350),
    });
    const visibleRevisions=item.revisions.filter(row=>!hiddenIds.has(row.contribution_id)
      &&(row.author_id===viewerId||chain.owner_id===viewerId)).slice(-3);
    if(visibleRevisions.length)embed.addFields({
      name:"Previous versions",
      value:visibleRevisions.map(row=>"**Turn "+(item.contributions.find(entry=>entry.id===row.contribution_id)?.turn_number??"?")+" · Version "+row.revision_number+"**\n"+row.content.slice(0,180)+(row.review_note?"\nReview: "+row.review_note.slice(0,100):"")).join("\n\n").slice(0,900),
    });
    if(branch?.archive_publish_status==="submitted")embed.addFields({name:"Community Archive",value:"Submitted as entry #"+branch.archive_entry_id+" · pending normal moderation."});
    if(item.members.length)embed.addFields({name:"Contributors",value:item.members.slice(0,18).map(row=>"<@"+row.user_id+">").join(", ").slice(0,850)});
    const rows:Array<ActionRowBuilder<ButtonBuilder>|ActionRowBuilder<StringSelectMenuBuilder>>=[];
    const memberButtons:ButtonBuilder[]=[];
    if(status==="open"&&!isMember&&chain.join_policy==="open"){
      memberButtons.push(new ButtonBuilder().setCustomId("relay:join:"+chain.id).setLabel("Join").setStyle(ButtonStyle.Secondary));
    }
    if(isMember){
      if(status==="open"){
        memberButtons.push(new ButtonBuilder().setCustomId("relay:contribute:"+chain.id+":"+branch?.id).setLabel("Contribute").setStyle(ButtonStyle.Primary));
      }
      const hasAcceptedForkPoint=item.contributions.some(row=>row.status==="accepted"&&row.is_hidden===0)
        ||Boolean(item.parentContribution&&!item.parentContribution.is_hidden);
      if(hasAcceptedForkPoint&&["open","completed"].includes(chain.status)){
        memberButtons.push(new ButtonBuilder().setCustomId("relay:branch-create:"+chain.id+":"+branch?.id).setLabel("Create branch").setStyle(ButtonStyle.Secondary));
      }
    }
    if(memberButtons.length)rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(memberButtons));
    if(chain.owner_id===viewerId){
      const ownerButtons:ButtonBuilder[]=[];
      if(chain.status==="open")ownerButtons.push(new ButtonBuilder().setCustomId("relay:pause:"+chain.id+":"+branch?.id).setLabel("Pause").setStyle(ButtonStyle.Secondary));
      else if(chain.status==="paused")ownerButtons.push(new ButtonBuilder().setCustomId("relay:resume:"+chain.id+":"+branch?.id).setLabel("Resume").setStyle(ButtonStyle.Secondary));
      if(["open","paused"].includes(chain.status)){
        ownerButtons.push(new ButtonBuilder().setCustomId("relay:cancel:"+chain.id+":"+branch?.id).setLabel("Cancel").setStyle(ButtonStyle.Danger));
        ownerButtons.push(new ButtonBuilder().setCustomId("relay:invite:"+chain.id+":"+branch?.id).setLabel("Invite").setStyle(ButtonStyle.Secondary));
        ownerButtons.push(new ButtonBuilder().setCustomId("relay:toggle-access:"+chain.id+":"+branch?.id)
          .setLabel(chain.join_policy==="open"?"Require invite":"Open joining").setStyle(ButtonStyle.Secondary));
      }
      if(ownerButtons.length)rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(ownerButtons));
    }
    if((item.branches?.length??0)>1){
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("relay:branch-list:"+chain.id).setPlaceholder("Switch branch")
          .addOptions((item.branches??[]).map(row=>({
            label:row.name.slice(0,100),description:row.status+" · turn "+row.current_turn,
            value:row.id,default:row.id===branch?.id,
          }))),
      ));
    }
    if(pending&&chain.review_mode==="owner"&&chain.owner_id===viewerId){
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("relay:review:"+chain.id+":"+branch?.id+":"+pending.id+":accept").setLabel("Accept turn").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("relay:review:"+chain.id+":"+branch?.id+":"+pending.id+":revision").setLabel("Request revision").setStyle(ButtonStyle.Secondary),
      ));
    }else if(pending&&chain.review_mode==="community"&&isMember&&pending.author_id!==viewerId){
      const votes=item.voteSummaries?.find(row=>row.contribution_id===pending.id);
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("relay:vote:"+chain.id+":"+branch?.id+":"+pending.id+":accept")
          .setLabel("Approve · "+(votes?.accept_count??0)).setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("relay:vote:"+chain.id+":"+branch?.id+":"+pending.id+":revision")
          .setLabel("Request revision · "+(votes?.revision_count??0)).setStyle(ButtonStyle.Secondary),
      ));
    }
    const finalButtons:ButtonBuilder[]=[];
    if(status==="completed"){
      finalButtons.push(new ButtonBuilder().setCustomId("relay:compile:"+chain.id+":"+branch?.id).setLabel("Export .md").setStyle(ButtonStyle.Primary));
      if(chain.owner_id===viewerId&&branch?.archive_publish_status!=="submitted"){
        finalButtons.push(new ButtonBuilder().setCustomId("relay:publish:"+chain.id+":"+branch?.id).setLabel("Publish to Archive").setStyle(ButtonStyle.Secondary));
      }
    }
    if(canModerate&&item.contributions.some(row=>row.is_hidden===0&&["accepted","pending","revision_requested"].includes(row.status))){
      finalButtons.push(new ButtonBuilder().setCustomId("relay:moderate:"+chain.id+":"+branch?.id).setLabel("Moderate").setStyle(ButtonStyle.Secondary));
    }
    finalButtons.push(new ButtonBuilder().setCustomId("relay:browse").setLabel("Browse").setStyle(ButtonStyle.Secondary));
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(finalButtons.slice(0,5)));
    return {embeds:[embed],components:rows};
  }
}
