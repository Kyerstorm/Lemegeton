import { COMMAND_METADATA } from "../../helpers/commands/metadata.js";
import { randomUUID } from "node:crypto";
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  MessageFlags, SlashCommandBuilder, TextInputStyle,
  type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction,
  type StringSelectMenuInteraction
} from "discord.js";
import type { FeatureCommand } from "../../helpers/commands/command.js";
import { canModerateGuild } from "../../helpers/commands/permissions.js";
import { buildTextInputModal } from "../../helpers/commands/modal.js";
import type { BotConfig } from "../../helpers/runtime/config.js";
import { getUserGuildSession, pruneUserGuildSessions } from "../../helpers/commands/interaction-sessions.js";
import { MediaSourceClients, type MediaSourceSearchCategory, type MediaSourceSearchRecord } from "../../helpers/integration/metadata/media-source-clients.js";
import {
  addIdentifyCandidate, addIdentifyEvidence, closeIdentifyCase, createIdentifyCase,
  findSimilarIdentifyCases, getIdentifyCase, getIdentifyCaseReport, listIdentifyCaseReports,
  listIdentifyCases, reportIdentifyCase, reopenIdentifyCase, reviewIdentifyCaseReport,
  searchSolvedIdentifyCases, solveIdentifyCase, voteIdentifyCandidate,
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
} from "../../helpers/embeds/identify-presenters.js";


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
    await interaction.reply({
      ...identifyHomePayload(canModerateGuild(interaction)),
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
      await interaction.update(identifyHomePayload(canModerateGuild(interaction)));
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
      try {
        const updated = await reviewIdentifyCaseReport({
          guildId: interaction.guildId,
          reportId: caseId,
          reviewerId: interaction.user.id,
          decision: action === "report-reviewed" ? "reviewed" : "dismissed",
        });
        await interaction.update(await this.reportQueuePayload(
          interaction.guildId,
          updated ? "Report #" + caseId + " was updated." : "That report is no longer pending.",
        ));
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "The report could not be updated.", flags: MessageFlags.Ephemeral });
      }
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
        await voteIdentifyCandidate({ guildId: interaction.guildId, caseId, candidateId, userId: interaction.user.id, stance });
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
      await interaction.update(identifyCandidatePayload(item.case.id, candidate));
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
          description: interaction.fields.getTextInputValue("description"),
          sourceUrl: interaction.fields.getTextInputValue("source").trim() || undefined,
        });
        await interaction.reply({ content: "Evidence #" + id + " was attached to the case.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (action === "report-submit") {
        await reportIdentifyCase({
          guildId: interaction.guildId, caseId, reportedBy: interaction.user.id,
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
  }  private async reportQueuePayload(guildId: string, notice?: string) {
    const reports = await listIdentifyCaseReports(guildId);
    return identifyReportQueuePayload(reports, notice);
  }
}
