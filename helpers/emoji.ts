/**
 * Central emoji palette for bot responses.
 */
const refreshEmoji = "<a:refresh:1557773578655629424>";
const errorEmoji = "<:error:1557775268146323467>";
const approvedEmoji = "<a:approved:1559632013034659871>";
const backEmoji = "◀️";
const nextEmoji = "▶️";
const chatEmoji = "💬";
const fireEmoji = "<a:fire:1576944149641429053>";
const ideaEmoji = "💡";
const animeEmoji = "📺";
const mangaEmoji = "📖";
const lightNovelEmoji = "📚";
const movieEmoji = "🎬";
const calendarEmoji = "🗓️";

export const emoji = {
  // Interaction states
  loading: refreshEmoji,
  working: refreshEmoji,
  success: approvedEmoji,
  check: approvedEmoji,
  approve: approvedEmoji,
  cross: errorEmoji,
  hourglass: "⌛",
  reject: "<a:reject:1559632010572734596>",
  warning: errorEmoji,
  error: errorEmoji,
  info: "ℹ️",
  question: "<:question:1557775415148290048>",
  close: "<:close:1557778028686213210>",
  closed: "<:closed:1559632007523475536>",
  completedClose: "<:completedclose:1557778427237503087>",

  // Navigation and controls
  back: backEmoji,
  next: nextEmoji,
  previous: "⬅️",
  refresh: refreshEmoji,
  swap: "<:swap:1557778022701076581>",
  search: "🔎",
  filter: "🎚️",
  sort: "↕️",
  expand: "⤢",
  collapse: "↙️",
  link: "🔗",
  externalLink: "↗️",
  copy: "📋",
  upload: "📤",
  download: "📥",
  lock: "🔒",
  unlock: "🔓",
  settings: "⚙️",

  // Media categories
  anime: animeEmoji,
  manga: mangaEmoji,
  lightNovel: lightNovelEmoji,
  book: "📕",
  webNovel: "📝",
  movie: movieEmoji,
  television: "📡",
  game: "🎮",
  soundtrack: "🎵",
  album: "💿",
  ratings: "⭐",
  similar: "🎶",
  review: "📝",
  creator: "✍️",
  studio: "🎨",

  // Discovery and community
  music: "<:music:1576651824793129030>",
  customRole: "<:customrole:1576652224791187456>",
  random: "<a:dice:1576652471869382957>",
  trending: "<:trending:1576652884697817239>",
  popular: fireEmoji,
  recommendation: ideaEmoji,
  idea: ideaEmoji,
  calendar: calendarEmoji,
  clock: "<a:clock:1576653221202497567>",
  bookmark: "🔖",
  archive: "🗃️",
  collection: "🗂️",
  community: "👥",
  vote: "🗳️",
  discussion: chatEmoji,
  event: calendarEmoji,
  profile: "👤",
  leaderboard: "🏆",
  gift: "<:gift:1557773581994303589>",

  // Additional interface symbols
  heart: "❤️",
  target: "🎯",
  stats: "📊",
  popularity: fireEmoji,
  recommended: "⭐",
  panels: "📚",
  quote: chatEmoji,
  fanworks: "🎨",
  moodboard: "🖼️",
  scenes: movieEmoji,
  theory: ideaEmoji,
  globe: "🌐",
  mangaDiscovery: mangaEmoji,
  lightNovelDiscovery: lightNovelEmoji,
  film: movieEmoji,
  theatre: "🎭",
  microphone: "🎙️",
  building: "🏢",
  rankingAnime: animeEmoji,
  rankingManga: mangaEmoji,
  rankingCombined: "🌟",
  rankingChapters: mangaEmoji,
  rankingEpisodes: animeEmoji,
  finish: "🏁",
  goldMedal: "🥇",
  silverMedal: "🥈",
  bronzeMedal: "🥉",
  chevronLeft: backEmoji,
  chevronRight: nextEmoji,
  bell: "🔔",
  activityBubble: chatEmoji,
  crown: "👑",
  testing: "🧪",
  pause: "⏸️",
  tools: "🔧",
  performance: "⚡",
  bug: "🐛",
  rocket: "🚀",
  chevronLeftPlain: "◀",
  chevronRightPlain: "▶",

  // Provider and account markers
  anilist: "<:anilist:1557779525763338330>",
  steam: "<a:steam:1557099612135886949>",
  epicGames: "<:epicgames:1557099608532983950>",
  gog: "<:GOG:1433757557628866640>",
  login: "<:login:1557774167267475516>",
  shoppingCart: "<a:shoppingcart:1557772890382798878>",
  IGDB: "<:igdb:1576653839443169331>",
  Novelfire: "<:novelfire:1576654226216591520>",
  openlibrary: "<:openlibrary:1576654680791056534>",
  Letterboxd: "<:letterboxd:1576654853109841930>",
  TMDB: "<:tmdb:1576655549729349642>",
  RoyalRoad: "<:RoyalRoad:1576655307298574567>",
  MangaDex: "<:mangadex:1576655965363904522>",
  GoogleBooks: "<:Googlebooks:1576656144443773079>",
  crossref: "<:crossref:1576656442440683640>",
  Spotify: "<:spotify:1576651413474377788>",
  AppleMusic: "<:applemusic:1576650967288389713>",
  LastFm: "<:lastfm:1576937907695128636>",
  Deezer: "<:deezer:1576657105379790848>",
  Bandcamp: "<:bandcamp:1576937691017248858>",
  Tidal: "<:Tidal:1576938251653091378>",
  Qobuz: "<:Qobuz:1576938430338703400>",
  AmazonMusic: "<:Amazonmusic:1576938738980753418>",
  AlbumOfTheYear: "<:aoty:1576938960704376983>",
  RateYourMusic: "<:rym:1576939167408201748>",
  AllMusic: "<:allmusic:1576939419309572137>",
  AnyDecentMusic: "<:adm:1576939634875695125>",
  Metacritic: "<:Metacritic:1576940212511178782>",
  Soundcloud: "<:soundcloud:1576940740100096020>",
  Youtube: "<:youtube:1576940426105983086>",
  kitsu: "<:kitsu:1576940905028657252>",
  Novelupdates: "<:Novelupdates:1576941094984228985>",
  wuxiaclick: "<:wuxiaclick:1576944837712945212>",
  scribblehub: "<:scribblehub:1576945579488182382>",
  NovelArchive: "📚",
  NoveliTo: "<:Noveli:1576945693019349042>",
} as const;

export type EmojiName = keyof typeof emoji;

export function customEmoji(name: string, id: string, animated = false): string {
  return `<${animated ? "a" : ""}:${name}:${id}>`;
}

export function withEmoji(name: EmojiName, text: string): string {
  return `${emoji[name]} ${text}`;
}

export function loadingMessage(activity: string): string {
  return `${emoji.loading} ${activity}`;
}

const PROVIDER_EMOJIS: Record<string, string> = {
  anilist: emoji.anilist, steam: emoji.steam, steamstore: emoji.steam,
  igdb: emoji.IGDB, tmdb: emoji.TMDB, kitsu: emoji.kitsu, mangadex: emoji.MangaDex,
  googlebooks: emoji.GoogleBooks, openlibrary: emoji.openlibrary, crossref: emoji.crossref,
  royalroad: emoji.RoyalRoad, novelfire: emoji.Novelfire, novelarchive: emoji.NovelArchive,
  novelupdates: emoji.Novelupdates, wuxiaclick: emoji.wuxiaclick, scribblehub: emoji.scribblehub,
  novelito: emoji.NoveliTo, spotify: emoji.Spotify, soundcloud: emoji.Soundcloud,
  youtubemusic: emoji.Youtube, youtube: emoji.Youtube, epicgames: emoji.epicGames,
  gog: emoji.gog, letterboxd: emoji.Letterboxd,
};

export function providerEmoji(provider: string): string {
  const key = provider.toLocaleLowerCase("en").replace(/[^a-z0-9]+/g, "");
  return PROVIDER_EMOJIS[key] ?? emoji.link;
}

export function providerFooter(provider: string, detail = "Source metadata"): string {
  const label = provider.trim().slice(0, 80) || "Metadata provider";
  return (providerEmoji(label) + " " + label + " · " + detail.trim()).slice(0, 2_048);
}
