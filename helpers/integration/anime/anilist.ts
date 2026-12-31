import { createHash } from "node:crypto";
import { secureRandBelow } from "@/helpers/security/crypto-random.js";
import { cacheAllowRateLimit, cacheGet, cacheSet } from "@/src/utility/database/Redis/cache.js";
import { fetchProviderResponse } from "@/helpers/integration/provider-http.js";
export type AniListMediaType = "ANIME" | "MANGA";
export type AniListMediaFormat = "TV" | "TV_SHORT" | "MOVIE" | "SPECIAL" | "OVA" | "ONA" | "MUSIC" | "MANGA" | "NOVEL" | "ONE_SHOT";
export type AniListMediaStatus = "FINISHED" | "RELEASING" | "NOT_YET_RELEASED" | "CANCELLED" | "HIATUS";
export type AniListMediaSeason = "WINTER" | "SPRING" | "SUMMER" | "FALL";
export type AniListMediaSource =
  | "ORIGINAL" | "MANGA" | "LIGHT_NOVEL" | "VISUAL_NOVEL" | "VIDEO_GAME"
  | "OTHER" | "NOVEL" | "DOUJINSHI" | "ANIME" | "WEB_NOVEL" | "LIVE_ACTION"
  | "GAME" | "COMIC" | "MULTIMEDIA_PROJECT" | "PICTURE_BOOK";
export type AniListMediaSort =
  | "ID" | "ID_DESC"
  | "TITLE_ROMAJI" | "TITLE_ROMAJI_DESC"
  | "TITLE_ENGLISH" | "TITLE_ENGLISH_DESC"
  | "TITLE_NATIVE" | "TITLE_NATIVE_DESC"
  | "TYPE" | "TYPE_DESC" | "FORMAT" | "FORMAT_DESC"
  | "START_DATE" | "START_DATE_DESC" | "END_DATE" | "END_DATE_DESC"
  | "SCORE" | "SCORE_DESC" | "POPULARITY" | "POPULARITY_DESC"
  | "TRENDING" | "TRENDING_DESC" | "EPISODES" | "EPISODES_DESC"
  | "DURATION" | "DURATION_DESC" | "STATUS" | "STATUS_DESC"
  | "CHAPTERS" | "CHAPTERS_DESC" | "VOLUMES" | "VOLUMES_DESC"
  | "UPDATED_AT" | "UPDATED_AT_DESC" | "SEARCH_MATCH"
  | "FAVOURITES" | "FAVOURITES_DESC";
export type AniListDateFilter = string | number;

export interface AniListSearchFilters {
  genre?: string;
  yearFrom?: number;
  yearTo?: number;
  status?: AniListMediaStatus | string;
  statusNot?: AniListMediaStatus;
  format?: AniListMediaFormat | string;
  season?: AniListMediaSeason | string;
  seasonYear?: number;
  genreIn?: readonly string[];
  genreNotIn?: readonly string[];
  tagIn?: readonly string[];
  tagNotIn?: readonly string[];
  tagCategoryIn?: readonly string[];
  tagCategoryNotIn?: readonly string[];
  formatIn?: readonly AniListMediaFormat[];
  statusIn?: readonly AniListMediaStatus[];
  statusNotIn?: readonly AniListMediaStatus[];
  startDateGreater?: AniListDateFilter;
  startDateLesser?: AniListDateFilter;
  endDateGreater?: AniListDateFilter;
  endDateLesser?: AniListDateFilter;
  episodesGreater?: number;
  episodesLesser?: number;
  durationGreater?: number;
  durationLesser?: number;
  chaptersGreater?: number;
  chaptersLesser?: number;
  volumesGreater?: number;
  volumesLesser?: number;
  averageScoreGreater?: number;
  averageScoreLesser?: number;
  popularityGreater?: number;
  popularityLesser?: number;
  countryOfOrigin?: string;
  source?: AniListMediaSource;
  isLicensed?: boolean;
  licensedBy?: string;
  licensedById?: number;
  licensedByIn?: readonly string[];
  licensedByIdIn?: readonly number[];
  sourceIn?: readonly AniListMediaSource[];
  countryOfOriginIn?: readonly string[];
  countryOfOriginNotIn?: readonly string[];
  formatNot?: AniListMediaFormat;
  formatNotIn?: readonly AniListMediaFormat[];
  averageScoreNot?: number;
  popularityNot?: number;
  id?: number;
  idIn?: readonly number[];
  idNot?: number;
  idNotIn?: readonly number[];
  idMal?: number;
  idMalIn?: readonly number[];
  idMalNot?: number;
  idMalNotIn?: readonly number[];
  startDateLike?: string;
  endDateLike?: string;
  minimumTagRank?: number;
  sort?: AniListMediaSort | readonly AniListMediaSort[];
  page?: number;
  perPage?: number;
}

const MEDIA_SEASONS = new Set<AniListMediaSeason>(["WINTER", "SPRING", "SUMMER", "FALL"]);
const MEDIA_SORTS = new Set<AniListMediaSort>([
  "ID", "ID_DESC", "TITLE_ROMAJI", "TITLE_ROMAJI_DESC", "TITLE_ENGLISH", "TITLE_ENGLISH_DESC",
  "TITLE_NATIVE", "TITLE_NATIVE_DESC", "TYPE", "TYPE_DESC", "FORMAT", "FORMAT_DESC",
  "START_DATE", "START_DATE_DESC", "END_DATE", "END_DATE_DESC", "SCORE", "SCORE_DESC",
  "POPULARITY", "POPULARITY_DESC", "TRENDING", "TRENDING_DESC", "EPISODES", "EPISODES_DESC",
  "DURATION", "DURATION_DESC", "STATUS", "STATUS_DESC", "CHAPTERS", "CHAPTERS_DESC",
  "VOLUMES", "VOLUMES_DESC", "UPDATED_AT", "UPDATED_AT_DESC", "SEARCH_MATCH",
  "FAVOURITES", "FAVOURITES_DESC",
]);
const MEDIA_STATUSES = new Set<AniListMediaStatus>([
  "FINISHED", "RELEASING", "NOT_YET_RELEASED", "CANCELLED", "HIATUS",
]);
const MEDIA_SOURCES = new Set<AniListMediaSource>([
  "ORIGINAL", "MANGA", "LIGHT_NOVEL", "VISUAL_NOVEL", "VIDEO_GAME", "OTHER",
  "NOVEL", "DOUJINSHI", "ANIME", "WEB_NOVEL", "LIVE_ACTION", "GAME", "COMIC",
  "MULTIMEDIA_PROJECT", "PICTURE_BOOK",
]);
const MEDIA_FORMATS = new Set<AniListMediaFormat>([
  "TV", "TV_SHORT", "MOVIE", "SPECIAL", "OVA", "ONA", "MUSIC", "MANGA", "NOVEL", "ONE_SHOT",
]);

function normalizedFilterList(values: readonly string[] | undefined, label: string, maximum = 50): string[] | undefined {
  if (values === undefined) return undefined;
  const normalized = [...new Set(values.map(value => value.trim()).filter(Boolean))];
  if (normalized.length > maximum) throw new RangeError(`AniList ${label} filters support at most ${maximum} values.`);
  return normalized.length ? normalized : undefined;
}

function fuzzyDateInt(value: AniListDateFilter | undefined, label: string): number | undefined {
  if (value === undefined) return undefined;
  const input = typeof value === "number" ? String(value) : value.trim();
  const raw = /^\d{4}-\d{2}-\d{2}$/.test(input) ? input.replace(/-/g, "") : input;
  if (!/^\d{8}$/.test(raw)) throw new RangeError(`AniList ${label} must be a YYYYMMDD date.`);
  const year = Number(raw.slice(0, 4));
  const month = Number(raw.slice(4, 6));
  const day = Number(raw.slice(6, 8));
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  if (year < 1 || month < 1 || month > 12 || day < 1
    || date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) {
    throw new RangeError(`AniList ${label} must be a valid calendar date.`);
  }
  return Number(raw);
}

function boundedInteger(value: number | undefined, label: string, minimum: number, maximum = Number.MAX_SAFE_INTEGER): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`AniList ${label} must be an integer between ${minimum} and ${maximum}.`);
  }
  return value;
}

function boundedIntegerList(values: readonly number[] | undefined, label: string, minimum: number, maximum = 1_000): number[] | undefined {
  if (values === undefined) return undefined;
  const normalized = [...new Set(values)];
  if (normalized.length > maximum || normalized.some(value => !Number.isSafeInteger(value) || value < minimum)) {
    throw new RangeError(`AniList ${label} filters must contain at most ${maximum} valid integers.`);
  }
  return normalized.length ? normalized : undefined;
}

function normalizeFuzzyDateLike(value: string, label: string): string {
  const normalized = value.trim();
  if (!/^\d{1,8}$/.test(normalized)) throw new RangeError(`AniList ${label} must contain up to eight digits.`);
  return normalized;
}

function filterVariables(filters: AniListSearchFilters): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  const put = (key: string, value: unknown) => { if (value !== undefined && value !== null) values[key] = value; };

  const genreIn = normalizedFilterList(filters.genreIn ?? (filters.genre ? [filters.genre] : undefined), "genre");
  const genreNotIn = normalizedFilterList(filters.genreNotIn, "excluded genre");
  const tagIn = normalizedFilterList(filters.tagIn, "tag");
  const tagNotIn = normalizedFilterList(filters.tagNotIn, "excluded tag");
  const tagCategoryIn = normalizedFilterList(filters.tagCategoryIn, "tag category");
  const tagCategoryNotIn = normalizedFilterList(filters.tagCategoryNotIn, "excluded tag category");
  const formatIn = filters.formatIn?.length ? [...new Set(filters.formatIn)] : undefined;
  const formatNotIn = filters.formatNotIn?.length ? [...new Set(filters.formatNotIn)] : undefined;
  const statusIn = filters.statusIn?.length ? [...new Set(filters.statusIn)] : undefined;
  const statusNotIn = filters.statusNotIn?.length ? [...new Set(filters.statusNotIn)] : undefined;
  const sourceIn = filters.sourceIn?.length ? [...new Set(filters.sourceIn)] : undefined;
  const licensedByIn = normalizedFilterList(filters.licensedByIn, "licensed site");
  const licensedByIdIn = boundedIntegerList(filters.licensedByIdIn, "licensed site ID", 1);
  const countryOfOriginIn = normalizedFilterList(filters.countryOfOriginIn, "country of origin")?.map(value => value.toUpperCase());
  const countryOfOriginNotIn = normalizedFilterList(filters.countryOfOriginNotIn, "excluded country of origin")?.map(value => value.toUpperCase());

  if (formatIn && (formatIn.length > 50 || formatIn.some(item => !MEDIA_FORMATS.has(item)))) {
    throw new RangeError("AniList format filters contain an unsupported value or exceed 50 values.");
  }
  if (statusIn && (statusIn.length > 50 || statusIn.some(item => !MEDIA_STATUSES.has(item)))) {
    throw new RangeError("AniList status filters contain an unsupported value or exceed 50 values.");
  }
  if (statusNotIn && (statusNotIn.length > 50 || statusNotIn.some(item => !MEDIA_STATUSES.has(item)))) {
    throw new RangeError("AniList excluded-status filters contain an unsupported value or exceed 50 values.");
  }
  if (formatNotIn && (formatNotIn.length > 50 || formatNotIn.some(item => !MEDIA_FORMATS.has(item)))) {
    throw new RangeError("AniList excluded-format filters contain an unsupported value or exceed 50 values.");
  }
  if (sourceIn && (sourceIn.length > 50 || sourceIn.some(item => !MEDIA_SOURCES.has(item)))) {
    throw new RangeError("AniList source filters contain an unsupported value or exceed 50 values.");
  }
  if (filters.source && !MEDIA_SOURCES.has(filters.source)) {
    throw new RangeError("Choose a valid AniList media source.");
  }
  if (filters.source && sourceIn && !sourceIn.includes(filters.source)) {
    throw new RangeError("AniList single-source and multi-source filters must agree.");
  }
  if (filters.formatNot && !MEDIA_FORMATS.has(filters.formatNot)) {
    throw new RangeError("Choose a valid AniList excluded media format.");
  }
  for (const country of [...(countryOfOriginIn ?? []), ...(countryOfOriginNotIn ?? [])]) {
    if (!/^[A-Za-z]{2}$/.test(country)) {
      throw new RangeError("AniList country of origin filters must use ISO 3166-1 alpha-2 codes.");
    }
  }
  if (filters.format && !MEDIA_FORMATS.has(filters.format as AniListMediaFormat)) {
    throw new RangeError("Choose a valid AniList media format.");
  }
  if (filters.status && !MEDIA_STATUSES.has(filters.status as AniListMediaStatus)) {
    throw new RangeError("Choose a valid AniList media status.");
  }
  if (filters.statusNot && !MEDIA_STATUSES.has(filters.statusNot)) {
    throw new RangeError("Choose a valid AniList excluded media status.");
  }
  if (filters.format && formatIn && !formatIn.includes(filters.format as AniListMediaFormat)) {
    throw new RangeError("AniList single-format and multi-format filters must agree.");
  }
  if (filters.formatNot && (filters.format === filters.formatNot
    || formatIn?.includes(filters.formatNot))) {
    throw new RangeError("AniList excluded format must not conflict with included format filters.");
  }
  if (filters.status && statusIn && !statusIn.includes(filters.status as AniListMediaStatus)) {
    throw new RangeError("AniList single-status and multi-status filters must agree.");
  }
  if (filters.statusNot && (filters.statusNot === filters.status
    || statusIn?.includes(filters.statusNot))) {
    throw new RangeError("AniList excluded status must not conflict with included status filters.");
  }
  if (filters.licensedBy !== undefined && !filters.licensedBy.trim()) {
    throw new RangeError("AniList licensed-site filters cannot be empty.");
  }

  const season = filters.season?.trim().toUpperCase() as AniListMediaSeason | undefined;
  if (season && !MEDIA_SEASONS.has(season)) throw new RangeError("Choose a valid AniList season.");
  const seasonYear = boundedInteger(filters.seasonYear, "season year", 1, 2100);
  if (seasonYear !== undefined && !season) {
    throw new RangeError("AniList seasonYear requires a season.");
  }
  const yearFrom = boundedInteger(filters.yearFrom, "start year", 1, 2100);
  const yearTo = boundedInteger(filters.yearTo, "end year", 1, 2100);
  if (yearFrom !== undefined && yearTo !== undefined && yearFrom > yearTo) {
    throw new RangeError("AniList start year cannot be later than end year.");
  }

  let startDateGreater = fuzzyDateInt(filters.startDateGreater, "start date lower bound");
  let startDateLesser = fuzzyDateInt(filters.startDateLesser, "start date upper bound");
  const endDateGreater = fuzzyDateInt(filters.endDateGreater, "end date lower bound");
  const endDateLesser = fuzzyDateInt(filters.endDateLesser, "end date upper bound");
  const lowerDateBounds = [
    startDateGreater,
    ...(yearFrom !== undefined ? [(yearFrom - 1) * 10000] : []),
  ].filter((value): value is number => value !== undefined);
  const upperDateBounds = [
    startDateLesser,
    ...(yearTo !== undefined ? [(yearTo + 1) * 10000] : []),
  ].filter((value): value is number => value !== undefined);
  startDateGreater = lowerDateBounds.length ? Math.max(...lowerDateBounds) : undefined;
  startDateLesser = upperDateBounds.length ? Math.min(...upperDateBounds) : undefined;
  if (startDateGreater !== undefined && startDateLesser !== undefined && startDateGreater > startDateLesser) {
    throw new RangeError("AniList start date lower bound cannot exceed its upper bound.");
  }
  if (endDateGreater !== undefined && endDateLesser !== undefined && endDateGreater > endDateLesser) {
    throw new RangeError("AniList end date lower bound cannot exceed its upper bound.");
  }

  const numericFilters: Array<[string, number | undefined, string, number, number?]> = [
    ["episodesGreater", filters.episodesGreater, "minimum episode count", 0],
    ["episodesLesser", filters.episodesLesser, "maximum episode count", 0],
    ["durationGreater", filters.durationGreater, "minimum duration", 0],
    ["durationLesser", filters.durationLesser, "maximum duration", 0],
    ["chaptersGreater", filters.chaptersGreater, "minimum chapter count", 0],
    ["chaptersLesser", filters.chaptersLesser, "maximum chapter count", 0],
    ["volumesGreater", filters.volumesGreater, "minimum volume count", 0],
    ["volumesLesser", filters.volumesLesser, "maximum volume count", 0],
    ["averageScoreGreater", filters.averageScoreGreater, "minimum average score", 0, 100],
    ["averageScoreLesser", filters.averageScoreLesser, "maximum average score", 0, 100],
    ["popularityGreater", filters.popularityGreater, "minimum popularity", 0],
    ["popularityLesser", filters.popularityLesser, "maximum popularity", 0],
    ["averageScoreNot", filters.averageScoreNot, "excluded average score", 0, 100],
    ["popularityNot", filters.popularityNot, "excluded popularity", 0],
    ["id", filters.id, "media ID", 1],
    ["idNot", filters.idNot, "excluded media ID", 1],
    ["idMal", filters.idMal, "MyAnimeList media ID", 1],
    ["idMalNot", filters.idMalNot, "excluded MyAnimeList media ID", 1],
  ];
  const numericValues = new Map<string, number>();
  for (const [key, value, label, minimum, maximum] of numericFilters) {
    const normalized = boundedInteger(value, label, minimum, maximum);
    put(key, normalized);
    if (normalized !== undefined) numericValues.set(key, normalized);
  }
  for (const [greater, lesser, label] of [
    ["episodesGreater", "episodesLesser", "episode"],
    ["durationGreater", "durationLesser", "duration"],
    ["chaptersGreater", "chaptersLesser", "chapter"],
    ["volumesGreater", "volumesLesser", "volume"],
    ["averageScoreGreater", "averageScoreLesser", "average score"],
    ["popularityGreater", "popularityLesser", "popularity"],
  ] as const) {
    const minimum = numericValues.get(greater);
    const maximum = numericValues.get(lesser);
    if (minimum !== undefined && maximum !== undefined && minimum > maximum) {
      throw new RangeError(`AniList minimum ${label} cannot exceed its maximum.`);
    }
  }
  const minimumTagRank = boundedInteger(filters.minimumTagRank, "minimum tag rank", 0, 100);
  if (filters.countryOfOrigin && !/^[A-Za-z]{2}$/.test(filters.countryOfOrigin)) {
    throw new RangeError("AniList country of origin must be a two-letter country code.");
  }
  if (filters.countryOfOrigin && countryOfOriginIn
    && !countryOfOriginIn.includes(filters.countryOfOrigin.toUpperCase())) {
    throw new RangeError("AniList single-country and multi-country filters must agree.");
  }
  const sort: AniListMediaSort[] = filters.sort === undefined
    ? ["SEARCH_MATCH"]
    : typeof filters.sort === "string" ? [filters.sort] : [...filters.sort];
  if (!sort.length || sort.length > 5 || sort.some(item => !MEDIA_SORTS.has(item))) {
    throw new RangeError("AniList sort contains an unsupported value or exceeds five sort fields.");
  }

  put("genreIn", genreIn);
  put("genreNotIn", genreNotIn);
  put("tagIn", tagIn);
  put("tagNotIn", tagNotIn);
  put("tagCategoryIn", tagCategoryIn);
  put("tagCategoryNotIn", tagCategoryNotIn);
  put("format", filters.format);
  put("formatIn", formatIn);
  put("formatNot", filters.formatNot);
  put("formatNotIn", formatNotIn);
  put("status", filters.status);
  put("statusNot", filters.statusNot);
  put("statusIn", statusIn);
  put("statusNotIn", statusNotIn);
  put("source", filters.source);
  put("sourceIn", sourceIn);
  put("isLicensed", filters.isLicensed);
  put("licensedBy", filters.licensedBy?.trim());
  put("licensedById", boundedInteger(filters.licensedById, "licensed site ID", 1));
  put("licensedByIn", licensedByIn);
  put("licensedByIdIn", licensedByIdIn);
  put("countryOfOriginIn", countryOfOriginIn);
  put("countryOfOriginNotIn", countryOfOriginNotIn);
  put("idIn", boundedIntegerList(filters.idIn, "media ID", 1));
  put("idNotIn", boundedIntegerList(filters.idNotIn, "excluded media ID", 1));
  put("idMalIn", boundedIntegerList(filters.idMalIn, "MyAnimeList ID", 1));
  put("idMalNotIn", boundedIntegerList(filters.idMalNotIn, "excluded MyAnimeList ID", 1));
  if (filters.startDateLike !== undefined) put("startDateLike", normalizeFuzzyDateLike(filters.startDateLike, "start date pattern"));
  if (filters.endDateLike !== undefined) put("endDateLike", normalizeFuzzyDateLike(filters.endDateLike, "end date pattern"));
  put("startDateGreater", startDateGreater);
  put("startDateLesser", startDateLesser);
  put("endDateGreater", endDateGreater);
  put("endDateLesser", endDateLesser);
  put("season", season);
  if (season) put("seasonYear", seasonYear);
  put("countryOfOrigin", filters.countryOfOrigin?.toUpperCase());
  
  put("minimumTagRank", minimumTagRank);
  put("sort", sort);
  const page = boundedInteger(filters.page ?? 1, "page", 1, 5000);
  const perPage = boundedInteger(filters.perPage ?? 10, "page size", 1, 50);
  if (page * perPage > 5000) throw new RangeError("AniList pagination cannot request beyond the first 5,000 results.");
  put("page", page);
  put("perPage", perPage);
  return values;
}
export interface AniListMedia {
  id:number; type:AniListMediaType;
  title:{romaji:string|null;english:string|null;native:string|null};
  description:string|null; siteUrl:string; coverImage:string|null; bannerImage:string|null;
  averageScore:number|null; status:string|null; format:string|null;
  startDate:{year:number|null;month:number|null;day:number|null}|null;
  episodes:number|null; chapters:number|null; volumes:number|null;
  genres:string[];
  synonyms?:string[];
  studios:string[];
  staff:string[];
  staffCredits:Array<{id:number;name:string;role:string;url:string;image:string|null}>;
  characters:Array<{
    id:number;name:string;role:string;url:string;image:string|null;
    voiceActors?:Array<{id:number;name:string;url:string|null;image:string|null;language:string|null}>;
  }>;
  tags:Array<{
    name:string;rank:number|null;isSpoiler:boolean;
    id?:number;description?:string|null;category?:string|null;isGeneralSpoiler?:boolean;
  }>;
  popularity:number|null;favourites:number|null;source:string|null;
  stats:{statusDistribution:Array<{status:string;amount:number}>;scoreDistribution:Array<{score:number;amount:number}>};
  recommendations:Array<{id:number;title:string;url:string;image:string|null}>;
  relations:Array<{id:number;title:string;relation:string;url:string;image:string|null;category:"anime"|"manga";status:string|null;startDate:{year:number|null;month:number|null;day:number|null}|null}>;
  trailer:{id:string;site:string;url:string}|null;
  nextAiringEpisode?:{airingAt:number;episode:number}|null;
  endDate?:{year:number|null;month:number|null;day:number|null}|null;
  season?:AniListMediaSeason|null;
  seasonYear?:number|null;
  duration?:number|null;
  meanScore?:number|null;
  trending?:number|null;
  countryOfOrigin?:string|null;
  hashtag?:string|null;
  updatedAt?:number|null;
  idMal?:number|null;
  studioCredits?:Array<{id:number;name:string;url:string|null;isMain:boolean;isAnimationStudio:boolean|null}>;
  externalLinks?:Array<{id:number;url:string;site:string;type:string|null;language:string|null;icon:string|null}>;
  streamingEpisodes?:Array<{title:string;url:string;site:string;thumbnail:string|null}>;
  rankings?:Array<{id:number;rank:number;type:string;format:string|null;year:number|null;season:string|null;allTime:boolean;context:string}>;
  reviews?:AniListMediaReview[];
  airingSchedule?:Array<{airingAt:number;episode:number}>;
}
export interface AniListMediaReview {
  id:number;
  url:string;
  summary:string|null;
  score:number|null;
  rating:number|null;
  ratingAmount:number|null;
  createdAt:number|null;
  userName:string|null;
  userUrl:string|null;
}

export interface AniListSearchPage {
  media:AniListMedia[];
  pageInfo:{total:number|null;currentPage:number;lastPage:number|null;hasNextPage:boolean;perPage:number};
}

export type AniListDiscoveryFeed =
  | "animeTrending" | "animePopular" | "animeTopRated" | "animeSeasonal"
  | "mangaTrending" | "mangaPopular" | "mangaTopRated" | "mangaSeasonal";

export interface AniListCreator {
 id:number;name:string;url:string;image:string|null;description:string|null;
 occupations:string[];yearsActive:number[];media:Array<{title:string;url:string;image:string|null;role:string;type:AniListMediaType}>;
}
export interface AniListFavoriteMedia {id:number;title:string;url:string;image:string|null}
export interface AniListFavoriteCharacter {id:number;name:string;url:string;image:string|null}
export interface AniListFavoritePerson {id:number;name:string;url:string;image:string|null}
export interface AniListPublicActivity {id:number;kind:"TEXT"|"MESSAGE";createdAt:number;url:string;text:string;userName:string;recipientName:string|null}
export type AniListEntityKind = "CHARACTER" | "STAFF" | "STUDIO";
export interface AniListPublicWork {id:number;type:AniListMediaType;title:string;url:string;image:string|null;role:string|null}
export interface AniListPublicEntity {id:number;kind:AniListEntityKind;name:string;url:string;image:string|null;description:string|null;roles:string[];yearsActive:number[];works:AniListPublicWork[];isAnimationStudio:boolean|null}
export interface AniListReviewRecord {id:number;url:string;summary:string|null;body:string|null;score:number|null;rating:number|null;ratingAmount:number|null;createdAt:number;userName:string;userUrl:string;mediaTitle:string;mediaUrl:string}
export interface AniListUserInterests {
  anime:{genres:string[];tags:string[]};
  manga:{genres:string[];tags:string[]};
}
export interface AniListUserStatistics {
  count:number;
  meanScore:number;
  episodesWatched:number|null;
  minutesWatched:number|null;
  chaptersRead:number|null;
  volumesRead:number|null;
  genres:Array<{genre:string;count:number}>;
  statuses:Array<{status:string;count:number}>;
  formats:Array<{format:string;count:number}>;
}
export interface AniListUserProfile {
  id:number; name:string; url:string; avatar:string|null; banner:string|null; about:string|null;
  anime:AniListUserStatistics;
  manga:AniListUserStatistics;
  favorites:{anime:AniListFavoriteMedia[];manga:AniListFavoriteMedia[];characters:AniListFavoriteCharacter[];staff?:AniListFavoritePerson[];studios?:AniListFavoritePerson[]};
}
export interface AniListRecentlyFinishedMedia {
  id: number;
  type: AniListMediaType;
  title: string;
  description: string | null;
  url: string;
  cover: string | null;
  status: "FINISHED" | "CANCELLED";
  format: string | null;
  episodes: number | null;
  chapters: number | null;
  averageScore: number | null;
  genres: string[];
  endDate: { year: number; month: number; day: number } | null;
}

export interface AniListAiring {
 mediaId:number;title:string;episode:number;airingAt:number;url:string;image:string|null;
 format:string|null;status:string|null;season:string|null;seasonYear:number|null;
}
export interface AniListAiringFilters {
 title?:string;day?:string;season?:string;year?:number;days?:number;
}
export interface AniListMediaNightCandidate {
  id:number;
  type:AniListMediaType;
  title:string;
  url:string;
  image:string|null;
  overview:string|null;
  genres:string[];
  tags:string[];
  year:number|null;
  duration:number|null;
}
type Obj=Record<string,unknown>;
const isObj=(v:unknown):v is Obj=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const str=(v:unknown)=>typeof v==="string"&&v.trim()?v:null;
const num=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)?v:null;
function titleOf(v:unknown):string {const t=isObj(v)?v:{};return str(t.english)??str(t.romaji)??str(t.native)??"Untitled";}
function imageOf(v:unknown):string|null {const o=isObj(v)?v:{};const value=str(o.large)??str(o.extraLarge)??str(o.medium);if(!value)return null;try{const u=new URL(value);return u.protocol==="https:"&&(u.hostname==="anilist.co"||/^s\d+\.anilist\.co$/i.test(u.hostname))?value:null;}catch{return null;}}
export function buildAniListTrailerUrl(site:string|null|undefined,id:string|null|undefined):string|null {
 if(!site||!id)return null;
 const provider=site.trim().toLowerCase();
 const trailerId=id.trim();
 if(provider==="youtube"&&/^[A-Za-z0-9_-]{6,20}$/.test(trailerId))return "https://youtu.be/"+trailerId;
 if(provider==="dailymotion"&&/^[A-Za-z0-9]{4,20}$/.test(trailerId))return "https://www.dailymotion.com/video/"+trailerId;
 return null;
}
function parseTrailer(value:unknown):{id:string;site:string;url:string}|null {
 if(!isObj(value)||typeof value.id!=="string"||typeof value.site!=="string")return null;
 const url=buildAniListTrailerUrl(value.site,value.id);
 return url?{id:value.id,site:value.site,url}:null;
}
function parseDateParts(value: unknown): {year:number|null;month:number|null;day:number|null}|null {
  if (!isObj(value)) return null;
  const year = num(value.year);
  const month = num(value.month);
  const day = num(value.day);
  if (year === null && month === null && day === null) return null;
  if (year !== null && (!Number.isInteger(year) || year < 1 || year > 9999)) return null;
  if (month !== null && (!Number.isInteger(month) || month < 1 || month > 12)) return null;
  if (day !== null && (!Number.isInteger(day) || day < 1 || day > 31)) return null;
  if (year !== null && month !== null && day !== null) {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return null;
  }
  return { year, month, day };
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

function anilistUrl(value: unknown): string | null {
  const url = httpsUrl(value);
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.hostname === "anilist.co" || parsed.hostname === "www.anilist.co" ? url : null;
  } catch {
    return null;
  }
}

function parseMedia(v:unknown):AniListMedia|null {
  if (!isObj(v) || !Number.isSafeInteger(v.id) || typeof v.id !== "number"
    || (v.type !== "ANIME" && v.type !== "MANGA") || v.isAdult === true) return null;
  const title = isObj(v.title) ? v.title : {};
  const url = anilistUrl(v.siteUrl);
  if (!url) return null;

  const studiosValue = isObj(v.studios) ? v.studios : {};
  const studioNodes = Array.isArray(studiosValue.nodes) ? studiosValue.nodes : [];
  const studioEdges = Array.isArray(studiosValue.edges) ? studiosValue.edges : [];
  const studioCredits = studioEdges.flatMap(edge => {
    if (!isObj(edge) || !isObj(edge.node) || !Number.isSafeInteger(edge.node.id)) return [];
    const node = edge.node;
    const name = str(node.name);
    if (!name) return [];
    return [{
      id: node.id as number,
      name,
      url: anilistUrl(node.siteUrl),
      isMain: edge.isMain === true,
      isAnimationStudio: typeof node.isAnimationStudio === "boolean" ? node.isAnimationStudio : null,
    }];
  }).slice(0, 16);

  const staffContainer = isObj(v.staff) ? v.staff : {};
  const staff = Array.isArray(staffContainer.nodes) ? staffContainer.nodes
    : Array.isArray(staffContainer.edges)
      ? staffContainer.edges.flatMap(edge => isObj(edge) && isObj(edge.node)
        ? [{ ...edge.node, role: edge.role }] : [])
      : [];
  const staffCredits = staff.flatMap(item => {
    if (!isObj(item) || !isObj(item.name) || !Number.isSafeInteger(item.id)) return [];
    const profileUrl = anilistUrl(item.siteUrl);
    const name = str(item.name.full);
    if (!profileUrl || !name) return [];
    return [{
      id: item.id as number,
      name,
      role: str(item.role) ?? "Staff",
      url: profileUrl,
      image: imageOf(item.image),
    }];
  }).slice(0, 16);

  const characterEdges = isObj(v.characters) && Array.isArray(v.characters.edges) ? v.characters.edges : [];
  const characters = characterEdges.flatMap(edge => {
    if (!isObj(edge) || !isObj(edge.node) || !Number.isSafeInteger(edge.node.id) || edge.node.isAdult === true) return [];
    const node = edge.node;
    const name = isObj(node.name) ? str(node.name.full) : null;
    const profileUrl = anilistUrl(node.siteUrl);
    const id = node.id as number;
    if (!name || !profileUrl) return [];
    const voiceActors = Array.isArray(edge.voiceActors) ? edge.voiceActors.flatMap(actor => {
      if (!isObj(actor) || !Number.isSafeInteger(actor.id)) return [];
      const actorName = isObj(actor.name) ? str(actor.name.full) : null;
      if (!actorName) return [];
      return [{
        id: actor.id as number,
        name: actorName,
        url: anilistUrl(actor.siteUrl),
        image: imageOf(actor.image),
        language: str(actor.languageV2),
      }];
    }).slice(0, 8) : undefined;
    return [{
      id,
      name,
      role: str(edge.role) ?? "SUPPORTING",
      url: profileUrl,
      image: imageOf(node.image),
      ...(voiceActors ? { voiceActors } : {}),
    }];
  }).slice(0, 24);

  const relationEdges = isObj(v.relations) && Array.isArray(v.relations.edges) ? v.relations.edges : [];
  const relations = relationEdges.flatMap(edge => {
    if (!isObj(edge) || !isObj(edge.node) || edge.node.isAdult === true) return [];
    const node = edge.node;
    if (!Number.isSafeInteger(node.id) || (node.type !== "ANIME" && node.type !== "MANGA")) return [];
    const relationUrl = anilistUrl(node.siteUrl);
    if (!relationUrl) return [];
    const date = parseDateParts(node.startDate);
    return [{
      id: node.id as number,
      title: titleOf(node.title),
      relation: str(edge.relationType) ?? "RELATED",
      url: relationUrl,
      image: imageOf(node.coverImage),
      category: node.type === "ANIME" ? "anime" as const : "manga" as const,
      status: str(node.status),
      startDate: date,
    }];
  }).slice(0, 20);

  const recommendationEdges = isObj(v.recommendations) && Array.isArray(v.recommendations.edges)
    ? v.recommendations.edges : [];
  const recommendations = recommendationEdges.flatMap(edge => {
    if (!isObj(edge) || !isObj(edge.node) || !isObj(edge.node.mediaRecommendation)) return [];
    const item = edge.node.mediaRecommendation;
    if (item.isAdult === true || !Number.isSafeInteger(item.id)) return [];
    const itemUrl = anilistUrl(item.siteUrl);
    if (!itemUrl) return [];
    return [{ id: item.id as number, title: titleOf(item.title), url: itemUrl, image: imageOf(item.coverImage) }];
  }).slice(0, 10);

  const tags = (Array.isArray(v.tags) ? v.tags : []).flatMap(tag =>
    isObj(tag) && typeof tag.name === "string" && tag.isAdult !== true
      ? [{
        name: tag.name,
        rank: num(tag.rank),
        isSpoiler: tag.isMediaSpoiler === true,
        ...(num(tag.id) !== null ? { id: num(tag.id)! } : {}),
        description: str(tag.description),
        category: str(tag.category),
        isGeneralSpoiler: tag.isGeneralSpoiler === true,
      }]
      : [],
  ).slice(0, 40);

  const externalLinks = Array.isArray(v.externalLinks) ? v.externalLinks.flatMap(link => {
    if (!isObj(link) || link.isDisabled === true) return [];
    const linkUrl = httpsUrl(link.url);
    const site = str(link.site);
    if (!linkUrl || !site || !Number.isSafeInteger(link.id)) return [];
    return [{
      id: link.id as number,
      url: linkUrl,
      site,
      type: str(link.type),
      language: str(link.language),
      icon: httpsUrl(link.icon),
    }];
  }).slice(0, 30) : undefined;

  const streamingEpisodes = Array.isArray(v.streamingEpisodes) ? v.streamingEpisodes.flatMap(item => {
    if (!isObj(item)) return [];
    const itemUrl = httpsUrl(item.url);
    const title = str(item.title);
    const site = str(item.site);
    if (!itemUrl || !title || !site) return [];
    return [{ title, url: itemUrl, site, thumbnail: httpsUrl(item.thumbnail) }];
  }).slice(0, 25) : undefined;

  const rankings = Array.isArray(v.rankings) ? v.rankings.flatMap(item => {
    if (!isObj(item) || !Number.isSafeInteger(item.id) || !Number.isSafeInteger(item.rank)
      || typeof item.type !== "string" || typeof item.context !== "string") return [];
    return [{
      id: item.id as number,
      rank: item.rank as number,
      type: item.type,
      format: str(item.format),
      year: num(item.year),
      season: str(item.season),
      allTime: item.allTime === true,
      context: item.context,
    }];
  }).slice(0, 20) : undefined;

  const reviews = isObj(v.reviews) && Array.isArray(v.reviews.edges) ? v.reviews.edges.flatMap(edge => {
    if (!isObj(edge) || !isObj(edge.node) || !Number.isSafeInteger(edge.node.id)) return [];
    const review = edge.node;
    const reviewUrl = anilistUrl(review.siteUrl);
    if (!reviewUrl) return [];
    const user = isObj(review.user) ? review.user : {};
    return [{
      id: review.id as number,
      url: reviewUrl,
      summary: str(review.summary),
      score: num(review.score),
      rating: num(review.rating),
      ratingAmount: num(review.ratingAmount),
      createdAt: num(review.createdAt),
      userName: str(user.name),
      userUrl: anilistUrl(user.siteUrl),
    }];
  }).slice(0, 5) : undefined;

  const airingConnection = isObj(v.airingSchedule) ? v.airingSchedule : {};
  const airingEntries = Array.isArray(airingConnection.nodes) ? airingConnection.nodes
    : Array.isArray(airingConnection.edges) ? airingConnection.edges.flatMap(edge =>
      isObj(edge) && isObj(edge.node) ? [edge.node] : []) : [];
  const airingSchedule = airingEntries.flatMap(entry => {
    if (!isObj(entry)) return [];
    const airingAt = num(entry.airingAt);
    const episode = num(entry.episode);
    return airingAt !== null && episode !== null ? [{ airingAt, episode }] : [];
  }).slice(0, 25);

  const statsValue = isObj(v.stats) ? v.stats : {};
  const statusDistribution = Array.isArray(statsValue.statusDistribution)
    ? statsValue.statusDistribution.flatMap(item => isObj(item) && typeof item.status === "string"
      ? [{ status: item.status, amount: num(item.amount) ?? 0 }] : [])
    : [];
  const scoreDistribution = Array.isArray(statsValue.scoreDistribution)
    ? statsValue.scoreDistribution.flatMap(item => isObj(item) && num(item.score) !== null
      ? [{ score: num(item.score)!, amount: num(item.amount) ?? 0 }] : [])
    : [];

  return {
    id: v.id,
    type: v.type,
    title: { romaji: str(title.romaji), english: str(title.english), native: str(title.native) },
    description: str(v.description),
    siteUrl: url,
    coverImage: imageOf(v.coverImage),
    bannerImage: httpsUrl(v.bannerImage),
    averageScore: num(v.averageScore),
    status: str(v.status),
    format: str(v.format),
    startDate: parseDateParts(v.startDate),
    episodes: num(v.episodes),
    chapters: num(v.chapters),
    volumes: num(v.volumes),
    genres: Array.isArray(v.genres) ? v.genres.filter((item): item is string => typeof item === "string").slice(0, 20) : [],
    synonyms: Array.isArray(v.synonyms) ? v.synonyms.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).slice(0, 30) : [],
    studios: [
      ...studioNodes.flatMap(item => isObj(item) && typeof item.name === "string" ? [item.name] : []),
      ...studioCredits.map(item => item.name),
    ].filter((name, index, list) => list.indexOf(name) === index).slice(0, 16),
    staff: staffCredits.map(item => item.name).slice(0, 16),
    staffCredits,
    characters,
    tags,
    popularity: num(v.popularity),
    favourites: num(v.favourites),
    source: str(v.source),
    stats: { statusDistribution, scoreDistribution },
    recommendations,
    relations,
    trailer: parseTrailer(v.trailer),
    nextAiringEpisode: isObj(v.nextAiringEpisode)
      && num(v.nextAiringEpisode.airingAt) !== null && num(v.nextAiringEpisode.episode) !== null
      ? { airingAt: num(v.nextAiringEpisode.airingAt)!, episode: num(v.nextAiringEpisode.episode)! }
      : null,
    endDate: parseDateParts(v.endDate),
    season: typeof v.season === "string" && MEDIA_SEASONS.has(v.season as AniListMediaSeason)
      ? v.season as AniListMediaSeason : null,
    seasonYear: num(v.seasonYear),
    duration: num(v.duration),
    meanScore: num(v.meanScore),
    trending: num(v.trending),
    countryOfOrigin: str(v.countryOfOrigin),
    hashtag: str(v.hashtag),
    updatedAt: num(v.updatedAt),
    idMal: num(v.idMal),
    ...(studioCredits.length ? { studioCredits } : {}),
    ...(externalLinks ? { externalLinks } : {}),
    ...(streamingEpisodes ? { streamingEpisodes } : {}),
    ...(rankings ? { rankings } : {}),
    ...(reviews ? { reviews } : {}),
    ...(Array.isArray(v.airingSchedule) || isObj(v.airingSchedule) ? { airingSchedule } : {}),
  };
}
export function parsePublicWork(value:unknown,role:string|null=null):AniListPublicWork|null {
 if(!isObj(value)||typeof value.id!=="number"||(value.type!=="ANIME"&&value.type!=="MANGA")||value.isAdult===true)return null;
 const url=str(value.siteUrl);if(!url)return null;
 try{const parsed=new URL(url);if(parsed.protocol!=="https:"||parsed.hostname!=="anilist.co")return null;}catch{return null;}
 return{id:value.id,type:value.type,title:titleOf(value.title),url,image:imageOf(value.coverImage),role};
}
function parsePublicEntity(value:unknown,kind:AniListEntityKind):AniListPublicEntity|null {
 if(!isObj(value)||typeof value.id!=="number")return null;
 const name=kind==="STUDIO"?str(value.name):isObj(value.name)?str(value.name.full):null;
 const url=str(value.siteUrl);if(!name||!url)return null;
 try{const parsed=new URL(url);if(parsed.protocol!=="https:"||parsed.hostname!=="anilist.co")return null;}catch{return null;}
 const rawWorks=kind==="STAFF"
  ? (isObj(value.staffMedia)&&Array.isArray(value.staffMedia.edges)?value.staffMedia.edges:[])
  : (isObj(value.media)&&Array.isArray(value.media.nodes)?value.media.nodes:[]);
 const works=rawWorks.flatMap(entry=>{
  const isCredit=kind==="STAFF"&&isObj(entry);
  const nodeValue=isCredit?entry.node:entry;
  const roleValue=isCredit?entry.staffRole:null;
  const node=isObj(nodeValue)?nodeValue:{};
  const work=parsePublicWork(node,str(roleValue));
  return work?[work]:[];
 }).slice(0,12);
 return{
  id:value.id,kind,name,url,image:imageOf(kind==="STUDIO"?value:value.image),
  description:str(value.description),
  roles:Array.isArray(value.primaryOccupations)?value.primaryOccupations.filter((item):item is string=>typeof item==="string").slice(0,8):[],
  yearsActive:Array.isArray(value.yearsActive)?value.yearsActive.filter((item):item is number=>typeof item==="number"&&Number.isInteger(item)).slice(0,8):[],
  works,
  isAnimationStudio:kind==="STUDIO"&&typeof value.isAnimationStudio==="boolean"?value.isAnimationStudio:null,
 };
}
function parsePublicActivity(value:unknown):AniListPublicActivity|null {
 if(!isObj(value))return null;
 const id=num(value.id),createdAt=num(value.createdAt),url=str(value.siteUrl);
 const user=isObj(value.user)?value.user:{},userName=str(user.name);
 if(!id||!createdAt||!url||!userName)return null;
 try{const parsed=new URL(url);if(parsed.protocol!=="https:"||parsed.hostname!=="anilist.co")return null;}catch{return null;}
 const kind=value.message!==undefined?"MESSAGE":value.text!==undefined?"TEXT":null;
 if(!kind)return null;
 return{id,kind,createdAt,url,text:str(kind==="MESSAGE"?value.message:value.text)??"",userName,recipientName:isObj(value.recipient)?str(value.recipient.name):null};
}
function parseReview(value:unknown):AniListReviewRecord|null {
 if(!isObj(value)||typeof value.id!=="number")return null;
 const url=str(value.siteUrl),user=isObj(value.user)?value.user:{},media=isObj(value.media)?value.media:{};
 const userUrl=str(user.siteUrl),mediaUrl=str(media.siteUrl),userName=str(user.name),mediaTitleValue=titleOf(media.title);
 if(!url||!userUrl||!mediaUrl||!userName||media.isAdult===true)return null;
 for(const candidate of [url,userUrl,mediaUrl]){
  try{const parsed=new URL(candidate);if(parsed.protocol!=="https:"||parsed.hostname!=="anilist.co")return null;}catch{return null;}
 }
 return{
  id:value.id,url,summary:str(value.summary),body:str(value.body),
  score:num(value.score),rating:num(value.rating),ratingAmount:num(value.ratingAmount),
  createdAt:num(value.createdAt)??0,userName,userUrl,mediaTitle:mediaTitleValue,mediaUrl,
 };
}
export function parseCreator(value:unknown):AniListCreator|null {
 if(!isObj(value)||typeof value.id!=="number"||!Number.isSafeInteger(value.id))return null;
 const name=isObj(value.name)?str(value.name.full):null;
 const url=str(value.siteUrl);
 if(!name||!url)return null;
 try{const parsed=new URL(url);if(parsed.protocol!=="https:"||parsed.hostname!=="anilist.co"||!parsed.pathname.startsWith("/staff/"))return null;}catch{return null;}
 const connection=isObj(value.staffMedia)&&Array.isArray(value.staffMedia.edges)?value.staffMedia.edges:[];
 const media=connection.flatMap(edge=>{
  if(!isObj(edge)||!isObj(edge.node))return[];
  const node=edge.node;const mediaUrl=str(node.siteUrl);
  if(typeof node.id!=="number"||node.isAdult===true||(node.type!=="ANIME"&&node.type!=="MANGA")||!mediaUrl)return[];
  try{const parsed=new URL(mediaUrl);if(parsed.protocol!=="https:"||parsed.hostname!=="anilist.co")return[];}catch{return[];}
  return[{title:titleOf(node.title),url:mediaUrl,image:imageOf(node.coverImage),role:str(edge.staffRole)??"Staff",type:node.type as AniListMediaType}];
 }).slice(0,8);
 return {
  id:value.id,name,url,image:imageOf(value.image),description:str(value.description),
  occupations:Array.isArray(value.primaryOccupations)?value.primaryOccupations.filter((x):x is string=>typeof x==="string").slice(0,8):[],
  yearsActive:Array.isArray(value.yearsActive)?value.yearsActive.filter((x):x is number=>typeof x==="number"&&Number.isSafeInteger(x)).slice(0,2):[],
  media,
 };
}
function stats(v:unknown):AniListUserStatistics {
 const o=isObj(v)?v:{};
 const genres=Array.isArray(o.genres)?o.genres.flatMap(x=>isObj(x)&&typeof x.genre==="string"&&typeof x.count==="number"?[{genre:x.genre,count:x.count}]:[]):[];
 const statuses=Array.isArray(o.statuses)?o.statuses.flatMap(x=>isObj(x)&&typeof x.status==="string"&&typeof x.count==="number"?[{status:x.status,count:x.count}]:[]):[];
 const formats=Array.isArray(o.formats)?o.formats.flatMap(x=>isObj(x)&&typeof x.format==="string"&&typeof x.count==="number"?[{format:x.format,count:x.count}]:[]):[];
 return{
  count:num(o.count)??0,meanScore:num(o.meanScore)??0,
  episodesWatched:num(o.episodesWatched),minutesWatched:num(o.minutesWatched),
  chaptersRead:num(o.chaptersRead),volumesRead:num(o.volumesRead),
  genres:genres.sort((x,y)=>y.count-x.count).slice(0,20),
  statuses:statuses.sort((x,y)=>y.count-x.count),
  formats:formats.sort((x,y)=>y.count-x.count),
 };
}
function favoriteMedia(v:unknown):AniListFavoriteMedia[] {
 const nodes=isObj(v)&&Array.isArray(v.nodes)?v.nodes:[];
 return nodes.flatMap(item=>{
  if(!isObj(item)||typeof item.id!=="number"||item.isAdult===true)return[];
  const url=str(item.siteUrl);if(!url)return[];
  try{const parsed=new URL(url);if(parsed.protocol!=="https:"||parsed.hostname!=="anilist.co")return[];}catch{return[];}
  return[{id:item.id,title:titleOf(item.title),url,image:imageOf(item.coverImage)}];
 }).slice(0,5);
}
function favoriteCharacters(v:unknown):AniListFavoriteCharacter[] {
 const nodes=isObj(v)&&Array.isArray(v.nodes)?v.nodes:[];
 return nodes.flatMap(item=>{
  if(!isObj(item)||typeof item.id!=="number")return[];
  const name=isObj(item.name)?str(item.name.full):null,url=str(item.siteUrl);
  if(!name||!url)return[];
  try{const parsed=new URL(url);if(parsed.protocol!=="https:"||parsed.hostname!=="anilist.co")return[];}catch{return[];}
  return[{id:item.id,name,url,image:imageOf(item.image)}];
 }).slice(0,5);
}
function favoritePeople(value:unknown,kind:"staff"|"studio"):AniListFavoritePerson[] {
 const nodes=isObj(value)&&Array.isArray(value.nodes)?value.nodes:[];
 return nodes.flatMap(item=>{
  if(!isObj(item)||typeof item.id!=="number")return[];
  const name=kind==="studio"?str(item.name):isObj(item.name)?str(item.name.full):null;
  const url=str(item.siteUrl);
  if(!name||!url)return[];
  try{const parsed=new URL(url);if(parsed.protocol!=="https:"||parsed.hostname!=="anilist.co")return[];}catch{return[];}
  return[{id:item.id,name,url,image:imageOf(kind==="studio"?item:item.image)}];
 }).slice(0,5);
}
function parseInterestSection(value:unknown):AniListUserInterests["anime"] {
 const lists=isObj(value)&&Array.isArray(value.lists)?value.lists:[];
 const genres=new Set<string>(),tags=new Set<string>();
 for(const list of lists){
  const entries=isObj(list)&&Array.isArray(list.entries)?list.entries:[];
  for(const entry of entries){
   const media=isObj(entry)&&isObj(entry.media)?entry.media:{};
   if(media.isAdult===true)continue;
   if(Array.isArray(media.genres))for(const genre of media.genres)if(typeof genre==="string"&&genre.trim())genres.add(genre);
   if(Array.isArray(media.tags))for(const tag of media.tags){
    if(isObj(tag)&&tag.isMediaSpoiler!==true&&typeof tag.name==="string"&&tag.name.trim()
      &&typeof tag.rank==="number"&&tag.rank>=75)tags.add(tag.name);
   }
  }
 }
 return{genres:[...genres],tags:[...tags]};
}
const SEARCH = `query Search(
  $search:String,$type:MediaType!,$format:MediaFormat,$formatIn:[MediaFormat],$sort:[MediaSort],
  $page:Int,$perPage:Int,$genreIn:[String],$genreNotIn:[String],$tagIn:[String],$tagNotIn:[String],
  $tagCategoryIn:[String],$tagCategoryNotIn:[String],$minimumTagRank:Int,$startDateGreater:FuzzyDateInt,
  $startDateLesser:FuzzyDateInt,$endDateGreater:FuzzyDateInt,$endDateLesser:FuzzyDateInt,
  $status:MediaStatus,$statusNot:MediaStatus,$statusIn:[MediaStatus],$statusNotIn:[MediaStatus],
  $season:MediaSeason,$seasonYear:Int,$isLicensed:Boolean,$licensedBy:String,$licensedById:Int,
  $licensedByIn:[String],$licensedByIdIn:[Int],
  $episodesGreater:Int,$episodesLesser:Int,$durationGreater:Int,$durationLesser:Int,
  $chaptersGreater:Int,$chaptersLesser:Int,$volumesGreater:Int,$volumesLesser:Int,
  $averageScoreGreater:Int,$averageScoreLesser:Int,$popularityGreater:Int,$popularityLesser:Int,
  $countryOfOrigin:CountryCode,$source:MediaSource,$sourceIn:[MediaSource],
  $countryOfOriginIn:[CountryCode],$countryOfOriginNotIn:[CountryCode],
  $formatNot:MediaFormat,$formatNotIn:[MediaFormat],$averageScoreNot:Int,$popularityNot:Int,
  $id:Int,$idIn:[Int],$idNot:Int,$idNotIn:[Int],
  $idMal:Int,$idMalIn:[Int],$idMalNot:Int,$idMalNotIn:[Int],
  $startDateLike:String,$endDateLike:String
) {
  Page(page:$page,perPage:$perPage) {
    pageInfo { total currentPage lastPage hasNextPage perPage }
    media(
      search:$search,type:$type,format:$format,format_in:$formatIn,sort:$sort,
      genre_in:$genreIn,genre_not_in:$genreNotIn,tag_in:$tagIn,tag_not_in:$tagNotIn,
      tagCategory_in:$tagCategoryIn,tagCategory_not_in:$tagCategoryNotIn,minimumTagRank:$minimumTagRank,
      startDate_greater:$startDateGreater,startDate_lesser:$startDateLesser,
      endDate_greater:$endDateGreater,endDate_lesser:$endDateLesser,
      status:$status,status_not:$statusNot,status_in:$statusIn,status_not_in:$statusNotIn,
      isLicensed:$isLicensed,licensedBy:$licensedBy,licensedById:$licensedById,
      licensedBy_in:$licensedByIn,licensedById_in:$licensedByIdIn,
      season:$season,seasonYear:$seasonYear,
      episodes_greater:$episodesGreater,episodes_lesser:$episodesLesser,
      duration_greater:$durationGreater,duration_lesser:$durationLesser,
      chapters_greater:$chaptersGreater,chapters_lesser:$chaptersLesser,
      volumes_greater:$volumesGreater,volumes_lesser:$volumesLesser,
      averageScore_greater:$averageScoreGreater,averageScore_lesser:$averageScoreLesser,
      popularity_greater:$popularityGreater,popularity_lesser:$popularityLesser,
      countryOfOrigin:$countryOfOrigin,countryOfOrigin_in:$countryOfOriginIn,countryOfOrigin_not_in:$countryOfOriginNotIn,
      source:$source,source_in:$sourceIn,format_not:$formatNot,format_not_in:$formatNotIn,
      averageScore_not:$averageScoreNot,popularity_not:$popularityNot,
      id:$id,id_in:$idIn,id_not:$idNot,id_not_in:$idNotIn,
      idMal:$idMal,idMal_in:$idMalIn,idMal_not:$idMalNot,idMal_not_in:$idMalNotIn,
      startDate_like:$startDateLike,endDate_like:$endDateLike,isAdult:false
    ) {
      id type isAdult title{romaji english native}
      idMal synonyms description(asHtml:false) siteUrl coverImage{large} bannerImage hashtag updatedAt
      averageScore meanScore status format startDate{year month day} endDate{year month day}
      season seasonYear episodes duration chapters volumes genres tags{name rank isMediaSpoiler}
      studios{nodes{name}}
      staff(page:1,perPage:8,sort:RELEVANCE){edges{role node{id name{full} siteUrl image{large}}}}
      popularity trending favourites source(version:3) countryOfOrigin
      nextAiringEpisode{airingAt episode}
      relations{edges{relationType node{id type isAdult siteUrl title{romaji english} status startDate{year month day} coverImage{large}}}}
      trailer{id site}
    }
  }
`;
const STAFF_SEARCH=`query CreatorSearch($search:String,$page:Int,$perPage:Int){Page(page:$page,perPage:$perPage){staff(search:$search,sort:SEARCH_MATCH){id name{full} siteUrl image{large} description(asHtml:false) primaryOccupations yearsActive staffMedia(page:1,perPage:8,sort:POPULARITY_DESC){edges{staffRole node{id type isAdult siteUrl title{romaji english native} coverImage{large}}}}}}}}`;
const STUDIO_SEARCH=`query StudioSearch($search:String,$page:Int,$perPage:Int){Page(page:$page,perPage:$perPage){studios(search:$search,sort:SEARCH_MATCH){id name siteUrl isAnimationStudio media(page:1,perPage:8,sort:POPULARITY_DESC){nodes{id type isAdult siteUrl title{romaji english native} coverImage{large}}}}}}`;
const USER=`query User($name:String){User(name:$name){id name siteUrl avatar{large} bannerImage about(asHtml:false) statistics{anime{count meanScore episodesWatched minutesWatched statuses{status count} formats{format count} genres{genre count}} manga{count meanScore chaptersRead volumesRead statuses{status count} formats{format count} genres{genre count}}} favourites{anime(page:1,perPage:5){nodes{id isAdult siteUrl title{romaji english native} coverImage{large}}} manga(page:1,perPage:5){nodes{id isAdult siteUrl title{romaji english native} coverImage{large}}} characters(page:1,perPage:5){nodes{id siteUrl name{full} image{large}}} staff(page:1,perPage:5){nodes{id siteUrl name{full} image{large}}} studios(page:1,perPage:5){nodes{id siteUrl name}}}}}`;
const TASTE=`query UserTaste($name:String){anime:MediaListCollection(userName:$name,type:ANIME){lists{entries{media{isAdult genres tags{name rank isMediaSpoiler}}}}} manga:MediaListCollection(userName:$name,type:MANGA){lists{entries{media{isAdult genres tags{name rank isMediaSpoiler}}}}}}}`;
const USER_ACTIVITIES=`query UserActivities($id:Int){User(id:$id){activities(page:1,perPage:8,sort:ID_DESC){... on TextActivity{id siteUrl createdAt text user{name}} ... on MessageActivity{id siteUrl createdAt message user{name} recipient{name}}}}}`;
const CHARACTER_DETAILS=`query CharacterDetails($id:Int!){Character(id:$id){id name{full} siteUrl image{large} description(asHtml:false) gender age favourites media(page:1,perPage:12,sort:POPULARITY_DESC){nodes{id type isAdult title{romaji english native} siteUrl coverImage{large}}}}}`;
const STAFF_DETAILS=`query StaffDetails($id:Int!){Staff(id:$id){id name{full} siteUrl image{large} description(asHtml:false) primaryOccupations yearsActive staffMedia(page:1,perPage:12,sort:POPULARITY_DESC){edges{staffRole node{id type isAdult title{romaji english native} siteUrl coverImage{large}}}}}}`;
const STUDIO_DETAILS=`query StudioDetails($id:Int!){Studio(id:$id){id name siteUrl isAnimationStudio media(page:1,perPage:12,sort:POPULARITY_DESC){nodes{id type isAdult title{romaji english native} siteUrl coverImage{large}}}}}`;
const REVIEW_DETAILS=`query ReviewDetails($id:Int!){Review(id:$id){id summary body score rating ratingAmount createdAt siteUrl user{name siteUrl} media{id type isAdult title{romaji english native} siteUrl}}}`;
const ACTIVITY_DETAILS=`query ActivityDetails($id:Int!){Activity(id:$id){... on TextActivity{id siteUrl createdAt text user{name siteUrl}} ... on MessageActivity{id siteUrl createdAt message user{name siteUrl} recipient{name}}}}`;
const MEDIA_DETAILS = `query MediaDetails($id:Int!,$type:MediaType!){
  Media(id:$id,type:$type,isAdult:false){
    id type isAdult title{romaji english native}
    idMal synonyms description(asHtml:false) siteUrl coverImage{large} bannerImage hashtag updatedAt
    averageScore meanScore status format startDate{year month day} endDate{year month day}
    season seasonYear episodes duration chapters volumes genres popularity trending favourites source(version:3) countryOfOrigin
    studios{edges{isMain node{id name siteUrl isAnimationStudio}}}
    staff(page:1,perPage:16,sort:RELEVANCE){edges{role node{id name{full} siteUrl image{large}}}}
    characters(page:1,perPage:24,sort:ROLE){
      edges{
        role
        node{id name{full} siteUrl image{large} isAdult}
        voiceActors(sort:RELEVANCE){id name{full} siteUrl image{large} languageV2}
      }
    }
    tags{id name description category rank isGeneralSpoiler isMediaSpoiler isAdult}
    stats{statusDistribution{status amount} scoreDistribution{score amount}}
    recommendations(sort:RATING,perPage:10){
      edges{node{mediaRecommendation{id type isAdult siteUrl title{romaji english native} coverImage{large}}}}
    }
    relations{edges{relationType node{id type isAdult siteUrl title{romaji english} status startDate{year month day} coverImage{large}}}}
    reviews(limit:5,perPage:5){edges{node{id summary score rating ratingAmount createdAt siteUrl user{name siteUrl}}}}
    nextAiringEpisode{airingAt episode}
    airingSchedule(page:1,perPage:12,notYetAired:true){nodes{airingAt episode}}
    externalLinks{id url site type language icon isDisabled}
    streamingEpisodes{title thumbnail url site}
    rankings{id rank type format year season allTime context}
    trailer{id site}
  }
`;
const AIRING=`query Airing($from:Int,$to:Int){Page(page:1,perPage:50){airingSchedules(airingAt_greater:$from,airingAt_lesser:$to,sort:TIME){airingAt episode media{id title{romaji english native} siteUrl coverImage{large} format status season seasonYear isAdult}}}}`;
const AIRING_TITLE=`query TitleAiring($search:String!){Page(page:1,perPage:5){media(search:$search,type:ANIME,sort:SEARCH_MATCH,isAdult:false){id title{romaji english native} siteUrl coverImage{large} format status season seasonYear isAdult airingSchedule(notYetAired:true,perPage:10){nodes{airingAt episode}}}}}`;
const AIRING_SEASON=`query SeasonAiring($season:MediaSeason,$year:Int){Page(page:1,perPage:50){media(type:ANIME,season:$season,seasonYear:$year,sort:POPULARITY_DESC,isAdult:false){id title{romaji english native} siteUrl coverImage{large} format status season seasonYear isAdult airingSchedule(notYetAired:true,perPage:10){nodes{airingAt episode}}}}}`;
const AIRING_DAYS=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const MEDIA_NIGHT_QUERY=`query MediaNight($type:MediaType!,$format:MediaFormat){Page(page:1,perPage:50){media(type:$type,format:$format,sort:TRENDING_DESC,isAdult:false){id type title{romaji english native} description(asHtml:false) siteUrl coverImage{large} startDate{year} duration genres tags{name isMediaSpoiler} isAdult}}}}`;
function parseAiringRows(rows:unknown[]):AniListAiring[]{
 return rows.flatMap(value=>{
  if(!isObj(value)||!isObj(value.media)||value.media.isAdult===true)return[];
  const media=value.media;
  const mediaId=num(media.id),airingAt=num(value.airingAt),episode=num(value.episode),url=str(media.siteUrl);
  if(mediaId===null||mediaId<1||airingAt===null||episode===null||!url)return[];
  try{const parsed=new URL(url);if(parsed.protocol!=="https:"||parsed.hostname!=="anilist.co")return[];}catch{return[];}
  return[{
   mediaId,title:titleOf(media.title),episode,airingAt,url,image:imageOf(media.coverImage),
   format:str(media.format),status:str(media.status),season:str(media.season),seasonYear:num(media.seasonYear),
  }];
 });
}
export class AniListError extends Error {
  constructor(
    message: string,
    readonly statusCode?: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "AniListError";
  }
}

const DISCOVERY_FEED_ARGUMENTS: Record<AniListDiscoveryFeed, string> = {
  animeTrending: "type:ANIME,sort:TRENDING_DESC,isAdult:false",
  animePopular: "type:ANIME,sort:POPULARITY_DESC,isAdult:false",
  animeTopRated: "type:ANIME,sort:SCORE_DESC,isAdult:false",
  mangaTrending: "type:MANGA,format:MANGA,sort:TRENDING_DESC,isAdult:false",
  mangaPopular: "type:MANGA,format:MANGA,sort:POPULARITY_DESC,isAdult:false",
  mangaTopRated: "type:MANGA,format:MANGA,sort:SCORE_DESC,isAdult:false",
  animeSeasonal: "type:ANIME,season:$season,seasonYear:$seasonYear,sort:POPULARITY_DESC,isAdult:false",
  mangaSeasonal: "type:MANGA,format:MANGA,season:$season,seasonYear:$seasonYear,sort:POPULARITY_DESC,isAdult:false",
};

function mediaSearchVariables(
  type: AniListMediaType,
  filters: AniListSearchFilters,
  lightNovelOnly: boolean,
): Record<string, unknown> {
  const variables = filterVariables(filters);
  if (type === "MANGA") {
    const expectedFormat = lightNovelOnly ? "NOVEL" : "MANGA";
    if (filters.format && filters.format !== expectedFormat) {
      throw new Error("AniList manga searches separate MANGA records from light novels (NOVEL format).");
    }
    if (lightNovelOnly && filters.formatIn?.some(format => format !== "NOVEL")) {
      throw new Error("Light-novel searches can only include the NOVEL format.");
    }
    if (!lightNovelOnly && filters.formatIn?.includes("NOVEL")) {
      throw new Error("Use light-novel mode to include AniList NOVEL records in manga discovery.");
    }
    if (filters.formatIn?.length) {
      delete variables.format;
    } else {
      variables.format = expectedFormat;
    }
  } else if (!filters.formatIn?.length) {
    variables.format = filters.format ?? null;
  }
  variables.type = type;
  return variables;
}

function retryAfterMilliseconds(headers: Headers): number | undefined {
  const retryAfter = headers.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  const reset = Number(headers.get("x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset > 0) return Math.max(0, reset * 1000 - Date.now());
  return undefined;
}

const FEED_MEDIA_FIELDS = `id type isAdult title{romaji english native} idMal
  siteUrl coverImage{large} bannerImage hashtag updatedAt averageScore meanScore status format
  startDate{year month day} endDate{year month day} season seasonYear
  episodes duration chapters volumes genres popularity trending favourites
  source(version:3) countryOfOrigin trailer{id site}`;

export class AniListClient {
  private readonly inFlight = new Map<string, Promise<Obj>>();
  private activeRequests = 0;
  private readonly requestWaiters: Array<() => void> = [];
  private rateLimitedUntil = 0;

  constructor(
    private readonly endpoint = "https://graphql.anilist.co",
    private readonly timeoutMs = 10_000,
    private readonly fetcher: typeof fetch = globalThis.fetch,
  ) {}

  async search(
    query: string,
    type: AniListMediaType,
    lightNovelOnly = false,
    filters: AniListSearchFilters = {},
  ): Promise<AniListMedia[]> {
    return (await this.searchPage(query, type, filters, lightNovelOnly)).media;
  }

  async searchPage(
    query: string,
    type: AniListMediaType,
    filters: AniListSearchFilters = {},
    lightNovelOnly = false,
  ): Promise<AniListSearchPage> {
    if (typeof query !== "string") throw new TypeError("AniList search term must be a string.");
    const term = query.trim();
    if (term.length > 100) throw new RangeError("AniList search terms must be 100 characters or fewer.");
    const variables = mediaSearchVariables(type, filters, lightNovelOnly);
    if (term) variables.search = term;
    else delete variables.search;
    const data = await this.graphql(SEARCH, variables, 600);
    const page = isObj(data.Page) ? data.Page : {};
    const pageInfo = isObj(page.pageInfo) ? page.pageInfo : {};
    const media = Array.isArray(page.media) ? page.media.flatMap(value => {
      const item = parseMedia(value);
      return item && item.type === type ? [item] : [];
    }) : [];
    return {
      media,
      pageInfo: {
        total: num(pageInfo.total),
        currentPage: num(pageInfo.currentPage) ?? Number(variables.page ?? 1),
        lastPage: num(pageInfo.lastPage),
        hasNextPage: pageInfo.hasNextPage === true,
        perPage: num(pageInfo.perPage) ?? Number(variables.perPage ?? 10),
      },
    };
  }

  async discoverFeeds(
    feeds: readonly AniListDiscoveryFeed[],
    perPage = 8,
    seasonal?: { season: AniListMediaSeason; year: number },
  ): Promise<Partial<Record<AniListDiscoveryFeed, AniListMedia[]>>> {
    const selected = [...new Set(feeds)];
    if (selected.some(feed => !Object.hasOwn(DISCOVERY_FEED_ARGUMENTS, feed))) {
      throw new RangeError("AniList discovery feed contains an unsupported category.");
    }
    if (!selected.length) return {};
    if (selected.length > 4) throw new RangeError("AniList feed batches are limited to four categories.");
    if (!Number.isSafeInteger(perPage) || perPage < 1 || perPage > 10) {
      throw new RangeError("AniList feed page size must be between 1 and 10.");
    }
    const needsSeason = selected.some(feed => feed.endsWith("Seasonal"));
    if (needsSeason && !seasonal) {
      throw new RangeError("Seasonal AniList feeds require a season and season year.");
    }
    if (seasonal && !needsSeason) {
      throw new RangeError("Season and year arguments only apply to seasonal AniList feeds.");
    }
    const seasonalVariables = seasonal
      ? filterVariables({ season: seasonal.season, seasonYear: seasonal.year })
      : {};
    const selections = selected.map(feed =>
      `${feed}:Page(page:1,perPage:$perPage){media(${DISCOVERY_FEED_ARGUMENTS[feed]}){...AniListFeedMedia}}`,
    ).join("\n");
    const seasonDefinitions = needsSeason ? ",$season:MediaSeason,$seasonYear:Int" : "";
    const query = `query AniListDiscoveryFeeds($perPage:Int!${seasonDefinitions}){${selections}}
      fragment AniListFeedMedia on Media{${FEED_MEDIA_FIELDS}}`;
    const variables: Record<string, unknown> = { perPage };
    if (needsSeason) {
      variables.season = seasonalVariables.season;
      variables.seasonYear = seasonalVariables.seasonYear;
    }
    const data = await this.graphql(query, variables, 300);
    const results: Partial<Record<AniListDiscoveryFeed, AniListMedia[]>> = {};
    for (const feed of selected) {
      const page = isObj(data[feed]) ? data[feed] : {};
      results[feed] = (Array.isArray(page.media) ? page.media : []).flatMap(value => {
        const media = parseMedia(value);
        const expectedType = feed.startsWith("anime") ? "ANIME" : "MANGA";
        return media && media.type === expectedType ? [media] : [];
      });
    }
    return results;
  }

  async random(type: AniListMediaType, lightNovelOnly = false, filters: AniListSearchFilters = {}): Promise<AniListMedia[]> {
    const variables = mediaSearchVariables(type, filters, lightNovelOnly);
    variables.sort = ["POPULARITY_DESC"];
    variables.page = secureRandBelow(200) + 1;
    variables.perPage = 10;
    return this.searchQuery(variables);
  }

  async trending(type: AniListMediaType, filters: AniListSearchFilters = {}, lightNovelOnly = false): Promise<AniListMedia[]> {
    const variables = mediaSearchVariables(type, filters, lightNovelOnly);
    variables.sort = ["TRENDING_DESC"];
    return this.searchQuery(variables);
  }
 async searchByGenres(type:AniListMediaType,genres:readonly string[],tags:readonly string[]=[],lightNovelOnly=false):Promise<AniListMedia[]>{
  const genreValues=[...new Set(genres.map(value=>value.trim()).filter(Boolean))].slice(0,3);
  const tagValues=[...new Set(tags.map(value=>value.trim()).filter(Boolean))].slice(0,3);
  if(!genreValues.length&&!tagValues.length)return[];
  const query="query CrossMedia($type:MediaType!,$genres:[String],$tags:[String],$format:MediaFormat){Page(page:1,perPage:15){media(type:$type,genre_in:$genres,tag_in:$tags,format:$format,sort:POPULARITY_DESC,isAdult:false){id type isAdult title{romaji english native} description(asHtml:false) siteUrl coverImage{large} bannerImage averageScore status format startDate{year month day} episodes chapters volumes genres tags{id name description category rank isGeneralSpoiler isMediaSpoiler isAdult} stats{statusDistribution{status amount} scoreDistribution{score amount}} recommendations{edges{node{mediaRecommendation{id siteUrl title{romaji english native} coverImage{large} isAdult}}}} relations{edges{relationType node{id type isAdult siteUrl title{romaji english} status startDate{year month day}}}} trailer{id site}}}}";
  const format=type==="MANGA"?(lightNovelOnly?"NOVEL":"MANGA"):null;
  const data=await this.graphql(query,{type,genres:genreValues,tags:tagValues,format});
  const page=isObj(data.Page)?data.Page:{};
  return(Array.isArray(page.media)?page.media:[]).flatMap(value=>{const media=parseMedia(value);return media&&media.type===type?[media]:[];});
 }
 async mediaNightCandidates(type:AniListMediaType):Promise<AniListMediaNightCandidate[]>{
  const data=await this.graphql(MEDIA_NIGHT_QUERY,{type,format:type==="MANGA"?"MANGA":null});
  const page=isObj(data.Page)?data.Page:{};
  const rows=Array.isArray(page.media)?page.media:[];
  return rows.flatMap((value):AniListMediaNightCandidate[]=>{
   if(!isObj(value)||value.isAdult===true)return[];
   const parsed=parseMedia(value);if(!parsed||parsed.type!==type)return[];
   const start=isObj(value.startDate)?value.startDate:{};
   const tags=Array.isArray(value.tags)?value.tags.flatMap(tag=>isObj(tag)&&typeof tag.name==="string"&&!tag.isMediaSpoiler?[tag.name]:[]):[];
   return [{
    id:parsed.id,type:parsed.type,title:titleOf(value.title),url:parsed.siteUrl,image:parsed.coverImage,
    overview:parsed.description,genres:parsed.genres,tags,
    year:num(start.year),duration:num(value.duration),
   }];
  });
 }
 async searchCreators(query:string):Promise<AniListCreator[]>{
  const term=query.trim();if(term.length<2)return[];
  const data=await this.graphql(STAFF_SEARCH,{search:term,page:1,perPage:10});
  const page=isObj(data.Page)?data.Page:{};
  return(Array.isArray(page.staff)?page.staff:[]).flatMap(item=>{const creator=parseCreator(item);return creator?[creator]:[];});
 }
 async recommendations(id:number,type:AniListMediaType):Promise<AniListMedia[]>{
  const data=await this.graphql(`query Recs($id:Int,$type:MediaType!){Media(id:$id,type:$type){recommendations(sort:RATING,perPage:10){nodes{mediaRecommendation{id type isAdult title{romaji english native} description(asHtml:false) siteUrl coverImage{large} bannerImage averageScore status format startDate{year month day} episodes chapters volumes genres trailer{id site}}}}}}}`,{id,type});
  const m=isObj(data.Media)?data.Media:{};const rec=isObj(m.recommendations)&&Array.isArray(m.recommendations.nodes)?m.recommendations.nodes:[];
  return rec.flatMap(x=>isObj(x)&&parseMedia(x.mediaRecommendation)?[parseMedia(x.mediaRecommendation)!]:[]);
 }
 async recentlyFinished(type:AniListMediaType, after:Date, before:Date):Promise<AniListRecentlyFinishedMedia[]>{
  if (!Number.isFinite(after.getTime()) || !Number.isFinite(before.getTime()) || after.getTime() > before.getTime()) {
   throw new RangeError("AniList finished-media date range must contain valid dates in ascending order.");
  }
  const dateKey=(value:Date)=>value.getUTCFullYear()*10000+(value.getUTCMonth()+1)*100+value.getUTCDate();
  const query=`query RecentlyFinished($type:MediaType!,$after:FuzzyDateInt!,$before:FuzzyDateInt!){
   Page(page:1,perPage:25){
    media(type:$type,status_in:[FINISHED,CANCELLED],sort:END_DATE_DESC,endDate_greater:$after,endDate_lesser:$before,isAdult:false){
     id type isAdult title{romaji english native} description(asHtml:false) siteUrl coverImage{large}
     status format episodes chapters averageScore genres endDate{year month day}
    }
   }
  }`;
  const data=await this.graphql(query,{type,after:dateKey(after),before:dateKey(before)});
  const page=isObj(data.Page)?data.Page:{};
  const rows=Array.isArray(page.media)?page.media:[];
  return rows.flatMap((value)=>{
   if(!isObj(value)||value.isAdult===true||value.type!==type)return[];
   const id=num(value.id),url=str(value.siteUrl),status=str(value.status),title=titleOf(value.title);
   const date=isObj(value.endDate)?value.endDate:{};
   const year=num(date.year),month=num(date.month),day=num(date.day);
   if(!id||!url?.startsWith("https://anilist.co/")||!title
     ||(status!=="FINISHED"&&status!=="CANCELLED")||year===null||month===null||day===null
     ||month<1||month>12||day<1||day>31)return[];
   const genres=Array.isArray(value.genres)?value.genres.filter((item):item is string=>typeof item==="string").slice(0,12):[];
   return[{
    id,type,title,description:str(value.description),url,cover:imageOf(value.coverImage),
    status,format:str(value.format),episodes:num(value.episodes),chapters:num(value.chapters),
    averageScore:num(value.averageScore),genres,endDate:{year,month,day},
   } satisfies AniListRecentlyFinishedMedia];
  });
 }
 async searchStudios(query:string):Promise<AniListPublicEntity[]>{
  const term=query.trim();
  if(term.length<2||term.length>100)return[];
  const data=await this.graphql(STUDIO_SEARCH,{search:term,page:1,perPage:10});
  const page=isObj(data.Page)?data.Page:{};
  return(Array.isArray(page.studios)?page.studios:[]).flatMap(value=>{
   const studio=parsePublicEntity(value,"STUDIO");
   return studio?[studio]:[];
  });
 }
 async getPublicEntity(id:number,kind:AniListEntityKind):Promise<AniListPublicEntity|null>{
  if(!Number.isSafeInteger(id)||id<1)throw new RangeError("AniList entity ID must be a positive integer.");
  const query=kind==="CHARACTER"?CHARACTER_DETAILS:kind==="STAFF"?STAFF_DETAILS:STUDIO_DETAILS;
  const field=kind==="CHARACTER"?"Character":kind==="STAFF"?"Staff":"Studio";
  const data=await this.graphql(query,{id});
  return parsePublicEntity(data[field],kind);
 }
 async getReviewById(id:number):Promise<AniListReviewRecord|null>{
  if(!Number.isSafeInteger(id)||id<1)throw new RangeError("AniList review ID must be a positive integer.");
  const data=await this.graphql(REVIEW_DETAILS,{id});
  return parseReview(data.Review);
 }
 async getActivityById(id:number):Promise<AniListPublicActivity|null>{
  if(!Number.isSafeInteger(id)||id<1)throw new RangeError("AniList activity ID must be a positive integer.");
  const data=await this.graphql(ACTIVITY_DETAILS,{id});
  return parsePublicActivity(data.Activity);
 }
 async getMediaById(id:number,type:AniListMediaType):Promise<AniListMedia|null>{
  if(!Number.isSafeInteger(id)||id<1)throw new RangeError("AniList media ID must be a positive integer.");
  const data=await this.graphql(MEDIA_DETAILS,{id,type},1800);
  const media=parseMedia(data.Media);
  return media?.type===type?media:null;
 }
 async getRecentActivities(username:string):Promise<AniListPublicActivity[]>{
  const profile=await this.getUser(username);
  if(!profile)return[];
  const data=await this.graphql(USER_ACTIVITIES,{id:profile.id},60);
  const user=isObj(data.User)?data.User:{};
  const rows=Array.isArray(user.activities)?user.activities:[];
  return rows.flatMap((value):AniListPublicActivity[]=>{
   if(!isObj(value))return[];
   const activity=parsePublicActivity(value);
   return activity?[activity]:[];
  }).slice(0,8);
 }
 async getUser(username:string):Promise<AniListUserProfile|null>{
  const data=await this.graphql(USER,{name:username.trim()},300);if(!isObj(data.User))return null;const u=data.User;
  const id=num(u.id),name=str(u.name),url=anilistUrl(u.siteUrl);if(!id||!name||!url)return null;
  const s=isObj(u.statistics)?u.statistics:{},f=isObj(u.favourites)?u.favourites:{};return{id,name,url,avatar:imageOf(u.avatar),banner:str(u.bannerImage),about:str(u.about),anime:stats(s.anime),manga:stats(s.manga),favorites:{anime:favoriteMedia(f.anime),manga:favoriteMedia(f.manga),characters:favoriteCharacters(f.characters),staff:favoritePeople(f.staff,"staff"),studios:favoritePeople(f.studios,"studio")}};
 }
 async getUserInterests(username:string):Promise<AniListUserInterests|null>{
  const data=await this.graphql(TASTE,{name:username.trim()},300);
  if(!isObj(data.anime)||!isObj(data.manga))return null;
  return{anime:parseInterestSection(data.anime),manga:parseInterestSection(data.manga)};
 }
 async searchUpcomingAirings(filters:AniListAiringFilters={},now:Date=new Date()):Promise<AniListAiring[]>{
  const days=filters.days??7;
  if(!Number.isInteger(days)||days<1||days>14)throw new Error("Airing window must be between 1 and 14 days.");
  const season=filters.season?.trim().toUpperCase();
  if(season&&!["WINTER","SPRING","SUMMER","FALL"].includes(season))throw new Error("Choose a valid AniList season.");
  if(filters.year!==undefined&&(!Number.isInteger(filters.year)||filters.year<1970||filters.year>2100))throw new Error("Season year must be between 1970 and 2100.");
  const day=filters.day?.trim();
  if(day&&!AIRING_DAYS.some(value=>value.toLowerCase()===day.toLowerCase()))throw new Error("Choose a valid UTC weekday.");
  const title=filters.title?.trim();
  if(title&&title.length>100)throw new Error("Airing title must be 100 characters or fewer.");
  if (!Number.isFinite(now.getTime())) throw new RangeError("AniList airing reference time must be a valid date.");
  const from=Math.floor(now.getTime()/1000),to=from+days*86400;
  let rows:unknown[]=[];
  if(title){
   const data=await this.graphql(AIRING_TITLE,{search:title},60);
   const page=isObj(data.Page)?data.Page:{};
   const mediaRows=Array.isArray(page.media)?page.media:[];
   const selected=mediaRows.find(value=>isObj(value)&&value.isAdult!==true&&isObj(value.airingSchedule)
    &&Array.isArray(value.airingSchedule.nodes)&&value.airingSchedule.nodes.length>0);
   if(isObj(selected)&&isObj(selected.airingSchedule)&&Array.isArray(selected.airingSchedule.nodes)){
    rows=selected.airingSchedule.nodes.map(node=>({airingAt:isObj(node)?node.airingAt:null,episode:isObj(node)?node.episode:null,media:selected}));
   }
  }else if(season){
   const data=await this.graphql(AIRING_SEASON,{season:season??null,year:filters.year??null},60);
   const page=isObj(data.Page)?data.Page:{};
   const mediaRows=Array.isArray(page.media)?page.media:[];
   rows=mediaRows.flatMap(media=>{
    if(!isObj(media)||media.isAdult===true||!isObj(media.airingSchedule)||!Array.isArray(media.airingSchedule.nodes))return[];
    return media.airingSchedule.nodes.map(node=>({airingAt:isObj(node)?node.airingAt:null,episode:isObj(node)?node.episode:null,media}));
   });
  }else{
   const data=await this.graphql(AIRING,{from,to},60);
   const page=isObj(data.Page)?data.Page:{};
   rows=Array.isArray(page.airingSchedules)?page.airingSchedules:[];
  }
  return parseAiringRows(rows)
   .filter(entry=>entry.airingAt>from&&entry.airingAt<=to
    &&(!day||AIRING_DAYS[new Date(entry.airingAt*1000).getUTCDay()]?.toLowerCase()===day.toLowerCase())
    &&(!season||entry.season===season)
    &&(filters.year===undefined||entry.seasonYear===filters.year))
   .sort((left,right)=>left.airingAt-right.airingAt);
 }
 async upcomingAirings(from:Date,to:Date):Promise<AniListAiring[]>{
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from.getTime() >= to.getTime()) {
   throw new RangeError("AniList airing range must contain valid dates in ascending order.");
  }
  const data=await this.graphql(AIRING,{from:Math.floor(from.getTime()/1000),to:Math.floor(to.getTime()/1000)},60);
  const p=isObj(data.Page)?data.Page:{};const rows=Array.isArray(p.airingSchedules)?p.airingSchedules:[];
  return parseAiringRows(rows);
 }
 private async searchQuery(vars:Record<string,unknown>):Promise<AniListMedia[]>{
  const data=await this.graphql(SEARCH,{page:1,perPage:10,...vars},600);
  const page=isObj(data.Page)?data.Page:{};
  return(Array.isArray(page.media)?page.media:[]).flatMap(value=>{
   const media=parseMedia(value);
   return media && (vars.type !== "ANIME" && vars.type !== "MANGA" || media.type === vars.type)
    ?[media]:[];
  });
 }

 private localRateWindowStartedAt = 0;
  private localRateRequestCount = 0;

  private async reserveRateLimitSlot():Promise<void>{
    const shared = await cacheAllowRateLimit("anilist-provider","graphql",60_000,30);
    if(shared){
      if(!shared.allowed){
        throw new AniListError(
          "AniList rate limit reached; wait for the local provider window to reset.",
          429,
          Math.max(1,shared.reset_after_ms),
        );
      }
      return;
    }

    const now = Date.now();
    if(now-this.localRateWindowStartedAt>=60_000){
      this.localRateWindowStartedAt=now;
      this.localRateRequestCount=0;
    }
    if(this.localRateRequestCount>=30){
      throw new AniListError(
        "AniList local request limit reached; wait for the provider window to reset.",
        429,
        Math.max(1,60_000-(now-this.localRateWindowStartedAt)),
      );
    }
    this.localRateRequestCount+=1;
  }

  private async acquireRequestSlot():Promise<()=>void>{
  if(this.activeRequests>=3){
   await new Promise<void>(resolve=>this.requestWaiters.push(resolve));
  }else{
   this.activeRequests+=1;
  }
  let released=false;
  return()=>{
   if(released)return;
   released=true;
   const next=this.requestWaiters.shift();
   if(next)next();
   else this.activeRequests=Math.max(0,this.activeRequests-1);
  };
 }

 private async graphql(query:string,variables:Record<string,unknown>,cacheTtlSeconds=900):Promise<Obj>{
  const cacheKey=createHash("sha256")
   .update(JSON.stringify([this.endpoint,query,variables]))
   .digest("hex");
  const cached=await cacheGet<Obj>("anilist-graphql",cacheKey);
  if(cached&&isObj(cached))return cached;

  const pending=this.inFlight.get(cacheKey);
  if(pending)return pending;

  const request=this.fetchGraphql(query,variables,cacheKey,cacheTtlSeconds);
  this.inFlight.set(cacheKey,request);
  try{
   return await request;
  }finally{
   if(this.inFlight.get(cacheKey)===request)this.inFlight.delete(cacheKey);
  }
 }

 private async fetchGraphql(
  query:string,
  variables:Record<string,unknown>,
  cacheKey:string,
  cacheTtlSeconds:number,
 ):Promise<Obj>{
  const waitForRateLimit=this.rateLimitedUntil-Date.now();
  if(waitForRateLimit>0){
   throw new AniListError(
    "AniList rate limit is active; retry after the provider cooldown.",
    429,
    waitForRateLimit,
   );
  }

  await this.reserveRateLimitSlot();
  const release=await this.acquireRequestSlot();
  try{
   const queuedWait=this.rateLimitedUntil-Date.now();
   if(queuedWait>0){
    throw new AniListError(
     "AniList rate limit is active; retry after the provider cooldown.",
     429,
     queuedWait,
    );
   }

   let response:Response;
   try{
    response=await fetchProviderResponse(
     this.fetcher,
     this.endpoint,
     {
      method:"POST",
      headers:{"Content-Type":"application/json",Accept:"application/json"},
      body:JSON.stringify({query,variables}),
      signal:AbortSignal.timeout(this.timeoutMs),
     },
     {retryPost:true},
    );
   }catch(error){
    if(error instanceof AniListError)throw error;
    throw new AniListError(
     error instanceof Error&&["TimeoutError","AbortError"].includes(error.name)
      ?"AniList request timed out."
      :"AniList could not be reached.",
    );
   }

   const remainingHeader=response.headers.get("x-ratelimit-remaining");
   const remaining=remainingHeader===null?null:Number(remainingHeader);
   const reset=Number(response.headers.get("x-ratelimit-reset"));
   if(remaining===0&&Number.isFinite(reset)&&reset*1000>Date.now()){
    this.rateLimitedUntil=Math.max(this.rateLimitedUntil,reset*1000);
   }

   if(!response.ok){
    const retryAfter=retryAfterMilliseconds(response.headers)
     ??(response.status===429?60_000:undefined);
    if(response.status===429&&retryAfter!==undefined){
     this.rateLimitedUntil=Math.max(this.rateLimitedUntil,Date.now()+retryAfter);
    }
    throw new AniListError(
     response.status===429
      ?"AniList rate limit reached; wait for the provider Retry-After interval."
      :"AniList returned HTTP "+response.status+".",
     response.status,
     retryAfter,
    );
   }

   let payload:unknown;
   try{
    payload=await response.json();
   }catch{
    throw new AniListError("AniList returned malformed JSON.");
   }
   if(!isObj(payload)){
    throw new AniListError("AniList returned no usable data.");
   }
   const errors=Array.isArray(payload.errors)?payload.errors:[];
   if(errors.length){
    const providerError=errors.find(isObj);
    const statusCode=providerError?num(providerError.status):null;
    const retryAfter=statusCode===429
     ?retryAfterMilliseconds(response.headers)??60_000
     :retryAfterMilliseconds(response.headers);
    if(statusCode===429&&retryAfter!==undefined){
     this.rateLimitedUntil=Math.max(this.rateLimitedUntil,Date.now()+retryAfter);
    }
    throw new AniListError(
     statusCode===429
      ?"AniList rate limit reached; wait for the provider Retry-After interval."
      :"AniList GraphQL query failed.",
     statusCode??undefined,
     retryAfter,
    );
   }
   if(!isObj(payload.data)){
    throw new AniListError("AniList returned no usable data.");
   }

   await cacheSet("anilist-graphql",cacheKey,payload.data,cacheTtlSeconds);
   return payload.data;
  }finally{
   release();
  }
 }
}
