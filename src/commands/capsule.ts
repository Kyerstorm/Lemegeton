import {
  ActionRowBuilder,ButtonBuilder,ButtonStyle,ChannelType,EmbedBuilder,FileUploadBuilder,LabelBuilder,MessageFlags,ModalBuilder,
  PermissionFlagsBits,SlashCommandBuilder,StringSelectMenuBuilder,TextInputBuilder,TextInputStyle,
  type ButtonInteraction,type ChatInputCommandInteraction,type Guild,type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import type {FeatureCommand} from "../../helpers/commands/command.js";
import {EMBED_COLOURS} from "../../helpers/embeds/core.js";
import {safeDisplay} from "../../helpers/security/security.js";
import {
  downloadTimeCapsuleUpload,
  storeTimeCapsuleAttachment,
  TIME_CAPSULE_ATTACHMENT_MAX_BYTES,
} from "../../helpers/media/media-storage.js";
import {
  cancelTimeCapsule,contributeToTimeCapsule,createTimeCapsule,getTimeCapsule,
  listTimeCapsules,markFailedTimeCapsuleDelivered,moveTimeCapsuleDestination,
  retryFailedTimeCapsule,sealTimeCapsule,updateTimeCapsuleDetails,
  withdrawTimeCapsuleContribution,
} from "../../helpers/community/time-capsules.js";

function capsuleModal(customId:string,title:string,fields:Array<{id:string;label:string;paragraph?:boolean;required?:boolean;max?:number;value?:string}>):ModalBuilder{
  const result=new ModalBuilder().setCustomId(customId).setTitle(title.slice(0,45));
  for(const field of fields.slice(0,5)){
    const input=new TextInputBuilder().setCustomId(field.id).setLabel(field.label.slice(0,45))
      .setStyle(field.paragraph?TextInputStyle.Paragraph:TextInputStyle.Short)
      .setMaxLength(field.max??200).setRequired(field.required??false).setPlaceholder("Optional");
    if(field.value)input.setValue(field.value);
    result.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));
  }
  return result;
}

async function requireCapsuleChannel(guild:Guild,channelId:string){
  const destination=await guild.channels.fetch(channelId).catch(()=>null);
  if(!destination||(destination.type!==ChannelType.GuildText&&destination.type!==ChannelType.GuildAnnouncement)){
    throw new Error("Choose a text or announcement channel in this server.");
  }
  return destination;
}

async function requireCapsuleDestination(guild:Guild,channelId:string):Promise<void> {
  const destination=await requireCapsuleChannel(guild,channelId);
  const botMember=guild.members.me??await guild.members.fetchMe();
  const permissions=destination.permissionsFor(botMember);
  if(!permissions||!permissions.has(PermissionFlagsBits.ViewChannel)
    ||!permissions.has(PermissionFlagsBits.SendMessages)||!permissions.has(PermissionFlagsBits.AttachFiles)
    ||!permissions.has(PermissionFlagsBits.EmbedLinks)||!permissions.has(PermissionFlagsBits.ReadMessageHistory)){
    throw new Error("The bot needs View Channel, Send Messages, Attach Files, Embed Links and Read Message History in the reveal channel.");
  }
}

function capsuleContributionModal(capsuleId:string,initialContent="",initialSourceUrl=""):ModalBuilder {
  const result=capsuleModal("capsule:contribute-submit:"+capsuleId,"Add a capsule contribution",[
    {id:"content",label:"Your message (optional)",paragraph:true,max:2_500,value:initialContent},
    {id:"source",label:"HTTPS source link (optional)",max:500,value:initialSourceUrl},
    {id:"remove-attachment",label:"Type REMOVE to delete your current file",max:20},
  ]);
  result.addLabelComponents(
    new LabelBuilder()
      .setLabel("Attachment · images, audio or video · max 8 MB")
      .setDescription("One file per contribution, up to 8 MB. Leave empty to keep your current file; type REMOVE above to delete it.")
      .setFileUploadComponent(
        new FileUploadBuilder().setCustomId("attachment").setRequired(false).setMinValues(0).setMaxValues(1),
      ),
  );
  return result;
}

function localDateTime(value:string,timeZone:string):string{
  const parts=new Intl.DateTimeFormat("en-GB",{
    timeZone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23",
  }).formatToParts(new Date(value));
  const part=(type:Intl.DateTimeFormatPartTypes)=>parts.find(item=>item.type===type)?.value??"";
  return part("year")+"-"+part("month")+"-"+part("day")+" "+part("hour")+":"+part("minute");
}

function formatDate(value:string):string{
  const timestamp=Math.floor(new Date(value).getTime()/1_000);
  return Number.isFinite(timestamp)?"<t:"+timestamp+":F>":"Unknown";
}

export class CapsuleCommand implements FeatureCommand{
  readonly data=new SlashCommandBuilder().setName("capsule")
    .setDescription("Collect a shared message and reveal it to its chosen audience at a scheduled time.");

  async execute(interaction:ChatInputCommandInteraction):Promise<void>{
    if(!interaction.guildId){await interaction.reply({content:"Time capsules are available inside a server.",flags:MessageFlags.Ephemeral});return;}
    if(!interaction.guild||!interaction.channelId){
      await interaction.reply({content:"Open /capsule in a server text or announcement channel.",flags:MessageFlags.Ephemeral});return;
    }
    try{await requireCapsuleChannel(interaction.guild,interaction.channelId);}
    catch(error){
      await interaction.reply({content:error instanceof Error?error.message:"The reveal destination is unavailable.",flags:MessageFlags.Ephemeral});
      return;
    }
    await interaction.reply({...this.homePayload(),flags:MessageFlags.Ephemeral});
  }

  async handleButton(interaction:ButtonInteraction):Promise<boolean>{
    if(!interaction.customId.startsWith("capsule:"))return false;
    const [,action,capsuleId,rawPage]=interaction.customId.split(":");
    if(!interaction.guildId){await interaction.reply({content:"Time capsules are available inside a server.",flags:MessageFlags.Ephemeral});return true;}
    if(action==="home"){await interaction.update(this.homePayload());return true;}
    if(action==="create"){
      if(!interaction.channelId||!interaction.guild){
        await interaction.reply({content:"Create capsules from a server text or announcement channel.",flags:MessageFlags.Ephemeral});return true;
      }
      try{await requireCapsuleChannel(interaction.guild,interaction.channelId);}
      catch(error){
        await interaction.reply({content:error instanceof Error?error.message:"The reveal destination is unavailable.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(capsuleModal("capsule:create-submit:"+interaction.channelId,"Create a time capsule",[
        {id:"title",label:"Capsule title",required:true,max:180},
        {id:"description",label:"Message for the reveal",paragraph:true,max:800},
        {id:"release",label:"Local release time (YYYY-MM-DD HH:mm)",required:true,max:16},
        {id:"timezone",label:"IANA time zone (e.g. Europe/Copenhagen)",required:true,max:50},
        {id:"audience",label:"Audience: guild, contributors or owner",max:20},
      ]));
      return true;
    }
    if(action==="browse"){
      await interaction.deferUpdate();await interaction.editReply(await this.browsePayload(interaction.guildId,interaction.user.id));return true;
    }
    if(!capsuleId)return false;
    const item=await getTimeCapsule(interaction.guildId,capsuleId,interaction.user.id);
    if(!item){await interaction.reply({content:"That capsule was not found in this server.",flags:MessageFlags.Ephemeral});return true;}
    if(action==="view"){await interaction.update(this.detailPayload(item,interaction.user.id,0));return true;}
    if(action==="contributions"){
      const page=Number(rawPage);
      if(!Number.isInteger(page)||page<0){
        await interaction.reply({content:"That contribution page is no longer available.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.update(this.detailPayload(item,interaction.user.id,page));
      return true;
    }
    if(action==="contribute"){
      if(item.capsule.status!=="collecting"){await interaction.reply({content:"This capsule is sealed and no longer accepts contributions.",flags:MessageFlags.Ephemeral});return true;}
      const ownContribution=item.contributions.find(entry=>entry.contributor_id===interaction.user.id);
      await interaction.showModal(capsuleContributionModal(
        capsuleId,ownContribution?.content??"",ownContribution?.source_url??"",
      ));
      return true;
    }
    if(action==="edit"){
      if(item.capsule.owner_id!==interaction.user.id||item.capsule.status!=="collecting"){
        await interaction.reply({content:"Only the owner can edit a collecting capsule.",flags:MessageFlags.Ephemeral});return true;
      }
      await interaction.showModal(capsuleModal("capsule:edit-submit:"+capsuleId,"Edit time capsule",[
        {id:"title",label:"Capsule title",required:true,max:180,value:item.capsule.title},
        {id:"description",label:"Message for the reveal",paragraph:true,max:800,value:item.capsule.description},
        {id:"release",label:"Local release time (YYYY-MM-DD HH:mm)",required:true,max:16,value:localDateTime(item.capsule.release_at,item.capsule.time_zone)},
        {id:"timezone",label:"IANA time zone",required:true,max:50,value:item.capsule.time_zone},
      ]));
      return true;
    }
    if(action==="move"){
      const failedMove=item.capsule.status==="failed"&&!item.capsule.revealed_message_id;
      if(item.capsule.owner_id!==interaction.user.id||item.capsule.audience!=="guild"
        ||(!["collecting","sealed"].includes(item.capsule.status)&&!failedMove)){
        await interaction.reply({content:"Only the owner can move an undelivered guild capsule.",flags:MessageFlags.Ephemeral});return true;
      }
      await interaction.showModal(capsuleModal(
        "capsule:move-submit:"+capsuleId,
        failedMove?"Recover failed reveal destination":"Change reveal destination",
        [
          {id:"channel",label:"New text channel ID",required:true,max:20,value:item.capsule.channel_id},
          ...(failedMove?[{id:"confirmation",label:"Type NO MESSAGE WAS POSTED",required:true,max:30}]:[]),
        ],
      ));
      return true;
    }
    if(action==="withdraw"){
      if(item.capsule.status!=="collecting"||!item.contributions.some(entry=>entry.contributor_id===interaction.user.id)){
        await interaction.reply({content:"You have no withdrawable contribution in this capsule.",flags:MessageFlags.Ephemeral});return true;
      }
      await interaction.showModal(capsuleModal("capsule:withdraw-submit:"+capsuleId,"Withdraw your contribution",[
        {id:"confirmation",label:"Type WITHDRAW to confirm",required:true,max:20},
      ]));
      return true;
    }
    if(action==="mark-delivered"){
      if(item.capsule.owner_id!==interaction.user.id||item.capsule.status!=="failed"){
        await interaction.reply({content:"Only the owner can reconcile a failed delivery.",flags:MessageFlags.Ephemeral});return true;
      }
      const confirmation=item.capsule.audience==="contributors"?"ALL RECIPIENTS RECEIVED IT":"DELIVERED";
      await interaction.showModal(capsuleModal("capsule:delivered-submit:"+capsuleId,"Confirm the reveal was delivered",[
        {id:"confirmation",label:"Type: "+confirmation,required:true,max:40},
        ...(item.capsule.audience==="guild"?[{id:"message",label:"Reveal message ID",required:true,max:20}]:[]),
      ]));
      return true;
    }
    if(action==="retry"){
      if(item.capsule.owner_id!==interaction.user.id||item.capsule.status!=="failed"){
        await interaction.reply({content:"Only the owner can retry a failed delivery.",flags:MessageFlags.Ephemeral});return true;
      }
      const phrase=item.capsule.audience==="guild"?"NO MESSAGE WAS POSTED"
        :item.capsule.audience==="owner"?"NO DM WAS RECEIVED":"RETRY MAY DUPLICATE RECEIVED DMS";
      await interaction.showModal(capsuleModal("capsule:retry-submit:"+capsuleId,"Confirm a delivery retry",[
        {id:"confirmation",label:"Type: "+phrase,required:true,max:40},
      ]));
      return true;
    }
    if(action==="seal"||action==="cancel"){
      try{
        if(action==="seal")await sealTimeCapsule({guildId:interaction.guildId,capsuleId,ownerId:interaction.user.id});
        else await cancelTimeCapsule({guildId:interaction.guildId,capsuleId,ownerId:interaction.user.id});
        const updated=await getTimeCapsule(interaction.guildId,capsuleId,interaction.user.id);
        await interaction.update(updated?this.detailPayload(updated,interaction.user.id):this.homePayload());
      }catch(error){await interaction.reply({content:error instanceof Error?error.message:"The capsule could not be updated.",flags:MessageFlags.Ephemeral});}
      return true;
    }
    return false;
  }

  async handleSelect(interaction:StringSelectMenuInteraction):Promise<boolean>{
    if(!interaction.customId.startsWith("capsule:"))return false;
    if(!interaction.guildId){await interaction.reply({content:"Time capsules are available inside a server.",flags:MessageFlags.Ephemeral});return true;}
    if(interaction.customId==="capsule:list"){
      const id=interaction.values[0];
      const item=id?await getTimeCapsule(interaction.guildId,id,interaction.user.id):null;
      if(!item){await interaction.reply({content:"That capsule is no longer available.",flags:MessageFlags.Ephemeral});return true;}
      await interaction.update(this.detailPayload(item,interaction.user.id));return true;
    }
    return false;
  }

  async handleModal(interaction:ModalSubmitInteraction):Promise<boolean>{
    if(!interaction.customId.startsWith("capsule:"))return false;
    if(!interaction.guildId){await interaction.reply({content:"Time capsules are available inside a server.",flags:MessageFlags.Ephemeral});return true;}
    try{
      const [,action,id]=interaction.customId.split(":");
      if(action==="create-submit"&&id){
        if(!interaction.guild)throw new Error("Open this capsule from its original server.");
        await requireCapsuleChannel(interaction.guild,id);
        const rawAudience=interaction.fields.getTextInputValue("audience").trim().toLowerCase();
        if(rawAudience&&rawAudience!=="guild"&&rawAudience!=="contributors"&&rawAudience!=="owner"){
          await interaction.reply({content:"Audience must be guild, contributors or owner.",flags:MessageFlags.Ephemeral});return true;
        }
        if((rawAudience||"guild")==="guild")await requireCapsuleDestination(interaction.guild,id);
        const capsuleId=await createTimeCapsule({
          guildId:interaction.guildId,ownerId:interaction.user.id,channelId:id,
          title:interaction.fields.getTextInputValue("title"),
          description:interaction.fields.getTextInputValue("description"),
          releaseAt:interaction.fields.getTextInputValue("release"),
          timeZone:interaction.fields.getTextInputValue("timezone"),
          audience:(rawAudience||"guild") as "guild"|"contributors"|"owner",
        });
        await interaction.reply({
          content:"Time capsule **#"+capsuleId+"** created. Its selected time zone is saved with the release schedule; contributions remain editable until the owner seals it.",
          components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("capsule:view:"+capsuleId).setLabel("Open capsule").setStyle(ButtonStyle.Primary),
          )],
          flags:MessageFlags.Ephemeral,
        });return true;
      }
      if(action==="contribute-submit"&&id){
        await interaction.deferReply({flags:MessageFlags.Ephemeral});
        const upload=interaction.fields.getUploadedFiles("attachment")?.first();
        const removeText=interaction.fields.getTextInputValue("remove-attachment").trim().toUpperCase();
        if(removeText&&removeText!=="REMOVE")throw new Error('Type REMOVE exactly to delete your current attachment.');
        const removeAttachment=removeText==="REMOVE";
        if(upload&&removeAttachment)throw new Error("Upload a replacement file or remove the current file, not both.");
        let attachment;
        if(upload){
          if(upload.size>TIME_CAPSULE_ATTACHMENT_MAX_BYTES){
            throw new Error("Time Capsule attachments are limited to 8 MB.");
          }
          const bytes=await downloadTimeCapsuleUpload(upload.url);
          attachment=await storeTimeCapsuleAttachment(interaction.guildId,interaction.user.id,{
            name:upload.name??"attachment",
            contentType:upload.contentType??"application/octet-stream",
            bytes,
          });
        }
        await contributeToTimeCapsule({
          guildId:interaction.guildId,capsuleId:id,contributorId:interaction.user.id,
          content:interaction.fields.getTextInputValue("content"),
          sourceUrl:interaction.fields.getTextInputValue("source").trim()||undefined,
          attachment,
          removeAttachment,
        });
        await interaction.editReply({
          content:"Your capsule contribution was saved. You can update it until the capsule is sealed.",
          components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("capsule:view:"+id).setLabel("Open capsule").setStyle(ButtonStyle.Primary),
          )],
        });return true;
      }
      if(action==="edit-submit"&&id){
        const item=await getTimeCapsule(interaction.guildId,id,interaction.user.id);
        if(!item||item.capsule.owner_id!==interaction.user.id||item.capsule.status!=="collecting"){
          throw new Error("Only the owner can edit a collecting capsule.");
        }
        await updateTimeCapsuleDetails({
          guildId:interaction.guildId,capsuleId:id,ownerId:interaction.user.id,
          title:interaction.fields.getTextInputValue("title"),
          description:interaction.fields.getTextInputValue("description"),
          releaseAt:interaction.fields.getTextInputValue("release"),
          timeZone:interaction.fields.getTextInputValue("timezone"),
        });
        const updated=await getTimeCapsule(interaction.guildId,id,interaction.user.id);
        await interaction.reply({...(updated?this.detailPayload(updated,interaction.user.id):this.homePayload()),flags:MessageFlags.Ephemeral});
        return true;
      }
      if(action==="move-submit"&&id){
        const item=await getTimeCapsule(interaction.guildId,id,interaction.user.id);
        if(!item||item.capsule.owner_id!==interaction.user.id||item.capsule.audience!=="guild"){
          throw new Error("Only the owner can change a guild capsule destination.");
        }
        const channelId=interaction.fields.getTextInputValue("channel").trim();
        if(!/^\d{17,20}$/.test(channelId))throw new Error("Enter a valid Discord channel ID.");
        if(!interaction.guild)throw new Error("Open this capsule from its original server.");
        await requireCapsuleDestination(interaction.guild,channelId);
        const confirmation=item.capsule.status==="failed"
          ?interaction.fields.getTextInputValue("confirmation").trim()
          :undefined;
        await moveTimeCapsuleDestination({
          guildId:interaction.guildId,capsuleId:id,ownerId:interaction.user.id,channelId,confirmation,
        });
        const updated=await getTimeCapsule(interaction.guildId,id,interaction.user.id);
        const message=item.capsule.status==="failed"
          ?"The destination was changed and the capsule was returned to the scheduled reveal queue."
          :"The reveal destination was updated.";
        const payload=updated?this.detailPayload(updated,interaction.user.id):this.homePayload();
        await interaction.reply({content:message,embeds:payload.embeds,components:payload.components,flags:MessageFlags.Ephemeral});
        return true;
      }
      if(action==="withdraw-submit"&&id){
        const confirmation=interaction.fields.getTextInputValue("confirmation").trim();
        if(confirmation!=="WITHDRAW")throw new Error("Type WITHDRAW to confirm removing your contribution.");
        const removed=await withdrawTimeCapsuleContribution({guildId:interaction.guildId,capsuleId:id,contributorId:interaction.user.id});
        if(!removed)throw new Error("Your contribution can no longer be withdrawn.");
        await interaction.reply({content:"Your contribution was withdrawn.",flags:MessageFlags.Ephemeral});
        return true;
      }
      if(action==="delivered-submit"&&id){
        const item=await getTimeCapsule(interaction.guildId,id,interaction.user.id);
        if(!item||item.capsule.owner_id!==interaction.user.id||item.capsule.status!=="failed"){
          throw new Error("Only the owner can reconcile a failed delivery.");
        }
        const messageId=item.capsule.audience==="guild"?interaction.fields.getTextInputValue("message").trim():"";
        if(item.capsule.audience==="guild"){
          if(!/^\d{17,20}$/.test(messageId))throw new Error("Provide the ID of the reveal message.");
          const destination=await interaction.guild.channels.fetch(item.capsule.channel_id);
          if(!destination||![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(destination.type)){
            throw new Error("The configured reveal channel is unavailable.");
          }
          const message=await destination.messages.fetch(messageId);
          const expectedMarker="Time Capsule #"+id+" · Lemegeton reveal";
          if(!interaction.client.user||message.author.id!==interaction.client.user.id
            ||message.guildId!==interaction.guildId||message.channelId!==destination.id
            ||!message.embeds.some(embed=>embed.footer?.text===expectedMarker)){
            throw new Error("That message is not the recorded capsule reveal from this bot in the configured server.");
          }
        }
        const delivered=await markFailedTimeCapsuleDelivered({
          guildId:interaction.guildId,capsuleId:id,ownerId:interaction.user.id,
          confirmation:interaction.fields.getTextInputValue("confirmation"),messageId:messageId||undefined,
        });
        if(!delivered)throw new Error("That failed delivery was already reconciled.");
        const updated=await getTimeCapsule(interaction.guildId,id,interaction.user.id);
        await interaction.reply({content:"The capsule is marked as delivered.",...(updated?{embeds:this.detailPayload(updated,interaction.user.id).embeds}:{}),flags:MessageFlags.Ephemeral});
        return true;
      }
      if(action==="retry-submit"&&id){
        const retried=await retryFailedTimeCapsule({
          guildId:interaction.guildId,capsuleId:id,ownerId:interaction.user.id,
          confirmation:interaction.fields.getTextInputValue("confirmation"),
        });
        if(!retried)throw new Error("That failed delivery was already reconciled.");
        await interaction.reply({
          content:"The capsule was returned to the sealed queue. It will be sent on the next worker cycle.",
          components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("capsule:view:"+id).setLabel("Open capsule").setStyle(ButtonStyle.Primary),
          )],
          flags:MessageFlags.Ephemeral,
        });
        return true;
      }
    }catch(error){
      const message=error instanceof Error?error.message:"The capsule action could not be completed.";
      if(interaction.deferred)await interaction.editReply({content:message,embeds:[],components:[]});
      else await interaction.reply({content:message,flags:MessageFlags.Ephemeral});
      return true;
    }
    return false;
  }

  private homePayload(){
    const embed=new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Time capsules")
      .setDescription("Collect up to 50 contributions, seal the capsule and reveal it at a chosen local date and time. Select an IANA time zone; daylight-saving gaps and repeated times are rejected. Members can add text, a supported file (8 MB max) and an HTTPS source link. A reveal includes a complete transcript and up to 9 uploaded files (18 MB combined). Scheduled delivery depends on the bot being online and having access to the destination or recipients. Sealed content stays hidden until reveal. The bot is not end-to-end encrypted and operators can access stored text.");
    return {embeds:[embed],components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("capsule:create").setLabel("Create capsule").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId("capsule:browse").setLabel("Browse capsules").setStyle(ButtonStyle.Secondary),
    )]};
  }

  private async browsePayload(guildId:string,viewerId:string){
    const capsules=await listTimeCapsules(guildId,15,viewerId);
    const embed=new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Server time capsules")
      .setDescription(capsules.map(item=>"**#"+item.id+" · "+safeDisplay(item.title,100)+"**\n"+item.status+" · "+item.contribution_count+" contribution(s) · "+formatDate(item.release_at)+" · "+item.time_zone).join("\n\n").slice(0,3_900)
        ||"You have no capsules available to view in this server.");
    if(!capsules.length)return {embeds:[embed],components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("capsule:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    )]};
    const select=new StringSelectMenuBuilder().setCustomId("capsule:list").setPlaceholder("Open a capsule")
      .addOptions(capsules.map(item=>({label:("#"+item.id+" · "+safeDisplay(item.title,80)).slice(0,100),value:item.id,description:item.status+" · "+item.contribution_count+" contributions"})));
    return {embeds:[embed],components:[
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),
      new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("capsule:home").setLabel("Back").setStyle(ButtonStyle.Secondary)),
    ]};
  }

  private detailPayload(item:NonNullable<Awaited<ReturnType<typeof getTimeCapsule>>>,viewerId:string,page=0){
    const capsule=item.capsule;
    const isOwner=capsule.owner_id===viewerId;
    const isContributor=item.contributions.some(contribution=>contribution.contributor_id===viewerId);
    const canViewContents=capsule.status==="revealed"
      ? capsule.audience==="guild"||isOwner||(capsule.audience==="contributors"&&isContributor)
      : capsule.status==="collecting"&&isOwner;
    const message=canViewContents
      ? capsule.description||"No reveal message was added."
      : capsule.status==="failed"
        ? "Delivery requires manual reconciliation. Check the original destination before retrying."
          + (capsule.audience==="contributors"?" Some recipients may already have received the DM; retrying can duplicate it.":"")
          + (isOwner && capsule.delivery_error ? "\n\nDelivery detail: " + capsule.delivery_error.slice(0,400) : "")
        : capsule.status==="cancelled"
          ? "This capsule was cancelled before its reveal."
          : "The capsule message remains sealed until its scheduled reveal.";
    const embed=new EmbedBuilder().setColor(capsule.status==="revealed"?EMBED_COLOURS.success:EMBED_COLOURS.primary)
      .setTitle(safeDisplay("#"+capsule.id+" · "+capsule.title,256))
      .setDescription(safeDisplay(message,4_000))
      .addFields(
        {name:"Status",value:capsule.status,inline:true},
        {name:"Audience",value:capsule.audience,inline:true},
        {name:"Scheduled reveal",value:formatDate(capsule.release_at),inline:false},
        {name:"Time zone",value:capsule.time_zone,inline:true},
        {name:"Contributions",value:String(item.contributions.length),inline:true},
      );
    const canSeeContributorList=capsule.audience==="guild"||isOwner
      ||(capsule.audience==="contributors"&&isContributor);
    if(["collecting","sealed","revealing","failed"].includes(capsule.status)
      &&canSeeContributorList&&item.contributions.length){
      const visibleContributorIds=item.contributions.map(entry=>entry.contributor_id)
        .filter(id=>/^\d{17,20}$/.test(id));
      if(visibleContributorIds.length){
        embed.addFields({name:"Contributors",value:visibleContributorIds.map(id=>"<@"+id+">").join(", ").slice(0,900)});
      }
    }
    const visibleContributions=item.contributions.filter(entry =>
      entry.content || entry.attachment_name || entry.source_url,
    );
    const contributionsPerPage=3;
    const pageCount=Math.max(1,Math.ceil(visibleContributions.length/contributionsPerPage));
    const selectedPage=Math.min(page,pageCount-1);
    const pageItems=visibleContributions.slice(
      selectedPage*contributionsPerPage,(selectedPage+1)*contributionsPerPage,
    );
    for(const entry of pageItems){
      const details=[safeDisplay(entry.content,380)||"No written message."];
      if(entry.attachment_name){
        details.push("Attachment: "+safeDisplay(entry.attachment_name,120)+" ("+Math.ceil(Number(entry.attachment_size_bytes??0)/1024)+" KB)");
      }
      if(entry.source_url)details.push("Link: <"+entry.source_url+">");
      embed.addFields({name:"Contribution · "+entry.contributor_id,value:details.join("\n").slice(0,1_024),inline:false});
    }
    if(visibleContributions.length>contributionsPerPage){
      embed.addFields({
        name:"Contribution page",
        value:(selectedPage+1)+" of "+pageCount+" · "+visibleContributions.length+" visible contribution(s)",
        inline:false,
      });
    }
    const buttons:ButtonBuilder[]=[];
    if(capsule.status==="collecting"){
      buttons.push(new ButtonBuilder().setCustomId("capsule:contribute:"+capsule.id).setLabel("Add / edit contribution").setStyle(ButtonStyle.Primary));
      if(item.contributions.some(entry=>entry.contributor_id===viewerId)){
        buttons.push(new ButtonBuilder().setCustomId("capsule:withdraw:"+capsule.id).setLabel("Withdraw contribution").setStyle(ButtonStyle.Secondary));
      }
      if(isOwner){
        buttons.push(new ButtonBuilder().setCustomId("capsule:edit:"+capsule.id).setLabel("Edit details").setStyle(ButtonStyle.Secondary));
        if(capsule.audience==="guild")buttons.push(new ButtonBuilder().setCustomId("capsule:move:"+capsule.id).setLabel("Change destination").setStyle(ButtonStyle.Secondary));
        buttons.push(new ButtonBuilder().setCustomId("capsule:seal:"+capsule.id).setLabel("Seal capsule").setStyle(ButtonStyle.Success));
      }
    }
    if(isOwner&&capsule.status==="sealed"&&capsule.audience==="guild"){
      buttons.push(new ButtonBuilder().setCustomId("capsule:move:"+capsule.id).setLabel("Change destination").setStyle(ButtonStyle.Secondary));
    }
    if(isOwner&&["collecting","sealed"].includes(capsule.status)){
      buttons.push(new ButtonBuilder().setCustomId("capsule:cancel:"+capsule.id).setLabel("Cancel").setStyle(ButtonStyle.Danger));
    }
    if(visibleContributions.length>contributionsPerPage){
      if(selectedPage>0){
        buttons.push(new ButtonBuilder().setCustomId("capsule:contributions:"+capsule.id+":"+(selectedPage-1))
          .setLabel("Previous contributions").setStyle(ButtonStyle.Secondary));
      }
      if(selectedPage<pageCount-1){
        buttons.push(new ButtonBuilder().setCustomId("capsule:contributions:"+capsule.id+":"+(selectedPage+1))
          .setLabel("Next contributions").setStyle(ButtonStyle.Secondary));
      }
    }
    if(isOwner&&capsule.status==="failed"){
      if(capsule.audience==="guild"&&!capsule.revealed_message_id){
        buttons.push(new ButtonBuilder().setCustomId("capsule:move:"+capsule.id).setLabel("Change destination").setStyle(ButtonStyle.Secondary));
      }
      buttons.push(new ButtonBuilder().setCustomId("capsule:mark-delivered:"+capsule.id).setLabel("Confirm delivered").setStyle(ButtonStyle.Success));
      buttons.push(new ButtonBuilder().setCustomId("capsule:retry:"+capsule.id)
        .setLabel(capsule.audience==="contributors"?"Retry DMs (may duplicate)":"Retry after checking")
        .setStyle(ButtonStyle.Danger));
    }
    const components:ActionRowBuilder<ButtonBuilder>[]=[];
    for(let index=0;index<buttons.length;index+=5){
      components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(index,index+5)));
    }
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("capsule:browse").setLabel("Browse").setStyle(ButtonStyle.Secondary),
    ));
    return {embeds:[embed],components};
  }
}
