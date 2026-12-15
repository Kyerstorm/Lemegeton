import { COMMAND_METADATA } from "../../helpers/commands/metadata.js";
import { randomUUID } from "node:crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import type { FeatureCommand } from "../../helpers/commands/command.js";
import { canManageGuild } from "../../helpers/commands/permissions.js";
import type { BotConfig } from "../../helpers/runtime/config.js";
import { getUserGuildSession, pruneUserGuildSessions } from "../../helpers/commands/interaction-sessions.js";
import { AniListClient } from "../../helpers/integration/anime/anilist.js";
import { IgdbClient } from "../../helpers/integration/gaming/igdb.js";
import { TmdbClient } from "../../helpers/integration/metadata/tmdb.js";
import { MusicDiscovery } from "../../helpers/integration/music/music-discovery.js";
import { WikidataClient } from "../../helpers/integration/metadata/wikidata.js";
import { MediaSourceClients } from "../../helpers/integration/metadata/media-source-clients.js";
import { EMBED_COLOURS } from "../../helpers/embeds/core.js";
import { industryProviderIdentity, nameOf, searchIndustryOrganizations, sourceOf, wikidataRelationRole, type IndustryCategory, type IndustryRecord } from "../../helpers/media/industry-discovery.js";
import {
  pinIndustryOrganization,
  listIndustryPins,
  removeIndustryPin,
  createIndustryCorrectionRequest,
  createIndustryIdentityLinkRequest,
  listPendingIndustryCorrections,
  getIndustryCorrectionRequest,
  reviewIndustryCorrectionRequest,
  listPendingIndustryIdentityLinks,
  getIndustryIdentityLinkRequest,
  reviewIndustryIdentityLinkRequest,
  listApprovedIndustryCorrections,
  listApprovedIndustryIdentityLinks,
} from "../../helpers/media/industry-directory.js";
import { getMediaSourceResearchLinks } from "../../helpers/media/media-source-adapters.js";
import {
  correctionModal,
  identityLinkModal,
  industryHomePayload,
  industryPinsPayload,
  industryReviewModal,
  industryReviewQueuePayload,
  industryResultsPayload,
  searchModal,
} from "../../helpers/embeds/industry-presenters.js";

interface IndustrySession {
  ownerId: string;
  guildId: string;
  records: IndustryRecord[];
  createdAt: number;
}

function safeField(value: string | null | undefined, fallback = "Not supplied"): string {
  const clean = value?.trim();
  return clean ? clean.slice(0, 950) : fallback;
}



export class IndustryCommand implements FeatureCommand {
  readonly data = new SlashCommandBuilder()
    .setName(COMMAND_METADATA.industry.name)
    .setDescription("Explore studios, developers, publishers, networks, production companies and music labels.");

  private readonly anilist: AniListClient;
  private readonly igdb: IgdbClient;
  private readonly tmdb: TmdbClient;
  private readonly music: MusicDiscovery;
  private readonly mediaSources: MediaSourceClients;
  private readonly wikidata = new WikidataClient();
  private readonly sessions = new Map<string, IndustrySession>();

  constructor(config: BotConfig) {
    this.anilist = new AniListClient(config.anilistApiUrl, config.anilistTimeoutMs);
    this.igdb = new IgdbClient(config.igdbClientId, config.igdbClientSecret);
    this.tmdb = new TmdbClient(config.tmdbBearerToken);
    this.music = new MusicDiscovery(config);
    this.mediaSources = new MediaSourceClients(config);
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.reply({
      ...industryHomePayload(canManageGuild(interaction)),
      flags: MessageFlags.Ephemeral,
    });
  }

  async handleButton(interaction: ButtonInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("industry:")) return false;
    const [, action, token, indexValue] = interaction.customId.split(":");
    if (action === "home") {
      await interaction.update(industryHomePayload(canManageGuild(interaction)));
      return true;
    }
    if (action === "review") {
      if (!interaction.guildId || !canManageGuild(interaction)) {
        await interaction.reply({ content: "Manage Server permission is required to review Industry submissions.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const [corrections, links] = await Promise.all([
        listPendingIndustryCorrections(interaction.guildId),
        listPendingIndustryIdentityLinks(interaction.guildId),
      ]);
      await interaction.update(industryReviewQueuePayload(corrections, links));
      return true;
    }
    if (action === "link" && token && indexValue) {
      const session = this.getSession(token, interaction.user.id, interaction.guildId);
      const index = Number(indexValue);
      const record = session && Number.isInteger(index) ? session.records[index] : null;
      if (!record) {
        await interaction.reply({ content: "This organization selection expired. Search again to propose a provider link.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(identityLinkModal(token, index, nameOf(record)));
      return true;
    }
    if (action === "correct" && token && indexValue) {
      const session = this.getSession(token, interaction.user.id, interaction.guildId);
      const index = Number(indexValue);
      if (!session?.records[index]) {
        await interaction.reply({ content: "This organization selection expired. Search again to suggest a correction.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(correctionModal(token, index));
      return true;
    }
    if (action === "pins") {
      if (!interaction.guildId) {
        await interaction.reply({ content: "The server directory is only available inside a server.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const pins = await listIndustryPins(interaction.guildId);
      await interaction.update(industryPinsPayload(
        pins,
        canManageGuild(interaction),
      ));
      return true;
    }
    if (action === "search" && token) {
      await interaction.showModal(searchModal(token as IndustryCategory));
      return true;
    }
    if (action === "pin" && token && indexValue) {
      if (!interaction.guildId || !canManageGuild(interaction)) {
        await interaction.reply({ content: "Manage Server permission is required to pin organizations.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const session = this.getSession(token, interaction.user.id, interaction.guildId);
      const index = Number(indexValue);
      const record = session && Number.isInteger(index) ? session.records[index] : null;
      if (!record) {
        await interaction.reply({ content: "This organization selection expired. Search again to pin it.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const identity = industryProviderIdentity(record);
      const inserted = await pinIndustryOrganization({
        guildId: interaction.guildId,
        provider: identity.provider,
        providerId: identity.providerId,
        displayName: nameOf(record),
        category: record.kind === "source"
          ? record.item.organizationType === "Animation studio" ? "anime-studio"
            : record.item.organizationType === "Television network" ? "tv-network" : "publisher"
          : record.kind,
        sourceUrl: sourceOf(record),
        pinnedBy: interaction.user.id,
      });
      await interaction.reply({
        content: inserted ? "**" + nameOf(record) + "** was added to this server's Industry directory." : "**" + nameOf(record) + "** is already pinned in this server's directory.",
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    return true;
  }

  async handleModal(interaction: ModalSubmitInteraction): Promise<boolean> {
    if (interaction.customId.startsWith("industry:review:")) {
      if (!interaction.guildId || !canManageGuild(interaction)) {
        await interaction.reply({ content: "Manage Server permission is required to review Industry submissions.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const [, , kind, requestId] = interaction.customId.split(":");
      const decision = interaction.fields.getTextInputValue("decision").trim().toLowerCase();
      if ((kind !== "correction" && kind !== "identity") || !requestId
        || (decision !== "approve" && decision !== "reject")) {
        await interaction.reply({ content: "Enter a valid submission type and either approve or reject.", flags: MessageFlags.Ephemeral });
        return true;
      }
      try {
        const input = {
          guildId: interaction.guildId,
          requestId,
          reviewerId: interaction.user.id,
          decision: decision === "approve" ? "approved" as const : "rejected" as const,
          note: interaction.fields.getTextInputValue("note"),
        };
        const updated = kind === "correction"
          ? await reviewIndustryCorrectionRequest(input)
          : await reviewIndustryIdentityLinkRequest(input);
        await interaction.reply({
          content: updated
            ? "Industry " + kind + " #" + requestId + " was " + decision + "d. Provider data was not modified."
            : "That Industry submission is no longer pending in this server.",
          flags: MessageFlags.Ephemeral,
        });
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "The Industry submission could not be reviewed.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    if (interaction.customId.startsWith("industry:link:")) {
      const [, , token, indexText] = interaction.customId.split(":");
      const session = token ? this.getSession(token, interaction.user.id, interaction.guildId) : null;
      const index = Number(indexText);
      const record = session && Number.isInteger(index) ? session.records[index] : null;
      if (!record || !interaction.guildId) {
        await interaction.reply({ content: "This organization selection expired. Search again to propose a provider link.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const target = interaction.fields.getTextInputValue("target").trim();
      const separator = target.indexOf(":");
      if (separator < 1 || separator === target.length - 1) {
        await interaction.reply({ content: "Enter the target as provider:id, for example igdb:company:123.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const identity = industryProviderIdentity(record);
      try {
        const id = await createIndustryIdentityLinkRequest({
          guildId: interaction.guildId,
          sourceProvider: identity.provider,
          sourceProviderId: identity.providerId,
          sourceName: nameOf(record),
          sourceUrl: sourceOf(record),
          targetProvider: target.slice(0, separator),
          targetProviderId: target.slice(separator + 1),
          targetName: interaction.fields.getTextInputValue("name"),
          targetUrl: interaction.fields.getTextInputValue("url"),
          evidenceUrl: interaction.fields.getTextInputValue("evidence"),
          createdBy: interaction.user.id,
        });
        await interaction.reply({
          content: id
            ? "Provider identity link #" + id + " was submitted for this server's moderator review. The records remain separate until approved."
            : "That provider identity link is already present in this server.",
          flags: MessageFlags.Ephemeral,
        });
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "The provider identity link could not be saved.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    if (interaction.customId.startsWith("industry:correction:")) {
      const [, , token, indexText] = interaction.customId.split(":");
      const index = Number(indexText);
      const session = token ? this.getSession(token, interaction.user.id, interaction.guildId) : null;
      const record = session && Number.isInteger(index) ? session.records[index] : null;
      if (!record || !interaction.guildId) {
        await interaction.reply({ content: "This organization selection expired. Search again to suggest a correction.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const identity = industryProviderIdentity(record);
      try {
        const id = await createIndustryCorrectionRequest({
          guildId: interaction.guildId,
          provider: identity.provider,
          providerId: identity.providerId,
          organizationName: nameOf(record),
          fieldName: interaction.fields.getTextInputValue("field"),
          proposedValue: interaction.fields.getTextInputValue("value"),
          evidenceUrl: interaction.fields.getTextInputValue("evidence"),
          createdBy: interaction.user.id,
        });
        await interaction.reply({
          content: id ? "Correction suggestion #" + id + " was submitted to this server's moderators. Provider data has not been changed." : "The correction could not be saved.",
          flags: MessageFlags.Ephemeral,
        });
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "The correction could not be saved.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    if (!interaction.customId.startsWith("industry:search:")) return false;
    const category = interaction.customId.slice("industry:search:".length) as IndustryCategory;
    const query = interaction.fields.getTextInputValue("query").trim();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const records = await searchIndustryOrganizations(query, category, {
        anilist: this.anilist,
        igdb: this.igdb,
        tmdb: this.tmdb,
        music: this.music,
        mediaSources: this.mediaSources,
        wikidata: this.wikidata,
      });
      if (!records.length) {
        await interaction.editReply({ content: "No matching organizations were returned by the connected provider. Check the provider's source directory and try another category." });
        return true;
      }
      const token = randomUUID().replaceAll("-", "").slice(0, 12);
      pruneUserGuildSessions(this.sessions);
      this.sessions.set(token, {
        ownerId: interaction.user.id,
        guildId: interaction.guildId ?? "dm",
        records,
        createdAt: Date.now(),
      });
      await interaction.editReply(industryResultsPayload(token, category, records));
    } catch (error) {
      await interaction.editReply({ content: error instanceof Error ? error.message : "The selected organization provider is temporarily unavailable." });
    }
    return true;
  }

  async handleSelect(interaction: StringSelectMenuInteraction): Promise<boolean> {
    if (interaction.customId === "industry:review-select") {
      if (!interaction.guildId || !canManageGuild(interaction)) {
        await interaction.reply({ content: "Manage Server permission is required to review Industry submissions.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const value = interaction.values[0] ?? "";
      const [kind, requestId] = value.split(":");
      if (!requestId || (kind !== "correction" && kind !== "identity")) {
        await interaction.reply({ content: "Choose a valid Industry submission.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const request = kind === "correction"
        ? await getIndustryCorrectionRequest(interaction.guildId, requestId)
        : await getIndustryIdentityLinkRequest(interaction.guildId, requestId);
      if (!request || request.status !== "pending") {
        await interaction.reply({ content: "That Industry submission is no longer pending in this server.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (request.created_by === interaction.user.id) {
        await interaction.reply({ content: "You cannot review your own Industry submission.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(industryReviewModal(kind, requestId));
      return true;
    }
    if (interaction.customId === "industry:unpin") {
      if (!interaction.guildId || !canManageGuild(interaction)) {
        await interaction.reply({ content: "Manage Server permission is required to remove directory entries.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const pinId = interaction.values[0];
      if (!pinId) {
        await interaction.reply({ content: "Select an organization to remove.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.deferUpdate();
      const removed = await removeIndustryPin(interaction.guildId, pinId);
      const pins = await listIndustryPins(interaction.guildId);
      await interaction.editReply(industryPinsPayload(
        pins,
        canManageGuild(interaction),
        removed ? "The organization was removed from this server's directory." : "That organization was already removed.",
      ));
      return true;
    }
    if (!interaction.customId.startsWith("industry:select:")) return false;
    const token = interaction.customId.slice("industry:select:".length);
    const session = this.getSession(token, interaction.user.id, interaction.guildId);
    const index = Number(interaction.values[0]);
    if (!session || !Number.isInteger(index) || !session.records[index]) {
      await interaction.reply({ content: "This Industry selection expired. Open /industry again.", flags: MessageFlags.Ephemeral });
      return true;
    }
    await interaction.deferUpdate();
    await interaction.editReply(await this.profilePayload(
      token,
      session.records[index]!,
      session.guildId === "dm" ? null : session.guildId,
    ));
    return true;
  }



  private async profilePayload(token: string, record: IndustryRecord, guildId: string | null) {
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(nameOf(record).slice(0, 256))
      .setURL(sourceOf(record));
    const related: Array<{ title: string; url: string; role: string }> = [];

    switch (record.kind) {
      case "anime-studio": {
        const studio = await this.anilist.getPublicEntity(record.item.id, "STUDIO").catch(() => null);
        const item = studio ?? record.item;
        embed.setDescription(safeField(item.description, "AniList does not supply a studio description."));
        embed.addFields(
          { name: "Type", value: item.isAnimationStudio === true ? "Animation studio" : "Studio (type not confirmed)", inline: true },
          { name: "Provider ID", value: String(item.id), inline: true },
          { name: "Provider", value: "AniList", inline: true },
        );
        for (const work of item.works) related.push({ title: work.title, url: work.url, role: work.type + (work.role ? " · " + work.role : "") });
        if (item.image) embed.setThumbnail(item.image);
        break;
      }
      case "game-company": {
        const explorer = await this.igdb.getCompanyExplorer(record.item.id);
        const company = explorer?.company ?? record.item;
        embed.setDescription(safeField(company.description, "IGDB does not supply a company description."));
        embed.addFields(
          { name: "Provider ID", value: String(company.id), inline: true },
          { name: "Provider", value: "IGDB", inline: true },
          { name: "Website", value: safeField(company.websites[0] ?? null), inline: true },
        );
        for (const credit of explorer?.credits ?? []) {
          related.push({ title: credit.title, url: credit.sourceUrl, role: credit.roles.join(" / ") || "Company credit" });
        }
        if (company.logo) embed.setThumbnail(company.logo);
        if (explorer?.truncated) embed.setFooter({ text: "Showing the first 20 company credits." });
        break;
      }
      case "screen-company": {
        const company = await this.tmdb.companyDetails(record.item.id) ?? record.item;
        embed.setDescription(safeField(company.headquarters, "Headquarters not supplied") + " · "
          + safeField(company.originCountry, "Country unknown"));
        embed.addFields(
          { name: "Provider ID", value: String(company.id), inline: true },
          { name: "Provider", value: "TMDB", inline: true },
          { name: "Homepage", value: safeField(company.homepage), inline: true },
          { name: "Parent company", value: company.parentCompany?.name ?? "Not supplied", inline: true },
        );
        const [movies, shows] = await Promise.allSettled([
          this.tmdb.companyMedia(company.id, "movie"),
          this.tmdb.companyMedia(company.id, "tv"),
        ]);
        if (movies.status === "fulfilled") {
          for (const item of movies.value.slice(0, 8)) related.push({ title: item.title, url: item.sourceUrl, role: "Film production credit" });
        }
        if (shows.status === "fulfilled") {
          for (const item of shows.value.slice(0, 8)) related.push({ title: item.title, url: item.sourceUrl, role: "Television production credit" });
        }
        if (company.logo) embed.setThumbnail(company.logo);
        break;
      }
      case "tv-network": {
        const network = await this.tmdb.networkDetails(record.item.id) ?? record.item;
        embed.setDescription("Television network. Discovered through the network credits on **" + record.discoveredFrom.slice(0, 120) + "**.");
        embed.addFields(
          { name: "Provider ID", value: String(network.id), inline: true },
          { name: "Provider", value: "TMDB", inline: true },
          { name: "Country", value: safeField(network.originCountry), inline: true },
          { name: "Headquarters", value: safeField(network.headquarters), inline: true },
          { name: "Homepage", value: safeField(network.homepage), inline: true },
        );
        for (const show of await this.tmdb.networkShows(network.id).catch(() => [])) {
          related.push({ title: show.title, url: show.sourceUrl, role: "Network-associated series" });
        }
        if (network.logo) embed.setThumbnail(network.logo);
        break;
      }
      case "music-label": {
        const label = await this.music.label(record.item.id).catch(() => null) ?? record.item;
        embed.setDescription(safeField(label.disambiguation, "MusicBrainz label record."));
        embed.addFields(
          { name: "Label type", value: safeField(label.type), inline: true },
          { name: "Country", value: safeField(label.country), inline: true },
          { name: "Label code", value: safeField(label.labelCode), inline: true },
          { name: "Founded", value: safeField(label.beginDate), inline: true },
          { name: "Ended", value: safeField(label.endDate), inline: true },
          { name: "Provider ID", value: label.id, inline: true },
        );
        break;
      }
      case "knowledge": {
        embed.setDescription(safeField(record.item.description, "Wikidata does not supply a description."));
        embed.addFields(
          { name: "Wikidata ID", value: record.item.id, inline: true },
          { name: "Entity page", value: record.item.url, inline: false },
        );
        break;
      }
      case "source": {
        embed.setDescription(safeField(record.item.summary, "The provider does not supply an organization description."));
        embed.addFields(
          { name: "Organization type", value: record.item.organizationType ?? "Organization", inline: true },
          { name: "Provider", value: record.item.sourceName, inline: true },
          { name: "Provider ID", value: record.item.providerId.slice(0, 100), inline: true },
          ...(record.item.attribution ? [{ name: "Attribution", value: record.item.attribution, inline: false }] : []),
        );
        break;
      }
    }

    if (guildId) {
      const identity = industryProviderIdentity(record);
      const [corrections, identityLinks] = await Promise.all([
        listApprovedIndustryCorrections({ guildId, provider: identity.provider, providerId: identity.providerId }),
        listApprovedIndustryIdentityLinks({ guildId, provider: identity.provider, providerId: identity.providerId }),
      ]);
      if (corrections.length) {
        embed.addFields({
          name: "Guild-reviewed corrections",
          value: corrections.map(item => "**" + item.field_name + ":** " + item.proposed_value
            + " · [Evidence](" + item.evidence_url + ")").join("\n").slice(0, 1_000),
          inline: false,
        });
      }
      if (identityLinks.length) {
        embed.addFields({
          name: "Guild-reviewed provider identities",
          value: identityLinks.map(item => "[" + item.name + "](" + item.url + ") · "
            + item.provider + ":" + item.provider_id + " · [Evidence](" + item.evidence_url + ")").join("\n").slice(0, 1_000),
          inline: false,
        });
      }

      const wikidataIds = (record.kind === "knowledge" ? [record.item.id] : identityLinks
        .filter(item => item.provider === "wikidata:entity" && /^Q[1-9]\d{0,11}$/i.test(item.provider_id))
        .map(item => item.provider_id))
        .filter((id, index, values) => values.indexOf(id) === index)
        .slice(0, 2);
      const histories = await Promise.allSettled(wikidataIds.map(id => this.wikidata.organizationHistory(id)));
      for (const result of histories) {
        if (result.status !== "fulfilled") continue;
        const history = result.value;
        const historyLines = [
          ...history.events.map(item =>
            (item.type === "inception" ? "Inception" : "Dissolved") + ": **" + item.date.value + "** (" + item.date.precision + ")"
              + (item.sourceUrls.length ? " · " + item.sourceUrls.slice(0, 2).join(" · ") : " · no external reference URL supplied"),
          ),
          ...history.officialNames.map(item =>
            "Official name: **" + item.value + "**"
              + (item.validFrom || item.validUntil
                ? " (" + (item.validFrom ? "from " + item.validFrom.value : "start unknown")
                  + (item.validUntil ? ", until " + item.validUntil.value : ", end unknown") + ")"
                : " (date range not supplied)")
              + (item.sourceUrls.length ? " · " + item.sourceUrls.slice(0, 2).join(" · ") : " · no external reference URL supplied"),
          ),
        ].slice(0, 10);
        if (history.aliases.length) {
          embed.addFields({
            name: "Other Wikidata names",
            value: history.aliases.slice(0, 8).join(" · ").slice(0, 900),
            inline: false,
          });
        }
        if (historyLines.length) {
          embed.addFields({
            name: "Wikidata organization history · " + history.entityId,
            value: historyLines.join("\n").slice(0, 1_000),
            inline: false,
          });
        }
        const relationLines = history.relations.flatMap(relation => {
          const role = wikidataRelationRole(relation, history.entityId);
          if (!role) return [];
          const isSubject = relation.subjectId === history.entityId;
          const relatedId = isSubject ? relation.objectId : relation.subjectId;
          const relatedName = isSubject ? relation.objectLabel : relation.subjectLabel;
          const referenceUrl = relation.sourceUrls?.[0];
          return [
            role + ": **" + safeField(relatedName, relatedId) + "** · https://www.wikidata.org/wiki/" + relatedId
              + (referenceUrl ? " · " + referenceUrl : " · Wikidata statement without an external reference URL"),
          ];
        }).slice(0, 8);
        if (relationLines.length) {
          embed.addFields({
            name: "Wikidata organization relationships",
            value: relationLines.join("\n").slice(0, 1_000),
            inline: false,
          });
        }
      }
    }
    embed.addFields({
      name: related.length ? "Related works and organizations" : "Associated records",
      value: related.slice(0, 12).map(item =>
        "[" + item.title.slice(0, 150) + "](" + item.url + ") · " + item.role.slice(0, 80),
      ).join("\n").slice(0, 1_000) || "The provider does not currently return linked credits for this record.",
      inline: false,
    });
    if (record.kind === "anime-studio" || record.kind === "game-company"
      || record.kind === "screen-company" || record.kind === "tv-network") {
      embed.addFields({
        name: "Connected command",
        value: "Open /timeline and choose Studios & companies to browse this organization's source-backed release history.",
        inline: false,
      });
    }
    const referenceCategories = record.kind === "anime-studio"
      ? ["anime-manga", "chronology", "franchise-wiki"] as const
      : record.kind === "game-company"
        ? ["franchise-wiki", "knowledge"] as const
        : record.kind === "screen-company" || record.kind === "tv-network"
          ? ["screen", "franchise-wiki", "knowledge"] as const
          : record.kind === "music-label"
            ? ["music"] as const
            : record.kind === "source" && record.item.organizationType === "Publisher"
              ? ["books-comics", "chronology"] as const
              : ["knowledge"] as const;
    const sourceLinks = getMediaSourceResearchLinks(nameOf(record), referenceCategories)
      .filter(source => source.url && source.id !== (record.kind === "source" ? record.item.sourceId : ""))
      .slice(0, 5);
    if (sourceLinks.length) {
      embed.addFields({
        name: "Additional source references",
        value: sourceLinks.map(source => "[" + source.name + "](" + source.url + ") · " + source.status).join("\n").slice(0, 1_000),
        inline: false,
      });
    }
    const components = [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("industry:home").setLabel("Industry home").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("industry:correct:" + token + ":" + this.getTokenRecordIndex(token, record)).setLabel("Suggest correction").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("industry:link:" + token + ":" + this.getTokenRecordIndex(token, record)).setLabel("Suggest provider link").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("industry:pin:" + token + ":" + this.getTokenRecordIndex(token, record)).setLabel("Pin to server directory").setStyle(ButtonStyle.Secondary),
      ),
    ];
    return { embeds: [embed], components };
  }

  private getTokenRecordIndex(token: string, record: IndustryRecord): number {
    return this.sessions.get(token)?.records.indexOf(record) ?? -1;
  }



  private getSession(token: string, ownerId: string, guildId: string | null): IndustrySession | null {
    return getUserGuildSession(this.sessions, token, ownerId, guildId);
  }
}
