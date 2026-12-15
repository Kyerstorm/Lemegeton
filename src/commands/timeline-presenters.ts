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
import { dateOf, sourceLabel, sourceOf, titleOf, type SequenceType, type TimelineCategory, type TimelineRecord } from "../../helpers/media/timeline-discovery.js";
import type { TimelineCorrectionRequest } from "../../helpers/media/timeline-store.js";
import { EMBED_COLOURS } from "../../helpers/embeds/core.js";

export function correctionModal(token: string, index: number, mode: SequenceType): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("timeline:correction:" + token + ":" + index + ":" + mode)
    .setTitle("Suggest a chronology correction")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("date").setLabel("Correct date (YYYY, YYYY-MM or YYYY-MM-DD)")
          .setStyle(TextInputStyle.Short).setMinLength(4).setMaxLength(10).setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("evidence").setLabel("HTTPS evidence URL")
          .setStyle(TextInputStyle.Short).setMaxLength(500).setRequired(true),
      ),
    );
}

export function reviewCorrectionModal(request: TimelineCorrectionRequest): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("timeline:review:" + request.id)
    .setTitle(("Review correction #" + request.id).slice(0, 45))
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("decision").setLabel("Decision: approve or reject")
          .setStyle(TextInputStyle.Short).setMinLength(6).setMaxLength(8).setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("note").setLabel("Moderator note (optional)")
          .setStyle(TextInputStyle.Paragraph).setMaxLength(500).setRequired(false),
      ),
    );
}

export function searchModal(category: TimelineCategory): ModalBuilder {
  const title = category === "light-novel" ? "Search light novels"
    : category === "creator" ? "Search creators"
      : category === "organization" ? "Search studios and companies"
        : "Search " + category.replace("-", " ");
  const fieldLabel = category === "creator" ? "Creator or artist name"
    : category === "organization" ? "Studio, production company or network"
      : "Title, franchise, artist or creator";
  return new ModalBuilder()
    .setCustomId("timeline:search:" + category)
    .setTitle(title.slice(0, 45))
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("query")
        .setLabel(fieldLabel)
        .setStyle(TextInputStyle.Short)
        .setMinLength(2)
        .setMaxLength(100)
        .setRequired(true),
    ));
}

export function timelineHomePayload(canReview = false) {
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle("Timeline")
      .setDescription([
        "Explore how works and franchises connect across media.",
        "",
        "**Choose a source category to begin.** Dates retain the precision returned by each provider. Release order is not the same as in-universe chronology.",
      ].join("\n"));
    const categories: Array<[string, TimelineCategory]> = [
      ["Anime", "anime"], ["Manga", "manga"], ["Light novels", "light-novel"],
      ["Film & TV", "screen"], ["Games", "game"], ["Books", "book"], ["Music", "music"],
      ["Franchise wikis", "franchise-wiki"], ["Creators", "creator"], ["Studios & companies", "organization"],
    ];
    const rows = categories.reduce<ActionRowBuilder<ButtonBuilder>[]>((result, item, index) => {
      const rowIndex = Math.floor(index / 4);
      result[rowIndex] ??= new ActionRowBuilder<ButtonBuilder>();
      result[rowIndex]!.addComponents(new ButtonBuilder()
        .setCustomId("timeline:search:" + item[1])
        .setLabel(item[0])
        .setStyle(ButtonStyle.Secondary));
      return result;
    }, []);
    if (canReview) {
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("timeline:review").setLabel("Review corrections").setStyle(ButtonStyle.Secondary),
      ));
    }
    return { embeds: [embed], components: rows };
  }

export function timelineReviewQueuePayload(requests: TimelineCorrectionRequest[]) {
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle("Pending chronology corrections")
      .setDescription(requests.length
        ? requests.map(request => "**#" + request.id + " · " + request.entity_title.slice(0, 100) + "**\n"
          + request.proposed_value + " · " + request.sequence_type + " · by <@" + request.created_by + ">\n"
          + "[Evidence](" + request.evidence_url + ")").join("\n\n").slice(0, 3_800)
        : "There are no pending chronology corrections for this server.");
    const components: Array<ActionRowBuilder<StringSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>> = [];
    if (requests.length) {
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId("timeline:review-select")
          .setPlaceholder("Choose a correction to review")
          .addOptions(requests.slice(0, 25).map(request => ({
            label: ("#" + request.id + " · " + request.entity_title).slice(0, 100),
            description: (request.proposed_value + " · " + request.sequence_type).slice(0, 100),
            value: request.id,
          }))),
      ));
    }
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("timeline:home").setLabel("Timeline home").setStyle(ButtonStyle.Secondary),
    ));
    return { embeds: [embed], components };
  }

export function timelineResultsPayload(token: string, records: TimelineRecord[]) {
    const options = records.slice(0, 25).map((record, index) => ({
      label: titleOf(record).slice(0, 100),
      description: (sourceLabel(record) + " · " + dateOf(record).label).slice(0, 100),
      value: String(index),
    }));
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle("Timeline search")
      .setDescription(records.slice(0, 10).map((record, index) => {
        return (index + 1) + ". **[" + titleOf(record).slice(0, 100) + "](" + sourceOf(record) + ")**\n"
          + sourceLabel(record) + " · " + dateOf(record).label;
      }).join("\n\n").slice(0, 4000));
    const select = new StringSelectMenuBuilder()
      .setCustomId("timeline:select:" + token)
      .setPlaceholder("Choose a work or artist")
      .addOptions(options);
    return {
      embeds: [embed],
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
    };
  }

