import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  FileUploadBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import { emoji, providerEmoji } from "../../helpers/emoji.js";
import { EMBED_COLOURS } from "../../helpers/embeds/core.js";
import {
  ARCHIVE_CATEGORIES,
  type ArchiveCategory,
  type ArchiveEntry,
  type ArchiveVisibility,
} from "../../helpers/archive/archive.js";
import { homeEmbed } from "../../helpers/runtime/discord.js";
import { safeDisplay } from "../../helpers/security/security.js";

export function categoryLabel(category: ArchiveCategory): string {
  return ARCHIVE_CATEGORIES.find((item) => item.value === category)?.label ?? category;
}

function spoilerContent(value: string, spoiler: boolean): string {
  return spoiler ? `||${value}||` : value;
}

export function entryEmbed(entry: ArchiveEntry): EmbedBuilder {
  const tags = Array.isArray(entry.tags) ? entry.tags : [];
  const embed = new EmbedBuilder()
    .setColor(EMBED_COLOURS.primary)
    .setTitle(`${emoji.archive} #${entry.id} · ${safeDisplay(entry.title, 220)}`)
    .setDescription(spoilerContent(entry.content, entry.spoiler).slice(0, 3_500))
    .addFields(
      { name: "Category", value: categoryLabel(entry.archive_type), inline: true },
      { name: "Media", value: entry.media_type || "Other", inline: true },
      { name: "Visibility", value: entry.visibility === "global" ? "Global" : "This server", inline: true },
      { name: "Contributor", value: `<@${entry.created_by}>`, inline: true },
    )
    .setFooter({ text: `${emoji.archive} Community Archive · Approved, attributed contribution` });
  if(entry.chapter_number)embed.addFields({name:"Chapter",value:entry.chapter_number,inline:true});
  if (entry.source_title) embed.addFields({ name: "Work / source", value: safeDisplay(entry.source_title, 250), inline: true });
  if (entry.creator) embed.addFields({ name: "Original creator", value: safeDisplay(entry.creator, 250), inline: true });
  if (entry.source_url) embed.addFields({ name: "Source", value: `[Open original source](${entry.source_url})`, inline: false });
  if (entry.archive_type === "panels" && entry.linked_media_provider === "AniList" && entry.linked_media_id && /^\d{1,12}$/.test(entry.linked_media_id)) {
    embed.addFields({ name: "Linked media", value: `[Open AniList manga](https://anilist.co/manga/${entry.linked_media_id})`, inline: false });
  }
  if (tags.length) embed.addFields({ name: "Tags", value: tags.map((tag) => safeDisplay(tag, 40)).join(" · ").slice(0, 900), inline: false });
  return embed;
}

export function submitModal(category: ArchiveCategory, visibility: ArchiveVisibility): ModalBuilder {
  const title = new TextInputBuilder().setCustomId("title").setLabel("Entry title").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(200);
  const content = new TextInputBuilder().setCustomId("content").setLabel("Description / contribution").setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(3_000);
  const sourceLabel = category === "quotes" ? "Source work title" : category === "fanworks" ? "HTTPS source link" : category === "soundtracks" ? "HTTPS music link (optional)" : "Work / source (optional)";
  const source = new TextInputBuilder().setCustomId("source").setLabel(sourceLabel).setStyle(TextInputStyle.Short).setRequired(category === "quotes" || category === "fanworks").setMaxLength(1_000);
  const creator = new TextInputBuilder().setCustomId("creator").setLabel(category === "fanworks" ? "Original creator / handle" : "Creator attribution (optional)").setStyle(TextInputStyle.Short).setRequired(category === "fanworks").setMaxLength(200);
  const tags = new TextInputBuilder().setCustomId("tags").setLabel("Tags (comma separated, optional)").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(400);
  // Keep the modal within Discord's five text-input limit. Source URL and media type remain available
  // through the slash-command form, while the home panel presents the quick submission path.
  return new ModalBuilder()
    .setCustomId(`archive:submit:${category}:${visibility}`)
    .setTitle(`Submit · ${categoryLabel(category)}`)
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(title),
      new ActionRowBuilder<TextInputBuilder>().addComponents(content),
      new ActionRowBuilder<TextInputBuilder>().addComponents(source),
      new ActionRowBuilder<TextInputBuilder>().addComponents(creator),
      new ActionRowBuilder<TextInputBuilder>().addComponents(tags),
    );
}

export function quickPanelModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("archive:quick-panel")
    .setTitle("Quick submit · Manga Panel")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("title").setLabel("Panel title").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(200),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("chapter_caption").setLabel("Chapter number and optional caption").setPlaceholder("Chapter 12 — Final battle").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(500),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("source_url").setLabel("AniList manga ID or HTTPS URL (optional)").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(500),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("tags").setLabel("Tags (comma separated, optional)").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(400),
      ),
    );
}

export function archiveUsualPrompt(category: ArchiveCategory): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
} {
  const embed = homeEmbed(
    "Welcome back to the Archive",
    "Your last contribution was **" + categoryLabel(category) + "**. Open that submission flow again, or choose something else?",
  );
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("archive:usual:yes:" + category).setLabel("Yes · " + categoryLabel(category)).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId("archive:usual:no").setLabel("Something else").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}

export function archivePositionModal(customId: string, title: string): ModalBuilder {
  return new ModalBuilder().setCustomId(customId).setTitle(title).addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("position")
        .setLabel("New one-based position")
        .setPlaceholder("1–25")
        .setMinLength(1)
        .setMaxLength(2)
        .setRequired(true)
        .setStyle(TextInputStyle.Short),
    ),
  );
}

export function archiveCollectionSpotlightModal(collectionId: string, visibility: ArchiveVisibility = "server"): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("archive:collection-feature:" + collectionId + ":" + visibility)
    .setTitle("Feature Archive collection")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("starts_at").setLabel("Start · ISO-8601 with timezone")
          .setPlaceholder("2026-11-15T18:00:00Z").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(40),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("ends_at").setLabel("End · ISO-8601 with timezone")
          .setPlaceholder("2026-11-22T18:00:00Z").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(40),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("note").setLabel("Curator note (optional)")
          .setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500),
      ),
    );
}

export function soundtrackSearchModal(): ModalBuilder {
  return new ModalBuilder().setCustomId("archive:soundtrack-search").setTitle("Discover Archive soundtracks").addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId("keyword").setLabel("Soundtrack title, creator or linked work")
        .setPlaceholder("Search title, original creator or source work")
        .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100),
    ),
  );
}

export function albumLinksModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("archive:album-links")
    .setTitle("Album Links")
    .addLabelComponents(
      new LabelBuilder().setLabel("Album Cover").setFileUploadComponent(
        new FileUploadBuilder().setCustomId("album_cover").setRequired().setMinValues(1).setMaxValues(1),
      ),
      new LabelBuilder().setLabel("Album Name").setTextInputComponent(
        new TextInputBuilder().setCustomId("album_name").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(200),
      ),
    );
}

export function albumLinkRows(links: Array<{ platform: string; url: string }>): ActionRowBuilder<ButtonBuilder>[] {
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let offset = 0; offset < links.length && rows.length < 5; offset += 5) {
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      links.slice(offset, offset + 5).map(link => new ButtonBuilder()
        .setLabel(link.platform)
        .setEmoji(providerEmoji(link.platform))
        .setStyle(ButtonStyle.Link)
        .setURL(link.url)),
    ));
  }
  return rows;
}

export function reportModal(entryId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`archive:report:${entryId}`)
    .setTitle("Report Archive entry")
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId("reason").setLabel("What should moderators review?").setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(500),
    ));
}

export function configureModal(categories: string[], uploadTypes: string[]): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("archive:configure")
    .setTitle("Archive server settings")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("categories").setLabel("Enabled categories (comma separated)").setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(300).setValue(categories.join(",")),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("uploads").setLabel("Accepted uploads: image, audio, video").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(40).setValue(uploadTypes.join(",")),
      ),
    );
}

export function archiveHome(): { embeds: EmbedBuilder[]; components: ActionRowBuilder<ButtonBuilder>[] } {
  const embed = homeEmbed(
    "Community Archive",
    "A server-owned library of attributed contributions. Browse eight categories, search creators and source works, or curate approved entries into collections and Trails. Global entries appear only when contributors explicitly opted into global visibility.",
    ARCHIVE_CATEGORIES.map((category) => ({ name: category.emoji + " " + category.label, value: "Browse approved entries and creator-attributed work.", inline: true })),
  );
  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("archive:browse").setLabel("Browse").setEmoji(emoji.archive).setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("archive:search").setLabel("Search").setEmoji(emoji.search).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("archive:submit").setLabel("Contribute").setEmoji(emoji.upload).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId("archive:mine").setLabel("My submissions").setEmoji(emoji.profile).setStyle(ButtonStyle.Secondary),
  );
  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("archive:collections").setLabel("Collections").setEmoji(emoji.collection).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("archive:trails").setLabel("Archive Trails").setEmoji(emoji.bookmark).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("archive:report").setLabel("Report an entry").setEmoji(emoji.warning).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("archive:review").setLabel("Review queue").setEmoji(emoji.testing).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("archive:configure").setLabel("Configure").setEmoji(emoji.settings).setStyle(ButtonStyle.Secondary),
  );
  const row3 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("archive:category-index").setLabel("Category index").setEmoji(emoji.stats).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("archive:soundtrack-search").setLabel("Soundtrack discovery").setEmoji(emoji.soundtrack).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("archive:album-links").setLabel("Album Links").setEmoji(emoji.album).setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row1, row2, row3] };
}

export function categorySelect(customId: string): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder("Choose an Archive category")
      .addOptions(ARCHIVE_CATEGORIES.map((category) => ({
        label: category.label,
        value: category.value,
        emoji: category.emoji,
      }))),
  );
}

export function entrySelect(entries: ArchiveEntry[]): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("archive:open-entry")
      .setPlaceholder("Open an Archive contribution")
      .addOptions(entries.slice(0, 25).map((entry) => ({
        label: `#${entry.id} · ${entry.title}`.slice(0, 100),
        value: entry.id,
        description: categoryLabel(entry.archive_type).slice(0, 100),
      }))),
  );
}

