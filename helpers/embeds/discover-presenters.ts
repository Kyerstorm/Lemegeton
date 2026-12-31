import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} from "discord.js";
import type { AniListMedia } from "@/helpers/integration/anime/anilist.js";
import type { GoogleBook } from "@/helpers/integration/books/google-books.js";
import type { OpenLibraryWork } from "@/helpers/integration/books/open-library.js";
import type { MangaDexMedia } from "@/helpers/integration/manga/mangadex.js";
import type { KitsuMedia } from "@/helpers/integration/anime/kitsu.js";
import type { RoyalRoadClient } from "@/helpers/integration/webnovels/royal-road.js";
import type { WebNovelMedia } from "@/helpers/integration/webnovels/webnovel-discovery.js";
import type { TmdbMedia } from "@/helpers/integration/metadata/tmdb.js";
import type { IgdbGame } from "@/helpers/integration/gaming/igdb.js";
import type { SteamStoreGame } from "@/helpers/integration/gaming/steam.js";
import { EMBED_COLOURS } from "@/helpers/embeds/core.js";
import { providerFooter } from "@/helpers/emoji.js";
import { cleanText, safeDisplay } from "@/helpers/security/security.js";
import { formatMetadataSourceReference } from "@/helpers/media/media-provenance.js";

export type SearchRecord =
  | { provider: "AniList"; category: "anime" | "manga" | "light_novel"; item: AniListMedia }
  | { provider: "Google Books"; category: "book"; item: GoogleBook }
  | { provider: "Open Library"; category: "book"; item: OpenLibraryWork }
  | { provider: "MangaDex"; category: "manga"; item: MangaDexMedia }
  | { provider: "Kitsu"; category: "anime" | "manga"; item: KitsuMedia }
  | { provider: "Royal Road"; category: "webnovel"; item: Awaited<ReturnType<RoyalRoadClient["getFiction"]>> }
  | { provider: "NovelFire"; category: "webnovel"; item: WebNovelMedia }
  | { provider: "Novel Archive"; category: "webnovel"; item: WebNovelMedia }
  | { provider: "Wuxia Click"; category: "webnovel"; item: WebNovelMedia }
  | { provider: "Novel Updates"; category: "webnovel"; item: WebNovelMedia }
  | { provider: "ScribbleHub"; category: "webnovel"; item: WebNovelMedia }
  | { provider: "Noveli.to"; category: "webnovel"; item: WebNovelMedia }
  | { provider: "TMDB"; category: "movie" | "tv"; item: TmdbMedia }
  | { provider: "IGDB"; category: "game"; item: IgdbGame }
  | { provider: "Steam"; category: "game"; item: SteamStoreGame };

export function safeDescription(value: string | null | undefined, limit = 900): string {
  const cleaned = cleanText((value ?? "").replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&"), limit);
  return cleaned || "No description supplied by the metadata provider.";
}


export function toEmbed(record: SearchRecord): EmbedBuilder {
  if (record.provider === "AniList") {
    const item = record.item;
    const title = item.title.english ?? item.title.romaji ?? item.title.native ?? "Untitled";
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(title.slice(0, 256))
      .setURL(item.siteUrl)
      .setDescription(safeDescription(item.description))
      .addFields(
        { name: "Provider", value: "AniList", inline: true },
        { name: "Type", value: record.category === "light_novel" ? "Light novel" : record.category, inline: true },
        { name: "Format", value: item.format?.replaceAll("_", " ") ?? "Unavailable", inline: true },
        { name: "Status", value: item.status?.replaceAll("_", " ") ?? "Unavailable", inline: true },
        { name: item.type === "ANIME" ? "Episodes" : "Chapters", value: String(item.episodes ?? item.chapters ?? "Unavailable"), inline: true },
        { name: "Score", value: item.averageScore === null ? "Not rated" : `${item.averageScore}/100`, inline: true },
        { name: "Genres", value: item.genres.slice(0, 8).join(" · ") || "Unavailable", inline: false },
      )
      .setFooter({ text: providerFooter("AniList", "Source metadata") });
    embed.addFields({ name: "Source record", value: formatMetadataSourceReference("AniList", item.id, item.siteUrl), inline: false });
    if (item.trailer) {
      embed.addFields({
        name: "Official trailer",
        value: `[Watch on ${item.trailer.site}](${item.trailer.url})`,
        inline: true,
      });
    }
    if (item.startDate?.year) embed.addFields({ name: "Release year", value: String(item.startDate.year), inline: true });
    if (item.studios.length) embed.addFields({ name: "Studios", value: item.studios.join(", ").slice(0, 900), inline: false });
    if (item.staff.length) embed.addFields({ name: "Creators / staff", value: item.staff.join(", ").slice(0, 900), inline: false });
    if (item.relations.length) {
      embed.addFields({
        name: "Provider relationships",
        value: item.relations.slice(0, 5).map((relation) => `[${relation.title}](${relation.url}) · ${relation.relation.replaceAll("_", " ")}`).join("\n").slice(0, 1000),
        inline: false,
      });
    }
    if (item.coverImage) embed.setThumbnail(item.coverImage);
    if (item.bannerImage) embed.setImage(item.bannerImage);
    return embed;
  }

  if (record.provider === "Kitsu") {
    const item = record.item;
    const episodeOrChapter = item.type === "anime"
      ? (item.episodeCount === null ? "Not reported" : String(item.episodeCount))
      : (item.chapterCount === null ? "Not reported" : String(item.chapterCount));
    const countsLabel = item.type === "anime" ? "Episodes" : "Chapters";
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle(item.title.slice(0, 256))
      .setURL(item.sourceUrl)
      .setDescription(safeDescription(item.description))
      .addFields(
        { name: "Provider", value: "Kitsu", inline: true },
        { name: "Type", value: item.type === "anime" ? "Anime" : "Manga", inline: true },
        { name: "Age rating", value: item.ageRating + (item.ageRatingGuide ? " · " + item.ageRatingGuide : ""), inline: true },
        { name: "Format", value: item.format ?? "Not reported", inline: true },
        { name: "Status", value: item.status ?? "Not reported", inline: true },
        { name: countsLabel, value: episodeOrChapter, inline: true },
        ...(item.type === "manga" && item.volumeCount !== null ? [{ name: "Volumes", value: String(item.volumeCount), inline: true }] : []),
        ...(item.type === "anime" && item.episodeLength !== null ? [{ name: "Episode length", value: item.episodeLength + " minutes", inline: true }] : []),
        { name: "Genres", value: item.genres.slice(0, 8).join(" · ") || "Not reported", inline: false },
        { name: "Categories", value: item.categories.slice(0, 8).join(" · ") || "Not reported", inline: false },
        ...(item.alternateTitles.length ? [{ name: "Alternate titles", value: item.alternateTitles.slice(0, 5).join(" · ").slice(0, 900), inline: false }] : []),
        ...(item.startDate ? [{ name: "Start date", value: item.startDate, inline: true }] : []),
        ...(item.endDate ? [{ name: "End date", value: item.endDate, inline: true }] : []),
        { name: "Rating", value: item.rating === null ? "Not rated" : item.rating.toFixed(2) + "/100 (Kitsu)", inline: true },
      )
      .setFooter({ text: providerFooter("Kitsu", "Public metadata · G/PG titles only") });
    embed.addFields({ name: "Source record", value: formatMetadataSourceReference("Kitsu", item.id, item.sourceUrl), inline: false });
    if (item.image) embed.setThumbnail(item.image);
    return embed;
  }

  if (record.provider === "MangaDex") {
    const item = record.item;
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle(item.title.slice(0, 256)).setURL(item.sourceUrl)
      .setDescription(safeDescription(item.description))
      .addFields(
        { name: "Provider", value: "MangaDex", inline: true },
        { name: "Content rating", value: "Safe", inline: true },
        { name: "Status", value: item.status ?? "Not reported", inline: true },
        { name: "Authors", value: item.authors.join(", ").slice(0, 900) || "Not reported", inline: true },
        { name: "Artists", value: item.artists.join(", ").slice(0, 900) || "Not reported", inline: true },
        { name: "Language / demographic", value: [item.originalLanguage?.toUpperCase(), item.publicationDemographic, item.year ? String(item.year) : null].filter(Boolean).join(" · ") || "Not reported", inline: true },
        { name: "Last volume / chapter", value: [item.lastVolume, item.lastChapter].filter(Boolean).join(" / ") || "Not reported", inline: true },
        { name: "Tags", value: item.tags.slice(0, 10).join(" · ").slice(0, 900) || "Not reported", inline: false },
        ...(item.alternateTitles.length ? [{ name: "Alternate titles", value: item.alternateTitles.slice(0, 5).join(" · ").slice(0, 900), inline: false }] : []),
      ).setFooter({ text: providerFooter("MangaDex", "Safe-rated metadata only") });
    embed.addFields({ name: "Source record", value: formatMetadataSourceReference("MangaDex", item.id, item.sourceUrl), inline: false });
    if (item.coverUrl) embed.setThumbnail(item.coverUrl);
    return embed;
  }

  if (record.provider === "Open Library") {
    const item = record.item;
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle(item.title.slice(0, 256)).setURL(item.sourceUrl)
      .addFields(
        { name: "Provider", value: "Open Library", inline: true },
        { name: "Authors", value: item.authors.join(", ").slice(0, 900) || "Not reported", inline: true },
        { name: "First published", value: item.firstPublishYear ? String(item.firstPublishYear) : "Not reported", inline: true },
        { name: "Editions indexed", value: item.editionCount === null ? "Not reported" : item.editionCount.toLocaleString(), inline: true },
        { name: "Publishers", value: item.publishers.slice(0, 5).join(", ").slice(0, 900) || "Not reported", inline: true },
        { name: "Languages", value: item.languages.slice(0, 5).join(", ").toUpperCase() || "Not reported", inline: true },
        { name: "Subjects", value: item.subjects.slice(0, 10).join(" · ").slice(0, 900) || "Not reported", inline: false },
        ...(item.isbn13.length ? [{ name: "ISBN-13", value: item.isbn13.join(", ").slice(0, 900), inline: false }] : []),
        ...(item.isbn10.length ? [{ name: "ISBN-10", value: item.isbn10.join(", ").slice(0, 900), inline: false }] : []),
      ).setFooter({ text: providerFooter("Open Library", "Work metadata; editions remain distinct") });
    embed.addFields({ name: "Source record", value: formatMetadataSourceReference("Open Library", item.workId, item.sourceUrl), inline: false });
    if (item.coverUrl) embed.setThumbnail(item.coverUrl);
    return embed;
  }

  if (record.provider === "Google Books") {
    const item = record.item;
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(item.title.slice(0, 256))
      .setURL(item.sourceUrl)
      .setDescription(safeDescription(item.description))
      .addFields(
        { name: "Provider", value: "Google Books", inline: true },
        { name: "Subtitle", value: item.subtitle ?? "Unavailable", inline: false },
        { name: "Authors", value: item.authors.join(", ") || "Unavailable", inline: true },
        { name: "Publisher", value: item.publisher ?? "Unavailable", inline: true },
        { name: "Published", value: item.publishedDate ?? "Unavailable", inline: true },
        { name: "Language / format", value: [item.language?.toUpperCase(), item.printType].filter(Boolean).join(" · ") || "Unavailable", inline: true },
        { name: "Pages", value: String(item.pageCount ?? "Unavailable"), inline: true },
        { name: "ISBN-13", value: item.isbn13 ?? "Unavailable", inline: true },
        { name: "ISBN-10", value: item.isbn10 ?? "Unavailable", inline: true },
        { name: "Series", value: [item.seriesBookTitle, item.seriesDisplayNumber, item.seriesOrder ? "Order " + item.seriesOrder : null].filter(Boolean).join(" · ") || "Unavailable", inline: true },
        { name: "Categories", value: item.categories.join(", ") || item.mainCategory || "Unavailable", inline: false },
        { name: "Catalogue region", value: item.catalogueRegion ?? "Not reported", inline: true },
        { name: "Reading access", value: item.viewability ?? "Not reported", inline: true },
        { name: "Digital formats", value: [
          item.pdfAvailable === null ? "PDF not reported" : item.pdfAvailable ? "PDF available" : "PDF unavailable",
          item.epubAvailable === null ? "EPUB not reported" : item.epubAvailable ? "EPUB available" : "EPUB unavailable",
        ].join(" · "), inline: false },
        { name: "Store status", value: item.saleability ?? "Not reported", inline: true },
        { name: "eBook", value: item.isEbook === null ? "Not reported" : item.isEbook ? "Yes" : "No", inline: true },
        { name: "Public domain", value: item.publicDomain === null ? "Not reported" : item.publicDomain ? "Yes" : "No", inline: true },
        ...(item.buyUrl ? [{ name: "Store record", value: "[Open provider store record](" + item.buyUrl + ")", inline: false }] : []),
      )
      .setFooter({ text: providerFooter("Google Books", "Source metadata") });
    embed.addFields({ name: "Source record", value: formatMetadataSourceReference("Google Books", item.id, item.sourceUrl), inline: false });
    if (item.image) embed.setThumbnail(item.image);
    if (item.previewUrl) embed.addFields({ name: "Preview", value: "[Open preview](" + item.previewUrl + ")", inline: true });
    if (item.infoUrl && item.infoUrl !== item.sourceUrl) embed.addFields({ name: "Edition details", value: "[Open Google Books record](" + item.infoUrl + ")", inline: true });
    return embed;
  }

  if (record.provider === "Royal Road") {
    const item = record.item;
    const chapters = item.chapters.slice(0, 3).map((chapter) =>
      "[" + safeDisplay(chapter.title, 160) + "](" + chapter.url + ")"
        + (chapter.publishedAt ? " · <t:" + Math.floor(new Date(chapter.publishedAt).getTime() / 1000) + ":R>" : ""),
    ).join("\n");
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle(item.title.slice(0, 256))
      .setURL(item.sourceUrl)
      .setDescription("Public story metadata from the Royal Road RSS feed. Chapter text is not retrieved.")
      .addFields(
        { name: "Provider", value: "Royal Road RSS", inline: true },
        { name: "Fiction ID", value: String(item.id), inline: true },
        { name: "Author", value: item.author ?? "Not reported in feed", inline: true },
        { name: "Latest update", value: item.latestUpdate ? "<t:" + Math.floor(new Date(item.latestUpdate).getTime() / 1000) + ":F>" : "Not reported", inline: false },
        { name: "Recent chapter links", value: (chapters || "No chapter entries were included in this feed.").slice(0, 1024), inline: false },
      )
      .setFooter({ text: providerFooter("Royal Road", "Public story-specific RSS metadata") });
    embed.addFields({ name: "Source record", value: formatMetadataSourceReference("Royal Road", item.id, item.sourceUrl), inline: false });
    return embed;
  }

  if (
    record.provider === "NovelFire" ||
    record.provider === "Novel Archive" ||
    record.provider === "Wuxia Click" ||
    record.provider === "Novel Updates" ||
    record.provider === "ScribbleHub" ||
    record.provider === "Noveli.to"
  ) {
    const item = record.item;
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(item.title.slice(0, 256))
      .setURL(item.sourceUrl)
      .setDescription(safeDescription(item.description))
      .addFields(
        { name: "Provider", value: item.provider, inline: true },
        { name: "Author", value: item.author ?? "Not reported", inline: true },
        { name: "Status", value: item.status ?? "Not reported", inline: true },
        { name: "Chapters", value: item.chapterCount === null ? "Not reported" : item.chapterCount.toLocaleString(), inline: true },
        { name: "Rating", value: item.rating === null ? "Not reported" : String(item.rating), inline: true },
        { name: "Genres", value: item.genres.slice(0, 8).join(" · ") || "Not reported", inline: false },
        ...(item.format ? [{ name: "Type", value: item.format, inline: true }] : []),
        ...(item.language ? [{ name: "Language", value: item.language, inline: true }] : []),
        ...(item.publicationYear ? [{ name: "Year", value: String(item.publicationYear), inline: true }] : []),
        ...(item.originalPublisher ? [{ name: "Original publisher", value: item.originalPublisher, inline: true }] : []),
        ...(item.englishPublisher ? [{ name: "English publisher", value: item.englishPublisher, inline: true }] : []),
        ...(item.latestChapters.length
          ? [{ name: "Recent chapter titles", value: item.latestChapters.slice(0, 5).join("\n").slice(0, 1_000), inline: false }]
          : []),
        ...(item.latestUpdate ? [{ name: "Last update", value: item.latestUpdate, inline: true }] : []),
      )
      .setFooter({ text: providerFooter(item.provider, "Web-novel metadata") });
    embed.addFields({
      name: "Source record",
      value: formatMetadataSourceReference(item.provider, item.sourceUrl, item.sourceUrl),
      inline: false,
    });
    if (item.image) embed.setThumbnail(item.image);
    return embed;
  }

  if (record.provider === "TMDB") {
    const item = record.item;
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(item.title.slice(0, 256))
      .setURL(item.sourceUrl)
      .setDescription(safeDescription(item.overview))
      .addFields(
        { name: "Provider", value: "TMDB", inline: true },
        { name: "Category", value: item.category === "movie" ? "Film" : "Television", inline: true },
        { name: "Release", value: item.releaseDate ?? "Unavailable", inline: true },
        { name: "Rating", value: item.rating === null ? "Not rated" : `${item.rating.toFixed(1)}/10 (TMDB)`, inline: true },
        { name: "Status", value: item.status ?? "Unavailable", inline: true },
        { name: item.category === "movie" ? "Runtime" : "Episode runtimes", value: item.category === "movie"
          ? (item.runtime ? item.runtime + " minutes" : "Not reported")
          : (item.episodeRuntimes.length ? item.episodeRuntimes.join(" / ") + " minutes" : "Not reported"), inline: true },
        ...(item.certifications.length ? [{
          name: "Regional release certifications",
          value: item.certifications.slice(0, 8).map(entry =>
            entry.region + ": " + entry.certification + (entry.releaseDate ? " · " + entry.releaseDate.slice(0, 10) : ""),
          ).join("\n").slice(0, 1024),
          inline: false,
        }] : []),
        ...(item.contentRatings.length ? [{
          name: "Regional TV content ratings",
          value: item.contentRatings.slice(0, 8).map(entry => entry.region + ": " + entry.rating).join("\n").slice(0, 1024),
          inline: false,
        }] : []),
      )
      .setFooter({ text: providerFooter("TMDB", "Source metadata · Country-specific ratings are shown only when supplied") });
    embed.addFields({ name: "Source record", value: formatMetadataSourceReference("TMDB", item.id, item.sourceUrl), inline: false });
    if (item.image) embed.setThumbnail(item.image);
    return embed;
  }

  if (record.provider === "Steam") {
    const item = record.item;
    const price = item.isFree
      ? "Free to Play"
      : item.price
        ? `${item.price.final} · ${item.priceRegion} store`
        : "Price unavailable";
    const sourceUrl = `https://store.steampowered.com/app/${item.appId}`;
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(item.title.slice(0, 256))
      .setURL(sourceUrl)
      .setDescription(safeDescription(item.shortDescription, 500))
      .addFields(
        { name: "Provider", value: "Steam Store", inline: true },
        { name: "Price", value: price, inline: true },
        { name: "Release", value: item.comingSoon ? "Coming soon" : item.releaseDate ?? "Unavailable", inline: true },
        { name: "Genres", value: item.genres.join(", ") || "Unavailable", inline: false },
        { name: "Platforms", value: item.platforms.join(", ") || "Unavailable", inline: true },
        { name: "Developers", value: item.developers.join(", ") || "Unavailable", inline: true },
        { name: "Publishers", value: item.publishers.join(", ") || "Unavailable", inline: true },
      )
      .setFooter({ text: providerFooter("Steam", item.priceRegion + " store metadata") });
    embed.addFields({
      name: "Source record",
      value: formatMetadataSourceReference("Steam Store", item.appId, sourceUrl),
      inline: false,
    });
    if (item.headerImage) embed.setImage(item.headerImage);
    return embed;
  }

  const item = record.item;
  const embed = new EmbedBuilder()
    .setColor(EMBED_COLOURS.primary)
    .setTitle(item.title.slice(0, 256))
    .setURL(item.sourceUrl)
    .setDescription(safeDescription(item.summary))
    .addFields(
      { name: "Provider", value: "IGDB", inline: true },
      { name: "First release", value: item.releaseDate ?? "Unavailable", inline: true },
      { name: "Genres", value: item.genres.join(", ") || "Unavailable", inline: false },
      { name: "Platforms", value: item.platforms.join(", ") || "Unavailable", inline: false },
      { name: "Developers", value: item.developers.join(", ") || "Unavailable", inline: true },
      { name: "Publishers", value: item.publishers.join(", ") || "Unavailable", inline: true },
      { name: "User rating", value: item.rating === null ? "Not rated" : item.rating.toFixed(1) + "/100 · " + item.ratingCount + " rating(s)", inline: true },
      { name: "Critic rating", value: item.aggregatedRating === null ? "Not rated" : item.aggregatedRating.toFixed(1) + "/100 · " + item.aggregatedRatingCount + " review(s)", inline: true },
    )
    .setFooter({ text: providerFooter("IGDB", "Source metadata · Ratings retain IGDB scores on a 0–100 scale") });
  embed.addFields({ name: "Source record", value: formatMetadataSourceReference("IGDB", item.id, item.sourceUrl), inline: false });
  if (item.image?.startsWith("https://")) embed.setThumbnail(item.image);
  return embed;
}

export function detailsButtons(record: SearchRecord): ActionRowBuilder<ButtonBuilder>[] {
  if (record.provider === "AniList") {
    return [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`discover:recommend:${record.item.type}:${record.item.id}`)
        .setLabel("Related recommendations")
        .setStyle(ButtonStyle.Secondary),
    )];
  }
  if (record.provider === "TMDB") {
    return [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`discover:tmdb-details:${record.category}:${record.item.id}`)
        .setLabel("Full runtime and rating details").setStyle(ButtonStyle.Secondary),
    )];
  }
  if (record.provider === "IGDB" && record.category === "game") {
    return [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`discover:similar:game:${record.item.id}`)
        .setLabel("Similar games")
        .setStyle(ButtonStyle.Secondary),
    )];
  }
  return [];
}

