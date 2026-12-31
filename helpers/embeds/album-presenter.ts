import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from "discord.js";
import { emoji, providerEmoji } from "@/helpers/emoji.js";
import { EMBED_COLOURS } from "@/helpers/embeds/core.js";
import { albumReviewPage, type AlbumReviewsResult } from "@/helpers/integration/music/album-reviews.js";
import type { AlbumPlatformLink } from "@/helpers/integration/music/album-links.js";

function display(value: string, maximum = 220): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()
    .replace(/([\\*_~|])/g, "\\$1").slice(0, maximum);
}

export function albumLinkRows(links: readonly AlbumPlatformLink[]): ActionRowBuilder<ButtonBuilder>[] {
  const buttons = links.slice(0, 15).map(link => new ButtonBuilder()
    .setLabel(display(link.platform, 80))
    .setStyle(ButtonStyle.Link)
    .setURL(link.url)
    .setEmoji(providerEmoji(link.platform)));
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];

  for (let index = 0; index < buttons.length; index += 5) {
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons.slice(index, index + 5)));
  }

  return rows;
}

export function albumRatingsPayload(
  result: AlbumReviewsResult,
  sessionId: string,
  requestedPage: number,
  namespace: "archive" | "music",
): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
  allowedMentions: { parse: [] };
} {
  const page = albumReviewPage(result, requestedPage, 5);
  const embed = new EmbedBuilder()
    .setColor(EMBED_COLOURS.primary)
    .setTitle(emoji.ratings + " " + display(result.album, 180) + " · Ratings")
    .setDescription("Verified community and critic sources. Scores remain on each provider’s own scale.");

  for (const source of page.summary) {
    const details = [
      source.rating ?? "No verified aggregate score",
      source.ratingCount !== null ? source.ratingCount.toLocaleString("en-US") + " ratings/reviews" : null,
      source.sentiment,
    ].filter(Boolean).join(" · ");
    embed.addFields({
      name: providerEmoji(source.provider) + " " + source.provider,
      value: "[" + display(details, 900) + "](<" + source.url + ">)",
      inline: true,
    });
  }

  if (page.reviews.length) {
    const reviews = page.reviews.map(review => {
      const byline = review.critic
        ? display(review.critic, 90) + " · " + display(review.publication, 90)
        : display(review.publication, 140);
      const score = review.rating ? " · **" + display(review.rating, 24) + "**" : "";
      const date = review.date ? " · " + display(review.date, 40) : "";
      const excerpt = review.excerpt ? "\n" + display(review.excerpt, 320) : "";
      return "**" + byline + "**" + score + date + excerpt + "\n[Read review](" + review.url + ")";
    });
    embed.addFields({ name: "Critic reviews · " + page.totalReviews + " available", value: reviews.join("\n\n").slice(0, 1_000), inline: false });
  } else {
    embed.addFields({
      name: "Critic reviews",
      value: "No individual critic reviews were available from the verified public pages. Open a source above for its full listing.",
      inline: false,
    });
  }

  embed.setFooter({ text: "Page " + (page.page + 1) + " / " + page.pageCount + " · Review excerpts are kept brief" });

  const previous = new ButtonBuilder()
    .setCustomId(namespace + ":album-ratings:" + sessionId + ":" + Math.max(0, page.page - 1))
    .setLabel("Previous")
    .setEmoji(emoji.back)
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(page.page <= 0);
  const next = new ButtonBuilder()
    .setCustomId(namespace + ":album-ratings:" + sessionId + ":" + Math.min(page.pageCount - 1, page.page + 1))
    .setLabel("Next")
    .setEmoji(emoji.next)
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(page.page >= page.pageCount - 1);
  const back = new ButtonBuilder()
    .setCustomId(namespace === "archive" ? "archive:album-links" : "music:home")
    .setLabel(namespace === "archive" ? "Find another album" : "Music home")
    .setStyle(ButtonStyle.Primary);

  return {
    embeds: [embed],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(previous, next, back)],
    allowedMentions: { parse: [] },
  };
}
