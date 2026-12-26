import { COMMAND_METADATA } from "../../helpers/commands/metadata.js";
import { randomUUID } from "node:crypto";
import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, FileUploadBuilder, LabelBuilder, MessageFlags, ModalBuilder,
  SlashCommandBuilder, TextInputStyle,
  type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction,
  type StringSelectMenuInteraction
} from "discord.js";
import type { FeatureCommand } from "../../helpers/commands/command.js";
import { canManageGuild, canModerateGuild } from "../../helpers/commands/permissions.js";
import { buildTextInputModal } from "../../helpers/commands/modal.js";
import type { BotConfig } from "../../helpers/runtime/config.js";
import { getUserGuildSession, pruneUserGuildSessions } from "../../helpers/commands/interaction-sessions.js";
import { downloadIdentifyAttachment, readIdentifyAttachment, storeIdentifyAttachment, IDENTIFY_ATTACHMENT_MAX_BYTES } from "../../helpers/storage/media-storage.js";
import { MediaSourceClients, type MediaSourceSearchCategory, type MediaSourceSearchRecord } from "../../helpers/integration/metadata/media-source-clients.js";
import {
  addIdentifyAttachment, addIdentifyCandidate, addIdentifyEvidence, closeIdentifyCase, createIdentifyCase,
  findSimilarIdentifyCases, getExternalIdentifyCase, getExternalIdentifyCaseReport, getIdentifyAttachment, getIdentifyCase, getIdentifyCaseReport,
  isIdentifyExternalDiscoveryEnabled, listExternalIdentifyCaseReports, listIdentifyCaseReports, listIdentifyCases, mergeIdentifyCases,
  hideIdentifyContent, removeIdentifyCase, removeIdentifyAttachment, reportExternalIdentifyCase, reportIdentifyCase, reopenIdentifyCase,
  reviewExternalIdentifyCaseReport, reviewIdentifyCaseReport, searchExternalIdentifyCases, searchSolvedIdentifyCases,
  setIdentifyCaseChannels, setIdentifyCaseExternalSharing, setIdentifyGuildExternalDiscovery, solveIdentifyCase, updateIdentifyCaseMetadata,
  voteIdentifyCandidate,
} from "../../helpers/community/identify.js";
import {
  identifyBrowsePayload,
  identifyCandidatePayload,
  identifyCasePayload,
  identifyHomePayload,
  identifyProviderSearchPayload,
  identifyReportDetailPayload,
  identifyReportQueuePayload,
  identifySolvedSearchPayload,
  identifyExternalCasePayload,
  identifyExternalSearchPayload,
  identifyExternalReportsPayload,
  identifyExternalReportDetailPayload,
} from "../../helpers/embeds/identify-presenters.js";



function identifyAttachmentModal(caseId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("identify:attachment-submit:" + caseId)
    .setTitle("Add case attachment")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Attachment · images, audio or video · max 8 MB")
        .setDescription("One file per submission. Images are sanitized before private storage.")
        .setFileUploadComponent(
          new FileUploadBuilder().setCustomId("attachment").setRequired(true).setMinValues(1).setMaxValues(1),
        ),
    );
}

interface IdentifySearchSession {
  ownerId: string;
  guildId: string;
  caseId: string;
  records: MediaSourceSearchRecord[];
  createdAt: number;
}

export class IdentifyCommand implements FeatureCommand {
  readonly data = new SlashCommandBuilder()
    .setName(COMMAND_METADATA.identify.name)
    .setDescription("Open and solve community media identification cases.");

  private readonly mediaSources: MediaSourceClients;
  private readonly searchSessions = new Map<string, IdentifySearchSession>();

  constructor(config: BotConfig) {
    this.mediaSources = new MediaSourceClients(config);
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guildId) {
      await interaction.reply({ content: "Identification cases are available inside a server.", flags: MessageFlags.Ephemeral });
      return;
    }
    const externalEnabled = await isIdentifyExternalDiscoveryEnabled(interaction.guildId);
    await interaction.reply({
      ...identifyHomePayload(canModerateGuild(interaction),canManageGuild(interaction),externalEnabled),
      flags: MessageFlags.Ephemeral,
    });
  }

  async handleButton(interaction: ButtonInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("identify:")) return false;
    const [, action, caseId, candidateId, stance] = interaction.customId.split(":");
    if (!interaction.guildId) {
      await interaction.reply({ content: "Identification cases are available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }

    if (action === "home") {
      const externalEnabled = await isIdentifyExternalDiscoveryEnabled(interaction.guildId);
      await interaction.update(identifyHomePayload(canModerateGuild(interaction),canManageGuild(interaction),externalEnabled));
      return true;
    }
    if (action === "external-toggle") {
      if (!canManageGuild(interaction)) {
        await interaction.reply({ content: "Manage Server permission is required to change cross-server discovery.", flags: MessageFlags.Ephemeral });
        return true;
      }
      try {
        const enabled = await isIdentifyExternalDiscoveryEnabled(interaction.guildId);
        await setIdentifyGuildExternalDiscovery({
          guildId:interaction.guildId,actorId:interaction.user.id,enabled:!enabled,canManageGuild:true,
        });
        await interaction.update(identifyHomePayload(canModerateGuild(interaction),true,!enabled));
      } catch (error) {
        await interaction.reply({ content:error instanceof Error?error.message:"Server discovery settings could not be updated.",flags:MessageFlags.Ephemeral });
      }
      return true;
    }
    if (action === "external-search") {
      await interaction.showModal(buildTextInputModal("identify:external-search-submit","Search shared cases",[
        {id:"query",label:"Media title or remembered clue",required:true,max:100},
      ]));
      return true;
    }
    if (action === "external-reports") {
      if (!canModerateGuild(interaction)) {
        await interaction.reply({content:"Manage Messages permission is required to review shared-case reports.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.update(await this.externalReportQueuePayload(interaction.guildId));
      return true;
    }
    if (action === "external-view" && caseId) {
      const external = await getExternalIdentifyCase(interaction.guildId,caseId);
      if (!external) {
        await interaction.reply({content:"That shared case is no longer available to this server.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.update(identifyExternalCasePayload(external));
      return true;
    }
    if (action === "external-report" && caseId) {
      const external = await getExternalIdentifyCase(interaction.guildId,caseId);
      if (!external) {
        await interaction.reply({content:"That shared case is no longer available to this server.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(buildTextInputModal("identify:external-report-submit:"+caseId,"Report shared case",[
        {id:"reason",label:"Why should moderators review this case?",required:true,style:TextInputStyle.Paragraph,max:500},
      ]));
      return true;
    }
    if ((action === "external-report-hide" || action === "external-report-dismiss") && caseId) {
      if (!canModerateGuild(interaction)) {
        await interaction.reply({content:"Manage Messages permission is required to review shared-case reports.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(buildTextInputModal("identify:external-review-submit:"+caseId+":"+(action.endsWith("hide")?"hide":"dismiss"),"Review shared-case report",[
        {id:"note",label:"Moderator review note",required:true,style:TextInputStyle.Paragraph,max:500},
      ]));
      return true;
    }
    if (action === "report-hide" && caseId) {
      if (!canModerateGuild(interaction)) {
        await interaction.reply({content:"Manage Messages permission is required to remove reported content.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(buildTextInputModal("identify:report-hide-submit:"+caseId,"Hide reported case",[
        {id:"note",label:"Reason for hiding this case",required:true,style:TextInputStyle.Paragraph,max:500},
      ]));
      return true;
    }
    if (action === "reports") {
      if (!canModerateGuild(interaction)) {
        await interaction.reply({ content: "Manage Messages permission is required to review identification reports.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(await this.reportQueuePayload(interaction.guildId));
      return true;
    }
    if (action === "report-reviewed" || action === "report-dismissed") {
      if (!caseId || !canModerateGuild(interaction)) {
        await interaction.reply({ content: "Manage Messages permission is required to review identification reports.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(buildTextInputModal(
        "identify:report-review-submit:"+caseId+":"+(action === "report-reviewed" ? "reviewed" : "dismissed"),
        "Review identification report",
        [{id:"note",label:"Moderator review note (optional)",required:false,style:TextInputStyle.Paragraph,max:500}],
      ));
      return true;
    }
    if (action === "solved-search") {
      await interaction.showModal(buildTextInputModal("identify:solved-search", "Search solved cases", [
        { id: "query", label: "Title, clue or remembered detail", required: true, max: 100 },
      ]));
      return true;
    }
    if (action === "create") {
      await interaction.showModal(buildTextInputModal("identify:create-submit", "Create identification case", [
        { id: "title", label: "Short title or question", required: true, max: 180 },
        { id: "description", label: "What do you remember?", required: true, style: TextInputStyle.Paragraph, max: 1_000 },
        { id: "category", label: "Media type (optional)", max: 50 },
        { id: "era", label: "Approximate year or era (optional)", max: 40 },
        { id: "visibility", label: "Visibility: guild or channel", max: 20, placeholder: "guild" },
      ]));
      return true;
    }
    if (action === "browse") {
      await interaction.deferUpdate();
      await interaction.editReply(await this.browsePayload(
        interaction.guildId,interaction.user.id,interaction.channelId,canModerateGuild(interaction),
      ));
      return true;
    }
    if (!caseId) return false;

    const current = await getIdentifyCase(interaction.guildId,caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction));
    if (!current) {
      await interaction.reply({ content: "That case was not found in this server.", flags: MessageFlags.Ephemeral });
      return true;
    }

    if (action === "view") {
      await interaction.update(identifyCasePayload(current));
      return true;
    }
    if (action === "attachment") {
      if (current.case.status !== "open") {
        await interaction.reply({content:"Attachments can only be added to open cases.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(identifyAttachmentModal(caseId));
      return true;
    }
    if (action === "remove-attachment" && candidateId) {
      await interaction.showModal(buildTextInputModal(
        "identify:remove-attachment-submit:"+caseId+":"+candidateId,
        "Remove private attachment",
        [{id:"confirmation",label:"Type REMOVE to delete this attachment",required:true,max:20}],
      ));
      return true;
    }
    if (action === "metadata") {
      await interaction.showModal(buildTextInputModal("identify:metadata-submit:"+caseId,"Edit media details",[
        {id:"category",label:"Media type",max:50,value:current.case.media_category??""},
        {id:"year",label:"Year or era",max:40,value:current.case.year_hint??""},
        {id:"language",label:"Language",max:60,value:current.case.language??""},
        {id:"region",label:"Region",max:60,value:current.case.region??""},
        {id:"platform",label:"Platform or edition",max:80,value:current.case.platform??""},
      ]));
      return true;
    }
    if (action === "channels") {
      if (current.case.visibility !== "restricted") {
        await interaction.reply({content:"Channel grants only apply to restricted cases.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(buildTextInputModal("identify:channels-submit:"+caseId,"Manage case channels",[
        {id:"channels",label:"Channel or thread IDs, comma separated",required:false,style:TextInputStyle.Paragraph,max:500,value:current.accessChannels.join(",")},
      ]));
      return true;
    }
    if (action === "share") {
      try {
        await setIdentifyCaseExternalSharing({
          guildId:interaction.guildId,caseId,ownerId:interaction.user.id,enabled:!current.case.share_externally,
        });
        const updated=await getIdentifyCase(interaction.guildId,caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction));
        if(!updated)throw new Error("The case is no longer available.");
        await interaction.update(identifyCasePayload(updated));
      } catch(error) {
        await interaction.reply({content:error instanceof Error?error.message:"External sharing could not be changed.",flags:MessageFlags.Ephemeral});
      }
      return true;
    }
    if (action === "merge") {
      if (!canModerateGuild(interaction)) {
        await interaction.reply({content:"Manage Messages permission is required to merge duplicate cases.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(buildTextInputModal("identify:merge-submit:"+caseId,"Merge duplicate case into this case",[
        {id:"duplicate",label:"Duplicate case ID to absorb",required:true,max:20},
        {id:"reason",label:"Reason for merging",required:true,style:TextInputStyle.Paragraph,max:500},
      ]));
      return true;
    }
    if (action === "delete") {
      await interaction.showModal(buildTextInputModal("identify:delete-submit:"+caseId,"Remove identification case",[
        {id:"confirmation",label:"Type REMOVE CASE to erase the case content",required:true,max:20},
        {id:"reason",label:"Reason (optional)",max:300},
      ]));
      return true;
    }
    if (action === "hide-candidate" && candidateId) {
      if (!canModerateGuild(interaction)) {
        await interaction.reply({content:"Manage Messages permission is required to remove candidate content.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.showModal(buildTextInputModal("identify:hide-candidate-submit:"+caseId+":"+candidateId,"Remove candidate content",[
        {id:"reason",label:"Moderation reason",required:true,style:TextInputStyle.Paragraph,max:500},
      ]));
      return true;
    }
    if (action === "candidate") {
      await interaction.showModal(buildTextInputModal("identify:candidate-submit:" + caseId, "Add a candidate", [
        { id: "title", label: "Candidate title", required: true, max: 200 },
        { id: "source", label: "HTTPS source link (required for manual candidates)", max: 500 },
        { id: "provider", label: "Provider name (optional)", max: 80 },
        { id: "provider_id", label: "Provider ID (optional)", max: 160 },
        { id: "explanation", label: "Which clues does it match?", required: true, style: TextInputStyle.Paragraph, max: 500 },
      ]));
      return true;
    }
    if (action === "provider-search") {
      await interaction.showModal(buildTextInputModal("identify:provider-search:" + caseId, "Search media providers", [
        { id: "query", label: "Title or remembered title fragment", required: true, max: 100 },
        { id: "category", label: "Category: anime, manga, book or music", max: 20 },
      ]));
      return true;
    }
    if (action === "evidence") {
      await interaction.showModal(buildTextInputModal("identify:evidence-submit:" + caseId, "Add evidence", [
        { id: "description", label: "Evidence and what it supports", required: true, style: TextInputStyle.Paragraph, max: 500 },
        { id: "source", label: "HTTPS evidence link (optional)", max: 500 },
      ]));
      return true;
    }
    if (action === "report") {
      await interaction.showModal(buildTextInputModal("identify:report-submit:" + caseId, "Report case", [
        { id: "reason", label: "Reason for report", required: true, style: TextInputStyle.Paragraph, max: 500 },
      ]));
      return true;
    }
    if (action === "close" || action === "reopen") {
      try {
        if (action === "close") {
          await closeIdentifyCase({ guildId: interaction.guildId, caseId, actorId: interaction.user.id, canModerate: canModerateGuild(interaction), unresolved: true });
        } else {
          await reopenIdentifyCase({ guildId: interaction.guildId, caseId, actorId: interaction.user.id, canModerate: canModerateGuild(interaction) });
        }
        await interaction.update(identifyCasePayload((await getIdentifyCase(interaction.guildId,caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction)))!));
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "The case could not be updated.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    if (action === "vote" && candidateId && (stance === "support" || stance === "challenge")) {
      try {
        await voteIdentifyCandidate({
          guildId: interaction.guildId,caseId,candidateId,userId: interaction.user.id,
          channelId: interaction.channelId,canModerate:canModerateGuild(interaction),stance,
        });
        const refreshed = await getIdentifyCase(interaction.guildId,caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction));
        const candidate = refreshed?.candidates.find(item => item.id === candidateId);
        await interaction.reply({
          content: candidate
            ? "Feedback recorded for **" + candidate.title + "**. Support and challenge counts are community feedback, not an automatic answer."
            : "Feedback was recorded.",
          flags: MessageFlags.Ephemeral,
        });
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "Feedback could not be recorded.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    if (action === "solve" && candidateId) {
      try {
        await solveIdentifyCase({ guildId: interaction.guildId, caseId, candidateId, actorId: interaction.user.id, canModerate: canModerateGuild(interaction) });
        await interaction.update(identifyCasePayload((await getIdentifyCase(interaction.guildId,caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction)))!));
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "The case could not be solved.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    return false;
  }

  async handleSelect(interaction: StringSelectMenuInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("identify:")) return false;
    if (!interaction.guildId) {
      await interaction.reply({ content: "Identification cases are available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    if (interaction.customId === "identify:external-list") {
      const id = interaction.values[0];
      const item = id ? await getExternalIdentifyCase(interaction.guildId,id) : null;
      if (!item) {
        await interaction.reply({content:"That shared case is no longer available.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.update(identifyExternalCasePayload(item));
      return true;
    }
    if (interaction.customId === "identify:external-report-list") {
      if (!canModerateGuild(interaction)) {
        await interaction.reply({content:"Manage Messages permission is required to inspect shared-case reports.",flags:MessageFlags.Ephemeral});
        return true;
      }
      const id = interaction.values[0];
      const report = id ? await getExternalIdentifyCaseReport(interaction.guildId,id) : null;
      if (!report || report.status !== "pending") {
        await interaction.reply({content:"That shared-case report is no longer pending.",flags:MessageFlags.Ephemeral});
        return true;
      }
      await interaction.update(identifyExternalReportDetailPayload(report));
      return true;
    }
    if (interaction.customId.startsWith("identify:content-list:")) {
      const caseId = interaction.customId.slice("identify:content-list:".length);
      const item = await getIdentifyCase(interaction.guildId,caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction));
      const selected = interaction.values[0] ?? "";
      if (!item || !selected) {
        await interaction.reply({content:"That case content is no longer available.",flags:MessageFlags.Ephemeral});
        return true;
      }
      if (selected.startsWith("a:")) {
        const attachmentId=selected.slice(2);
        const attachment=await getIdentifyAttachment({
          guildId:interaction.guildId,caseId,attachmentId,viewerId:interaction.user.id,
          channelId:interaction.channelId,canModerate:canModerateGuild(interaction),
        });
        if(!attachment) {
          await interaction.reply({content:"That attachment is no longer available.",flags:MessageFlags.Ephemeral});
          return true;
        }
        const bytes=await readIdentifyAttachment(Number(attachment.asset_id),interaction.guildId);
        if(!bytes) {
          await interaction.reply({content:"The private attachment could not be read.",flags:MessageFlags.Ephemeral});
          return true;
        }
        await interaction.reply({
          content:"Private case attachment · "+attachment.name,
          files:[new AttachmentBuilder(bytes,{name:attachment.name})],
          components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("identify:remove-attachment:"+caseId+":"+attachment.id)
              .setLabel("Remove attachment").setStyle(ButtonStyle.Danger),
          )],
          flags:MessageFlags.Ephemeral,
        });
        return true;
      }
      if(selected.startsWith("e:")) {
        if(!canModerateGuild(interaction)) {
          await interaction.reply({content:"Evidence is shown in the case. Only moderators can remove evidence.",flags:MessageFlags.Ephemeral});
          return true;
        }
        await interaction.showModal(buildTextInputModal(
          "identify:hide-evidence-submit:"+caseId+":"+selected.slice(2),
          "Remove evidence",
          [{id:"reason",label:"Moderation reason",required:true,style:TextInputStyle.Paragraph,max:500}],
        ));
        return true;
      }
      return false;
    }
    if (interaction.customId === "identify:report-list") {
      if (!canModerateGuild(interaction)) {
        await interaction.reply({ content: "Manage Messages permission is required to inspect reports.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const reportId = interaction.values[0];
      const report = reportId ? await getIdentifyCaseReport(interaction.guildId,reportId) : null;
      if (!report || report.status !== "pending") {
        await interaction.reply({ content: "That report is no longer pending.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(identifyReportDetailPayload(report));
      return true;
    }
    if (interaction.customId.startsWith("identify:provider-list:")) {
      const token = interaction.customId.slice("identify:provider-list:".length);
      const session = getUserGuildSession(this.searchSessions, token, interaction.user.id, interaction.guildId);
      const index = Number(interaction.values[0]);
      const record = session && Number.isInteger(index) ? session.records[index] : null;
      const access = session ? await getIdentifyCase(interaction.guildId,session.caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction)) : null;
      if (!session || !record || !access) {
        await interaction.reply({ content: "This provider search expired or the case is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(buildTextInputModal("identify:provider-explain:" + token + ":" + index,"Explain provider match",[
        { id: "explanation", label: "Which clues does this match?", required: true, style: TextInputStyle.Paragraph, max: 500 },
      ]));
      return true;
    }
    if (interaction.customId === "identify:solved-list") {
      const caseId = interaction.values[0];
      const item = caseId ? await getIdentifyCase(interaction.guildId,caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction)) : null;
      if (!item || item.case.status !== "solved") {
        await interaction.reply({ content: "That solved case is no longer available in this channel.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(identifyCasePayload(item));
      return true;
    }
    if (interaction.customId === "identify:case-list") {
      const caseId = interaction.values[0];
      const item = caseId ? await getIdentifyCase(interaction.guildId,caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction)) : null;
      if (!item) {
        await interaction.reply({ content: "That case is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(identifyCasePayload(item));
      return true;
    }
    if (interaction.customId.startsWith("identify:candidate-list:")) {
      const caseId = interaction.customId.slice("identify:candidate-list:".length);
      const candidateId = interaction.values[0];
      const item = await getIdentifyCase(interaction.guildId,caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction));
      const candidate = item?.candidates.find(entry => entry.id === candidateId);
      if (!item || !candidate) {
        await interaction.reply({ content: "That candidate is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(identifyCandidatePayload(item.case.id, candidate, canModerateGuild(interaction)));
      return true;
    }
    return false;
  }

  async handleModal(interaction: ModalSubmitInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("identify:")) return false;
    if (!interaction.guildId) {
      await interaction.reply({ content: "Identification cases are available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    try {
      if (interaction.customId === "identify:external-search-submit") {
        await interaction.deferReply({flags:MessageFlags.Ephemeral});
        const records=await searchExternalIdentifyCases(interaction.guildId,interaction.fields.getTextInputValue("query"));
        await interaction.editReply(identifyExternalSearchPayload(records));
        return true;
      }
      if (interaction.customId.startsWith("identify:external-report-submit:")) {
        const caseId=interaction.customId.split(":")[2];
        if(!caseId)throw new Error("The shared case ID is missing.");
        await reportExternalIdentifyCase({
          destinationGuildId:interaction.guildId,caseId,reportedBy:interaction.user.id,
          reason:interaction.fields.getTextInputValue("reason"),
        });
        await interaction.reply({content:"The shared case was reported to this server's moderators.",flags:MessageFlags.Ephemeral});
        return true;
      }
      if (interaction.customId.startsWith("identify:external-review-submit:")) {
        if(!canModerateGuild(interaction))throw new Error("Manage Messages permission is required.");
        const [, , reportId, decision]=interaction.customId.split(":");
        if(!reportId||(decision!=="hide"&&decision!=="dismiss"))throw new Error("The shared-case review action is invalid.");
        const updated=await reviewExternalIdentifyCaseReport({
          guildId:interaction.guildId,reportId,reviewerId:interaction.user.id,
          decision,reviewNote:interaction.fields.getTextInputValue("note"),canModerate:true,
        });
        await interaction.reply({
          content:updated?"The shared-case report was reviewed.":"That report is no longer pending.",
          ...(await this.externalReportQueuePayload(interaction.guildId)),
          flags:MessageFlags.Ephemeral,
        });
        return true;
      }
      if (interaction.customId.startsWith("identify:report-review-submit:")) {
        if(!canModerateGuild(interaction))throw new Error("Manage Messages permission is required to review identification reports.");
        const [, , reportId, decision]=interaction.customId.split(":");
        if(!reportId||(decision!=="reviewed"&&decision!=="dismissed"))throw new Error("The identification report review action is invalid.");
        const updated=await reviewIdentifyCaseReport({
          guildId:interaction.guildId,reportId,reviewerId:interaction.user.id,decision,
          reviewNote:interaction.fields.getTextInputValue("note"),canModerate:true,
        });
        await interaction.reply({
          content:updated?"The identification report was reviewed and the moderator note was retained.":"That report is no longer pending.",
          ...(await this.reportQueuePayload(interaction.guildId)),
          flags:MessageFlags.Ephemeral,
        });
        return true;
      }
      if (interaction.customId.startsWith("identify:report-hide-submit:")) {
        if(!canModerateGuild(interaction))throw new Error("Manage Messages permission is required.");
        const reportId=interaction.customId.split(":")[2];
        if(!reportId)throw new Error("The report ID is missing.");
        const updated=await reviewIdentifyCaseReport({
          guildId:interaction.guildId,reportId,reviewerId:interaction.user.id,decision:"hidden",
          reviewNote:interaction.fields.getTextInputValue("note"),canModerate:true,
        });
        await interaction.reply({
          content:updated?"The reported case is hidden from members.":"That report is no longer pending.",
          ...(await this.reportQueuePayload(interaction.guildId)),
          flags:MessageFlags.Ephemeral,
        });
        return true;
      }
      if (interaction.customId.startsWith("identify:remove-attachment-submit:")) {
        const [, , caseId, attachmentId]=interaction.customId.split(":");
        if(!caseId||!attachmentId)throw new Error("The attachment reference is invalid.");
        if(interaction.fields.getTextInputValue("confirmation").trim()!=="REMOVE") {
          throw new Error("Type REMOVE exactly to confirm attachment removal.");
        }
        const removed=await removeIdentifyAttachment({
          guildId:interaction.guildId,caseId,attachmentId,actorId:interaction.user.id,
          canModerate:canModerateGuild(interaction),
        });
        if(!removed)throw new Error("That attachment is already unavailable.");
        await interaction.reply({content:"The private attachment was removed and its storage cleanup was queued.",flags:MessageFlags.Ephemeral});
        return true;
      }
      if (interaction.customId.startsWith("identify:attachment-submit:")) {
        const caseId=interaction.customId.split(":")[2];
        if(!caseId)throw new Error("The case ID is missing.");
        const access=await getIdentifyCase(interaction.guildId,caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction));
        if(!access||access.case.status!=="open")throw new Error("Only an accessible open case can accept attachments.");
        const upload=interaction.fields.getUploadedFiles("attachment")?.first();
        if(!upload)throw new Error("Choose one file to attach.");
        if(upload.size>IDENTIFY_ATTACHMENT_MAX_BYTES)throw new Error("Identification attachments are limited to 8 MB.");
        await interaction.deferReply({flags:MessageFlags.Ephemeral});
        const bytes=await downloadIdentifyAttachment(upload.url);
        const stored=await storeIdentifyAttachment(interaction.guildId,interaction.user.id,{
          name:upload.name??"attachment",contentType:upload.contentType??"application/octet-stream",bytes,
        });
        const id=await addIdentifyAttachment({
          guildId:interaction.guildId,caseId,uploadedBy:interaction.user.id,channelId:interaction.channelId,
          canModerate:canModerateGuild(interaction),assetId:stored.assetId,
          name:stored.name,contentType:stored.contentType,sizeBytes:stored.sizeBytes,
        });
        await interaction.editReply({content:"Private attachment #"+id+" was added to the case."});
        return true;
      }
      if (interaction.customId.startsWith("identify:channels-submit:")) {
        const caseId=interaction.customId.split(":")[2];
        if(!caseId||!interaction.guild)throw new Error("Open this case in its original server.");
        const access=await getIdentifyCase(interaction.guildId,caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction));
        if(!access)throw new Error("That case is not available in this channel.");
        const ids=interaction.fields.getTextInputValue("channels").split(/[\s,]+/).map(value=>value.trim()).filter(Boolean);
        if(ids.length>10)throw new Error("A restricted case can allow up to ten additional channels or threads.");
        for(const id of ids) {
          if(!/^\d{17,20}$/.test(id))throw new Error("Every entry must be a valid channel or thread ID.");
          const channel=await interaction.guild.channels.fetch(id).catch(()=>null);
          if(!channel||channel.guildId!==interaction.guildId
            ||![ChannelType.GuildText,ChannelType.GuildAnnouncement,ChannelType.PublicThread,ChannelType.PrivateThread,ChannelType.AnnouncementThread].includes(channel.type)) {
            throw new Error("Every approved ID must be a text, announcement or thread channel from this server.");
          }
        }
        await setIdentifyCaseChannels({
          guildId:interaction.guildId,caseId,actorId:interaction.user.id,channelIds:ids,
          canModerate:canModerateGuild(interaction),
        });
        await interaction.reply({content:"Restricted case channel and thread access was updated.",flags:MessageFlags.Ephemeral});
        return true;
      }
      if (interaction.customId.startsWith("identify:metadata-submit:")) {
        const caseId=interaction.customId.split(":")[2];
        if(!caseId)throw new Error("The case ID is missing.");
        await updateIdentifyCaseMetadata({
          guildId:interaction.guildId,caseId,actorId:interaction.user.id,canModerate:canModerateGuild(interaction),
          mediaCategory:interaction.fields.getTextInputValue("category"),
          yearHint:interaction.fields.getTextInputValue("year"),
          language:interaction.fields.getTextInputValue("language"),
          region:interaction.fields.getTextInputValue("region"),
          platform:interaction.fields.getTextInputValue("platform"),
        });
        await interaction.reply({content:"The case media metadata was updated.",flags:MessageFlags.Ephemeral});
        return true;
      }
      if (interaction.customId.startsWith("identify:merge-submit:")) {
        if(!canModerateGuild(interaction))throw new Error("Manage Messages permission is required to merge duplicate cases.");
        const caseId=interaction.customId.split(":")[2];
        if(!caseId)throw new Error("The destination case ID is missing.");
        const duplicateId=interaction.fields.getTextInputValue("duplicate").trim();
        await mergeIdentifyCases({
          guildId:interaction.guildId,sourceCaseId:duplicateId,targetCaseId:caseId,
          actorId:interaction.user.id,reason:interaction.fields.getTextInputValue("reason"),canModerate:true,
        });
        await interaction.reply({content:"Duplicate case #"+duplicateId+" was merged into case #"+caseId+". Its candidates, votes, evidence and attachments were retained.",flags:MessageFlags.Ephemeral});
        return true;
      }
      if (interaction.customId.startsWith("identify:delete-submit:")) {
        const caseId=interaction.customId.split(":")[2];
        if(!caseId)throw new Error("The case ID is missing.");
        if(interaction.fields.getTextInputValue("confirmation").trim()!=="REMOVE CASE") {
          throw new Error("Type REMOVE CASE exactly to confirm content removal.");
        }
        await removeIdentifyCase({
          guildId:interaction.guildId,caseId,actorId:interaction.user.id,
          reason:interaction.fields.getTextInputValue("reason"),canModerate:canModerateGuild(interaction),
        });
        await interaction.reply({content:"The case content was removed, private attachments were queued for secure cleanup, and a content-free audit record was retained.",flags:MessageFlags.Ephemeral});
        return true;
      }
      if (interaction.customId.startsWith("identify:hide-candidate-submit:") || interaction.customId.startsWith("identify:hide-evidence-submit:")) {
        if(!canModerateGuild(interaction))throw new Error("Manage Messages permission is required to remove case content.");
        const [, , caseId, contentId]=interaction.customId.split(":");
        if(!caseId||!contentId)throw new Error("The content reference is invalid.");
        const kind=interaction.customId.includes("hide-candidate-submit")?"candidate":"evidence";
        await hideIdentifyContent({
          guildId:interaction.guildId,caseId,contentId,actorId:interaction.user.id,kind,
          reason:interaction.fields.getTextInputValue("reason"),canModerate:true,
        });
        await interaction.reply({content:"The "+kind+" content was hidden from members and recorded in the moderator audit trail.",flags:MessageFlags.Ephemeral});
        return true;
      }
      if (interaction.customId === "identify:create-submit") {
        const visibilityValue = interaction.fields.getTextInputValue("visibility").trim().toLowerCase();
        const visibility = ["channel","restricted"].includes(visibilityValue) ? "restricted" : "guild";
        const id = await createIdentifyCase({
          guildId: interaction.guildId,
          ownerId: interaction.user.id,
          channelId: interaction.channelId,
          visibility,
          title: interaction.fields.getTextInputValue("title"),
          description: interaction.fields.getTextInputValue("description"),
          mediaCategory: interaction.fields.getTextInputValue("category"),
          yearHint: interaction.fields.getTextInputValue("era"),
        });
        const similar = await findSimilarIdentifyCases({
          guildId: interaction.guildId,
          title: interaction.fields.getTextInputValue("title"),
          viewerId: interaction.user.id,
          channelId: interaction.channelId,
          excludeCaseId: id,
        });
        await interaction.reply({
          content: "Identification case **#" + id + "** was created. Visibility: "
            + (visibility === "restricted" ? "this channel only" : "this server")
            + (similar.length ? "\n\n**Potentially similar cases:** " + similar.map(item => "#" + item.id + " · " + item.title).join(" | ") : ""),
          components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("identify:view:" + id).setLabel("Open case").setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId("identify:browse").setLabel("Browse cases").setStyle(ButtonStyle.Secondary),
          )],
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (interaction.customId === "identify:solved-search") {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const solved = await searchSolvedIdentifyCases({
          guildId: interaction.guildId,
          queryText: interaction.fields.getTextInputValue("query"),
          viewerId: interaction.user.id,
          channelId: interaction.channelId,
          canModerate: canModerateGuild(interaction),
        });
        await interaction.editReply(identifySolvedSearchPayload(solved));
        return true;
      }
      if (interaction.customId.startsWith("identify:provider-explain:")) {
        const [, , token, indexText] = interaction.customId.split(":");
        const session = token ? getUserGuildSession(this.searchSessions, token, interaction.user.id, interaction.guildId) : null;
        const index = Number(indexText);
        const record = session && Number.isInteger(index) ? session.records[index] : null;
        const access = session ? await getIdentifyCase(interaction.guildId,session.caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction)) : null;
        if (!session || !record || !access) {
          await interaction.reply({ content: "This provider search expired or the case is no longer available.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const id = await addIdentifyCandidate({
          guildId: interaction.guildId,
          caseId: session.caseId,
          submittedBy: interaction.user.id,
          channelId: interaction.channelId,
          canModerate: canModerateGuild(interaction),
          title: record.title,
          sourceUrl: record.url,
          provider: record.sourceId,
          providerId: record.providerId,
          explanation: interaction.fields.getTextInputValue("explanation"),
        });
        this.searchSessions.delete(token!);
        await interaction.reply({
          content: "Provider-backed candidate **#" + id + "** was added from " + record.sourceName + ". It remains a suggestion.",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (interaction.customId.startsWith("identify:provider-search:")) {
        const caseId = interaction.customId.slice("identify:provider-search:".length);
        const access = await getIdentifyCase(interaction.guildId,caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction));
        if (!access) {
          await interaction.reply({ content: "That case is not available in this channel or server.", flags: MessageFlags.Ephemeral });
          return true;
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const query = interaction.fields.getTextInputValue("query").trim();
        const categoryText = (interaction.fields.getTextInputValue("category").trim() || access.case.media_category || "").toLowerCase();
        const category: MediaSourceSearchCategory | null = categoryText.includes("anime") ? "anime"
          : categoryText.includes("manga") || categoryText.includes("light novel") ? "manga"
            : categoryText.includes("book") || categoryText.includes("novel") ? "book"
              : categoryText.includes("music") ? "music"
                : null;
        if (!category) {
          await interaction.editReply("Choose anime, manga, book or music in the category field.");
          return true;
        }
        const records = await this.mediaSources.search(query,category);
        if (!records.length) {
          await interaction.editReply("No provider-backed records were returned. Try a different title or add a manual HTTPS source.");
          return true;
        }
        pruneUserGuildSessions(this.searchSessions, 100);
        const token = randomUUID().replaceAll("-","").slice(0,12);
        this.searchSessions.set(token,{
          ownerId:interaction.user.id,guildId:interaction.guildId,caseId,
          records:records.slice(0,25),createdAt:Date.now(),
        });
        await interaction.editReply(identifyProviderSearchPayload(token,records));
        return true;
      }
      const [, action, caseId] = interaction.customId.split(":");
      if (!caseId) return false;
      const accessible = await getIdentifyCase(interaction.guildId,caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction));
      if (!accessible) {
        await interaction.reply({ content: "That case is not available in this channel or server.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (action === "candidate-submit") {
        const provider = interaction.fields.getTextInputValue("provider").trim();
        const providerId = interaction.fields.getTextInputValue("provider_id").trim();
        const source = interaction.fields.getTextInputValue("source").trim();
        if (!source && (!provider || !providerId)) {
          await interaction.reply({ content: "Add an HTTPS source link, or provide both a provider name and provider ID.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const id = await addIdentifyCandidate({
          guildId: interaction.guildId, caseId, submittedBy: interaction.user.id,
          channelId: interaction.channelId, canModerate: canModerateGuild(interaction),
          title: interaction.fields.getTextInputValue("title"),
          sourceUrl: source || undefined, provider: provider || undefined, providerId: providerId || undefined,
          explanation: interaction.fields.getTextInputValue("explanation"),
        });
        const item = await getIdentifyCase(interaction.guildId,caseId,interaction.user.id,interaction.channelId,canModerateGuild(interaction));
        await interaction.reply({
          content: "Candidate **#" + id + "** was added. It remains a suggestion until the case owner confirms it.",
          components: item ? identifyCasePayload(item).components : [],
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (action === "evidence-submit") {
        const id = await addIdentifyEvidence({
          guildId: interaction.guildId, caseId, submittedBy: interaction.user.id,
          channelId: interaction.channelId, canModerate: canModerateGuild(interaction),
          description: interaction.fields.getTextInputValue("description"),
          sourceUrl: interaction.fields.getTextInputValue("source").trim() || undefined,
        });
        await interaction.reply({ content: "Evidence #" + id + " was attached to the case.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (action === "report-submit") {
        await reportIdentifyCase({
          guildId: interaction.guildId, caseId, reportedBy: interaction.user.id,
          channelId: interaction.channelId, canModerate: canModerateGuild(interaction),
          reason: interaction.fields.getTextInputValue("reason"),
        });
        await interaction.reply({ content: "The case was reported to this server's moderators.", flags: MessageFlags.Ephemeral });
        return true;
      }
    } catch (error) {
      const content = error instanceof Error ? error.message : "The identification action could not be completed.";
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({ content, embeds: [], components: [] });
      } else {
        await interaction.reply({ content, flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    return false;
  }

  private async browsePayload(
    guildId: string,
    viewerId: string,
    channelId: string | null,
    canModerate: boolean,
  ) {
    const cases = await listIdentifyCases(guildId, 15, viewerId, channelId, canModerate);
    return identifyBrowsePayload(cases);
  }

  private async reportQueuePayload(guildId: string, notice?: string) {
    const reports = await listIdentifyCaseReports(guildId);
    return identifyReportQueuePayload(reports, notice);
  }

  private async externalReportQueuePayload(guildId: string) {
    const reports = await listExternalIdentifyCaseReports(guildId);
    return identifyExternalReportsPayload(reports);
  }
}
