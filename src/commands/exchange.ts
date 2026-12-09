import { randomUUID } from "node:crypto";
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, ModalBuilder,
  SlashCommandBuilder, StringSelectMenuBuilder, RoleSelectMenuBuilder, TextInputBuilder, TextInputStyle,
  PermissionFlagsBits,
  type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction,
  type StringSelectMenuInteraction, type RoleSelectMenuInteraction, type ChannelSelectMenuInteraction,
} from "discord.js";
import type { FeatureCommand } from "../../helpers/commands/command.js";
import { EMBED_COLOURS } from "../../helpers/embeds/core.js";
import type { BotConfig } from "../../helpers/runtime/config.js";
import { MediaSourceClients, type MediaSourceSearchCategory, type MediaSourceSearchRecord } from "../../helpers/integration/media-source-clients.js";
import {
  addExchangeCandidate, addExchangeClarification, closeExchangeRequest, createExchangeRequest,
  deleteExchangeRequest, EXCHANGE_MEDIA_CATEGORIES, findSimilarExchangeRequests,
  reopenExchangeRequest, setExchangeRequestAudienceRoles,
  getExchangeCandidateReport, getExchangeRequest, listExchangeCandidateReports,
  listExchangeRequests, rateExchangeCandidate, reportExchangeCandidate,
  reviewExchangeCandidateReport, setExchangeCandidateShortlist, setExchangeRequestClosingDate,
  setExchangeRequestVisibility, getExternalExchangeRequest, getExternalExchangeRequestReport,
  isExchangeExternalDiscoveryEnabled, listExternalExchangeRequests, listExternalExchangeRequestReports,
  reportExternalExchangeRequest, reviewExternalExchangeRequestReport, setExchangeGuildExternalDiscovery,
  setExchangeRequestExternalSharing,
} from "../../helpers/community/exchange.js";

function exchangeModal(customId: string, title: string, fields: Array<{
  id: string; label: string; paragraph?: boolean; required?: boolean; max?: number; placeholder?: string;
}>): ModalBuilder {
  const builder = new ModalBuilder().setCustomId(customId).setTitle(title.slice(0, 45));
  for (const field of fields.slice(0,5)) {
    builder.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId(field.id).setLabel(field.label.slice(0,45))
        .setStyle(field.paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short)
        .setMaxLength(field.max ?? 200)
        .setRequired(field.required ?? false)
        .setPlaceholder(field.placeholder ?? "Optional"),
    ));
  }
  return builder;
}

function isManager(interaction: ButtonInteraction | StringSelectMenuInteraction | ModalSubmitInteraction | ChatInputCommandInteraction): boolean {
  return Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
    || interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)
    || interaction.memberPermissions?.has(PermissionFlagsBits.Administrator));
}

function canManageGuild(interaction: ButtonInteraction | StringSelectMenuInteraction | ModalSubmitInteraction | ChatInputCommandInteraction): boolean {
  return Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
    || interaction.memberPermissions?.has(PermissionFlagsBits.Administrator));
}

interface ExchangeSearchSession {
  ownerId: string;
  guildId: string;
  requestId: string;
  records: MediaSourceSearchRecord[];
  createdAt: number;
}

const EXCHANGE_SESSION_TTL_MS = 15 * 60_000;

function exchangeRoleIds(interaction: { member: unknown }): string[] {
  const member = interaction.member as { roles?: string[] | { cache?: { keys(): IterableIterator<string> } } } | null;
  const roles = member?.roles;
  if (Array.isArray(roles)) return roles;
  if (roles && typeof roles === "object" && "cache" in roles && roles.cache) return [...roles.cache.keys()];
  return [];
}

function parseExchangeRequestDetails(value: string): {
  lengthConstraints?: string; complexityConstraints?: string; examplesLiked?: string; examplesAvoided?: string;
} {
  const parsed: { lengthConstraints?: string; complexityConstraints?: string; examplesLiked?: string; examplesAvoided?: string } = {};
  const labels: Record<string, keyof typeof parsed> = {
    length: "lengthConstraints", complexity: "complexityConstraints",
    liked: "examplesLiked", "avoid examples": "examplesAvoided",
  };
  for (const line of value.split(/\r?\n/).map(item => item.trim()).filter(Boolean)) {
    const match = /^(length|complexity|liked|avoid examples)\s*:\s*(.+)$/i.exec(line);
    if (!match) throw new Error("Use one optional detail per line: Length:, Complexity:, Liked: or Avoid examples:.");
    const key = labels[match[1]!.toLowerCase()]!;
    parsed[key] = (parsed[key] ? parsed[key] + "\n" : "") + match[2]!.slice(0,250);
  }
  return parsed;
}

function parseExchangeCandidateNotes(value: string): { matchedPreferences?: string; caveat?: string } {
  const parsed: { matchedPreferences?: string; caveat?: string } = {};
  for (const line of value.split(/\r?\n/).map(item => item.trim()).filter(Boolean)) {
    const match = /^(matches|caveat)\s*:\s*(.+)$/i.exec(line);
    if (!match) throw new Error("Use Matches: and/or Caveat: on separate lines.");
    const key = match[1]!.toLowerCase() === "matches" ? "matchedPreferences" : "caveat";
    parsed[key] = (parsed[key] ? parsed[key] + "\n" : "") + match[2]!.slice(0,300);
  }
  return parsed;
}


export class ExchangeCommand implements FeatureCommand {
  readonly data = new SlashCommandBuilder()
    .setName("exchange")
    .setDescription("Request and share human-powered media recommendations in this server.");

  private readonly mediaSources: MediaSourceClients;
  private readonly searchSessions = new Map<string, ExchangeSearchSession>();

  constructor(config: BotConfig) {
    this.mediaSources = new MediaSourceClients(config);
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guildId) {
      await interaction.reply({ content: "Exchange is available inside a server.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.reply({ ...this.homePayload(canManageGuild(interaction), isManager(interaction)), flags: MessageFlags.Ephemeral });
  }

  async handleButton(interaction: ButtonInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("exchange:")) return false;
    const [, action, requestId] = interaction.customId.split(":");
    if (!interaction.guildId) {
      await interaction.reply({ content: "Exchange is available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }

    if (action === "page") {
      const [, , mode, encodedCategory, pageText] = interaction.customId.split(":");
      const page = Number(pageText);
      let category: string;
      try {
        category = decodeURIComponent(encodedCategory ?? "");
      } catch {
        await interaction.reply({ content: "That request page is invalid.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if ((mode !== "all" && mode !== "needs-help") || !Number.isSafeInteger(page) || page < 0 || page > 1_000
        || (category !== "all" && !(EXCHANGE_MEDIA_CATEGORIES as readonly string[]).includes(category))) {
        await interaction.reply({ content: "That request page is invalid.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(await this.browsePayload(
        interaction.guildId, interaction.user.id, category, exchangeRoleIds(interaction), mode === "needs-help", page,
      ));
      return true;
    }
    if (action === "home") {
      await interaction.update(this.homePayload(canManageGuild(interaction), isManager(interaction)));
      return true;
    }
    if (action === "external-toggle") {
      if (!canManageGuild(interaction)) {
        await interaction.reply({ content: "Manage Server permission is required to configure cross-server Exchange discovery.", flags: MessageFlags.Ephemeral });
        return true;
      }
      try {
        const enabled = await isExchangeExternalDiscoveryEnabled(interaction.guildId);
        await setExchangeGuildExternalDiscovery({
          guildId: interaction.guildId, actorId: interaction.user.id, enabled: !enabled, canManageGuild: true,
        });
        await interaction.update(this.homePayload(true, isManager(interaction)));
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "Cross-server discovery could not be updated.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    if (action === "external-browse") {
      await interaction.deferUpdate();
      try {
        await interaction.editReply(await this.externalBrowsePayload(interaction.guildId));
      } catch (error) {
        await interaction.editReply({ content: error instanceof Error ? error.message : "Shared requests could not be loaded.", embeds: [], components: [] });
      }
      return true;
    }
    if (action === "external-reports") {
      if (!isManager(interaction)) {
        await interaction.reply({ content: "Manage Messages permission is required to review external Exchange reports.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(await this.externalReportQueuePayload(interaction.guildId));
      return true;
    }
    if (action === "external-report-hide" || action === "external-report-dismissed") {
      if (!requestId || !isManager(interaction)) {
        await interaction.reply({ content: "Manage Messages permission is required to review external Exchange reports.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const report = await getExternalExchangeRequestReport(interaction.guildId, requestId);
      if (!report || report.status !== "pending") {
        await interaction.reply({ content: "That external request report is no longer pending.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(exchangeModal(
        "exchange:external-report-review-submit:" + (action === "external-report-hide" ? "hide" : "dismiss") + ":" + report.id,
        "Review shared request report",
        [{ id: "review_note", label: "Moderator note (optional)", paragraph: true, max: 500 }],
      ));
      return true;
    }
    if (action === "reports") {
      if (!isManager(interaction)) {
        await interaction.reply({ content: "Manage Messages permission is required to review Exchange reports.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(await this.reportQueuePayload(interaction.guildId));
      return true;
    }
    if (action === "report-dismissed" || action === "report-remove") {
      if (!requestId || !isManager(interaction)) {
        await interaction.reply({ content: "Manage Messages permission is required to review Exchange reports.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const report = await getExchangeCandidateReport(interaction.guildId, requestId);
      if (!report || report.status !== "pending") {
        await interaction.reply({ content: "That recommendation report is no longer pending.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(exchangeModal(
        "exchange:report-review-submit:" + (action === "report-remove" ? "remove" : "dismiss") + ":" + report.id,
        "Review recommendation report",
        [{ id: "review_note", label: "Moderator review note (optional)", paragraph: true, max: 500 }],
      ));
      return true;
    }
    if (action === "create") {
      await interaction.showModal(exchangeModal("exchange:create-submit", "Create recommendation request", [
        { id: "title", label: "Short request title", required: true, max: 180 },
        { id: "description", label: "What are you looking for?", required: true, paragraph: true, max: 1_000 },
        { id: "category", label: "Categories (comma-separated, max five)", max: 300 },
        { id: "preferences", label: "Preferences (use Avoid: for exclusions)", max: 500 },
        { id: "details", label: "Optional: length, complexity, examples", paragraph: true, max: 500,
          placeholder: "Length: under 300 pages\nComplexity: light\nLiked: example A\nAvoid examples: example B" },
      ]));
      return true;
    }
    if (action === "browse" || action === "needs-help") {
      await interaction.deferUpdate();
      await interaction.editReply(await this.browsePayload(
        interaction.guildId, interaction.user.id, "all", exchangeRoleIds(interaction), action === "needs-help",
      ));
      return true;
    }
    if (action === "external-report" && requestId) {
      const external = await getExternalExchangeRequest(interaction.guildId, requestId);
      if (!external) {
        await interaction.reply({ content: "That shared request is no longer available in this server.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(exchangeModal(
        "exchange:external-report-submit:" + requestId,
        "Report shared request",
        [{ id: "reason", label: "Why should this request be reviewed?", required: true, paragraph: true, max: 500 }],
      ));
      return true;
    }
    if (!requestId) return false;
    const item = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction));
    if (!item) {
      await interaction.reply({ content: "That request is not available in this server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    const isOwner = item.request.owner_id === interaction.user.id;
    if (action === "audience") {
      if (!isOwner || item.request.visibility !== "restricted") {
        await interaction.reply({ content: "Only the owner can configure roles on a restricted request.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.reply({
        content: "Select up to 20 roles whose members may view, clarify and recommend on this request. Selecting no roles keeps it owner-only. Current audience: "
          + (item.audienceRoleIds.length ? item.audienceRoleIds.map(roleId => "<@&" + roleId + ">").join(", ") : "owner only")
          + "\nThis replaces the current role audience.",
        components: [
          new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(
            new RoleSelectMenuBuilder().setCustomId("exchange:audience-roles:" + requestId)
              .setMinValues(0).setMaxValues(20).setPlaceholder("Choose allowed server roles"),
          ),
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("exchange:view:" + requestId).setLabel("Back to request").setStyle(ButtonStyle.Secondary),
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    if (action === "external-share") {
      if (!isOwner) {
        await interaction.reply({ content: "Only the request owner can share or withdraw this request.", flags: MessageFlags.Ephemeral });
        return true;
      }
      try {
        await setExchangeRequestExternalSharing({
          guildId: interaction.guildId, requestId, ownerId: interaction.user.id,
          enabled: !Boolean(item.request.share_externally),
        });
        const updated = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction));
        if (!updated) throw new Error("That request is no longer available.");
        await interaction.update(this.requestPayload(updated, interaction.user.id));
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "External sharing could not be changed.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    if (action === "reopen") {
      if (!isOwner) {
        await interaction.reply({ content: "Only the request owner can reopen it.", flags: MessageFlags.Ephemeral });
        return true;
      }
      try {
        await reopenExchangeRequest({ guildId: interaction.guildId, requestId, ownerId: interaction.user.id });
        const updated = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction));
        if (!updated) throw new Error("That request is no longer available.");
        await interaction.update(this.requestPayload(updated, interaction.user.id));
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "The request could not be reopened.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    if (action === "delete") {
      if (!isOwner) {
        await interaction.reply({ content: "Only the request owner can delete this request.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.reply({
        content: "Delete this request and all of its recommendations, clarifications and feedback? This cannot be undone.",
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId("exchange:delete-confirm:" + requestId).setLabel("Delete request").setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId("exchange:delete-cancel:" + requestId).setLabel("Cancel").setStyle(ButtonStyle.Secondary),
        )],
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    if (action === "delete-confirm") {
      if (!isOwner) {
        await interaction.reply({ content: "Only the request owner can delete this request.", flags: MessageFlags.Ephemeral });
        return true;
      }
      try {
        await deleteExchangeRequest({ guildId: interaction.guildId, requestId, ownerId: interaction.user.id });
      } catch (error) {
        await interaction.reply({
          content: error instanceof Error ? error.message : "The request could not be deleted.",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      await interaction.update({
        content: "The recommendation request and its associated records were deleted.",
        embeds: [],
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId("exchange:home").setLabel("Exchange home").setStyle(ButtonStyle.Secondary),
        )],
      });
      return true;
    }
    if (action === "delete-cancel") {
      if (!isOwner) {
        await interaction.reply({ content: "Only the request owner can cancel this confirmation.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(this.requestPayload(item, interaction.user.id));
      return true;
    }
    if (action === "closing") {
      if (!isOwner) {
        await interaction.reply({ content: "Only the request owner can configure its closing time.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(exchangeModal("exchange:closing-submit:" + requestId, "Set request closing time", [
        { id: "closes_at", label: "ISO 8601 with Z or offset; blank removes deadline", max: 40 },
      ]));
      return true;
    }
    if (action === "view") {
      await interaction.update(this.requestPayload(item, interaction.user.id));
      return true;
    }
    if (action === "candidate") {
      await interaction.showModal(exchangeModal("exchange:candidate-submit:" + requestId, "Recommend a work", [
        { id: "title", label: "Media title", required: true, max: 200 },
        { id: "source", label: "HTTPS source link (manual suggestions remain unverified)", required: true, max: 500 },
        { id: "explanation", label: "Why does it fit the request?", required: true, paragraph: true, max: 500 },
        { id: "notes", label: "Matches / caveat (optional)", paragraph: true, max: 500,
          placeholder: "Matches: requested themes and format\nCaveat: slower opening" },
      ]));
      return true;
    }
    if (action === "provider-search") {
      await interaction.showModal(exchangeModal("exchange:provider-search:" + requestId, "Search media providers", [
        { id: "query", label: "Title or remembered title fragment", required: true, max: 100 },
        { id: "category", label: "Category: anime, manga, light novel, book or music", max: 30 },
      ]));
      return true;
    }
    if (action === "clarify") {
      await interaction.showModal(exchangeModal("exchange:clarify-submit:" + requestId, "Ask or provide clarification", [
        { id: "message", label: "Clarification or answer", required: true, paragraph: true, max: 800 },
        { id: "candidate_id", label: "Recommendation ID (optional)", max: 20 },
      ]));
      return true;
    }
    if (action === "visibility") {
      if (!isOwner) {
        await interaction.reply({ content: "Only the request owner can change request visibility.", flags: MessageFlags.Ephemeral });
        return true;
      }
      try {
        const visibility = item.request.visibility === "guild" ? "restricted" : "guild";
        await setExchangeRequestVisibility({
          guildId: interaction.guildId,
          requestId,
          ownerId: interaction.user.id,
          visibility,
        });
        const updated = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction));
        await interaction.update(this.requestPayload(updated!, interaction.user.id));
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "Request visibility could not be changed.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    if (action === "shortlist" && item.candidates.length) {
      await interaction.reply({
        content: "Use the shortlist selector on the request panel to change saved recommendations.",
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    if (action === "solve" || action === "close") {
      try {
        await closeExchangeRequest({
          guildId: interaction.guildId,
          requestId,
          actorId: interaction.user.id,
          canModerate: isManager(interaction),
          solved: action === "solve",
        });
        const updated = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction));
        await interaction.update(this.requestPayload(updated!, interaction.user.id));
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "The request could not be closed.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    return false;
  }

  async handleSelect(interaction: StringSelectMenuInteraction | RoleSelectMenuInteraction | ChannelSelectMenuInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("exchange:")) return false;
    if (!interaction.guildId) {
      await interaction.reply({ content: "Exchange is available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }

    const audienceMatch = /^exchange:audience-roles:(\d+)$/.exec(interaction.customId);
    if (audienceMatch) {
      if (!interaction.isRoleSelectMenu()) return false;
      const requestId = audienceMatch[1]!;
      const memberRoles = exchangeRoleIds(interaction);
      const item = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, memberRoles);
      if (!item || item.request.owner_id !== interaction.user.id || item.request.visibility !== "restricted") {
        await interaction.reply({ content: "Only the owner can update the audience of a restricted request.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const guild = interaction.guild;
      if (!guild) {
        await interaction.reply({ content: "The server role list is unavailable.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const availableRoles = await guild.roles.fetch();
      const selectedRoles = interaction.values.map(roleId => availableRoles.get(roleId) ?? null);
      if (selectedRoles.some(role => !role || role.id === guild.id || role.managed)) {
        await interaction.reply({ content: "Choose roles that belong to this server and are not managed by an integration.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await setExchangeRequestAudienceRoles({
        guildId: interaction.guildId, requestId, ownerId: interaction.user.id,
        roleIds: selectedRoles.flatMap(role => role ? [role.id] : []),
      });
      const updated = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, memberRoles);
      if (!updated) throw new Error("That request is no longer available.");
      await interaction.update(this.requestPayload(updated, interaction.user.id));
      return true;
    }
    if (!interaction.isStringSelectMenu()) return false;

    if (interaction.customId === "exchange:category-filter"
      || interaction.customId.startsWith("exchange:category-filter:")) {
      const needsHelp = interaction.customId.split(":")[2] === "needs-help";
      const category = interaction.values[0] ?? "all";
      if (category !== "all" && !(EXCHANGE_MEDIA_CATEGORIES as readonly string[]).includes(category)) {
        await interaction.reply({ content: "Choose a supported Exchange category.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(await this.browsePayload(
        interaction.guildId, interaction.user.id, category, exchangeRoleIds(interaction), needsHelp, 0,
      ));
      return true;
    }

    if (interaction.customId === "exchange:external-request-list") {
      const requestId = interaction.values[0];
      const request = requestId ? await getExternalExchangeRequest(interaction.guildId, requestId) : null;
      if (!request) {
        await interaction.reply({ content: "That shared request is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(this.externalRequestPayload(request));
      return true;
    }

    if (interaction.customId === "exchange:external-report-list") {
      if (!isManager(interaction)) {
        await interaction.reply({ content: "Manage Messages permission is required to inspect external Exchange reports.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const reportId = interaction.values[0];
      const report = reportId ? await getExternalExchangeRequestReport(interaction.guildId, reportId) : null;
      if (!report || report.status !== "pending") {
        await interaction.reply({ content: "That external request report is no longer pending.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(this.externalReportDetailPayload(report));
      return true;
    }

    if (interaction.customId === "exchange:report-list") {
      if (!isManager(interaction)) {
        await interaction.reply({ content: "Manage Messages permission is required to inspect Exchange reports.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const reportId = interaction.values[0];
      const report = reportId ? await getExchangeCandidateReport(interaction.guildId, reportId) : null;
      if (!report || report.status !== "pending") {
        await interaction.reply({ content: "That recommendation report is no longer pending.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(this.reportDetailPayload(report));
      return true;
    }

    if (interaction.customId === "exchange:request-list") {
      const requestId = interaction.values[0];
      const item = requestId ? await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction)) : null;
      if (!item) {
        await interaction.reply({ content: "That request is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(this.requestPayload(item, interaction.user.id));
      return true;
    }

    if (interaction.customId.startsWith("exchange:provider-list:")) {
      const token = interaction.customId.slice("exchange:provider-list:".length);
      const session = this.getSearchSession(token, interaction.user.id, interaction.guildId);
      const index = Number(interaction.values[0]);
      const record = session && Number.isInteger(index) ? session.records[index] : null;
      const item = session ? await getExchangeRequest(interaction.guildId, session.requestId, interaction.user.id, exchangeRoleIds(interaction)) : null;
      if (!session || !record || !item) {
        await interaction.reply({ content: "This provider search expired or the request is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(exchangeModal(
        "exchange:provider-explain:" + token + ":" + index,
        "Explain provider recommendation",
        [
          { id: "explanation", label: "Why does this fit the request?", required: true, paragraph: true, max: 500 },
          { id: "notes", label: "Matches / caveat (optional)", paragraph: true, max: 500,
            placeholder: "Matches: requested style\nCaveat: different pacing" },
        ],
      ));
      return true;
    }

    if (interaction.customId.startsWith("exchange:recommendation-list:")) {
      const requestId = interaction.customId.slice("exchange:recommendation-list:".length);
      const candidateId = interaction.values[0];
      const item = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction));
      const candidate = item?.candidates.find(entry => entry.id === candidateId);
      if (!item || !candidate) {
        await interaction.reply({ content: "That recommendation is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      try {
        await setExchangeCandidateShortlist({
          guildId: interaction.guildId,
          requestId,
          candidateId,
          ownerId: interaction.user.id,
          shortlisted: !candidate.is_shortlisted,
        });
        const updated = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction));
        await interaction.update(this.requestPayload(updated!, interaction.user.id));
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "The shortlist could not be updated.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }

    if (interaction.customId.startsWith("exchange:feedback-list:")) {
      const requestId = interaction.customId.slice("exchange:feedback-list:".length);
      const [candidateId, feedback] = (interaction.values[0] ?? "").split("|");
      if (!candidateId || (feedback !== "good_match" && feedback !== "not_match")) {
        await interaction.reply({ content: "Choose a valid recommendation rating.", flags: MessageFlags.Ephemeral });
        return true;
      }
      try {
        await rateExchangeCandidate({
          guildId: interaction.guildId,
          requestId,
          candidateId,
          ownerId: interaction.user.id,
          feedback,
        });
        const updated = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction));
        if (!updated) throw new Error("That request is no longer available.");
        await interaction.update(this.requestPayload(updated, interaction.user.id));
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "The recommendation rating could not be saved.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }

    if (interaction.customId.startsWith("exchange:report-candidate:")) {
      const requestId = interaction.customId.slice("exchange:report-candidate:".length);
      const candidateId = interaction.values[0];
      const item = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction));
      if (!candidateId || !item?.candidates.some(candidate => candidate.id === candidateId)) {
        await interaction.reply({ content: "That recommendation is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(exchangeModal(
        "exchange:report-submit:" + requestId + ":" + candidateId,
        "Report recommendation",
        [{ id: "reason", label: "Why should moderators review this?", required: true, paragraph: true, max: 500 }],
      ));
      return true;
    }

    return false;
  }

  async handleModal(interaction: ModalSubmitInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("exchange:")) return false;
    if (!interaction.guildId) {
      await interaction.reply({ content: "Exchange is available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    try {
      const externalReviewMatch = /^exchange:external-report-review-submit:(hide|dismiss):([0-9]+)$/.exec(interaction.customId);
      if (externalReviewMatch) {
        if (!isManager(interaction)) {
          await interaction.reply({ content: "Manage Messages permission is required to review external Exchange reports.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const reportId = externalReviewMatch[2]!;
        const report = await getExternalExchangeRequestReport(interaction.guildId, reportId);
        if (!report || report.status !== "pending") {
          await interaction.reply({ content: "That external request report is no longer pending.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const reviewed = await reviewExternalExchangeRequestReport({
          guildId: interaction.guildId,
          reportId,
          reviewerId: interaction.user.id,
          decision: externalReviewMatch[1] === "hide" ? "hide" : "dismiss",
          reviewNote: interaction.fields.getTextInputValue("review_note"),
          canModerate: true,
        });
        if (!reviewed) {
          await interaction.reply({ content: "That external request report was already reviewed.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const updated = await getExternalExchangeRequestReport(interaction.guildId, reportId);
        await interaction.reply({
          content: externalReviewMatch[1] === "hide"
            ? "The shared request is now hidden in this server. The source owner can still withdraw it everywhere."
            : "The external request report was dismissed.",
          ...(updated ? this.externalReportDetailPayload(updated) : {}),
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }

      const externalReportMatch = /^exchange:external-report-submit:([0-9]+)$/.exec(interaction.customId);
      if (externalReportMatch) {
        const requestId = externalReportMatch[1]!;
        if (!await getExternalExchangeRequest(interaction.guildId, requestId)) {
          await interaction.reply({ content: "That shared request is no longer available.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const id = await reportExternalExchangeRequest({
          destinationGuildId: interaction.guildId,
          requestId,
          reportedBy: interaction.user.id,
          reason: interaction.fields.getTextInputValue("reason"),
        });
        await interaction.reply({ content: "External request report #" + id + " was sent to this server's moderators.", flags: MessageFlags.Ephemeral });
        return true;
      }

      const reviewMatch = /^exchange:report-review-submit:(remove|dismiss):([0-9]+)$/.exec(interaction.customId);
      if (reviewMatch) {
        if (!isManager(interaction)) {
          await interaction.reply({ content: "Manage Messages permission is required to review Exchange reports.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const reportId = reviewMatch[2]!;
        const report = await getExchangeCandidateReport(interaction.guildId, reportId);
        if (!report || report.status !== "pending") {
          await interaction.reply({ content: "That recommendation report is no longer pending.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const removeCandidate = reviewMatch[1] === "remove";
        const reviewed = await reviewExchangeCandidateReport({
          guildId: interaction.guildId,
          reportId,
          reviewerId: interaction.user.id,
          decision: removeCandidate ? "reviewed" : "dismissed",
          reviewNote: interaction.fields.getTextInputValue("review_note"),
          removeCandidate,
        });
        if (!reviewed) {
          await interaction.reply({ content: "That recommendation report was already reviewed.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const updated = await getExchangeCandidateReport(interaction.guildId, reportId);
        if (!updated) {
          await interaction.reply({ content: "The report was reviewed, but its details are no longer available.", flags: MessageFlags.Ephemeral });
          return true;
        }
        await interaction.reply({
          ...this.reportDetailPayload(updated),
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }

      if (interaction.customId.startsWith("exchange:closing-submit:")) {
        const requestId = interaction.customId.slice("exchange:closing-submit:".length);
        const item = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction));
        if (!item || item.request.owner_id !== interaction.user.id) {
          await interaction.reply({ content: "Only the request owner can configure its closing time.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const rawClosingTime = interaction.fields.getTextInputValue("closes_at");
        await setExchangeRequestClosingDate({
          guildId: interaction.guildId, requestId, ownerId: interaction.user.id, closesAt: rawClosingTime,
        });
        await interaction.reply({
          content: rawClosingTime.trim() ? "The request closing time was saved." : "The request deadline was removed.",
          components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("exchange:view:" + requestId).setLabel("Open request").setStyle(ButtonStyle.Primary),
          )],
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }

      if (interaction.customId === "exchange:create-submit") {
        const details = parseExchangeRequestDetails(interaction.fields.getTextInputValue("details"));
        const visibility = "guild" as const;
        const requestId = await createExchangeRequest({
          guildId: interaction.guildId,
          ownerId: interaction.user.id,
          title: interaction.fields.getTextInputValue("title"),
          description: interaction.fields.getTextInputValue("description"),
          mediaCategory: interaction.fields.getTextInputValue("category"),
          preferences: interaction.fields.getTextInputValue("preferences").split(/\bAvoid:/i)[0]?.trim(),
          exclusions: interaction.fields.getTextInputValue("preferences").match(/\bAvoid:(.*)$/is)?.[1]?.trim(),
          ...details,
          visibility,
        });
        const similar = await findSimilarExchangeRequests({
          guildId: interaction.guildId,
          title: interaction.fields.getTextInputValue("title"),
          viewerId: interaction.user.id,
          excludeRequestId: requestId,
          viewerRoleIds: exchangeRoleIds(interaction),
        });
        await interaction.reply({
          content: "Recommendation request **#" + requestId + "** is now open. Visibility: "
            + (visibility === "restricted" ? "owner only" : "this server")
            + (similar.length ? "\n\n**Similar requests:** " + similar.map(item => "#" + item.id + " · " + item.title).join(" | ") : ""),
          components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("exchange:view:" + requestId).setLabel("Open request").setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId("exchange:browse").setLabel("Browse requests").setStyle(ButtonStyle.Secondary),
          )],
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }

      if (interaction.customId.startsWith("exchange:provider-search:")) {
        const requestId = interaction.customId.slice("exchange:provider-search:".length);
        const item = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction));
        if (!item) {
          await interaction.reply({ content: "That request is not available.", flags: MessageFlags.Ephemeral });
          return true;
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const query = interaction.fields.getTextInputValue("query").trim();
        const categoryText = (interaction.fields.getTextInputValue("category").trim() || item.request.media_category || "").toLowerCase();
        const category: MediaSourceSearchCategory | null = categoryText.includes("anime") ? "anime"
          : categoryText.includes("manga") || categoryText.includes("light novel") ? "manga"
            : categoryText.includes("book") || categoryText.includes("novel") ? "book"
              : categoryText.includes("music") ? "music" : null;
        if (!category) {
          await interaction.editReply("Choose anime, manga, book or music in the category field.");
          return true;
        }
        const records = await this.mediaSources.search(query, category);
        if (!records.length) {
          await interaction.editReply("No provider-backed records were returned. Try a more specific title or submit a manual HTTPS suggestion.");
          return true;
        }
        this.pruneSearchSessions();
        const token = randomUUID().replaceAll("-", "").slice(0, 12);
        this.searchSessions.set(token, {
          ownerId: interaction.user.id,
          guildId: interaction.guildId,
          requestId,
          records: records.slice(0, 25),
          createdAt: Date.now(),
        });
        await interaction.editReply(this.providerSearchPayload(token, records));
        return true;
      }

      if (interaction.customId.startsWith("exchange:provider-explain:")) {
        const [, , token, indexText] = interaction.customId.split(":");
        const session = token ? this.getSearchSession(token, interaction.user.id, interaction.guildId) : null;
        const index = Number(indexText);
        const record = session && Number.isInteger(index) ? session.records[index] : null;
        const item = session ? await getExchangeRequest(interaction.guildId, session.requestId, interaction.user.id, exchangeRoleIds(interaction)) : null;
        if (!session || !record || !item) {
          await interaction.reply({ content: "This provider search expired or the request is no longer available.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const notes = parseExchangeCandidateNotes(interaction.fields.getTextInputValue("notes"));
        const id = await addExchangeCandidate({
          guildId: interaction.guildId,
          requestId: session.requestId,
          submittedBy: interaction.user.id,
          title: record.title,
          sourceUrl: record.url,
          provider: record.sourceId,
          providerId: record.providerId,
          explanation: interaction.fields.getTextInputValue("explanation"),
          ...notes,
          viewerRoleIds: exchangeRoleIds(interaction),
        });
        this.searchSessions.delete(token!);
        await interaction.reply({
          content: "Provider-backed recommendation **#" + id + "** was added from " + record.sourceName + ". The owner decides whether it fits.",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }

      if (interaction.customId.startsWith("exchange:clarify-submit:")) {
        const requestId = interaction.customId.slice("exchange:clarify-submit:".length);
        const item = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction));
        if (!item) {
          await interaction.reply({ content: "That request is not available.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const candidateId = interaction.fields.getTextInputValue("candidate_id").trim();
        const id = await addExchangeClarification({
          guildId: interaction.guildId,
          requestId,
          authorId: interaction.user.id,
          message: interaction.fields.getTextInputValue("message"),
          candidateId: candidateId || undefined,
          viewerRoleIds: exchangeRoleIds(interaction),
        });
        await interaction.reply({ content: "Clarification #" + id + " was added to the request.", flags: MessageFlags.Ephemeral });
        return true;
      }

      if (interaction.customId.startsWith("exchange:report-submit:")) {
        const [, , requestId, candidateId] = interaction.customId.split(":");
        if (!requestId || !candidateId || !await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction))) {
          await interaction.reply({ content: "That request or recommendation is no longer available.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const id = await reportExchangeCandidate({
          guildId: interaction.guildId,
          requestId,
          candidateId,
          reportedBy: interaction.user.id,
          reason: interaction.fields.getTextInputValue("reason"),
          viewerRoleIds: exchangeRoleIds(interaction),
        });
        await interaction.reply({ content: "Recommendation report #" + id + " was sent to this server's moderators.", flags: MessageFlags.Ephemeral });
        return true;
      }

      const [, action, requestId] = interaction.customId.split(":");
      if (action === "candidate-submit" && requestId) {
        const sourceUrl = interaction.fields.getTextInputValue("source").trim();
        const item = await getExchangeRequest(interaction.guildId, requestId, interaction.user.id, exchangeRoleIds(interaction));
        if (!item) {
          await interaction.reply({ content: "That request is not available.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const notes = parseExchangeCandidateNotes(interaction.fields.getTextInputValue("notes"));
        const id = await addExchangeCandidate({
          guildId: interaction.guildId,
          requestId,
          submittedBy: interaction.user.id,
          title: interaction.fields.getTextInputValue("title"),
          sourceUrl,
          explanation: interaction.fields.getTextInputValue("explanation"),
          ...notes,
          viewerRoleIds: exchangeRoleIds(interaction),
        });
        await interaction.reply({
          content: "Recommendation **#" + id + "** was added. The request owner decides whether it fits.",
          components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("exchange:view:" + requestId).setLabel("Open request").setStyle(ButtonStyle.Primary),
          )],
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
    } catch (error) {
      const content = error instanceof Error ? error.message : "The Exchange action could not be completed.";
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({ content, embeds: [], components: [] });
      } else {
        await interaction.reply({ content, flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    return false;
  }

  private homePayload(canManage = false, canModerate = false) {
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle("Community Exchange")
      .setDescription("Ask for a recommendation and let other members explain why a work might fit. Requests stay in their server unless the owner explicitly shares one and both servers enable cross-server discovery.");
    return { embeds: [embed], components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("exchange:create").setLabel("Create request").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("exchange:browse").setLabel("Browse requests").setStyle(ButtonStyle.Secondary),
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("exchange:external-browse").setLabel("Browse shared requests").setStyle(ButtonStyle.Secondary),
        ...(canManage ? [new ButtonBuilder().setCustomId("exchange:external-toggle").setLabel("Toggle cross-server discovery").setStyle(ButtonStyle.Secondary)] : []),
      ),
      ...(canModerate ? [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("exchange:reports").setLabel("Recommendation reports").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("exchange:external-reports").setLabel("Shared request reports").setStyle(ButtonStyle.Secondary),
      )] : []),
    ] };
  }

  private async browsePayload(
    guildId: string, viewerId: string, category = "all", viewerRoleIds: string[] = [], needsHelp = false, page = 0,
  ) {
    const pageSize = 15;
    const pageResults = await listExchangeRequests(
      guildId, pageSize + 1, viewerId, category, viewerRoleIds, needsHelp, page * pageSize,
    );
    const hasNextPage = pageResults.length > pageSize;
    const requests = pageResults.slice(0, pageSize);
    const mode = needsHelp ? "needs-help" : "all";
    const filter = new StringSelectMenuBuilder().setCustomId("exchange:category-filter:" + mode)
      .setPlaceholder("Filter by media category")
      .addOptions([
        { label: "All categories", value: "all", default: category === "all" },
        ...EXCHANGE_MEDIA_CATEGORIES.map(value => ({
          label: value[0]!.toUpperCase() + value.slice(1), value, default: value === category,
        })),
      ]);
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle(category === "all" ? "Open recommendation requests" : "Open " + category + " requests")
      .setDescription(requests.map(item =>
        "**#" + item.id + " · " + item.title + "**\n" + (item.media_category?.split(",").join(", ") ?? "Any media")
          + " · " + item.candidate_count + " recommendation(s)"
          + (item.closes_at ? " · Closes <t:" + Math.floor(new Date(item.closes_at).getTime() / 1_000) + ":R>" : ""),
      ).join("\n\n").slice(0,3_900)
        || "There are no open requests" + (category === "all" ? " in this server." : " for " + category + "."));
    embed.setFooter({ text: "Page " + (page + 1) });
    const components: Array<ActionRowBuilder<StringSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>> = [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(filter),
    ];
    if (requests.length) {
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("exchange:request-list").setPlaceholder("Open a request")
          .addOptions(requests.map(item => ({ label: ("#" + item.id + " · " + item.title).slice(0,100), value: item.id }))),
      ));
    }
    const navigation = [
      new ButtonBuilder().setCustomId("exchange:page:" + mode + ":" + encodeURIComponent(category) + ":" + (page - 1))
        .setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
      new ButtonBuilder().setCustomId("exchange:page:" + mode + ":" + encodeURIComponent(category) + ":" + (page + 1))
        .setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled(!hasNextPage),
      new ButtonBuilder().setCustomId(needsHelp ? "exchange:browse" : "exchange:needs-help")
        .setLabel(needsHelp ? "Show all" : "Needs help").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId("exchange:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    ];
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(navigation));
    return { embeds: [embed], components };
  }

  private requestPayload(item: NonNullable<Awaited<ReturnType<typeof getExchangeRequest>>>,viewerId:string) {
    const request = item.request;
    const isOwner = request.owner_id === viewerId;
    const deadlinePassed = Boolean(request.closes_at && Date.parse(request.closes_at) <= Date.now());
    const canAccept = request.status === "open" && !deadlinePassed;
    const embed = new EmbedBuilder().setColor(request.status === "solved" ? EMBED_COLOURS.success : EMBED_COLOURS.primary)
      .setTitle("#" + request.id + " · " + request.title)
      .setDescription(request.description.slice(0,2_500))
      .addFields(
        { name: "Category", value: request.media_category?.split(",").join(", ") ?? "Any media", inline: true },
        { name: "Status", value: deadlinePassed && request.status === "open" ? "expired" : request.status, inline: true },
        { name: "Visibility", value: request.visibility === "restricted"
          ? (isOwner
            ? (item.audienceRoleIds.length ? "Restricted · " + item.audienceRoleIds.map(roleId => "<@&" + roleId + ">").join(", ") : "Owner only")
            : "Restricted audience")
          : "Guild", inline: true },
        { name: "Preferences", value: request.preferences ?? "Not specified", inline: false },
        ...(request.length_constraints ? [{ name: "Length", value: request.length_constraints, inline: true }] : []),
        ...(request.complexity_constraints ? [{ name: "Complexity", value: request.complexity_constraints, inline: true }] : []),
        ...(request.examples_liked ? [{ name: "Examples liked", value: request.examples_liked, inline: false }] : []),
        ...(request.examples_avoided ? [{ name: "Examples to avoid", value: request.examples_avoided, inline: false }] : []),
        ...(request.closes_at ? [{ name: "Closes", value: "<t:" + Math.floor(new Date(request.closes_at).getTime() / 1_000) + ":F> · <t:" + Math.floor(new Date(request.closes_at).getTime() / 1_000) + ":R>", inline: false }] : []),
      );
    if (request.exclusions) embed.addFields({ name: "Avoid", value: request.exclusions, inline: false });
    if (item.candidates.length) {
      embed.addFields({
        name: "Recommendations",
        value: item.candidates.slice(0,10).map(candidate =>
          (candidate.is_shortlisted ? "Shortlisted · " : "")
          + "**#" + candidate.id + " " + candidate.title + "**"
          + (candidate.provider ? " · " + candidate.provider : " · Manual suggestion · unverified")
          + "\n" + candidate.explanation.slice(0,180)
          + (candidate.matched_preferences ? "\nMatches: " + candidate.matched_preferences.slice(0,160) : "")
          + (candidate.caveat ? " · Note: " + candidate.caveat.slice(0,100) : "")
          + (candidate.owner_feedback ? " · Owner: " + (candidate.owner_feedback === "good_match" ? "good match" : "not a match") : "")
          + (candidate.source_url ? " · [Source](" + candidate.source_url + ")" : ""),
        ).join("\n\n").slice(0,3_000),
      });
    }
    if (item.clarifications.length) {
      embed.addFields({
        name: "Clarifications",
        value: item.clarifications.slice(-5).map(entry =>
          "<@" + entry.author_id + ">" + (entry.candidate_id ? " · Recommendation #" + entry.candidate_id : "")
          + "\n" + entry.message.slice(0,300),
        ).join("\n\n").slice(0,1_000),
      });
    }

    const buttons: ButtonBuilder[] = [
      new ButtonBuilder().setCustomId("exchange:browse").setLabel("Browse").setStyle(ButtonStyle.Secondary),
    ];
    if (canAccept) {
      buttons.unshift(
        new ButtonBuilder().setCustomId("exchange:candidate:" + request.id).setLabel("Recommend a work").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("exchange:provider-search:" + request.id).setLabel("Search providers").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("exchange:clarify:" + request.id).setLabel("Clarify").setStyle(ButtonStyle.Secondary),
      );
    }
    if (isOwner && canAccept) {
      buttons.push(new ButtonBuilder().setCustomId("exchange:visibility:" + request.id)
        .setLabel(request.visibility === "guild" ? "Make private" : "Share with guild").setStyle(ButtonStyle.Secondary));
    }
    const rows: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> = [
      new ActionRowBuilder<ButtonBuilder>().addComponents(buttons),
    ];
    const ownerActions: ButtonBuilder[] = [];
    if (request.status === "open" && isOwner) {
      ownerActions.push(
        new ButtonBuilder().setCustomId("exchange:solve:" + request.id).setLabel("Mark solved").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("exchange:close:" + request.id).setLabel("Close request").setStyle(ButtonStyle.Secondary),
      );
      ownerActions.push(new ButtonBuilder().setCustomId("exchange:closing:" + request.id)
        .setLabel(request.closes_at ? "Change closing time" : "Set closing time").setStyle(ButtonStyle.Secondary));
    }
    if (isOwner && request.status !== "open") {
      ownerActions.push(new ButtonBuilder().setCustomId("exchange:reopen:" + request.id)
        .setLabel("Reopen request").setStyle(ButtonStyle.Success));
    }
    if (isOwner) ownerActions.push(new ButtonBuilder().setCustomId("exchange:delete:" + request.id)
      .setLabel("Delete request").setStyle(ButtonStyle.Danger));
    if (isOwner && request.visibility === "guild" && (canAccept || request.share_externally)) {
      ownerActions.push(new ButtonBuilder().setCustomId("exchange:external-share:" + request.id)
        .setLabel(request.share_externally ? "Withdraw external share" : "Share with participating servers")
        .setStyle(request.share_externally ? ButtonStyle.Secondary : ButtonStyle.Primary));
    }
    if (isOwner && request.visibility === "restricted") {
      ownerActions.push(new ButtonBuilder().setCustomId("exchange:audience:" + request.id)
        .setLabel("Manage allowed roles").setStyle(ButtonStyle.Secondary));
    }
    if (ownerActions.length) rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(ownerActions.slice(0,5)));
    if (canAccept && isOwner && item.candidates.length) {
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("exchange:recommendation-list:" + request.id)
          .setPlaceholder("Shortlist or remove a shortlist")
          .addOptions(item.candidates.slice(0,25).map(candidate => ({
            label: ("#" + candidate.id + " · " + candidate.title).slice(0,100),
            description: candidate.is_shortlisted ? "Currently shortlisted" : "Not shortlisted",
            value: candidate.id,
          }))),
      ));
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("exchange:feedback-list:" + request.id)
          .setPlaceholder("Rate a recommendation")
          .addOptions(item.candidates.slice(0,12).flatMap(candidate => [
            {
              label: ("Good match · #" + candidate.id + " " + candidate.title).slice(0,100),
              description: "Tell contributors this recommendation fits",
              value: candidate.id + "|good_match",
            },
            {
              label: ("Not a match · #" + candidate.id + " " + candidate.title).slice(0,100),
              description: "Tell contributors this recommendation does not fit",
              value: candidate.id + "|not_match",
            },
          ])),
      ));
    }
    if (canAccept && item.candidates.length) {
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("exchange:report-candidate:" + request.id)
          .setPlaceholder("Report a recommendation")
          .addOptions(item.candidates.slice(0,25).map(candidate => ({
            label: ("#" + candidate.id + " · " + candidate.title).slice(0,100),
            description: (candidate.provider ?? "Manual suggestion").slice(0,100),
            value: candidate.id,
          }))),
      ));
    }
    return { embeds: [embed], components: rows };
  }


  private async externalBrowsePayload(guildId: string) {
    if (!await isExchangeExternalDiscoveryEnabled(guildId)) {
      throw new Error("This server has not opted in. A member with Manage Server must enable cross-server Exchange discovery first.");
    }
    const requests = await listExternalExchangeRequests(guildId,15);
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle("Shared Exchange requests")
      .setDescription(requests.map(request =>
        "**#" + request.id + " · " + request.title + "**\\n"
          + (request.media_category?.split(",").join(", ") ?? "Any media")
          + (request.closes_at ? " · Closes <t:" + Math.floor(new Date(request.closes_at).getTime() / 1_000) + ":R>" : ""),
      ).join("\\n\\n").slice(0,3_800)
        || "No requests are currently shared by other participating servers.");
    const components: Array<ActionRowBuilder<StringSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>> = [];
    if (requests.length) {
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("exchange:external-request-list").setPlaceholder("Open a shared request")
          .addOptions(requests.slice(0,25).map(request => ({
            label: ("#" + request.id + " · " + request.title).slice(0,100),
            description: (request.media_category ?? "Any media").slice(0,100),
            value: request.id,
          }))),
      ));
    }
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("exchange:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    ));
    return { embeds: [embed], components };
  }

  private externalRequestPayload(request: NonNullable<Awaited<ReturnType<typeof getExternalExchangeRequest>>>) {
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle("Shared request #" + request.id + " · " + request.title)
      .setDescription(request.description.slice(0,2_500))
      .addFields(
        { name: "Category", value: request.media_category?.split(",").join(", ") ?? "Any media", inline: true },
        { name: "Preferences", value: request.preferences ?? "Not specified", inline: false },
        ...(request.closes_at ? [{ name: "Closes", value: "<t:" + Math.floor(new Date(request.closes_at).getTime() / 1_000) + ":F> · <t:" + Math.floor(new Date(request.closes_at).getTime() / 1_000) + ":R>", inline: false }] : []),
      )
      .setFooter({ text: "Shared by its owner with participating servers. Identity and local recommendations are not shared." });
    if (request.exclusions) embed.addFields({ name: "Avoid", value: request.exclusions, inline: false });
    return { embeds: [embed], components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("exchange:external-report:" + request.id).setLabel("Report shared request").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId("exchange:external-browse").setLabel("Back to shared requests").setStyle(ButtonStyle.Secondary),
      ),
    ] };
  }

  private async externalReportQueuePayload(guildId: string) {
    const reports = await listExternalExchangeRequestReports(guildId);
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle("Pending shared request reports")
      .setDescription(reports.map(report =>
        "**#" + report.id + " · " + report.title + "**\\n"
          + "Request #" + report.request_id + " · " + report.reason.slice(0,220)
          + " · reported by <@" + report.reported_by + ">",
      ).join("\\n\\n").slice(0,3_800) || "There are no pending shared request reports in this server.");
    const components: Array<ActionRowBuilder<StringSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>> = [];
    if (reports.length) {
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("exchange:external-report-list").setPlaceholder("Inspect a report")
          .addOptions(reports.slice(0,25).map(report => ({
            label: ("#" + report.id + " · " + report.title).slice(0,100),
            description: ("Request #" + report.request_id + " · " + report.reason).slice(0,100),
            value: report.id,
          }))),
      ));
    }
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("exchange:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    ));
    return { embeds: [embed], components };
  }

  private externalReportDetailPayload(report: NonNullable<Awaited<ReturnType<typeof getExternalExchangeRequestReport>>>) {
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle("Shared request report #" + report.id)
      .setDescription("**" + report.title + "**\\nRequest #" + report.request_id + "\\n"
        + report.reason + "\\nReported by <@" + report.reported_by + ">")
      .addFields({ name: "Status", value: report.status, inline: true });
    if (report.review_note) embed.addFields({ name: "Moderator note", value: report.review_note.slice(0,500) });
    const actions = new ActionRowBuilder<ButtonBuilder>();
    if (report.status === "pending") {
      actions.addComponents(
        new ButtonBuilder().setCustomId("exchange:external-report-hide:" + report.id).setLabel("Hide in this server").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId("exchange:external-report-dismissed:" + report.id).setLabel("Dismiss report").setStyle(ButtonStyle.Secondary),
      );
    }
    actions.addComponents(new ButtonBuilder().setCustomId("exchange:external-reports").setLabel("Back to report queue").setStyle(ButtonStyle.Secondary));
    return { embeds: [embed], components: [actions] };
  }

  private providerSearchPayload(token: string, records: MediaSourceSearchRecord[]) {
    const options = records.slice(0,25).map((record,index) => ({
      label: record.title.slice(0,100),
      description: (record.sourceName + " · " + (record.date ?? "Date not supplied")).slice(0,100),
      value: String(index),
    }));
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle("Provider recommendation search")
      .setDescription(records.slice(0,10).map((record,index) =>
        (index+1) + ". **[" + record.title.slice(0,120) + "](" + record.url + ")**\n"
          + record.sourceName + " · " + (record.summary ?? "No provider summary supplied").slice(0,180),
      ).join("\n\n").slice(0,3_800) || "No provider records were returned.");
    return { embeds:[embed],components:[
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("exchange:provider-list:" + token)
          .setPlaceholder("Choose a provider-backed recommendation").addOptions(options),
      ),
    ] };
  }

  private async reportQueuePayload(guildId:string,notice?:string) {
    const reports = await listExchangeCandidateReports(guildId);
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle("Pending Exchange reports")
      .setDescription([
        ...(notice ? [notice,""] : []),
        reports.map(report =>
          "**#" + report.id + " · " + report.title + "**\n"
            + "Request #" + report.request_id + " · " + report.reason.slice(0,240)
            + " · reported by <@" + report.reported_by + ">",
        ).join("\n\n") || "There are no pending recommendation reports in this server.",
      ].join("\n").slice(0,3_800));
    const components: Array<ActionRowBuilder<StringSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>> = [];
    if (reports.length) {
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("exchange:report-list").setPlaceholder("Inspect a report")
          .addOptions(reports.slice(0,25).map(report => ({
            label: ("#" + report.id + " · " + report.title).slice(0,100),
            description: ("Request #" + report.request_id + " · " + report.reason).slice(0,100),
            value: report.id,
          }))),
      ));
    }
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("exchange:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    ));
    return { embeds:[embed],components };
  }

  private reportDetailPayload(report: NonNullable<Awaited<ReturnType<typeof getExchangeCandidateReport>>>) {
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle("Report #" + report.id + " · Recommendation #" + report.candidate_id)
      .setDescription("**" + report.title + "**\nRequest #" + report.request_id + "\n"
        + report.reason + "\nReported by <@" + report.reported_by + ">")
      .addFields({ name:"Status",value:report.status,inline:true });
    if (report.reviewed_by) {
      embed.addFields({ name:"Reviewed by",value:"<@" + report.reviewed_by + ">",inline:true });
    }
    if (report.review_note) {
      embed.addFields({ name:"Moderator note",value:report.review_note.slice(0,500) });
    }
    const actions = new ActionRowBuilder<ButtonBuilder>();
    if (report.status === "pending") {
      actions.addComponents(
        new ButtonBuilder().setCustomId("exchange:report-remove:" + report.id).setLabel("Remove recommendation").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId("exchange:report-dismissed:" + report.id).setLabel("Dismiss report").setStyle(ButtonStyle.Secondary),
      );
    }
    actions.addComponents(new ButtonBuilder().setCustomId("exchange:reports").setLabel("Back to queue").setStyle(ButtonStyle.Secondary));
    return { embeds:[embed],components:[actions] };
  }

  private getSearchSession(token:string,ownerId:string,guildId:string):ExchangeSearchSession|null {
    const session = this.searchSessions.get(token);
    if (!session || session.ownerId !== ownerId || session.guildId !== guildId
      || Date.now() - session.createdAt > EXCHANGE_SESSION_TTL_MS) {
      this.searchSessions.delete(token);
      return null;
    }
    return session;
  }

  private pruneSearchSessions():void {
    const now = Date.now();
    for (const [token,session] of this.searchSessions) {
      if (now - session.createdAt > EXCHANGE_SESSION_TTL_MS) this.searchSessions.delete(token);
    }
    while (this.searchSessions.size > 100) {
      const oldest = this.searchSessions.keys().next().value;
      if (!oldest) break;
      this.searchSessions.delete(oldest);
    }
  }

}
