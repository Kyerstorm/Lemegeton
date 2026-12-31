import { AniListClient } from "@/helpers/integration/anime/anilist.js";
import { IgdbClient } from "@/helpers/integration/gaming/igdb.js";
import { TmdbClient } from "@/helpers/integration/metadata/tmdb.js";
import { MusicDiscovery } from "@/helpers/integration/music/music-discovery.js";
import { WikidataClient } from "@/helpers/integration/metadata/wikidata.js";
import { MediaSourceClients } from "@/helpers/integration/metadata/media-source-clients.js";
import type { AniListPublicEntity } from "@/helpers/integration/anime/anilist.js";
import type { IgdbCompany } from "@/helpers/integration/gaming/igdb.js";
import type { TmdbOrganization } from "@/helpers/integration/metadata/tmdb.js";
import type { MusicLabelResult } from "@/helpers/integration/music/music-discovery.js";
import type { WikidataEntity } from "@/helpers/integration/metadata/wikidata.js";
import type { MediaSourceSearchRecord } from "@/helpers/integration/metadata/media-source-clients.js";

export type IndustryCategory = "anime-studio" | "game-company" | "screen-company" | "tv-network" | "music-label" | "publisher" | "knowledge";

export type IndustryRecord =
  | { kind: "anime-studio"; item: AniListPublicEntity }
  | { kind: "game-company"; item: IgdbCompany }
  | { kind: "screen-company"; item: TmdbOrganization }
  | { kind: "tv-network"; item: TmdbOrganization; discoveredFrom: string }
  | { kind: "music-label"; item: MusicLabelResult }
  | { kind: "knowledge"; item: WikidataEntity }
  | { kind: "source"; item: MediaSourceSearchRecord }

export function nameOf(record: IndustryRecord): string {
  if (record.kind === "knowledge") return record.item.label;
  if (record.kind === "source") return record.item.title;
  return record.item.name;
}

export function sourceOf(record: IndustryRecord): string {
  switch (record.kind) {
    case "anime-studio": return record.item.url;
    case "game-company": return record.item.sourceUrl;
    case "screen-company":
    case "tv-network": return record.item.sourceUrl;
    case "music-label": return record.item.sourceUrl;
    case "knowledge": return record.item.url;
    case "source": return record.item.url;
  }
}


export interface IndustrySearchProviders {
  anilist: Pick<AniListClient, "searchStudios">;
  igdb: Pick<IgdbClient, "searchCompanies">;
  tmdb: Pick<TmdbClient, "searchCompanies" | "search" | "networksForTv">;
  music: Pick<MusicDiscovery, "searchLabels">;
  mediaSources: Pick<MediaSourceClients, "searchOrganizations">;
  wikidata: Pick<WikidataClient, "searchEntities">;
}

export function industryProviderIdentity(record: IndustryRecord): { provider: string; providerId: string } {
  switch (record.kind) {
    case "anime-studio": return { provider: "anilist:studio", providerId: String(record.item.id) };
    case "game-company": return { provider: "igdb:company", providerId: String(record.item.id) };
    case "screen-company": return { provider: "tmdb:company", providerId: String(record.item.id) };
    case "tv-network": return { provider: "tmdb:network", providerId: String(record.item.id) };
    case "music-label": return { provider: "musicbrainz:label", providerId: record.item.id };
    case "knowledge": return { provider: "wikidata:entity", providerId: record.item.id };
    case "source": return { provider: "media-source:" + record.item.sourceId, providerId: record.item.providerId };
  }
}

export function wikidataRelationRole(
  relation: { subjectId: string; propertyId: string },
  entityId: string,
): string | null {
  const isSubject = relation.subjectId === entityId;
  switch (relation.propertyId) {
    case "P749": return isSubject ? "Parent organization" : "Subsidiary";
    case "P355": return isSubject ? "Subsidiary" : "Parent organization";
    case "P127": return isSubject ? "Owned by" : "Owner of";
    case "P1365": return isSubject ? "Predecessor" : "Successor";
    case "P1366": return isSubject ? "Successor" : "Predecessor";
    case "P112": return isSubject ? "Founded by" : "Founded organization";
    default: return null;
  }
}

export async function searchIndustryOrganizations(
  query: string,
  category: IndustryCategory,
  providers: IndustrySearchProviders,
): Promise<IndustryRecord[]> {
  if (query.length < 2 || query.length > 100) return [];
  switch (category) {
    case "anime-studio": {
      const [anilist, external] = await Promise.all([
        providers.anilist.searchStudios(query),
        providers.mediaSources.searchOrganizations(query),
      ]);
      return [
        ...anilist.map(item => ({ kind: "anime-studio", item }) as IndustryRecord),
        ...external.filter(item => item.organizationType === "Animation studio")
          .map(item => ({ kind: "source", item }) as IndustryRecord),
      ].slice(0, 25);
    }
    case "game-company":
      return (await providers.igdb.searchCompanies(query)).map(item => ({ kind: "game-company", item }));
    case "screen-company":
      return (await providers.tmdb.searchCompanies(query)).map(item => ({ kind: "screen-company", item }));
    case "tv-network": {
      const shows = await providers.tmdb.search(query, "tv");
      const resolved = await Promise.allSettled(shows.slice(0, 6).map(async show => ({
        title: show.title,
        networks: await providers.tmdb.networksForTv(show.id),
      })));
      const unique = new Map<string, IndustryRecord>();
      for (const result of resolved) {
        if (result.status !== "fulfilled") continue;
        for (const item of result.value.networks) {
          unique.set("tmdb:" + item.id, { kind: "tv-network", item, discoveredFrom: result.value.title });
        }
      }
      const external = await providers.mediaSources.searchOrganizations(query);
      for (const item of external.filter(source => source.organizationType === "Television network")) {
        unique.set("media-source:" + item.sourceId + ":" + item.providerId, { kind: "source", item });
      }
      return [...unique.values()].slice(0, 20);
    }
    case "music-label":
      return (await providers.music.searchLabels(query)).map(item => ({ kind: "music-label", item }));
    case "publisher":
      return (await providers.mediaSources.searchOrganizations(query))
        .filter(item => item.organizationType === "Publisher")
        .map(item => ({ kind: "source", item }));
    case "knowledge":
      return (await providers.wikidata.searchEntities(query)).map(item => ({ kind: "knowledge", item }));
  }
}
