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
import { createTimelineDiscovery, dateOf, sourceLabel, sourceOf, titleOf, type SequenceType, type TimelineCategory, type TimelineDiscovery, type TimelineRecord } from "../../helpers/media/timeline-discovery.js";
import { normalizeTimelineDate, paginateTimelineEvents, type TimelineEvent } from "../../helpers/media/timeline-events.js";
import { EMBED_COLOURS } from "../../helpers/embeds/core.js";
import {
  saveTimelineEvents,
  listTimelineEvents,
  createTimelineCorrectionRequest,
  listTimelineCorrectionRequests,
  getTimelineCorrectionRequest,
  reviewTimelineCorrectionRequest,
  listApprovedTimelineCorrections,
} from "../../helpers/media/timeline-store.js";
import { getMediaSourceResearchLinks } from "../../helpers/media/media-source-adapters.js";
import {
  correctionModal,
  reviewCorrectionModal,
  searchModal,
  timelineHomePayload,
  timelineReviewQueuePayload,
  timelineResultsPayload,
} from "../../helpers/embeds/timeline-presenters.js";

interface TimelineSession {
  ownerId: string;
  guildId: string;
  records: TimelineRecord[];
  events: Map<string, { events: TimelineEvent[]; usingCachedEvents: boolean }>;
  createdAt: number;
}

function event(
  id: string,
  title: string,
  date: ReturnType<typeof normalizeTimelineDate>,
  eventType: string,
  sourceName: string,
  sourceUrl: string,
  description: string | null = null,
  sequenceType: TimelineEvent["sequenceType"] = "release",
  region: string | null = null,
  platform: string | null = null,
  continuity: string | null = null,
): TimelineEvent {
  return { id, title, description, date, eventType, sourceName, sourceUrl, sequenceType, region, platform, continuity };
}

export class TimelineCommand implements FeatureCommand {
  readonly data = new SlashCommandBuilder()
    .setName(COMMAND_METADATA.timeline.name)
    .setDescription("Explore source-backed media chronology across books, anime, games, film, television and music.");

  private readonly discovery: TimelineDiscovery;
  private readonly sessions = new Map<string, TimelineSession>();

  constructor(config: BotConfig) {
    this.discovery = createTimelineDiscovery(config);
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.reply({
      ...timelineHomePayload(canManageGuild(interaction)),
      flags: MessageFlags.Ephemeral,
    });
  }

  async handleButton(interaction: ButtonInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("timeline:")) return false;
    const [, action, value, sequence] = interaction.customId.split(":");
    if (action === "home") {
      await interaction.update(timelineHomePayload(canManageGuild(interaction)));
      return true;
    }
    if (action === "review") {
      if (!interaction.guildId || !canManageGuild(interaction)) {
        await interaction.reply({ content: "Manage Server permission is required to review chronology corrections.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const requests = await listTimelineCorrectionRequests(interaction.guildId);
      await interaction.update(timelineReviewQueuePayload(requests));
      return true;
    }
    if (action === "correct" && value && sequence) {
      const match = /^(\d+)-(release|publication|adaptation|continuity|in-universe)$/.exec(sequence);
      if (!match) {
        await interaction.reply({ content: "That chronology selection is invalid.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const index = Number(match[1]);
      const mode = match[2] as SequenceType;
      const session = this.getSession(value, interaction.user.id, interaction.guildId);
      if (!session?.records[index]) {
        await interaction.reply({ content: "This Timeline selection expired. Search again to suggest a correction.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (!interaction.guildId) {
        await interaction.reply({ content: "Chronology corrections are scoped to a server.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(correctionModal(value, index, mode));
      return true;
    }
    if (action === "search" && value) {
      await interaction.showModal(searchModal(value as TimelineCategory));
      return true;
    }
    if (action === "page" && value && sequence) {
      const match = /^(\d+)-(release|publication|adaptation|continuity|in-universe)-(\d+)$/.exec(sequence);
      if (!match) {
        await interaction.reply({ content: "That Timeline page is invalid.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const index = Number(match[1]);
      const page = Number(match[3]);
      const mode = match[2] as SequenceType;
      const session = this.getSession(value, interaction.user.id, interaction.guildId);
      if (!session || !Number.isInteger(index) || index < 0 || !session.records[index] || !Number.isSafeInteger(page) || page < 0) {
        await interaction.reply({ content: "This Timeline page expired. Search again to reopen the chronology.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.deferUpdate();
      await interaction.editReply(await this.detailPayload(value, session.records[index]!, mode, interaction.guildId, page));
      return true;
    }
    if (action === "view" && value && sequence) {
      const session = this.getSession(value, interaction.user.id, interaction.guildId);
      if (!session) {
        await interaction.reply({ content: "This Timeline view expired. Open /timeline again.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const selected = Number(sequence.split("-")[0]);
      const mode = sequence.slice(sequence.indexOf("-") + 1) as SequenceType;
      if (!Number.isInteger(selected) || !session.records[selected]) {
        await interaction.reply({ content: "That Timeline selection is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.deferUpdate();
      await interaction.editReply(await this.detailPayload(value, session.records[selected]!, mode, interaction.guildId));
      return true;
    }
    return true;
  }

  async handleModal(interaction: ModalSubmitInteraction): Promise<boolean> {
    if (interaction.customId.startsWith("timeline:review:")) {
      const requestId = interaction.customId.slice("timeline:review:".length);
      if (!interaction.guildId || !canManageGuild(interaction)) {
        await interaction.reply({ content: "Manage Server permission is required to review chronology corrections.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const decision = interaction.fields.getTextInputValue("decision").trim().toLowerCase();
      if (decision !== "approve" && decision !== "reject") {
        await interaction.reply({ content: "Enter either approve or reject.", flags: MessageFlags.Ephemeral });
        return true;
      }
      try {
        const updated = await reviewTimelineCorrectionRequest({
          guildId: interaction.guildId,
          requestId,
          reviewerId: interaction.user.id,
          decision: decision === "approve" ? "approved" : "rejected",
          note: interaction.fields.getTextInputValue("note"),
        });
        await interaction.reply({
          content: updated
            ? "Chronology correction #" + requestId + " was " + decision + "d. Provider data remains unchanged."
            : "That correction is no longer pending in this server.",
          flags: MessageFlags.Ephemeral,
        });
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "The correction could not be reviewed.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    if (interaction.customId.startsWith("timeline:correction:")) {
      const [, , token, indexText, modeText] = interaction.customId.split(":");
      const index = Number(indexText);
      const mode = modeText as SequenceType;
      const session = token ? this.getSession(token, interaction.user.id, interaction.guildId) : null;
      const record = session && Number.isInteger(index) ? session.records[index] : null;
      if (!record || !interaction.guildId || !["release","publication","adaptation","continuity","in-universe"].includes(mode)) {
        await interaction.reply({ content: "This correction request expired or is no longer valid.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const proposedDate = interaction.fields.getTextInputValue("date").trim();
      const evidenceUrl = interaction.fields.getTextInputValue("evidence").trim();
      const identity = this.discovery.providerIdentity(record);
      try {
        const id = await createTimelineCorrectionRequest({
          guildId: interaction.guildId,
          provider: identity.provider,
          providerId: identity.providerId,
          entityTitle: titleOf(record),
          sequenceType: mode,
          eventKey: "selected:" + sourceOf(record),
          proposedDate,
          evidenceUrl,
          createdBy: interaction.user.id,
        });
        await interaction.reply({
          content: id ? "Correction suggestion #" + id + " was submitted for this server's moderators. Provider data has not been changed." : "The correction could not be saved.",
          flags: MessageFlags.Ephemeral,
        });
      } catch (error) {
        await interaction.reply({ content: error instanceof Error ? error.message : "The correction could not be saved.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    if (!interaction.customId.startsWith("timeline:search:")) return false;
    const category = interaction.customId.slice("timeline:search:".length) as TimelineCategory;
    const query = interaction.fields.getTextInputValue("query").trim();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const records = await this.discovery.search(query, category);
      if (!records.length) {
        await interaction.editReply({ content: "No matching records were returned by the connected providers. Try a more specific title or another category." });
        return true;
      }
      const token = randomUUID().replaceAll("-", "").slice(0, 12);
      pruneUserGuildSessions(this.sessions);
      this.sessions.set(token, {
        ownerId: interaction.user.id,
        guildId: interaction.guildId ?? "dm",
        records,
        events: new Map(),
        createdAt: Date.now(),
      });
      await interaction.editReply(timelineResultsPayload(token, records));
    } catch (error) {
      await interaction.editReply({ content: error instanceof Error ? error.message : "The selected providers are temporarily unavailable." });
    }
    return true;
  }

  async handleSelect(interaction: StringSelectMenuInteraction): Promise<boolean> {
    if (interaction.customId === "timeline:review-select") {
      if (!interaction.guildId || !canManageGuild(interaction)) {
        await interaction.reply({ content: "Manage Server permission is required to review chronology corrections.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const requestId = interaction.values[0];
      const request = requestId ? await getTimelineCorrectionRequest(interaction.guildId, requestId) : null;
      if (!request || request.status !== "pending") {
        await interaction.reply({ content: "That correction is no longer pending in this server.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (request.created_by === interaction.user.id) {
        await interaction.reply({ content: "You cannot review your own chronology correction.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(reviewCorrectionModal(request));
      return true;
    }
    if (!interaction.customId.startsWith("timeline:select:")) return false;
    const token = interaction.customId.slice("timeline:select:".length);
    const session = this.getSession(token, interaction.user.id, interaction.guildId);
    const index = Number(interaction.values[0]);
    if (!session || !Number.isInteger(index) || !session.records[index]) {
      await interaction.reply({ content: "This Timeline selection expired. Open /timeline again.", flags: MessageFlags.Ephemeral });
      return true;
    }
    await interaction.deferUpdate();
    await interaction.editReply(await this.detailPayload(token, session.records[index]!, "release", interaction.guildId));
    return true;
  }



  private async detailPayload(token: string, record: TimelineRecord, mode: SequenceType, guildId: string | null, requestedPage = 0) {
    const identity = this.discovery.providerIdentity(record);
    const cacheKey = identity.provider + ":" + identity.providerId + ":" + mode;
    const session = this.sessions.get(token);
    const cached = session?.events.get(cacheKey);
    let events: TimelineEvent[] = cached?.events ?? [];
    let usingCachedEvents = cached?.usingCachedEvents ?? false;
    if (!cached) {
      let providerError: unknown = null;
      try {
        events = await this.discovery.buildEvents(record, mode);
      } catch (error) {
        providerError = error;
      }
      if (events.length) {
        await saveTimelineEvents({
          provider: identity.provider,
          providerId: identity.providerId,
          sequenceType: mode,
          events: events.map(item => ({ ...item, sequenceType: mode })),
        });
      } else {
        try {
          events = await listTimelineEvents(identity.provider, identity.providerId, mode);
          usingCachedEvents = events.length > 0;
        } catch (error) {
          if (providerError) throw providerError;
          throw error;
        }
      }
      if (!events.length && providerError) throw providerError;
      session?.events.set(cacheKey, { events, usingCachedEvents });
    }
    const sequenceLabels: Record<SequenceType, string> = {
      release: "Release / broadcast",
      publication: "Publication",
      adaptation: "Adaptations",
      continuity: "Continuity links",
      "in-universe": "In-universe order",
    };
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(titleOf(record).slice(0, 256))
      .setURL(sourceOf(record))
      .setDescription("**Sequence:** " + sequenceLabels[mode] + "\n"
        + "**Source:** " + sourceLabel(record) + "\n"
        + "**Date precision:** dates are shown only as supplied by the source."
        + (usingCachedEvents ? "\n**Data:** cached provider events; live retrieval was unavailable." : ""));
    if (record.kind === "anilist") {
      embed.addFields(
        { name: "Format", value: record.item.format ?? "Unknown", inline: true },
        { name: "Status", value: record.item.status ?? "Unknown", inline: true },
        { name: "Studios", value: record.item.studios.join(", ").slice(0, 900) || "Not supplied", inline: false },
      );
      if (record.item.coverImage) embed.setThumbnail(record.item.coverImage);
    } else if (record.kind === "tmdb") {
      embed.addFields(
        { name: "Category", value: record.category === "movie" ? "Film" : "Television", inline: true },
        { name: "Status", value: record.item.status ?? "Unknown", inline: true },
        { name: "First release", value: dateOf(record).label, inline: true },
      );
      if (record.item.image) embed.setThumbnail(record.item.image);
    } else if (record.kind === "igdb") {
      embed.addFields(
        { name: "Platforms", value: record.item.platforms.slice(0, 8).join(", ") || "Not supplied", inline: false },
        { name: "Developers", value: record.item.developers.slice(0, 5).join(", ") || "Not supplied", inline: true },
        { name: "Publishers", value: record.item.publishers.slice(0, 5).join(", ") || "Not supplied", inline: true },
      );
      if (record.item.image) embed.setThumbnail(record.item.image);
    } else if (record.kind === "google-books") {
      embed.addFields(
        { name: "Publisher", value: record.item.publisher ?? "Unknown", inline: true },
        { name: "ISBN", value: record.item.isbn13 ?? record.item.isbn10 ?? "Not supplied", inline: true },
        { name: "Language", value: record.item.language ?? "Unknown", inline: true },
      );
      if (record.item.image) embed.setThumbnail(record.item.image);
    } else if (record.kind === "open-library") {
      embed.addFields(
        { name: "Authors", value: record.item.authors.join(", ").slice(0, 900) || "Unknown", inline: true },
        { name: "Publishers", value: record.item.publishers.join(", ").slice(0, 900) || "Unknown", inline: true },
        { name: "First published", value: dateOf(record).label, inline: true },
      );
      if (record.item.coverUrl) embed.setThumbnail(record.item.coverUrl);
    } else if (record.kind === "kitsu") {
      embed.addFields(
        { name: "Format", value: record.item.format ?? "Unknown", inline: true },
        { name: "Status", value: record.item.status ?? "Unknown", inline: true },
        { name: "Age rating", value: record.item.ageRating, inline: true },
        { name: "Genres", value: record.item.genres.slice(0, 8).join(", ") || "Not supplied", inline: false },
      );
      if (record.item.image) embed.setThumbnail(record.item.image);
    } else if (record.kind === "mangadex") {
      embed.addFields(
        { name: "Authors", value: record.item.authors.slice(0, 5).join(", ") || "Unknown", inline: true },
        { name: "Artists", value: record.item.artists.slice(0, 5).join(", ") || "Unknown", inline: true },
        { name: "Status", value: record.item.status ?? "Unknown", inline: true },
        { name: "Language", value: record.item.originalLanguage ?? "Unknown", inline: true },
        { name: "Publication year", value: record.item.year ? String(record.item.year) : "Not supplied", inline: true },
      );
      if (record.item.coverUrl) embed.setThumbnail(record.item.coverUrl);
    } else if (record.kind === "external") {
      embed.setDescription(record.item.summary ?? "The provider returned a source-linked record without a description.");
      embed.addFields(
        { name: "Source", value: record.item.sourceName, inline: true },
        { name: "Category", value: record.item.category, inline: true },
        { name: "Provider ID", value: record.item.providerId.slice(0, 100), inline: true },
        { name: "Date", value: dateOf(record).label, inline: true },
        ...(record.item.attribution ? [{ name: "Attribution", value: record.item.attribution, inline: false }] : []),
      );
    } else if (record.kind === "wikidata") {
      embed.addFields(
        { name: "Wikidata ID", value: record.item.id, inline: true },
        { name: "Description", value: record.item.description ?? "Not supplied", inline: false },
        { name: "Date", value: "No calendar date supplied", inline: true },
      );
    } else if (record.kind === "anilist-creator") {
      embed.addFields(
        { name: "Occupations", value: record.item.occupations.slice(0, 6).join(", ") || "Not supplied", inline: true },
        { name: "Active years", value: record.item.yearsActive.slice(0, 12).join(", ") || "Not supplied", inline: true },
        { name: "AniList credits", value: String(record.item.media.length), inline: true },
      );
      if (record.item.image) embed.setThumbnail(record.item.image);
    } else if (record.kind === "tmdb-person") {
      embed.addFields({ name: "Profile", value: "TMDB person record", inline: true });
      if (record.item.image) embed.setThumbnail(record.item.image);
    } else if (record.kind === "anilist-studio") {
      embed.addFields(
        { name: "Studio type", value: record.item.isAnimationStudio ? "Animation studio" : "Studio", inline: true },
        { name: "Roles", value: record.item.roles.slice(0, 6).join(", ") || "Not supplied", inline: true },
        { name: "Active years", value: record.item.yearsActive.slice(0, 12).join(", ") || "Not supplied", inline: true },
        { name: "AniList credits", value: String(record.item.works.length), inline: true },
      );
      if (record.item.image) embed.setThumbnail(record.item.image);
    } else if (record.kind === "tmdb-organization") {
      embed.addFields(
        { name: "Organization type", value: record.item.kind === "network" ? "Television network" : "Production company", inline: true },
        { name: "Headquarters", value: record.item.headquarters ?? "Not supplied", inline: true },
        { name: "Country", value: record.item.originCountry ?? "Not supplied", inline: true },
        { name: "Parent company", value: record.item.parentCompany?.name ?? "Not supplied", inline: true },
        ...(record.item.homepage ? [{ name: "Website", value: record.item.homepage.slice(0, 900), inline: false }] : []),
      );
      if (record.item.logo) embed.setThumbnail(record.item.logo);
    } else if (record.kind === "igdb-company") {
      embed.addFields(
        { name: "Company profile", value: "Developer and publisher credits from IGDB.", inline: false },
        { name: "Websites", value: record.item.websites.slice(0, 4).map(url => "<" + url + ">").join("\n").slice(0, 900) || "Not supplied", inline: false },
      );
      if (record.item.logo) embed.setThumbnail(record.item.logo);
    } else {
      embed.addFields(
        { name: "Artist type", value: record.item.type ?? "Unknown", inline: true },
        { name: "Origin", value: [record.item.beginArea, record.item.country].filter(Boolean).join(", ") || "Unknown", inline: true },
        { name: "Active since", value: dateOf(record).label, inline: true },
      );
    }
    const eventPage = paginateTimelineEvents(events, requestedPage, 8);
    const eventFields = eventPage.items.map(item => ({
      name: ((item.date.label === "Date not supplied" ? "Undated" : item.date.label) + " · " + item.title.slice(0, 200)).slice(0, 256),
      value: [
        item.eventType.slice(0, 120),
        item.region ? "Region: " + item.region.slice(0, 60) : null,
        item.platform ? "Platform: " + item.platform.slice(0, 60) : null,
        "[" + item.sourceName.slice(0, 60) + "](" + item.sourceUrl + ")",
      ].filter((part): part is string => part !== null).join(" · ").slice(0, 1_024),
      inline: false,
    }));
    if (eventFields.length) {
      embed.addFields(...eventFields);
    } else {
      embed.addFields({
        name: "No verified events for this sequence",
        value: "The connected providers do not establish this sequence for the selected work.",
        inline: false,
      });
    }
    embed.addFields({
      name: "Related commands",
      value: record.category === "organization"
        ? "Use /industry for the wider organization directory and provider relationships."
        : record.category === "creator"
          ? "Use /discover to explore credited works and /archive for community-curated references."
          : "Use /discover for media details and recommendations, or /archive for community-curated records.",
      inline: false,
    });
    const referenceCategories = record.kind === "tmdb"
        ? ["screen", "franchise-wiki", "knowledge"] as const
        : record.kind === "igdb"
          ? ["franchise-wiki", "knowledge"] as const
          : record.kind === "google-books" || record.kind === "open-library"
            ? ["books-comics", "chronology"] as const
            : record.kind === "musicbrainz"
              ? ["music"] as const
              : record.kind === "external"
                ? record.item.category === "screen" ? ["screen", "franchise-wiki", "knowledge"] as const
                  : record.item.category === "book" ? ["books-comics", "chronology"] as const
                    : record.item.category === "music" ? ["music"] as const
                      : ["anime-manga", "chronology", "franchise-wiki"] as const
                : ["anime-manga", "chronology", "franchise-wiki"] as const;
    const references = getMediaSourceResearchLinks(titleOf(record), referenceCategories)
      .filter(source => source.url)
      .slice(0, 6);
    if (references.length) {
      embed.addFields({
        name: "Additional source references",
        value: references.map(source => "[" + source.name + "](" + source.url + ") · " + source.status).join("\n").slice(0, 1_000),
        inline: false,
      });
    }
    if (guildId) {
      const corrections = await listApprovedTimelineCorrections({
        guildId,
        provider: identity.provider,
        providerId: identity.providerId,
        sequenceType: mode,
        eventKey: "selected:" + sourceOf(record),
      });
      if (corrections.length) {
        embed.addFields({
          name: "Guild-reviewed date corrections",
          value: corrections.map(item => item.proposed_value + " · [Evidence](" + item.evidence_url + ")").join("\n").slice(0, 900),
          inline: false,
        });
      }
    }
    if (events.length) embed.setFooter({ text: events.length + " event(s) · Page " + (eventPage.page + 1) + "/" + eventPage.pageCount + " · Provider records, not an asserted universal canon order" });
    const buttons = [
      ["Release", "release"], ["Publication", "publication"], ["Adaptation", "adaptation"],
      ["Continuity", "continuity"], ["In-universe", "in-universe"],
    ].map(([label, value]) => new ButtonBuilder()
      .setCustomId("timeline:view:" + token + ":" + valueOfIndex(record, this.getTokenRecordIndex(token, record)) + "-" + value)
      .setLabel(label!)
      .setStyle(value === mode ? ButtonStyle.Primary : ButtonStyle.Secondary));
    const components: ActionRowBuilder<ButtonBuilder>[] = [];
    for (let i = 0; i < buttons.length; i += 5) components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(i, i + 5)));
    if (eventPage.pageCount > 1) {
      const index = this.getTokenRecordIndex(token, record);
      components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("timeline:page:" + token + ":" + index + "-" + mode + "-" + (eventPage.page - 1))
          .setLabel("Previous events").setStyle(ButtonStyle.Secondary).setDisabled(eventPage.page === 0),
        new ButtonBuilder().setCustomId("timeline:page:" + token + ":" + index + "-" + mode + "-" + eventPage.page)
          .setLabel((eventPage.page + 1) + " / " + eventPage.pageCount).setStyle(ButtonStyle.Secondary).setDisabled(true),
        new ButtonBuilder().setCustomId("timeline:page:" + token + ":" + index + "-" + mode + "-" + (eventPage.page + 1))
          .setLabel("Next events").setStyle(ButtonStyle.Secondary).setDisabled(eventPage.page + 1 >= eventPage.pageCount),
      ));
    }
    const actions = new ActionRowBuilder<ButtonBuilder>();
    if (record.category !== "creator" && record.category !== "organization") {
      actions.addComponents(
        new ButtonBuilder().setCustomId("timeline:correct:" + token + ":" + this.getTokenRecordIndex(token, record) + "-" + mode)
          .setLabel("Suggest correction").setStyle(ButtonStyle.Secondary),
      );
    }
    actions.addComponents(new ButtonBuilder().setCustomId("timeline:home").setLabel("Timeline home").setStyle(ButtonStyle.Secondary));
    components.push(actions);
    return { embeds: [embed], components };
  }





  private getSession(token: string, ownerId: string, guildId: string | null): TimelineSession | null {
    return getUserGuildSession(this.sessions, token, ownerId, guildId);
  }

  private getTokenRecordIndex(token: string, record: TimelineRecord): number {
    return this.sessions.get(token)?.records.indexOf(record) ?? -1;
  }
}

function valueOfIndex(record: TimelineRecord, index: number): string {
  return String(Math.max(0, index));
}
