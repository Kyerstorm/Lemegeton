import type { AniListCreator, AniListMedia, AniListPublicEntity } from "@/helpers/integration/anime/anilist.js";
import type { TmdbMedia, TmdbOrganization, TmdbPerson } from "@/helpers/integration/metadata/tmdb.js";
import type { IgdbCompany, IgdbGame } from "@/helpers/integration/gaming/igdb.js";
import type { GoogleBook } from "@/helpers/integration/books/google-books.js";
import type { OpenLibraryWork } from "@/helpers/integration/books/open-library.js";
import type { KitsuMedia } from "@/helpers/integration/anime/kitsu.js";
import type { MangaDexMedia } from "@/helpers/integration/manga/mangadex.js";
import type { MusicArtistResult } from "@/helpers/integration/music/music-discovery.js";
import type { MediaSourceSearchRecord } from "@/helpers/integration/metadata/media-source-clients.js";
import type { WikidataEntity } from "@/helpers/integration/metadata/wikidata.js";
import { normalizeTimelineDate, timelineDateFromParts } from "@/helpers/media/timeline-events.js";
import type { BotConfig } from "@/helpers/runtime/config.js";
import { AniListClient } from "@/helpers/integration/anime/anilist.js";
import { TmdbClient } from "@/helpers/integration/metadata/tmdb.js";
import { IgdbClient } from "@/helpers/integration/gaming/igdb.js";
import { GoogleBooksClient } from "@/helpers/integration/books/google-books.js";
import { OpenLibraryClient } from "@/helpers/integration/books/open-library.js";
import { KitsuClient } from "@/helpers/integration/anime/kitsu.js";
import { MangaDexClient } from "@/helpers/integration/manga/mangadex.js";
import { MusicDiscovery, type MusicReleaseGroup } from "@/helpers/integration/music/music-discovery.js";
import { MediaSourceClients } from "@/helpers/integration/metadata/media-source-clients.js";
import { WikidataClient } from "@/helpers/integration/metadata/wikidata.js";
import { aniListReleaseOrder, tmdbCollectionReleaseOrder } from "@/helpers/media/franchise-order.js";
import { sortTimelineEvents, wikidataSequenceEvents, type TimelineEvent } from "@/helpers/media/timeline-events.js";

export type TimelineCategory = "anime" | "manga" | "light-novel" | "screen" | "game" | "book" | "music" | "creator" | "organization" | "franchise-wiki";
export type TimelineRecord =
  | { kind: "anilist"; category: "anime" | "manga" | "light-novel"; item: AniListMedia }
  | { kind: "tmdb"; category: "movie" | "tv"; item: TmdbMedia }
  | { kind: "igdb"; category: "game"; item: IgdbGame }
  | { kind: "google-books"; category: "book"; item: GoogleBook }
  | { kind: "open-library"; category: "book"; item: OpenLibraryWork }
  | { kind: "musicbrainz"; category: "music"; item: MusicArtistResult }
  | { kind: "kitsu"; category: "anime" | "manga"; item: KitsuMedia }
  | { kind: "mangadex"; category: "manga"; item: MangaDexMedia }
  | { kind: "external"; category: MediaSourceSearchRecord["category"]; item: MediaSourceSearchRecord }
  | { kind: "wikidata"; category: "franchise-wiki"; item: WikidataEntity }
  | { kind: "anilist-creator"; category: "creator"; item: AniListCreator }
  | { kind: "tmdb-person"; category: "creator"; item: TmdbPerson }
  | { kind: "anilist-studio"; category: "organization"; item: AniListPublicEntity }
  | { kind: "tmdb-organization"; category: "organization"; item: TmdbOrganization }
  | { kind: "igdb-company"; category: "organization"; item: IgdbCompany };

export type SequenceType = "release" | "publication" | "adaptation" | "continuity" | "in-universe"

export function titleOf(record: TimelineRecord): string {
  switch (record.kind) {
    case "anilist": return record.item.title.english ?? record.item.title.romaji ?? record.item.title.native ?? "Untitled";
    case "tmdb": return record.item.title;
    case "igdb": return record.item.title;
    case "google-books": return record.item.title;
    case "open-library": return record.item.title;
    case "musicbrainz": return record.item.name;
    case "kitsu": return record.item.title;
    case "mangadex": return record.item.title;
    case "external": return record.item.title;
    case "wikidata": return record.item.label;
    case "anilist-creator": return record.item.name;
    case "tmdb-person": return record.item.name;
    case "anilist-studio": return record.item.name;
    case "tmdb-organization": return record.item.name;
    case "igdb-company": return record.item.name;
  }
}

export function sourceOf(record: TimelineRecord): string {
  switch (record.kind) {
    case "anilist": return record.item.siteUrl;
    case "tmdb": return record.item.sourceUrl;
    case "igdb": return record.item.sourceUrl;
    case "google-books": return record.item.sourceUrl;
    case "open-library": return record.item.sourceUrl;
    case "musicbrainz": return "https://musicbrainz.org/artist/" + record.item.id;
    case "kitsu": return record.item.sourceUrl;
    case "mangadex": return record.item.sourceUrl;
    case "external": return record.item.url;
    case "wikidata": return record.item.url;
    case "anilist-creator": return record.item.url;
    case "tmdb-person": return record.item.sourceUrl;
    case "anilist-studio": return record.item.url;
    case "tmdb-organization": return record.item.sourceUrl;
    case "igdb-company": return record.item.sourceUrl;
  }
}

export function dateOf(record: TimelineRecord) {
  switch (record.kind) {
    case "anilist": return timelineDateFromParts(record.item.startDate);
    case "tmdb": return normalizeTimelineDate(record.item.releaseDate);
    case "igdb": return normalizeTimelineDate(record.item.releaseDate);
    case "google-books": return normalizeTimelineDate(record.item.publishedDate);
    case "open-library": return normalizeTimelineDate(record.item.firstPublishYear ? String(record.item.firstPublishYear) : null);
    case "musicbrainz": return normalizeTimelineDate(record.item.beginDate);
    case "kitsu": return normalizeTimelineDate(record.item.startDate);
    case "mangadex": return normalizeTimelineDate(record.item.year ? String(record.item.year) : null);
    case "external": return normalizeTimelineDate(record.item.category === "community" ? null : record.item.date);
    case "wikidata": return normalizeTimelineDate(null);
    case "anilist-creator": return normalizeTimelineDate(null);
    case "tmdb-person": return normalizeTimelineDate(null);
    case "anilist-studio": return normalizeTimelineDate(null);
    case "tmdb-organization": return normalizeTimelineDate(null);
    case "igdb-company": return normalizeTimelineDate(null);
  }
}

export function sourceLabel(record: TimelineRecord): string {
  switch (record.kind) {
    case "anilist": return "AniList";
    case "tmdb": return "TMDB";
    case "igdb": return "IGDB";
    case "google-books": return "Google Books";
    case "open-library": return "Open Library";
    case "musicbrainz": return "MusicBrainz";
    case "kitsu": return "Kitsu";
    case "mangadex": return "MangaDex";
    case "external": return record.item.sourceName;
    case "wikidata": return "Wikidata";
    case "anilist-creator": return "AniList";
    case "tmdb-person": return "TMDB";
    case "anilist-studio": return "AniList";
    case "tmdb-organization": return "TMDB";
    case "igdb-company": return "IGDB";
  }
}

export interface TimelineDiscoveryProviders {
  anilist: Pick<AniListClient, "search" | "searchCreators" | "searchStudios" | "getMediaById">;
  tmdb: Pick<TmdbClient, "search" | "searchPeople" | "searchCompanies" | "searchNetworks" | "collectionForMovie" | "tvDetails" | "tvSeason" | "personCredits" | "networkShows" | "companyMedia">;
  igdb: Pick<IgdbClient, "search" | "searchCompanies" | "getCompanyExplorer">;
  books: Pick<GoogleBooksClient, "search">;
  openLibrary: Pick<OpenLibraryClient, "searchTitle">;
  kitsu: Pick<KitsuClient, "search">;
  mangaDex: Pick<MangaDexClient, "search">;
  music: Pick<MusicDiscovery, "searchArtists" | "discography">;
  mediaSources: Pick<MediaSourceClients, "searchEnabledMediaWikis" | "searchChronologyReferences" | "search">;
  wikidata: Pick<WikidataClient, "searchEntities" | "sequenceRelations">;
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

export class TimelineDiscovery {
  constructor(
    private readonly providers: TimelineDiscoveryProviders,
    private readonly chronologySourcesEnabled: boolean,
  ) {}

  async search(query: string, category: TimelineCategory): Promise<TimelineRecord[]> {
    const tasks: Array<Promise<TimelineRecord[]>> = [];
    if (category === "franchise-wiki") {
      const results = await Promise.allSettled([
        this.providers.mediaSources.searchEnabledMediaWikis(query),
        this.providers.mediaSources.searchChronologyReferences(query),
        this.providers.wikidata.searchEntities(query),
      ]);
      if (results.every(result => result.status === "rejected")) {
        throw new Error("The enabled chronology sources are temporarily unavailable.");
      }
      const wikiRecords = results[0].status === "fulfilled" ? results[0].value : [];
      const chronology = results[1].status === "fulfilled" ? results[1].value : [];
      const wikidataEntities = results[2].status === "fulfilled" ? results[2].value : [];
      if (!wikiRecords.length && !chronology.length && !wikidataEntities.length
        && !this.chronologySourcesEnabled) {
        throw new Error("No franchise wikis or chronology sources are enabled for automated search.");
      }
      return [
        ...wikiRecords.map(item => ({ kind: "external", category: item.category, item }) as TimelineRecord),
        ...chronology.map(item => ({ kind: "external", category: item.category, item }) as TimelineRecord),
        ...wikidataEntities.map(item => ({ kind: "wikidata", category: "franchise-wiki", item }) as TimelineRecord),
      ].slice(0, 25);
    }
    if (category === "creator") {
      tasks.push(
        this.providers.anilist.searchCreators(query).then(items => items.map(item => ({ kind: "anilist-creator", category, item }) as TimelineRecord)),
        this.providers.tmdb.searchPeople(query).then(items => items.map(item => ({ kind: "tmdb-person", category, item }) as TimelineRecord)),
      );
    } else if (category === "organization") {
      tasks.push(
        this.providers.anilist.searchStudios(query).then(items => items.map(item => ({ kind: "anilist-studio", category, item }) as TimelineRecord)),
        this.providers.tmdb.searchCompanies(query).then(items => items.map(item => ({ kind: "tmdb-organization", category, item }) as TimelineRecord)),
        this.providers.tmdb.searchNetworks(query).then(items => items.map(item => ({ kind: "tmdb-organization", category, item }) as TimelineRecord)),
        this.providers.igdb.searchCompanies(query).then(items => items.map(item => ({ kind: "igdb-company", category, item }) as TimelineRecord)),
      );
    } else if (category === "anime" || category === "manga" || category === "light-novel") {
      const type = category === "anime" ? "ANIME" : "MANGA";
      tasks.push(this.providers.anilist.search(query, type, category === "light-novel")
        .then(items => items.map(item => ({ kind: "anilist", category, item }) as TimelineRecord)));
      if (category !== "light-novel") {
        const kitsuType = category === "anime" ? "anime" : "manga";
        tasks.push(this.providers.kitsu.search(query, kitsuType)
          .then(items => items.map(item => ({ kind: "kitsu", category: kitsuType, item }) as TimelineRecord)));
        if (category === "manga") {
          tasks.push(this.providers.mangaDex.search(query)
            .then(items => items.map(item => ({ kind: "mangadex", category: "manga", item }) as TimelineRecord)));
        }
      }
    } else if (category === "screen") {
      tasks.push(
        this.providers.tmdb.search(query, "movie").then(items => items.map(item => ({ kind: "tmdb", category: "movie", item }) as TimelineRecord)),
        this.providers.tmdb.search(query, "tv").then(items => items.map(item => ({ kind: "tmdb", category: "tv", item }) as TimelineRecord)),
      );
    } else if (category === "game") {
      tasks.push(this.providers.igdb.search(query).then(items => items.map(item => ({ kind: "igdb", category: "game", item }) as TimelineRecord)));
    } else if (category === "book") {
      tasks.push(
        this.providers.books.search(query).then(items => items.map(item => ({ kind: "google-books", category: "book", item }) as TimelineRecord)),
        this.providers.openLibrary.searchTitle(query).then(items => items.map(item => ({ kind: "open-library", category: "book", item }) as TimelineRecord)),
      );
    } else if (category === "music") {
      tasks.push(this.providers.music.searchArtists(query).then(items => items.map(item => ({ kind: "musicbrainz", category: "music", item }) as TimelineRecord)));
    }
    if (category === "anime" || category === "manga" || category === "book" || category === "music") {
      tasks.push(this.providers.mediaSources.search(query, category)
        .then(items => items.map(item => ({ kind: "external", category: item.category, item }) as TimelineRecord)));
    }
    if (category !== "creator" && category !== "organization") {
      tasks.push(this.providers.mediaSources.searchChronologyReferences(query)
        .then(items => items.map(item => ({ kind: "external", category: item.category, item }) as TimelineRecord)));
    }
    const settled = await Promise.allSettled(tasks);
    const records = settled.flatMap(result => result.status === "fulfilled" ? result.value : []);
    if (!records.length && settled.every(result => result.status === "rejected")) {
      throw new Error("All providers for this category are unavailable or not configured.");
    }
    const unique = new Map<string, TimelineRecord>();
    for (const record of records) {
      const key = record.kind === "external"
        ? "external:" + record.item.sourceId + ":" + record.item.providerId
        : record.kind + ":" + sourceOf(record);
      if (!unique.has(key)) unique.set(key, record);
    }
    return [...unique.values()].slice(0, 25);
  }

  async buildEvents(record: TimelineRecord, mode: SequenceType): Promise<TimelineEvent[]> {
    const events: TimelineEvent[] = [];
    const selectedTitle = titleOf(record);
    const selectedSource = sourceLabel(record);
    if (mode === "release" || mode === "publication") {
      const date = dateOf(record);
      if (date.label !== "Date not supplied") events.push(event(
        "selected:" + sourceOf(record),
        selectedTitle,
        date,
        mode === "publication" ? "First publication / edition" : "First release",
        selectedSource,
        sourceOf(record),
        null,
        mode,
      ));
    }
    if (record.kind === "anilist") {
      const relationships = record.item.relations;
      for (const relation of relationships) {
        const relevant = mode === "adaptation"
          ? ["ADAPTATION", "SOURCE", "CHARACTER"].includes(relation.relation.toUpperCase())
          : mode === "continuity" || mode === "in-universe"
            ? ["PREQUEL", "SEQUEL", "PARENT", "SIDE_STORY", "ALTERNATIVE", "SPIN_OFF"].includes(relation.relation.toUpperCase())
            : (mode === "release" || mode === "publication");
        if (!relevant) continue;
        events.push(event(
          "anilist:" + relation.id,
          relation.title,
          timelineDateFromParts(relation.startDate),
          relation.relation.replaceAll("_", " "),
          "AniList",
          relation.url,
          mode === "in-universe" ? "Provider relationship only; this does not establish a calendar date inside the fictional world." : null,
          mode === "publication" ? "publication" : mode,
        ));
      }
      if ((mode === "release" || mode === "publication") && relationships.length) {
        const order = aniListReleaseOrder({
          title: selectedTitle,
          url: sourceOf(record),
          startDate: record.item.startDate,
        }, relationships.map(item => ({
          title: item.title,
          url: item.url,
          startDate: item.startDate,
        })));
        if (order) {
          return order.flatMap(item => item.url ? [event(
            "ordered:" + item.url,
            item.title,
            normalizeTimelineDate(item.date),
            "Provider related-work release date",
            "AniList",
            item.url,
            null,
            mode,
          )] : []);
        }
      }
    } else if (record.kind === "tmdb") {
      if (mode === "release" && record.category === "movie") {
        try {
          const collection = await this.providers.tmdb.collectionForMovie(record.item.id);
          if (collection) {
            const order = tmdbCollectionReleaseOrder(collection.items);
            if (order) {
              return order.flatMap(item => item.url ? [event(
                "tmdb:" + item.url,
                item.title,
                normalizeTimelineDate(item.date),
                "Collection film release",
                "TMDB",
                item.url,
                null,
                "release",
              )] : []);
            }
          }
        } catch {
          // A collection lookup is supplemental; the selected film date remains available.
        }
      }
      if (mode === "release" && record.category === "tv") {
        try {
          const details = await this.providers.tmdb.tvDetails(record.item.id);
          if (details) {
            const seasons = await Promise.allSettled(details.seasons.slice(0, 4).map(season => this.providers.tmdb.tvSeason(record.item.id, season.seasonNumber)));
            for (const result of seasons) {
              if (result.status !== "fulfilled" || !result.value) continue;
              for (const episode of result.value.episodes.slice(0, 20)) {
                if (!episode.airDate) continue;
                events.push(event(
                  "tmdb-episode:" + episode.sourceUrl,
                  result.value.name + " · " + episode.name,
                  normalizeTimelineDate(episode.airDate),
                  "Episode broadcast",
                  "TMDB",
                  episode.sourceUrl,
                  null,
                  "release",
                ));
              }
            }
          }
        } catch {
          // TV detail/season lookups are supplemental to the first-air date.
        }
      }
    } else if (record.kind === "musicbrainz" && (mode === "release" || mode === "publication")) {
      try {
        const releases: MusicReleaseGroup[] = await this.providers.music.discography(record.item.id);
        for (const release of releases) {
          events.push(event(
            "musicbrainz-release:" + release.id,
            release.title,
            normalizeTimelineDate(release.firstReleaseDate),
            release.type ?? "Music release",
            "MusicBrainz",
            "https://musicbrainz.org/release-group/" + release.id,
            null,
            "release",
          ));
        }
      } catch {
        // Artist details remain available when discography retrieval is unavailable.
      }
    } else if (record.kind === "wikidata" && mode === "continuity") {
      try {
        const relations = await this.providers.wikidata.sequenceRelations(record.item.id);
        events.push(...wikidataSequenceEvents(relations));
      } catch {
        // Keep the Wikidata entity usable when the optional sequence query is unavailable.
      }
    } else if (record.kind === "anilist-creator" && (mode === "release" || mode === "publication")) {
      const works = record.item.media.slice(0, 12).flatMap(work => {
        const match = /^https:\/\/anilist\.co\/(?:anime|manga)\/(\d+)(?:\/|$)/.exec(work.url);
        const id = match ? Number(match[1]) : NaN;
        return Number.isSafeInteger(id) && id > 0 ? [{ id, type: work.type, title: work.title, url: work.url, role: work.role }] : [];
      });
      const results = await Promise.allSettled(works.map(async work => {
        const media = await this.providers.anilist.getMediaById(work.id, work.type);
        return event("anilist-creator:" + work.type + ":" + work.id, work.title,
          timelineDateFromParts(media?.startDate ?? null), "Creator credit · " + work.role,
          "AniList", work.url, null, mode);
      }));
      events.push(...results.flatMap(result => result.status === "fulfilled" ? [result.value] : []));
    } else if (record.kind === "anilist-studio" && (mode === "release" || mode === "publication")) {
      const results = await Promise.allSettled(record.item.works.slice(0, 12).map(async work => {
        const media = await this.providers.anilist.getMediaById(work.id, work.type);
        return event("anilist-studio:" + work.type + ":" + work.id, work.title,
          timelineDateFromParts(media?.startDate ?? null), "Studio credit" + (work.role ? " · " + work.role : ""),
          "AniList", work.url, null, mode);
      }));
      events.push(...results.flatMap(result => result.status === "fulfilled" ? [result.value] : []));
    } else if (record.kind === "tmdb-person" && (mode === "release" || mode === "publication")) {
      const credits = await this.providers.tmdb.personCredits(record.item.id);
      events.push(...credits.slice(0, 40).map(credit => event(
        "tmdb-person:" + credit.category + ":" + credit.id, credit.title, normalizeTimelineDate(credit.releaseDate),
        (credit.category === "movie" ? "Film credit" : "Television credit") + (credit.role ? " · " + credit.role : ""),
        "TMDB", credit.sourceUrl, null, mode,
      )));
    } else if (record.kind === "tmdb-organization" && (mode === "release" || mode === "publication")) {
      const releases = record.item.kind === "network"
        ? await this.providers.tmdb.networkShows(record.item.id)
        : (await Promise.allSettled([
            this.providers.tmdb.companyMedia(record.item.id, "movie"),
            this.providers.tmdb.companyMedia(record.item.id, "tv"),
          ])).flatMap(result => result.status === "fulfilled" ? result.value : []);
      events.push(...releases.slice(0, 40).map(media => event(
        "tmdb-organization:" + media.category + ":" + media.id, media.title, normalizeTimelineDate(media.releaseDate),
        media.category === "movie" ? "Film production credit" : "Television production credit",
        "TMDB", media.sourceUrl, null, mode,
      )));
    } else if (record.kind === "igdb-company" && (mode === "release" || mode === "publication")) {
      const explorer = await this.providers.igdb.getCompanyExplorer(record.item.id);
      for (const credit of explorer?.credits ?? []) {
        if (credit.releases.length) {
          for (const release of credit.releases.slice(0, 8)) {
            events.push(event(
              "igdb-company-release:" + credit.gameId + ":" + release.date + ":" + (release.platform ?? "") + ":" + (release.region ?? ""),
              credit.title, normalizeTimelineDate(release.date), "Game release · " + credit.roles.join(" / "),
              "IGDB", credit.sourceUrl, null, mode, release.region, release.platform,
            ));
          }
        } else {
          events.push(event("igdb-company-credit:" + credit.gameId, credit.title, normalizeTimelineDate(credit.releaseDate),
            "Game credit · " + credit.roles.join(" / "), "IGDB", credit.sourceUrl, null, mode));
        }
      }
    }
    return sortTimelineEvents(events).slice(0, 25);
  }

  providerIdentity(record: TimelineRecord): { provider: string; providerId: string } {
    switch (record.kind) {
      case "anilist": return { provider: "anilist:" + record.item.type.toLowerCase(), providerId: String(record.item.id) };
      case "tmdb": return { provider: "tmdb:" + record.category, providerId: String(record.item.id) };
      case "igdb": return { provider: "igdb:game", providerId: String(record.item.id) };
      case "google-books": return { provider: "google-books:volume", providerId: record.item.id };
      case "open-library": return { provider: "open-library:work", providerId: record.item.workId };
      case "musicbrainz": return { provider: "musicbrainz:artist", providerId: record.item.id };
      case "kitsu": return { provider: "kitsu:" + record.category, providerId: record.item.id };
      case "mangadex": return { provider: "mangadex:manga", providerId: record.item.id };
      case "external": return { provider: "media-source:" + record.item.sourceId, providerId: record.item.providerId };
      case "wikidata": return { provider: "wikidata:entity", providerId: record.item.id };
      case "anilist-creator": return { provider: "anilist:staff", providerId: String(record.item.id) };
      case "tmdb-person": return { provider: "tmdb:person", providerId: String(record.item.id) };
      case "anilist-studio": return { provider: "anilist:studio", providerId: String(record.item.id) };
      case "tmdb-organization": return { provider: "tmdb:" + record.item.kind, providerId: String(record.item.id) };
      case "igdb-company": return { provider: "igdb:company", providerId: String(record.item.id) };
    }
  }
}

export function createTimelineDiscovery(config: BotConfig): TimelineDiscovery {
  return new TimelineDiscovery({
    anilist: new AniListClient(config.anilistApiUrl, config.anilistTimeoutMs),
    tmdb: new TmdbClient(config.tmdbBearerToken),
    igdb: new IgdbClient(config.igdbClientId, config.igdbClientSecret),
    books: new GoogleBooksClient(config.googleBooksApiKey),
    openLibrary: new OpenLibraryClient(),
    music: new MusicDiscovery(config),
    kitsu: new KitsuClient(),
    mangaDex: new MangaDexClient(),
    mediaSources: new MediaSourceClients(config),
    wikidata: new WikidataClient(),
  }, config.mediaWikiEnabledSources.length > 0 || config.mediaSourceScrapeAllowlist.length > 0);
}
