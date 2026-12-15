import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import { nameOf, sourceOf, type IndustryCategory, type IndustryRecord } from "../../helpers/media/industry-discovery.js";
import type {
  IndustryCorrectionRequest,
  IndustryIdentityLinkRequest,
  IndustryPin,
} from "../../helpers/media/industry-directory.js";
import { EMBED_COLOURS } from "../../helpers/embeds/core.js";

function categoryTitle(category: IndustryCategory): string {
  const labels: Record<IndustryCategory, string> = {
    "anime-studio": "Animation studios",
    "game-company": "Game developers and publishers",
    "screen-company": "Film and television companies",
    "tv-network": "Television networks",
    "music-label": "Music labels",
    publisher: "Book publishers",
    knowledge: "Wikidata organizations",
  };
  return labels[category];
}



export function correctionModal(token: string, index: number): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("industry:correction:" + token + ":" + index)
    .setTitle("Suggest organization correction")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("field").setLabel("Field name")
          .setStyle(TextInputStyle.Short).setMaxLength(80).setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("value").setLabel("Proposed value")
          .setStyle(TextInputStyle.Paragraph).setMaxLength(1_000).setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("evidence").setLabel("HTTPS evidence URL")
          .setStyle(TextInputStyle.Short).setMaxLength(500).setRequired(true),
      ),
    );
}

export function searchModal(category: IndustryCategory): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("industry:search:" + category)
    .setTitle(("Search " + categoryTitle(category)).slice(0, 45))
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("query")
        .setLabel("Organization or company name")
        .setStyle(TextInputStyle.Short)
        .setMinLength(2)
        .setMaxLength(100)
        .setRequired(true),
    ));
}

export function identityLinkModal(token: string, index: number, title: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("industry:link:" + token + ":" + index)
    .setTitle(("Link provider identity · " + title).slice(0, 45))
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("target").setLabel("Target provider:id")
          .setStyle(TextInputStyle.Short).setMaxLength(220).setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("name").setLabel("Target organization name")
          .setStyle(TextInputStyle.Short).setMaxLength(200).setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("url").setLabel("Canonical target HTTPS URL")
          .setStyle(TextInputStyle.Short).setMaxLength(500).setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("evidence").setLabel("HTTPS evidence for identity match")
          .setStyle(TextInputStyle.Short).setMaxLength(500).setRequired(true),
      ),
    );
}

export function industryReviewModal(kind: "correction" | "identity", id: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("industry:review:" + kind + ":" + id)
    .setTitle(("Review " + kind + " #" + id).slice(0, 45))
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("decision").setLabel("Decision: approve or reject")
          .setStyle(TextInputStyle.Short).setMinLength(6).setMaxLength(8).setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("note").setLabel("Review note (optional)")
          .setStyle(TextInputStyle.Paragraph).setMaxLength(500).setRequired(false),
      ),
    );
}



function recordProvider(record: IndustryRecord): string {
  switch (record.kind) {
    case "anime-studio": return "AniList · Animation studio metadata";
    case "game-company": return "IGDB · Developer / publisher credits";
    case "screen-company": return "TMDB · Film and television production";
    case "tv-network": return "TMDB · Network credit, discovered from " + record.discoveredFrom;
    case "music-label": return "MusicBrainz · Label metadata";
    case "knowledge": return "Wikidata · Knowledge graph entity";
    case "source": return record.item.sourceName + " · " + (record.item.organizationType ?? "Organization metadata");
  }
}



export function industryHomePayload(canReview = false) {
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle("Industry directory")
      .setDescription([
        "Discover the organizations behind media: studios, game companies, screen production, networks and music labels.",
        "",
        "Profiles keep provider identities separate. Similar names are not merged without evidence, and missing credits remain missing.",
      ].join("\n"));
    const categories: Array<[string, IndustryCategory]> = [
      ["Animation studios", "anime-studio"],
      ["Game companies", "game-company"],
      ["Film / TV companies", "screen-company"],
      ["TV networks", "tv-network"],
      ["Music labels", "music-label"],
      ["Book publishers", "publisher"],
      ["Wikidata", "knowledge"],
    ];
    const rows = categories.reduce<ActionRowBuilder<ButtonBuilder>[]>((result, item, index) => {
      const rowIndex = Math.floor(index / 3);
      result[rowIndex] ??= new ActionRowBuilder<ButtonBuilder>();
      result[rowIndex]!.addComponents(new ButtonBuilder()
        .setCustomId("industry:search:" + item[1])
        .setLabel(item[0])
        .setStyle(ButtonStyle.Secondary));
      return result;
    }, []);
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("industry:pins").setLabel("Server directory").setStyle(ButtonStyle.Secondary),
      ...(canReview ? [new ButtonBuilder().setCustomId("industry:review").setLabel("Review submissions").setStyle(ButtonStyle.Secondary)] : []),
    ));
    return { embeds: [embed], components: rows };
  }

export function industryReviewQueuePayload(
    corrections: IndustryCorrectionRequest[],
    links: IndustryIdentityLinkRequest[],
  ) {
    const items = [
      ...corrections.map(request => ({
        value: "correction:" + request.id,
        label: ("Correction #" + request.id + " · " + request.organization_name).slice(0, 100),
        description: (request.field_name + " · " + request.proposed_value).slice(0, 100),
      })),
      ...links.map(request => ({
        value: "identity:" + request.id,
        label: ("Identity #" + request.id + " · " + request.source_name).slice(0, 100),
        description: (request.source_provider + " → " + request.target_provider + ": " + request.target_name).slice(0, 100),
      })),
    ].slice(0, 25);
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle("Pending Industry submissions")
      .setDescription(items.length
        ? items.map(item => "**" + item.label + "**\n" + item.description).join("\n\n").slice(0, 3_800)
        : "There are no pending Industry corrections or identity links for this server.");
    const components: Array<ActionRowBuilder<StringSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>> = [];
    if (items.length) {
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId("industry:review-select")
          .setPlaceholder("Choose a submission to review")
          .addOptions(items.map(item => ({ label: item.label, description: item.description, value: item.value }))),
      ));
    }
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("industry:home").setLabel("Industry home").setStyle(ButtonStyle.Secondary),
    ));
    return { embeds: [embed], components };
  }

export function industryPinsPayload(
    pins: IndustryPin[],
    canManage: boolean,
    status?: string,
  ) {
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle("Server industry directory")
      .setDescription([
        ...(status ? [status, ""] : []),
        pins.map((pin, index) =>
          (index + 1) + ". **[" + pin.displayName + "](" + pin.sourceUrl + ")**\n"
            + pin.category.replaceAll("-", " ") + " · " + pin.provider,
        ).join("\n\n") || "This server has not pinned any organizations yet.",
      ].join("\n").slice(0, 4_000));
    const components: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> = [];
    if (canManage && pins.length) {
      const select = new StringSelectMenuBuilder()
        .setCustomId("industry:unpin")
        .setPlaceholder("Select an organization to remove")
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(pins.slice(0, 25).map(pin => ({
          label: pin.displayName.slice(0, 100),
          description: (pin.category.replaceAll("-", " ") + " · " + pin.provider).slice(0, 100),
          value: pin.id,
        })));
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select));
    }
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("industry:home").setLabel("Industry home").setStyle(ButtonStyle.Secondary),
    ));
    return { embeds: [embed], components };
  }

export function industryResultsPayload(token: string, category: IndustryCategory, records: IndustryRecord[]) {
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(categoryTitle(category))
      .setDescription(records.slice(0, 10).map((record, index) =>
        (index + 1) + ". **[" + nameOf(record).slice(0, 100) + "](" + sourceOf(record) + ")**\n"
          + recordProvider(record),
      ).join("\n\n").slice(0, 4000));
    const select = new StringSelectMenuBuilder()
      .setCustomId("industry:select:" + token)
      .setPlaceholder("Choose an organization")
      .addOptions(records.slice(0, 25).map((record, index) => ({
        label: nameOf(record).slice(0, 100),
        description: recordProvider(record).slice(0, 100),
        value: String(index),
      })));
    return {
      embeds: [embed],
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
    };
  }

