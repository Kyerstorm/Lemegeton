import { COMMAND_METADATA } from "../../helpers/commands/metadata.js";
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  FileUploadBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  RoleSelectMenuBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChannelSelectMenuInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
  type RoleSelectMenuInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { randomUUID } from "node:crypto";
import { query } from "../utility/database/libsql/database.js";
import { logger } from "../../helpers/runtime/logger.js";
import { emoji, providerEmoji } from "../../helpers/emoji.js";
import { EMBED_COLOURS } from "../../helpers/embeds/core.js";
import { setProviderFooter } from "../../helpers/embeds/discord.js";
import type { FeatureCommand } from "../../helpers/commands/command.js";
import type { BotConfig } from "../../helpers/runtime/config.js";
import { MusicDiscovery, type MusicReleaseType } from "../../helpers/integration/music/music-discovery.js";
import { findAlbumLinks } from "../../helpers/integration/music/album-links.js";
import { findAlbumReviews } from "../../helpers/integration/music/album-reviews.js";
import { albumLinkRows, albumRatingsPayload } from "../../helpers/embeds/album-presenter.js";
import {
  createAlbumLookupSession,
  getAlbumLookupSession,
  saveAlbumLookupReviews,
} from "../../helpers/media/album-sessions.js";
import {
  classifyArchiveUpload,
  downloadArchiveUpload,
  stripArchiveImageMetadata,
} from "../../helpers/storage/media-storage.js";
import {
  addMusicTracker,
  cleanMusicText,
  deleteMusicTracker,
  getMusicRuntime,
  getMusicTracker,
  listMusicTrackers,
  isMusicReleaseKind,
  musicReleaseKey,
  normalizeMusicReleaseTypes,
  providerName,
  updateMusicTracker,
  type MusicReleaseKind,
  type MusicProvider,
  type MusicTracker,
} from "../../helpers/integration/music/music.js";

type MusicPayload = {
  embeds: EmbedBuilder[];
  components: (
    | ActionRowBuilder<ButtonBuilder>
    | ActionRowBuilder<StringSelectMenuBuilder>
    | ActionRowBuilder<ChannelSelectMenuBuilder>
    | ActionRowBuilder<RoleSelectMenuBuilder>
  )[];
  allowedMentions: { parse: [] };
};

type MusicInteraction =
  | ChatInputCommandInteraction
  | ButtonInteraction
  | ChannelSelectMenuInteraction
  | RoleSelectMenuInteraction
  | StringSelectMenuInteraction
  | ModalSubmitInteraction;

type ReleaseRadarFilter = "all" | "album" | "ep" | "single";

function isReleaseRadarFilter(value: string): value is ReleaseRadarFilter {
  return value === "all" || value === "album" || value === "ep" || value === "single";
}

function button(customId: string, label: string, style: ButtonStyle, disabled = false): ButtonBuilder {
  const icon = customId.includes("remove") ? emoji.warning
    : customId.includes("album-links") ? emoji.album
      : customId.includes("album-ratings") ? emoji.ratings
        : customId.includes("album-similar") ? emoji.similar
          : customId.includes("test") ? emoji.refresh
      : customId.includes("pause") ? emoji.pause
        : customId.includes("resume") ? emoji.check
          : customId.includes("add") ? emoji.upload
            : customId.includes("list") || customId.includes("home") ? emoji.music : null;
  const result = new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style).setDisabled(disabled);
  if (icon) result.setEmoji(icon);
  return result;
}

function safeProviderLink(value: string | null, domain: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === domain || url.hostname.endsWith("." + domain))
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function providerNames(providers: MusicProvider[]): string {
  return providers.map(provider => providerEmoji(providerName(provider)) + " " + providerName(provider)).join(" · ") || "No provider matched";
}

function relativeTimestamp(value: string | null, fallback: string): string {
  if (!value) return fallback;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? "<t:" + Math.floor(parsed / 1000) + ":R>" : fallback;
}

function releaseTypeLabel(type: MusicReleaseKind): string {
  const labels: Record<MusicReleaseKind, string> = {
    album: "Albums",
    ep: "EPs",
    single: "Singles",
    compilation: "Compilations",
    track: "Tracks",
    video: "Videos",
  };
  return labels[type];
}

function addArtistModal(channelId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("music:add-submit:" + channelId)
    .setTitle("Track an artist")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("artist")
          .setLabel("Artist name or provider profile URL")
          .setPlaceholder("Artist name, Spotify artist URL, YouTube channel or SoundCloud profile")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(200),
      ),
    );
}

function exploreArtistModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("music:explore-submit")
    .setTitle("Explore an artist")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("artist")
          .setLabel("Artist or band name")
          .setPlaceholder("Search MusicBrainz artist catalogue")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(100),
      ),
    );
}

function albumLinksModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("music:album-links")
    .setTitle("Find album destinations")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Album name")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("album_name")
            .setStyle(TextInputStyle.Short)
            .setMaxLength(200)
            .setRequired(true)
            .setPlaceholder("Album title"),
        ),
      new LabelBuilder()
        .setLabel("Album cover")
        .setDescription("Upload one image. The image is re-encoded before it is attached.")
        .setFileUploadComponent(
          new FileUploadBuilder().setCustomId("album_cover").setRequired(true).setMinValues(1).setMaxValues(1),
        ),
    );
}

function removeConfirmation(tracker: MusicTracker): MusicPayload {
  const embed = new EmbedBuilder()
    .setColor(EMBED_COLOURS.danger)
    .setTitle(emoji.warning + " Remove music tracker?")
    .setDescription(
      "Remove **" + cleanMusicText(tracker.artist_name, 180) + "** from this server?\n\n" +
      "This also deletes its stored release history. Existing Discord messages are not removed.",
    )
    .addFields({ name: "Tracker", value: tracker.id });
  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        button("music:remove-confirm:" + tracker.id, "Confirm removal", ButtonStyle.Danger),
        button("music:remove-cancel:" + tracker.id, "Cancel", ButtonStyle.Secondary),
      ),
    ],
    allowedMentions: { parse: [] },
  };
}

export class MusicCommand implements FeatureCommand {
  readonly data = new SlashCommandBuilder()
    .setName(COMMAND_METADATA.music.name)
    .setDescription("Explore artists, releases, ratings and live music, and track new releases.");

  private readonly config: BotConfig;
  private readonly runtime;
  private readonly discovery: MusicDiscovery;

  constructor(config: BotConfig) {
    this.config = config;
    this.runtime = getMusicRuntime(config);
    this.discovery = new MusicDiscovery(config);
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guildId) {
      await interaction.reply({ content: "Music tracking is only available inside a server.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.reply({ ...await this.homePayload(interaction.guildId), flags: MessageFlags.Ephemeral });
  }

  async handleButton(interaction: ButtonInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("music:")) return false;
    if (!interaction.guildId) {
      await interaction.reply({ content: "Music browsing and tracking are available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }

    const [, action, trackerId] = interaction.customId.split(":");
    const managementActions = new Set([
      "add", "list", "pause", "resume", "remove", "remove-confirm", "remove-cancel", "test", "settings", "details",
    ]);
    if (action && managementActions.has(action) && !this.canManage(interaction)) {
      await interaction.reply({ content: "Manage Server permission is required to manage music trackers.", flags: MessageFlags.Ephemeral });
      return true;
    }
    if (action === "home") {
      await interaction.update(await this.homePayload(interaction.guildId));
      return true;
    }
    if (action === "add") {
      await interaction.update(this.addChannelPayload());
      return true;
    }
    if (action === "list") {
      await interaction.update(await this.listPayload(interaction.guildId));
      return true;
    }
    if (action === "settings" && trackerId) {
      const tracker = await getMusicTracker(interaction.guildId, trackerId);
      await interaction.update(tracker ? this.settingsPayload(tracker) : this.notFoundPayload());
      return true;
    }
    if (action === "details" && trackerId) {
      const tracker = await getMusicTracker(interaction.guildId, trackerId);
      await interaction.update(tracker ? await this.detailsPayload(tracker) : this.notFoundPayload());
      return true;
    }
    if (action === "explore") {
      await interaction.showModal(exploreArtistModal());
      return true;
    }
    if (action === "charts") {
      await interaction.update(this.chartsMenuPayload());
      return true;
    }
    if (action === "chart-artists" || action === "chart-tracks") {
      await interaction.deferUpdate();
      try {
        await interaction.editReply(await this.chartPayload(action === "chart-artists" ? "artists" : "tracks"));
      } catch (error) {
        await interaction.editReply({ content: error instanceof Error ? error.message : "The music chart is temporarily unavailable." });
      }
      return true;
    }
    if (action === "artist" && trackerId) {
      await interaction.deferUpdate();
      await interaction.editReply(await this.artistPayload(trackerId));
      return true;
    }
    if (action === "discography" && trackerId) {
      await interaction.deferUpdate();
      const offset = Number(interaction.customId.split(":")[3] ?? "0");
      await interaction.editReply(await this.discographyPayload(trackerId, Number.isFinite(offset) ? offset : 0));
      return true;
    }
    if (action === "radar" && trackerId) {
      const parts = interaction.customId.split(":");
      const requestedFilter = parts[3] ?? "";
      const filter: ReleaseRadarFilter = isReleaseRadarFilter(requestedFilter) ? requestedFilter : "all";
      const offset = Number(parts[4] ?? "0");
      await interaction.deferUpdate();
      try {
        await interaction.editReply(await this.releaseRadarPayload(
          trackerId,
          filter,
          Number.isSafeInteger(offset) ? offset : 0,
        ));
      } catch (error) {
        logger.warn("Music release radar lookup failed", {
          guildId: interaction.guildId,
          reason: error instanceof Error ? error.message : "Unknown error",
        });
        await interaction.editReply({
          content: error instanceof Error ? error.message : "Release Radar is temporarily unavailable.",
        });
      }
      return true;
    }
    if (action === "setlists" && trackerId) {
      await interaction.deferUpdate();
      try {
        await interaction.editReply(await this.setlistsPayload(trackerId));
      } catch (error) {
        await interaction.editReply({ content: error instanceof Error ? error.message : "Concert setlists are temporarily unavailable." });
      }
      return true;
    }
    if (action === "album-links") {
      await interaction.showModal(albumLinksModal());
      return true;
    }
    if (action === "album-ratings" && trackerId) {
      await interaction.deferUpdate();
      try {
        const session = getAlbumLookupSession(trackerId, interaction.guildId, interaction.user.id);
        if (!session?.artist) {
          await interaction.editReply({ content: "That album lookup has expired or its artist could not be verified. Search for the album again." });
          return true;
        }
        if (!session.reviews) {
          const reviews = await findAlbumReviews(session.title, session.artist, {
            guildId: interaction.guildId,
            userId: interaction.user.id,
          });
          saveAlbumLookupReviews(session.id, reviews);
        }
        const refreshed = getAlbumLookupSession(trackerId, interaction.guildId, interaction.user.id);
        if (!refreshed?.reviews) {
          await interaction.editReply({ content: "The album review lookup expired. Search for the album again." });
          return true;
        }
        const page = Number(interaction.customId.split(":")[3] ?? "0");
        await interaction.editReply(albumRatingsPayload(refreshed.reviews, refreshed.id,
          Number.isSafeInteger(page) ? page : 0, "music"));
      } catch (error) {
        logger.warn("Music album ratings lookup failed", {
          guildId: interaction.guildId,
          reason: error instanceof Error ? error.message : "Unknown error",
        });
        await interaction.editReply({ content: error instanceof Error ? error.message : "Album ratings are temporarily unavailable." });
      }
      return true;
    }
    if (action === "album-similar" && trackerId) {
      await interaction.deferUpdate();
      try {
        const session = getAlbumLookupSession(trackerId, interaction.guildId, interaction.user.id);
        if (!session?.artist) {
          await interaction.editReply({ content: "That album lookup has expired or its artist could not be verified. Search for the album again." });
          return true;
        }
        const similar = await this.discovery.similarMusic(session.artist, session.title);
        const trackLines = similar.tracks.map(track =>
          "• [" + cleanMusicText(track.title, 100) + " — " + cleanMusicText(track.artist, 100) + "](" + track.url + ")",
        );
        const albumLines = similar.albums.map(album =>
          "• [" + cleanMusicText(album.title, 100) + " — " + cleanMusicText(album.artist, 100) + "](" + album.url + ")" +
          (album.sharedTags.length ? "\n  Shared tags: " + album.sharedTags.map(tag => cleanMusicText(tag, 50)).join(", ") : ""),
        );
        const embed = new EmbedBuilder()
          .setColor(EMBED_COLOURS.primary)
          .setTitle(emoji.similar + " Similar music · " + cleanMusicText(session.title, 140))
          .setDescription("Last.fm listening-data recommendations for **" + cleanMusicText(session.artist, 140) +
            "**. Related albums are ranked by overlapping Last.fm tags, not an album-similarity score.")
          .addFields(
            { name: "Similar tracks", value: trackLines.join("\n").slice(0, 1_000) || "No similar tracks were returned.", inline: false },
            { name: "Related albums · shared tags", value: albumLines.join("\n").slice(0, 1_000) || "No related albums were returned for this album's tags.", inline: false },
          )
          .setFooter({ text: "Source: Last.fm · Recommendations reflect provider data" });
        await interaction.editReply({
          embeds: [embed],
          components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
            button("music:album-ratings:" + trackerId + ":0", "Ratings & critics", ButtonStyle.Secondary),
            button("music:album-links", "Find another album", ButtonStyle.Primary),
            button("music:home", "Music home", ButtonStyle.Secondary),
          )],
          allowedMentions: { parse: [] },
        });
      } catch (error) {
        logger.warn("Music similarity lookup failed", {
          guildId: interaction.guildId,
          reason: error instanceof Error ? error.message : "Unknown error",
        });
        await interaction.editReply({ content: error instanceof Error ? error.message : "Similar music is temporarily unavailable." });
      }
      return true;
    }
    if (!trackerId) return false;

    if (action === "test") {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const tracker = await getMusicTracker(interaction.guildId, trackerId);
      if (!tracker) {
        await interaction.editReply({ content: "That tracker no longer exists." });
        return true;
      }
      const releases = await this.runtime.latest(tracker);
      const release = releases[0];
      if (!release) {
        await interaction.editReply({
          embeds: [new EmbedBuilder().setColor(EMBED_COLOURS.warning).setTitle(emoji.info + " No release found").setDescription(
            "None of the linked providers returned a recent release. The tracker remains unchanged.",
          )],
        });
        return true;
      }
      const embed = new EmbedBuilder()
        .setColor(EMBED_COLOURS.primary)
        .setTitle(emoji.music + " Latest release preview")
        .setDescription("## " + cleanMusicText(release.title, 250))
        .addFields(
          { name: "Artist", value: cleanMusicText(release.artist, 200), inline: true },
          { name: "Platform", value: providerName(release.provider), inline: true },
          { name: "Release", value: "[Open release](" + release.url + ")", inline: true },
        )
        .setURL(release.url);
      setProviderFooter(embed, providerName(release.provider), "Latest release");
      if (release.release_date) embed.addFields({ name: "Released", value: cleanMusicText(release.release_date, 100), inline: true });
      if (release.image_url) embed.setThumbnail(release.image_url);
      await interaction.editReply({ embeds: [embed] });
      return true;
    }

    if (action === "pause" || action === "resume") {
      const tracker = await getMusicTracker(interaction.guildId, trackerId);
      if (!tracker) {
        await interaction.update(this.notFoundPayload());
        return true;
      }
      tracker.enabled = action === "resume";
      await updateMusicTracker(tracker);
      await this.audit(interaction, "music." + action, "tracker=" + tracker.id + ";artist=" + tracker.artist_name);
      await interaction.update(await this.detailsPayload(tracker));
      return true;
    }

    if (action === "remove") {
      const tracker = await getMusicTracker(interaction.guildId, trackerId);
      await interaction.update(tracker ? removeConfirmation(tracker) : this.notFoundPayload());
      return true;
    }

    if (action === "remove-confirm") {
      const removed = await deleteMusicTracker(interaction.guildId, trackerId);
      if (removed) await this.audit(interaction, "music.remove", "tracker=" + trackerId);
      await interaction.update({
        embeds: [new EmbedBuilder()
          .setColor(removed ? EMBED_COLOURS.success : EMBED_COLOURS.warning)
          .setTitle((removed ? emoji.success : emoji.warning) + " " + (removed ? "Tracker removed" : "Tracker already removed"))
          .setDescription(removed ? "The tracker and its stored release history were deleted." : "That tracker no longer exists.")],
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button("music:list", "Back to trackers", ButtonStyle.Secondary))],
        allowedMentions: { parse: [] },
      });
      return true;
    }

    if (action === "remove-cancel") {
      const tracker = await getMusicTracker(interaction.guildId, trackerId);
      await interaction.update(tracker ? await this.detailsPayload(tracker) : this.notFoundPayload());
      return true;
    }
    return false;
  }

  async handleSelect(
    interaction: StringSelectMenuInteraction | ChannelSelectMenuInteraction | RoleSelectMenuInteraction,
  ): Promise<boolean> {
    if (!interaction.customId.startsWith("music:")) return false;
    if (!interaction.guildId) {
      await interaction.reply({ content: "Music browsing and tracking are available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }

    const trackerSettingsSelect = interaction.customId.startsWith("music:release-types:")
      || interaction.customId.startsWith("music:notification-mode:")
      || interaction.customId.startsWith("music:mention-mode:");
    if ((interaction.isChannelSelectMenu() || interaction.isRoleSelectMenu() || trackerSettingsSelect
      || interaction.customId === "music:tracker-select") && !this.canManage(interaction)) {
      await interaction.reply({ content: "Manage Server permission is required to manage music trackers.", flags: MessageFlags.Ephemeral });
      return true;
    }

    if (interaction.isRoleSelectMenu() && interaction.customId.startsWith("music:mention-role:")) {
      const trackerId = interaction.customId.slice("music:mention-role:".length);
      const roleId = interaction.values[0];
      if (!/^[0-9a-f-]{36}$/i.test(trackerId) || !roleId || !interaction.guild) {
        await interaction.reply({ content: "That role selection is invalid. Open tracker settings and try again.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const tracker = await getMusicTracker(interaction.guildId, trackerId);
      if (!tracker) {
        await interaction.update(this.notFoundPayload());
        return true;
      }
      const role = await interaction.guild.roles.fetch(roleId).catch(() => null);
      if (!role || role.id === interaction.guild.id || role.managed || !role.mentionable) {
        await interaction.reply({
          content: "Choose an existing, non-managed server role that is marked mentionable. The @everyone role cannot be used.",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      tracker.mention_mode = "role";
      tracker.mention_user_id = null;
      tracker.mention_role_id = role.id;
      await updateMusicTracker(tracker);
      await this.audit(interaction, "music.settings.mention-role", "tracker=" + tracker.id + ";role=" + role.id);
      await interaction.update(this.settingsPayload(tracker));
      return true;
    }

    if (interaction.isChannelSelectMenu() && interaction.customId === "music:add-channel") {
      const channelId = interaction.values[0];
      if (!channelId || !/^\d{17,20}$/.test(channelId)) {
        await interaction.reply({ content: "Select a valid text channel.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(addArtistModal(channelId));
      return true;
    }

    if (interaction.isStringSelectMenu() && interaction.customId === "music:artist-select") {
      const artistId = interaction.values[0];
      if (!artistId) {
        await interaction.reply({ content: "Select an artist to explore.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.deferUpdate();
      await interaction.editReply(await this.artistPayload(artistId));
      return true;
    }

    if (interaction.isStringSelectMenu() && interaction.customId.startsWith("music:radar-filter:")) {
      const artistId = interaction.customId.slice("music:radar-filter:".length);
      const filterValue = interaction.values[0] ?? "";
      if (!/^[0-9a-f-]{36}$/i.test(artistId) || !isReleaseRadarFilter(filterValue)) {
        await interaction.reply({ content: "That Release Radar filter is invalid. Open the artist again.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.deferUpdate();
      try {
        await interaction.editReply(await this.releaseRadarPayload(artistId, filterValue, 0));
      } catch (error) {
        await interaction.editReply({ content: error instanceof Error ? error.message : "Release Radar is temporarily unavailable." });
      }
      return true;
    }

    if (interaction.isStringSelectMenu() && interaction.customId.startsWith("music:release-types:")) {
      const trackerId = interaction.customId.slice("music:release-types:".length);
      if (!/^[0-9a-f-]{36}$/i.test(trackerId)
        || !interaction.values.length
        || interaction.values.some(value => !isMusicReleaseKind(value))) {
        await interaction.reply({ content: "Select at least one valid release type and try again.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const tracker = await getMusicTracker(interaction.guildId, trackerId);
      if (!tracker) {
        await interaction.update(this.notFoundPayload());
        return true;
      }
      tracker.release_types = normalizeMusicReleaseTypes(interaction.values);
      await updateMusicTracker(tracker);
      await this.audit(interaction, "music.settings.release-types", "tracker=" + tracker.id + ";types=" + tracker.release_types.join(","));
      await interaction.update(this.settingsPayload(tracker));
      return true;
    }

    if (interaction.isStringSelectMenu() && interaction.customId.startsWith("music:notification-mode:")) {
      const trackerId = interaction.customId.slice("music:notification-mode:".length);
      const selected = interaction.values[0];
      if (!/^[0-9a-f-]{36}$/i.test(trackerId) || (selected !== "individual" && selected !== "digest")) {
        await interaction.reply({ content: "That notification mode is invalid. Open tracker settings and try again.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const tracker = await getMusicTracker(interaction.guildId, trackerId);
      if (!tracker) {
        await interaction.update(this.notFoundPayload());
        return true;
      }
      tracker.notification_mode = selected;
      await updateMusicTracker(tracker);
      await this.audit(interaction, "music.settings.notification-mode", "tracker=" + tracker.id + ";mode=" + selected);
      await interaction.update(this.settingsPayload(tracker));
      return true;
    }

    if (interaction.isStringSelectMenu() && interaction.customId.startsWith("music:mention-mode:")) {
      const trackerId = interaction.customId.slice("music:mention-mode:".length);
      const selected = interaction.values[0];
      if (!/^[0-9a-f-]{36}$/i.test(trackerId) || (selected !== "none" && selected !== "user" && selected !== "role")) {
        await interaction.reply({ content: "That mention mode is invalid. Open tracker settings and try again.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const tracker = await getMusicTracker(interaction.guildId, trackerId);
      if (!tracker) {
        await interaction.update(this.notFoundPayload());
        return true;
      }
      tracker.mention_mode = selected;
      tracker.mention_user_id = selected === "user" ? tracker.created_by : null;
      if (selected !== "role") tracker.mention_role_id = null;
      await updateMusicTracker(tracker);
      await this.audit(interaction, "music.settings.mention-mode", "tracker=" + tracker.id + ";mode=" + selected);
      await interaction.update(this.settingsPayload(tracker));
      return true;
    }

    if (interaction.isStringSelectMenu() && interaction.customId === "music:tracker-select") {
      const trackerId = interaction.values[0];
      if (!trackerId) {
        await interaction.reply({ content: "Select a tracker to manage.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const tracker = await getMusicTracker(interaction.guildId, trackerId);
      await interaction.update(tracker ? await this.detailsPayload(tracker) : this.notFoundPayload());
      return true;
    }
    return false;
  }

  async handleModal(interaction: ModalSubmitInteraction): Promise<boolean> {
    if (interaction.customId === "music:explore-submit") {
      if (!interaction.guildId) {
        await interaction.reply({ content: "Music discovery is available inside a server.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const queryText = interaction.fields.getTextInputValue("artist").trim();
      if (!queryText || queryText.length > 100) {
        await interaction.editReply({ content: "Enter an artist name up to 100 characters." });
        return true;
      }
      try {
        const artists = await this.discovery.searchArtists(queryText);
        if (!artists.length) {
          await interaction.editReply({ content: "No matching artists were found in MusicBrainz." });
          return true;
        }
        const select = new StringSelectMenuBuilder()
          .setCustomId("music:artist-select")
          .setPlaceholder("Choose an artist")
          .setMinValues(1)
          .setMaxValues(1)
          .addOptions(artists.map(artist => ({
            label: artist.name.slice(0, 100),
            description: [artist.type, artist.country, artist.disambiguation].filter(Boolean).join(" · ").slice(0, 100) || "MusicBrainz artist",
            value: artist.id,
          })));
        const embed = new EmbedBuilder()
          .setColor(EMBED_COLOURS.primary)
          .setTitle(emoji.music + " Artist results")
          .setDescription("Choose the correct artist. Disambiguation and origin are included when available.")
          .setFooter({ text: "Source: MusicBrainz" });
        await interaction.editReply({
          embeds: [embed],
          components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
          allowedMentions: { parse: [] },
        });
      } catch (error) {
        await interaction.editReply({ content: error instanceof Error ? error.message : "MusicBrainz search is temporarily unavailable." });
      }
      return true;
    }
    if (interaction.customId === "music:album-links") {
      if (!interaction.guildId) {
        await interaction.reply({ content: "Album discovery is available inside a server.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      try {
        const albumName = cleanMusicText(interaction.fields.getTextInputValue("album_name"), 200);
        if (!albumName) throw new Error("Enter an album name.");
        const uploaded = interaction.fields.getUploadedFiles("album_cover", true).first();
        if (!uploaded) throw new Error("Upload one album cover image.");
        const upload = {
          name: uploaded.name,
          contentType: uploaded.contentType ?? "application/octet-stream",
          bytes: await downloadArchiveUpload(uploaded.url),
        };
        const classification = classifyArchiveUpload("album-links", upload);
        if (classification.kind !== "image") throw new Error("Album covers must be image files.");
        const coverBytes = await stripArchiveImageMetadata(upload.bytes, classification.contentType);
        const coverName = "album-cover" + classification.extension;
        const result = await findAlbumLinks(albumName, this.config, {
          guildId: interaction.guildId,
          userId: interaction.user.id,
        });
        const session = createAlbumLookupSession({
          guildId: interaction.guildId,
          userId: interaction.user.id,
          title: result.title,
          artist: result.artist,
          links: result,
        });
        const embed = new EmbedBuilder()
          .setColor(EMBED_COLOURS.primary)
          .setTitle(cleanMusicText(result.title, 250))
          .setImage("attachment://" + coverName)
          .setFooter({ text: "Album links · Verified album-specific destinations" });
        if (result.artist) embed.setDescription("Artist · " + cleanMusicText(result.artist, 250));
        const rows = albumLinkRows(result.links);
        rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId("music:album-ratings:" + session.id + ":0")
            .setLabel("Ratings & critics")
            .setEmoji(emoji.ratings)
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(!result.artist),
          new ButtonBuilder()
            .setCustomId("music:album-similar:" + session.id)
            .setLabel("Similar music")
            .setEmoji(emoji.similar)
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(!result.artist || !this.discovery.providerStatus().lastfm),
        ));
        await interaction.editReply({
          content: result.links.length
            ? "Verified " + result.links.length + " album destinations for **" + cleanMusicText(result.title, 180) + "**."
            : "No matching album pages could be verified for **" + cleanMusicText(result.title, 180) + "**. No generic platform homepages were added.",
          embeds: [embed],
          files: [new AttachmentBuilder(coverBytes, { name: coverName })],
          components: rows,
          allowedMentions: { parse: [] },
        });
      } catch (error) {
        logger.warn("Music album link lookup failed", {
          guildId: interaction.guildId,
          reason: error instanceof Error ? error.message : "Unknown error",
        });
        await interaction.editReply({ content: error instanceof Error ? error.message : "Album links are temporarily unavailable." });
      }
      return true;
    }
    if (!interaction.customId.startsWith("music:add-submit:")) return false;
    if (!this.canManage(interaction) || !interaction.guildId || !interaction.guild) {
      await interaction.reply({ content: "Manage Server permission is required to manage music trackers.", flags: MessageFlags.Ephemeral });
      return true;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const channelId = interaction.customId.slice("music:add-submit:".length);
    const artist = interaction.fields.getTextInputValue("artist").trim();
    if (!artist || artist.length > 200) {
      await interaction.editReply({ content: "Enter an artist name or a supported provider profile URL." });
      return true;
    }

    const channel = await interaction.guild.channels.fetch(channelId).catch(() => null);
    if (!channel || channel.type !== ChannelType.GuildText) {
      await interaction.editReply({ content: "That announcement channel is unavailable. Start again and choose another text channel." });
      return true;
    }
    const botMember = await interaction.guild.members.fetchMe();
    const permissions = channel.permissionsFor(botMember);
    const required = [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.EmbedLinks,
    ];
    const missing = required.filter(permission => !permissions?.has(permission));
    if (missing.length) {
      await interaction.editReply({ content: "I cannot publish releases in that channel. Grant View Channel, Send Messages and Embed Links, then try again." });
      return true;
    }

    if ((await listMusicTrackers(interaction.guildId)).length >= 25) {
      await interaction.editReply({ content: "This server has reached its limit of 25 music trackers. Remove one before adding another." });
      return true;
    }

    const resolved = await this.runtime.resolveArtist(artist);
    if (!resolved.providers.length) {
      const status = this.runtime.providerStatus();
      await interaction.editReply({
        embeds: [new EmbedBuilder()
          .setColor(EMBED_COLOURS.danger)
          .setTitle(emoji.warning + " Artist not resolved")
          .setDescription(
            "I could not confidently identify **" + cleanMusicText(artist, 150) + "** on a supported provider.\n\n" +
            "Use a Spotify artist URL, YouTube channel or handle, or SoundCloud profile URL. " +
            "Name search requires the corresponding provider credentials.",
          )
          .addFields(
            { name: "Spotify", value: status.spotify ? "Ready" : "SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET required", inline: false },
            { name: "YouTube Music", value: status.youtube ? "Ready" : "YOUTUBE_API_KEY required", inline: false },
            { name: "SoundCloud", value: status.soundcloudSearch ? "Name search ready" : "Profile URLs work without SoundCloud app credentials", inline: false },
          )],
      });
      return true;
    }

    const tracker: MusicTracker = {
      id: randomUUID(),
      guild_id: interaction.guildId,
      channel_id: channelId,
      artist_name: artist,
      providers: resolved.providers,
      spotify_target: resolved.spotify_target,
      youtube_target: resolved.youtube_target,
      soundcloud_target: resolved.soundcloud_target,
      mention_mode: "user",
      mention_user_id: interaction.user.id,
      mention_role_id: null,
      enabled: true,
      created_by: interaction.user.id,
      created_at: new Date().toISOString(),
      last_checked_at: null,
      last_success_at: null,
      last_notification_at: null,
      next_check_at: null,
      release_types: ["album", "ep", "single", "compilation", "track", "video"],
      notification_mode: "individual",
      provider_state: {},
      seen_ids: [],
    };

    const baseline = await this.runtime.latest(tracker);
    tracker.seen_ids = baseline.map(musicReleaseKey).slice(-75);
    try {
      await addMusicTracker(tracker);
      await this.audit(interaction, "music.add", "tracker=" + tracker.id + ";artist=" + tracker.artist_name + ";providers=" + tracker.providers.join(",") + ";channel=" + tracker.channel_id);
    } catch (error) {
      if (error instanceof Error && error.message === "MUSIC_TRACKER_LIMIT") {
        await interaction.editReply({ content: "This server has reached its limit of 25 music trackers. Remove one before adding another." });
        return true;
      }
      throw error;
    }

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.success)
      .setTitle(emoji.success + " Artist tracking enabled")
      .setDescription(
        "Lemegeton will check **" + cleanMusicText(artist, 180) + "** for new releases and announce them in <#" + channelId + ">.",
      )
      .addFields(
        { name: "Platforms", value: providerNames(tracker.providers), inline: true },
        { name: "Initial history", value: baseline.length + " release(s) synchronized without notifications", inline: true },
        { name: "Tracker ID", value: tracker.id, inline: false },
      )
      .setFooter({ text: emoji.music + " New releases · Manage this tracker from /music" });
    await interaction.editReply({ embeds: [embed] });
    return true;
  }

  private async audit(interaction: MusicInteraction, action: string, details: string): Promise<void> {
    if (!interaction.guildId) return;
    try {
      await query(
        "INSERT INTO dashboard_audit_log (guild_id, actor_id, action, details) VALUES ($1,$2,$3,$4)",
        [interaction.guildId, interaction.user.id, action, details.slice(0, 1000)],
      );
    } catch (error) {
      logger.warn("Music tracker audit event could not be recorded", {
        guildId: interaction.guildId,
        action,
        reason: error instanceof Error ? error.message : "Unknown error",
      });
    }
  }

  private canManage(interaction: MusicInteraction): boolean {
    return Boolean(interaction.guildId && interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild));
  }

  private async homePayload(guildId: string): Promise<MusicPayload> {
    const trackers = await listMusicTrackers(guildId);
    const active = trackers.filter(tracker => tracker.enabled).length;
    const status = this.runtime.providerStatus();
    const discoveryStatus = this.discovery.providerStatus();
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(emoji.music + " Music")
      .setDescription(
        "Explore albums and artists, compare ratings, find similar tracks and browse charts and live setlists from one Music panel.",
      )
      .addFields(
        { name: "Trackers", value: trackers.length + " / 25 configured\n" + active + " active", inline: true },
        { name: "Polling", value: "Every " + this.runtimeInterval() + " minutes", inline: true },
        { name: "Providers", value:
          "Spotify: " + (status.spotify ? "Ready" : "Not configured") + "\n" +
          "YouTube Music: " + (status.youtube ? "Ready" : "Not configured") + "\n" +
          "SoundCloud: " + (status.soundcloudSearch ? "Name search ready" : "Profile URLs only") + "\n" +
          "MusicBrainz: " + (discoveryStatus.musicbrainz ? "Ready" : "Unavailable") + "\n" +
          "Last.fm charts: " + (discoveryStatus.lastfm ? "Ready" : "Not configured") + "\n" +
          "setlist.fm: " + (discoveryStatus.setlistfm ? "Ready" : "Not configured"), inline: false },
      )
      .setFooter({ text: emoji.settings + " Manage Server permission required · Tracker data is isolated by server" });
    return {
      embeds: [embed],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          button("music:add", "Track an artist", ButtonStyle.Primary, trackers.length >= 25),
          button("music:list", "Manage trackers", ButtonStyle.Secondary, trackers.length === 0),
        ),
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          button("music:explore", "Explore artists", ButtonStyle.Primary),
          button("music:charts", "Music charts", ButtonStyle.Secondary, !discoveryStatus.lastfm),
        ),
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          button("music:album-links", "Album Links", ButtonStyle.Primary),
        ),
      ],
      allowedMentions: { parse: [] },
    };
  }

  private chartsMenuPayload(): MusicPayload {
    const status = this.discovery.providerStatus();
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(emoji.music + " Music charts")
      .setDescription(status.lastfm
        ? "Browse public Last.fm global charts. These rankings are provider data, not listening statistics for this server."
        : "Configure LASTFM_API_KEY to enable global artist and track charts.")
      .setFooter({ text: "Source: Last.fm" });
    return {
      embeds: [embed],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          button("music:chart-artists", "Top artists", ButtonStyle.Primary, !status.lastfm),
          button("music:chart-tracks", "Top tracks", ButtonStyle.Secondary, !status.lastfm),
          button("music:home", "Back", ButtonStyle.Secondary),
        ),
      ],
      allowedMentions: { parse: [] },
    };
  }

  private async chartPayload(kind: "artists" | "tracks"): Promise<MusicPayload> {
    const entries = await this.discovery.charts(kind);
    const lines = entries.map((entry, index) => {
      const label = kind === "artists" ? entry.title : entry.title + " — " + entry.artist;
      const safeUrl = safeProviderLink(entry.url, "last.fm");
      const name = cleanMusicText(label, 150);
      const linked = safeUrl ? "[" + name + "](" + safeUrl + ")" : name;
      const plays = entry.playcount ? " · " + entry.playcount.toLocaleString("en-US") + " plays" : "";
      return "**" + (index + 1) + ".** " + linked + plays;
    });
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(emoji.music + " Last.fm global " + (kind === "artists" ? "artists" : "tracks"))
      .setDescription(lines.join("\n") || "No chart entries were returned.")
      .setFooter({ text: "Source: Last.fm · Public global chart" });
    return {
      embeds: [embed],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
        button("music:charts", "Charts", ButtonStyle.Secondary),
        button("music:home", "Music home", ButtonStyle.Secondary),
      )],
      allowedMentions: { parse: [] },
    };
  }

  private async artistPayload(artistId: string): Promise<MusicPayload> {
    const artist = await this.discovery.artist(artistId);
    if (!artist) {
      return {
        embeds: [new EmbedBuilder().setColor(EMBED_COLOURS.warning).setTitle(emoji.warning + " Artist not found").setDescription("That MusicBrainz artist could not be loaded.")],
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button("music:explore", "Search again", ButtonStyle.Primary), button("music:home", "Back", ButtonStyle.Secondary))],
        allowedMentions: { parse: [] },
      };
    }
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(cleanMusicText(artist.name, 250))
      .setURL("https://musicbrainz.org/artist/" + artist.id)
      .setDescription(artist.disambiguation ? cleanMusicText(artist.disambiguation, 500) : "MusicBrainz artist profile")
      .addFields(
        { name: "Type", value: artist.type ?? "Unknown", inline: true },
        { name: "Country", value: artist.country ?? "Unknown", inline: true },
        { name: "Area", value: artist.beginArea ?? "Unknown", inline: true },
        { name: "Active since", value: artist.beginDate ?? "Unknown", inline: true },
        { name: "MusicBrainz ID", value: artist.id, inline: false },
      );
    setProviderFooter(embed, "MusicBrainz", "Artist profile");
    const status = this.discovery.providerStatus();
    return {
      embeds: [embed],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
        button("music:discography:" + artist.id + ":0", "Discography", ButtonStyle.Primary),
        button("music:radar:" + artist.id + ":all:0", "Release Radar", ButtonStyle.Secondary),
        button("music:setlists:" + artist.id, "Live setlists", ButtonStyle.Secondary, !status.setlistfm),
        button("music:explore", "Search another", ButtonStyle.Secondary),
        button("music:home", "Music home", ButtonStyle.Secondary),
      )],
      allowedMentions: { parse: [] },
    };
  }

  private async discographyPayload(artistId: string, offset: number): Promise<MusicPayload> {
    const groups = await this.discovery.discography(artistId, offset);
    const lines = groups.map((group, index) => {
      const type = group.type ?? "Release";
      const secondary = group.secondaryTypes.length ? " · " + group.secondaryTypes.join(", ") : "";
      const date = group.firstReleaseDate ? " · " + group.firstReleaseDate : "";
      const url = "https://musicbrainz.org/release-group/" + group.id;
      return "**" + (offset + index + 1) + ".** [" + cleanMusicText(group.title, 180) + "](" + url + ") — " + cleanMusicText(type + secondary + date, 100);
    });
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(emoji.music + " Discography")
      .setDescription(lines.join("\n") || "No release groups were found for this artist.")
      .setFooter({ text: "Source: MusicBrainz · Editions are grouped by release group" });
    const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
      button("music:discography:" + artistId + ":" + Math.max(0, offset - 10), "Previous", ButtonStyle.Secondary, offset <= 0),
      button("music:discography:" + artistId + ":" + (offset + 10), "Next", ButtonStyle.Secondary, groups.length < 10),
      button("music:artist:" + artistId, "Artist", ButtonStyle.Secondary),
      button("music:home", "Music home", ButtonStyle.Secondary),
    );
    return { embeds: [embed], components: [buttons], allowedMentions: { parse: [] } };
  }

  private async releaseRadarPayload(
    artistId: string,
    filter: ReleaseRadarFilter,
    offset: number,
  ): Promise<MusicPayload> {
    const artist = await this.discovery.artist(artistId);
    if (!artist) {
      return {
        embeds: [new EmbedBuilder()
          .setColor(EMBED_COLOURS.warning)
          .setTitle(emoji.warning + " Artist not found")
          .setDescription("That MusicBrainz artist could not be loaded. Search again to open Release Radar.")],
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
          button("music:explore", "Search artists", ButtonStyle.Primary),
          button("music:home", "Music home", ButtonStyle.Secondary),
        )],
        allowedMentions: { parse: [] },
      };
    }

    const groups = await this.discovery.recentReleases(
      artistId,
      filter === "all" ? "all" : filter as MusicReleaseType,
    );
    const pageOffset = Math.max(0, Math.min(90, Math.floor(offset / 10) * 10));
    const page = groups.slice(pageOffset, pageOffset + 10);
    const lines = page.map((group, index) => {
      const type = group.type ?? "Type not supplied";
      const secondary = group.secondaryTypes.length ? " · " + group.secondaryTypes.join(", ") : "";
      const date = group.firstReleaseDate ?? "Date not supplied";
      const url = "https://musicbrainz.org/release-group/" + encodeURIComponent(group.id);
      return "**" + (pageOffset + index + 1) + ".** [" + cleanMusicText(group.title, 160) + "](" + url + ") — "
        + cleanMusicText(type + secondary + " · " + date, 120);
    });
    const filterMenu = new StringSelectMenuBuilder()
      .setCustomId("music:radar-filter:" + artistId)
      .setPlaceholder("Filter release type")
      .addOptions(
        { label: "All release types", value: "all", default: filter === "all" },
        { label: "Albums", value: "album", default: filter === "album" },
        { label: "EPs", value: "ep", default: filter === "ep" },
        { label: "Singles", value: "single", default: filter === "single" },
      );
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(emoji.music + " Release Radar · " + cleanMusicText(artist.name, 150))
      .setDescription([
        "MusicBrainz first-release records from the current and previous calendar year.",
        "Partial dates keep their supplied precision. Future month/day entries are omitted; year-only dates are not treated as exact release dates.",
        "",
        lines.join("\n") || "No matching releases were returned for this artist and filter.",
      ].join("\n"))
      .setFooter({ text: "Source: MusicBrainz · Sorted by provider first-release date" });
    return {
      embeds: [embed],
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(filterMenu),
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          button("music:radar:" + artistId + ":" + filter + ":" + Math.max(0, pageOffset - 10), "Previous", ButtonStyle.Secondary, pageOffset <= 0),
          button("music:radar:" + artistId + ":" + filter + ":" + (pageOffset + 10), "Next", ButtonStyle.Secondary, pageOffset + 10 >= groups.length || pageOffset >= 90),
          button("music:artist:" + artistId, "Artist", ButtonStyle.Secondary),
          button("music:home", "Music home", ButtonStyle.Secondary),
        ),
      ],
      allowedMentions: { parse: [] },
    };
  }

  private async setlistsPayload(artistId: string): Promise<MusicPayload> {
    const setlists = await this.discovery.setlists(artistId);
    const lines = setlists.slice(0, 3).map(setlist => {
      const location = [setlist.venue, setlist.city, setlist.country].filter(Boolean).join(", ");
      const date = setlist.date ?? "Date unknown";
      const link = safeProviderLink(setlist.url, "setlist.fm");
      const title = link ? "[" + cleanMusicText(location, 180) + "](" + link + ")" : cleanMusicText(location, 180);
      const songs = setlist.songs.slice(0, 6).map((song, index) => (index + 1) + ". " + cleanMusicText(song, 60)).join("\n");
      return "**" + cleanMusicText(date, 40) + "** — " + title +
        (setlist.tour ? "\n" + cleanMusicText(setlist.tour, 120) : "") +
        (songs ? "\n" + songs : "");
    });
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(emoji.music + " Recent setlists")
      .setDescription(lines.join("\n\n") || "No setlists were found for this artist.")
      .setFooter({ text: "Source: setlist.fm" });
    return {
      embeds: [embed],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
        button("music:artist:" + artistId, "Artist", ButtonStyle.Secondary),
        button("music:home", "Music home", ButtonStyle.Secondary),
      )],
      allowedMentions: { parse: [] },
    };
  }

  private runtimeInterval(): number {
    return this.runtime.pollIntervalMinutes;
  }

  private addChannelPayload(): MusicPayload {
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(emoji.calendar + " Choose an announcement channel")
      .setDescription("Select the text channel where new releases for this artist should be posted.");
    const select = new ChannelSelectMenuBuilder()
      .setCustomId("music:add-channel")
      .setPlaceholder("Select a text channel")
      .setChannelTypes(ChannelType.GuildText)
      .setMinValues(1)
      .setMaxValues(1);
    return {
      embeds: [embed],
      components: [
        new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(select),
        new ActionRowBuilder<ButtonBuilder>().addComponents(button("music:home", "Back", ButtonStyle.Secondary)),
      ],
      allowedMentions: { parse: [] },
    };
  }

  private async listPayload(guildId: string): Promise<MusicPayload> {
    const trackers = await listMusicTrackers(guildId);
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(emoji.music + " Music trackers")
      .setDescription(trackers.length
        ? "Choose a tracker to preview releases, pause or resume monitoring, or remove it."
        : "No trackers are configured for this server yet.");
    for (const [index, tracker] of trackers.entries()) {
      const status = tracker.enabled ? "Active" : "Paused";
      embed.addFields({
        name: (index + 1) + ". " + cleanMusicText(tracker.artist_name, 180),
        value: status + " · " + providerNames(tracker.providers) + "\nChannel: <#" + tracker.channel_id + ">",
        inline: true,
      });
    }
    const components: MusicPayload["components"] = [];
    if (trackers.length) {
      const select = new StringSelectMenuBuilder()
        .setCustomId("music:tracker-select")
        .setPlaceholder("Select a tracker")
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(trackers.map(tracker => ({
          label: cleanMusicText(tracker.artist_name, 90) || "Untitled artist",
          description: (tracker.enabled ? "Active" : "Paused") + " · " + providerNames(tracker.providers).slice(0, 70),
          value: tracker.id,
        })));
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select));
    }
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      button("music:add", "Track an artist", ButtonStyle.Primary, trackers.length >= 25),
      button("music:home", "Back", ButtonStyle.Secondary),
    ));
    return { embeds: [embed], components, allowedMentions: { parse: [] } };
  }

  private settingsPayload(tracker: MusicTracker): MusicPayload {
    const releaseTypes = new StringSelectMenuBuilder()
      .setCustomId("music:release-types:" + tracker.id)
      .setPlaceholder("Choose release types to announce")
      .setMinValues(1)
      .setMaxValues(6)
      .addOptions((["album", "ep", "single", "compilation", "track", "video"] as const).map(type => ({
        label: releaseTypeLabel(type),
        value: type,
        default: tracker.release_types.includes(type),
      })));
    const notificationMode = new StringSelectMenuBuilder()
      .setCustomId("music:notification-mode:" + tracker.id)
      .setPlaceholder("Choose notification delivery")
      .setMinValues(1)
      .setMaxValues(1)
      .addOptions(
        { label: "Individual announcements", value: "individual", default: tracker.notification_mode === "individual" },
        { label: "Combined digest", value: "digest", default: tracker.notification_mode === "digest" },
      );
    const mentionMode = new StringSelectMenuBuilder()
      .setCustomId("music:mention-mode:" + tracker.id)
      .setPlaceholder("Choose who receives a mention")
      .setMinValues(1)
      .setMaxValues(1)
      .addOptions(
        { label: "No mention", value: "none", default: tracker.mention_mode === "none" },
        { label: "Tracker creator", value: "user", default: tracker.mention_mode === "user" },
        { label: "Server role", value: "role", default: tracker.mention_mode === "role" },
      );
    const roleSelect = new RoleSelectMenuBuilder()
      .setCustomId("music:mention-role:" + tracker.id)
      .setPlaceholder("Choose a mentionable server role")
      .setMinValues(1)
      .setMaxValues(1);
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(emoji.settings + " Tracker settings · " + cleanMusicText(tracker.artist_name, 170))
      .setDescription("Configure release filters, announcement delivery and optional mentions. Role mentions require a mentionable role from this server.")
      .addFields(
        { name: "Release types", value: tracker.release_types.map(releaseTypeLabel).join(", "), inline: true },
        { name: "Delivery", value: tracker.notification_mode === "digest" ? "Combined digest" : "Individual announcements", inline: true },
        {
          name: "Mention",
          value: tracker.mention_mode === "role"
            ? tracker.mention_role_id ? "<@&" + tracker.mention_role_id + ">" : "Choose a role below"
            : tracker.mention_mode === "user" && tracker.mention_user_id ? "<@" + tracker.mention_user_id + ">" : "No mention",
          inline: true,
        },
      );
    return {
      embeds: [embed],
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(releaseTypes),
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(notificationMode),
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(mentionMode),
        new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(roleSelect),
        new ActionRowBuilder<ButtonBuilder>().addComponents(button("music:details:" + tracker.id, "Back to tracker", ButtonStyle.Secondary)),
      ],
      allowedMentions: { parse: [] },
    };
  }

  private async detailsPayload(tracker: MusicTracker): Promise<MusicPayload> {
    const mention = tracker.mention_mode === "role" && tracker.mention_role_id
      ? "<@&" + tracker.mention_role_id + ">"
      : tracker.mention_mode === "user" && tracker.mention_user_id
        ? "<@" + tracker.mention_user_id + ">"
        : tracker.mention_mode === "role" ? "Choose a role in settings" : "No mention";
    const embed = new EmbedBuilder()
      .setColor(tracker.enabled ? EMBED_COLOURS.success : EMBED_COLOURS.warning)
      .setTitle(emoji.music + " " + cleanMusicText(tracker.artist_name, 220))
      .setDescription(tracker.enabled ? "This artist is being monitored for new releases." : "This tracker is paused.")
      .addFields(
        { name: "Status", value: tracker.enabled ? "Active" : "Paused", inline: true },
        { name: "Platforms", value: providerNames(tracker.providers), inline: true },
        { name: "Announcement channel", value: "<#" + tracker.channel_id + ">", inline: true },
        { name: "Mentions", value: mention, inline: true },
        { name: "Release types", value: tracker.release_types.map(releaseTypeLabel).join(", "), inline: true },
        { name: "Delivery", value: tracker.notification_mode === "digest" ? "Combined digest" : "Individual", inline: true },
        { name: "Last checked", value: relativeTimestamp(tracker.last_checked_at, "Not checked yet"), inline: true },
        { name: "Last successful check", value: relativeTimestamp(tracker.last_success_at, "No successful check yet"), inline: true },
        { name: "Next poll", value: tracker.enabled ? relativeTimestamp(tracker.next_check_at, "Next scheduler cycle") : "Paused", inline: true },
        { name: "Tracker ID", value: tracker.id, inline: false },
      );
    const statusLabels = {
      not_checked: "Not checked",
      healthy: "Healthy",
      rate_limited: "Rate limited",
      error: "Error",
      unavailable: "Unavailable",
    } as const;
    for (const provider of tracker.providers) {
      const state = tracker.provider_state[provider];
      const details = [
        statusLabels[state?.status ?? "not_checked"],
        "success " + relativeTimestamp(state?.last_success_at ?? null, "never"),
      ];
      if (state?.failures) details.push(state.failures + " consecutive failure(s)");
      if (state?.retry_at && Date.parse(state.retry_at) > Date.now()) {
        details.push("retry " + relativeTimestamp(state.retry_at, "scheduled"));
      }
      if (state?.last_error) details.push("last error: " + cleanMusicText(state.last_error, 80));
      embed.addFields({ name: providerName(provider) + " health", value: details.join(" · ").slice(0, 1024), inline: true });
    }
    return {
      embeds: [embed],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          button("music:test:" + tracker.id, "Test latest release", ButtonStyle.Primary),
          button("music:settings:" + tracker.id, "Settings", ButtonStyle.Secondary),
          button("music:" + (tracker.enabled ? "pause" : "resume") + ":" + tracker.id, tracker.enabled ? "Pause" : "Resume", ButtonStyle.Secondary),
          button("music:remove:" + tracker.id, "Remove", ButtonStyle.Danger),
          button("music:list", "Back", ButtonStyle.Secondary),
        ),
      ],
      allowedMentions: { parse: [] },
    };
  }

  private notFoundPayload(): MusicPayload {
    return {
      embeds: [new EmbedBuilder().setColor(EMBED_COLOURS.warning).setTitle(emoji.warning + " Tracker not found").setDescription("That tracker may have been removed. Refresh the tracker list and try again.")],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button("music:list", "Refresh trackers", ButtonStyle.Secondary))],
      allowedMentions: { parse: [] },
    };
  }
}
