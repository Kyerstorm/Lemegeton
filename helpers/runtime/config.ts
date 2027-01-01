import { validateBackupEncryptionConfig } from "@/helpers/storage/backup/backup-encryption.js";
import {
  getMullvadEgressRoutes,
  loadMullvadServerManifest,
} from "@/helpers/integration/mullvad-servers.js";
import type { ProviderEgressRoute } from "@/helpers/integration/provider-egress.js";
import { isIP } from "node:net";
import { isPublicUnicastAddress } from "@/helpers/security/public-address.js";
import { z } from "zod";

export interface DatabaseConfig {
 path: string;
 primaryGuildId: string | null;
}
export interface BotConfig {
 discordToken:string; applicationId:string; anilistApiUrl:string; anilistTimeoutMs:number;
 providerEgressRoutes:ProviderEgressRoute[]; providerEgressRequestsPerMinute:number; botFeedbackChannelId:string|null; archiveGlobalModeratorIds:string[];
 database:DatabaseConfig; rocksDbPath:string; cacheRedisUrl:string|null; cacheL3Path:string|null; cacheL1MaxBytes:number; cacheL3MaxEntries:number; cacheL3MaxBytes:number; cacheMaxEntryBytes:number; cacheDefaultTtlSeconds:number; cacheRedisConnectTimeoutMs:number; providerDnsServers:string[]; backupDirectory:string; backupRetentionDays:number; backupIntervalHours:number; backupOffsiteUrl:string|null; backupOffsiteToken:string|null; adminDiscordId:string|null; dashboardBridgeSecret:string; dashboardBridgeHost:string; dashboardBridgePort:number; dashboardAtlasBridgePort:number;
 customRolePickerEnabled:boolean; customRolePickerHost:string; customRolePickerPort:number;
 customRolesReconcileMinutes:number; customRolesMassArchiveThreshold:number; customRolePickerIdleTtl:number; customRolePickerMaxTtl:number; customRolesPublicUrl:string;
 customRolesTrustProxy:boolean; customRoleIconSourceMaxBytes:number; customRolesDebugPreviewEnhancedColors:boolean; customRolesDebugPreviewRoleIcons:boolean;
 tmdbBearerToken?:string; googleBooksApiKey?:string; igdbClientId?:string; igdbClientSecret?:string;
 steamApiKey?:string; finnhubApiKey?:string; twelveDataApiKey?:string; fmpApiKey?:string; fredApiKey?:string; secContactEmail?:string; marketDataWorkerMode:"auto"|"remote"|"disabled"; marketDataWorkerUrl:string|null; marketDataWorkerToken:string|null; marketDataWorkerTimeoutMs:number; spotifyClientId?:string; spotifyClientSecret?:string; youtubeApiKey?:string; soundcloudClientId?:string; soundcloudClientSecret?:string; lastFmApiKey?:string; lastFmNonCommercialConfirmed:boolean; setlistFmApiKey?:string; setlistFmNonCommercialConfirmed:boolean;
 myAnimeListClientId?:string; traktClientId?:string; tvdbApiKey?:string; tvdbSubscriberPin?:string; tvdbAccessEnabled:boolean; hardcoverApiToken?:string; comicVineApiKey?:string; comicVineNonCommercialConfirmed:boolean; redditClientId?:string; redditClientSecret?:string; redditApiAccessConfirmed:boolean; tvMazeAttributionConfirmed:boolean; comicBookHeraldRssNonCommercialConfirmed:boolean; mediaWikiEnabledSources:string[]; mediaSourceScrapeAllowlist:string[];
 musicPollIntervalMinutes:number; archiveUploadMaxBytes:number; logLevel:"debug"|"info"|"warn"|"error"; botModeratorGuildId:string|null; githubRepository:string; githubBranch:string; githubToken:string|null; githubPollIntervalMinutes:number; githubUpdateChannelId:string|null; expeditionAnswerSecret:string|null; casebookSolutionSecret:string|null;
}
const discordSnowflakeSchema = z.string().regex(/^\d{17,20}$/);
const requiredEnvironmentValueSchema = z.string().trim().min(1);
const booleanEnvironmentValueSchema = z.enum(["1", "true", "yes", "on", "0", "false", "no", "off"])
  .transform(value => ["1", "true", "yes", "on"].includes(value));
const safeIntegerEnvironmentValueSchema = z.coerce.number().int().refine(Number.isSafeInteger);
const positiveIntegerEnvironmentValueSchema = safeIntegerEnvironmentValueSchema.refine(value => value >= 1);
const optionalSecretEnvironmentValueSchema = z.string().trim().refine(
  value => Buffer.byteLength(value, "utf8") >= 32,
);
const sourceListSchema = z.array(z.string()).transform(values =>
  [...new Set(values.map(value => value.trim().toLowerCase()).filter(Boolean))],
);
const githubRepositorySchema = z.string().regex(/^[A-Za-z0-9_.-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/);
const githubBranchSchema = z.string().min(1).max(255).refine(value => !/[\s?#]/.test(value));
const redisUrlSchema = z.string().regex(/^rediss?:\/\//i);
const logLevelSchema = z.enum(["debug", "info", "warn", "error"]);

function required(env:NodeJS.ProcessEnv,key:string):string {
  const parsed = requiredEnvironmentValueSchema.safeParse(env[key]);
  if (!parsed.success) throw new Error("Missing required environment variable: " + key);
  return parsed.data;
}
function booleanValue(value:string|undefined,key:string,fallback:boolean):boolean {
  if (!value?.trim()) return fallback;
  const parsed = booleanEnvironmentValueSchema.safeParse(value.trim().toLowerCase());
  if (!parsed.success) throw new Error(key + " must be a boolean.");
  return parsed.data;
}
function positive(value:string|undefined,fallback:number,key:string):number {
  if (!value?.trim()) return fallback;
  const parsed = positiveIntegerEnvironmentValueSchema.safeParse(value);
  if (!parsed.success) throw new Error(key + " must be a positive integer.");
  return parsed.data;
}
function optionalSecret(env:NodeJS.ProcessEnv,key:string):string|null {
  const value = env[key]?.trim();
  if (!value) return null;
  const parsed = optionalSecretEnvironmentValueSchema.safeParse(value);
  if (!parsed.success) throw new Error(key + " must contain at least 32 UTF-8 bytes.");
  return parsed.data;
}
function sourceList(raw:string|undefined,key:string,allowed:readonly string[]):string[] {
  const values = sourceListSchema.parse((raw ?? "").split(","));
  const invalid = values.find(value => !allowed.includes(value));
  if (invalid) throw new Error(key + " contains an unsupported source ID: " + invalid + ".");
  return values;
}
function providerDnsServerList(raw:string|undefined):string[] {
 const servers=[...new Set((raw??"").split(",").map(value=>value.trim()).filter(Boolean))];
 if(servers.length>8||servers.some(server=>isIP(server)===0||!isPublicUnicastAddress(server))) {
  throw new Error("PROVIDER_DNS_SERVERS must contain up to eight public unicast IP addresses.");
 }
 return servers;
}

export function parseCustomRoleMassArchiveThreshold(raw:string|undefined):number {
  if (!raw?.trim()) return 10;
  const parsed = safeIntegerEnvironmentValueSchema.safeParse(raw);
  return parsed.success ? Math.max(0, parsed.data) : 10;
}
function databaseConfig(env:NodeJS.ProcessEnv):DatabaseConfig {
 const path=env.LIBSQL_PATH?.trim()||env.DATABASE_PATH?.trim()||"./data/bot/lemegeton.db";
 if(path.includes("://"))throw new Error("LIBSQL_PATH must be a local file path, not a network URL.");
 const primaryGuildId=env.GUILD_ID?.trim()||env.PRIMARY_GUILD_ID?.trim()||null;
 if(primaryGuildId && !discordSnowflakeSchema.safeParse(primaryGuildId).success)throw new Error("GUILD_ID / PRIMARY_GUILD_ID must be a valid Discord server ID.");
 return {path,primaryGuildId};
}
export function loadConfig(env:NodeJS.ProcessEnv=process.env):BotConfig{
 validateBackupEncryptionConfig(env);
 const discordToken=required(env,"DISCORD_TOKEN");const applicationId=env.DISCORD_CLIENT_ID?.trim()||env.CLIENT_ID?.trim()||required(env,"BOT_ID");
 const expeditionAnswerSecret=optionalSecret(env,"EXPEDITION_ANSWER_SECRET");
 const casebookSolutionSecret=optionalSecret(env,"CASEBOOK_SOLUTION_SECRET");
  void optionalSecret(env,"COUNCIL_BALLOT_ENCRYPTION_KEY");
 if(!discordSnowflakeSchema.safeParse(applicationId).success)throw new Error("BOT_ID / CLIENT_ID / DISCORD_CLIENT_ID must be a valid Discord application ID.");
 const botModeratorGuildId=env.BOT_MODERATOR_GUILD_ID?.trim()||null;
 if(botModeratorGuildId&&!discordSnowflakeSchema.safeParse(botModeratorGuildId).success)throw new Error("BOT_MODERATOR_GUILD_ID must be a valid 17–20 digit Discord server ID.");
 const adminDiscordId=env.ADMIN_DISCORD_ID?.trim()||null;
 const botFeedbackChannelId=env.BOT_FEEDBACK_CHANNEL_ID?.trim()||null;
 if(botFeedbackChannelId&&!discordSnowflakeSchema.safeParse(botFeedbackChannelId).success)throw new Error("BOT_FEEDBACK_CHANNEL_ID must be a valid Discord channel ID.");
 const archiveGlobalModeratorIds=[...new Set((env.ARCHIVE_GLOBAL_MODERATOR_IDS??"").split(",").map(id=>id.trim()).filter(id=>discordSnowflakeSchema.safeParse(id).success))];
 if(adminDiscordId&&!discordSnowflakeSchema.safeParse(adminDiscordId).success)throw new Error("ADMIN_DISCORD_ID must be a valid Discord user ID.");
 const githubRepository=env.GITHUB_REPO?.trim()||"Kyerstorm/Lemegeton";
 if(!githubRepositorySchema.safeParse(githubRepository).success)throw new Error("GITHUB_REPO must use owner/repository format.");
 const githubBranch=env.GITHUB_BRANCH?.trim()||"lemegeton-v3";
 if(!githubBranchSchema.safeParse(githubBranch).success)throw new Error("GITHUB_BRANCH must be a non-empty branch name without whitespace, query strings or fragments.");
 const githubToken=env.GITHUB_TOKEN?.trim()||null;
 const githubPollIntervalMinutes=positive(env.GITHUB_POLL_MINUTES,10,"GITHUB_POLL_MINUTES");
 const githubUpdateChannelId=env.GITHUB_UPDATE_CHANNEL_ID?.trim()||null;
 if(githubUpdateChannelId&&!discordSnowflakeSchema.safeParse(githubUpdateChannelId).success)throw new Error("GITHUB_UPDATE_CHANNEL_ID must be a valid Discord channel ID.");
 const database=databaseConfig(env);
 const rocksDbPath=env.ROCKSDB_PATH?.trim()||"./data/objects";
 const cacheRedisUrl=env.REDIS_URL?.trim()||null;
 if(cacheRedisUrl&&!redisUrlSchema.safeParse(cacheRedisUrl).success)throw new Error("REDIS_URL must use redis:// or rediss:// and the cache will negotiate RESP3.");
 const cacheL3Path=env.CACHE_L3_PATH===undefined?"./data/cache/lemegeton.redb":env.CACHE_L3_PATH.trim()||null;
 if(cacheL3Path&&cacheL3Path.includes("://"))throw new Error("CACHE_L3_PATH must be a local file path.");
 const cacheL1MaxBytes=positive(env.CACHE_L1_MAX_BYTES,64*1024*1024,"CACHE_L1_MAX_BYTES");
 const cacheL3MaxEntries=positive(env.CACHE_L3_MAX_ENTRIES,50_000,"CACHE_L3_MAX_ENTRIES");
 const cacheL3MaxBytes=positive(env.CACHE_L3_MAX_BYTES,512*1024*1024,"CACHE_L3_MAX_BYTES");
 const cacheMaxEntryBytes=positive(env.CACHE_MAX_ENTRY_BYTES,1024*1024,"CACHE_MAX_ENTRY_BYTES");
 const cacheDefaultTtlSeconds=positive(env.CACHE_DEFAULT_TTL_SECONDS,300,"CACHE_DEFAULT_TTL_SECONDS");
 const cacheRedisConnectTimeoutMs=positive(env.CACHE_REDIS_CONNECT_TIMEOUT_MS,1500,"CACHE_REDIS_CONNECT_TIMEOUT_MS");
 const providerDnsServers=providerDnsServerList(env.PROVIDER_DNS_SERVERS);
 const mullvadServerManifest=loadMullvadServerManifest();
 const providerEgressProxyHost=env.PROVIDER_EGRESS_PROXY_HOST?.trim()||"mullvad-vpn";
 const providerEgressRoutes=getMullvadEgressRoutes(mullvadServerManifest,providerEgressProxyHost);
 const providerEgressRequestsPerMinute=positive(env.PROVIDER_EGRESS_REQUESTS_PER_MINUTE,30,"PROVIDER_EGRESS_REQUESTS_PER_MINUTE");
 if(providerEgressRoutes.length&&!cacheRedisUrl)throw new Error("Mullvad provider egress requires REDIS_URL for shared per-exit rate coordination.");
 const backupDirectory=env.BACKUP_DIRECTORY?.trim()||"./data/backups";
 const backupRetentionDays=positive(env.BACKUP_RETENTION_DAYS,30,"BACKUP_RETENTION_DAYS");
 const backupIntervalHours=positive(env.BACKUP_INTERVAL_HOURS,24,"BACKUP_INTERVAL_HOURS");
 const backupOffsiteUrlRaw=env.BACKUP_OFFSITE_URL?.trim()||"";
 const backupOffsiteToken=optionalSecret(env,"BACKUP_OFFSITE_TOKEN");
 let backupOffsiteUrl:string|null=null;
 if(backupOffsiteUrlRaw){
  let remote:URL;
  try{remote=new URL(backupOffsiteUrlRaw);}catch{throw new Error("BACKUP_OFFSITE_URL must be a valid HTTPS URL.");}
  if(remote.protocol!=="https:"||remote.username||remote.password||remote.search||remote.hash)throw new Error("BACKUP_OFFSITE_URL must use HTTPS without embedded credentials, query or fragment.");
  if(!backupOffsiteToken)throw new Error("BACKUP_OFFSITE_TOKEN is required when BACKUP_OFFSITE_URL is configured.");
  backupOffsiteUrl=remote.toString().replace(/\/$/,"");
 }else if(backupOffsiteToken){
  throw new Error("BACKUP_OFFSITE_TOKEN cannot be configured without BACKUP_OFFSITE_URL.");
 }
 const dashboardBridgeSecret=env.DASHBOARD_BRIDGE_SECRET?.trim()??"";
 const dashboardBridgeHostRaw=env.DASHBOARD_BRIDGE_HOST?.trim()||"127.0.0.1";
 const dashboardBridgeHost=dashboardBridgeHostRaw==="[::1]"?"::1":dashboardBridgeHostRaw;
 const bridgeHostParts=dashboardBridgeHost.split(".");
 const bridgeLoopbackV4=bridgeHostParts.length===4&&Number(bridgeHostParts[0])===127&&bridgeHostParts.every(part=>/^\d{1,3}$/.test(part)&&Number(part)>=0&&Number(part)<=255);
 if(!(dashboardBridgeHost==="localhost"||dashboardBridgeHost==="::1"||bridgeLoopbackV4))throw new Error("DASHBOARD_BRIDGE_HOST must be a loopback address.");
 const dashboardBridgePort=positive(env.DASHBOARD_BRIDGE_PORT,8091,"DASHBOARD_BRIDGE_PORT");
 if(dashboardBridgePort>65535)throw new Error("DASHBOARD_BRIDGE_PORT must be between 1 and 65535.");
 const dashboardAtlasBridgePort=positive(env.DASHBOARD_ATLAS_BRIDGE_PORT,8093,"DASHBOARD_ATLAS_BRIDGE_PORT");
 if(dashboardAtlasBridgePort>65535)throw new Error("DASHBOARD_ATLAS_BRIDGE_PORT must be between 1 and 65535.");
 const anilistApiUrl=env.ANILIST_API_URL?.trim()||"https://graphql.anilist.co";const parsed=new URL(anilistApiUrl);
 const local=["localhost","127.0.0.1","[::1]"].includes(parsed.hostname);
 if(parsed.protocol!=="https:"&&!(parsed.protocol==="http:"&&local))throw new Error("ANILIST_API_URL must use HTTPS (HTTP only for loopback development).");
 const pickerEnabled=booleanValue(env.CUSTOM_ROLES_PICKER_ENABLED,"CUSTOM_ROLES_PICKER_ENABLED",true);
 const pickerHostRaw=env.DASHBOARD_PICKER_HOST?.trim()||"127.0.0.1";
 const pickerHost=pickerHostRaw==="[::1]"?"::1":pickerHostRaw;
 const hostParts=pickerHost.split(".");
 const loopbackV4=hostParts.length===4&&Number(hostParts[0])===127&&hostParts.every(part=>part.length>0&&[...part].every(char=>char>="0"&&char<="9")&&Number(part)>=0&&Number(part)<=255);
 const pickerHostAllowed=pickerHost==="localhost"||pickerHost==="::1"||pickerHost==="[::1]"||loopbackV4;
 if(!pickerHostAllowed)throw new Error("DASHBOARD_PICKER_HOST must be localhost or a loopback IPv4/IPv6 address.");
 let customRolesPublicUrl=env.CUSTOM_ROLES_PUBLIC_URL?.trim()||env.DASHBOARD_PUBLIC_URL?.trim()||"http://localhost:8080";
 if(customRolesPublicUrl.endsWith("/"))customRolesPublicUrl=customRolesPublicUrl.slice(0,-1);
 const pickerOrigin=new URL(customRolesPublicUrl);
 if(pickerOrigin.pathname!=="/"||pickerOrigin.search||pickerOrigin.hash||pickerOrigin.username||pickerOrigin.password)throw new Error("CUSTOM_ROLES_PUBLIC_URL must be an origin without a path, query or credentials.");
 if(env.NODE_ENV?.trim().toLowerCase()==="production"&&pickerEnabled&&!env.CUSTOM_ROLES_PUBLIC_URL?.trim()&&!env.DASHBOARD_PUBLIC_URL?.trim())throw new Error("Set CUSTOM_ROLES_PUBLIC_URL to the public HTTPS dashboard origin before enabling the production picker.");
 const localPickerOrigin=["localhost","127.0.0.1","[::1]"].includes(pickerOrigin.hostname);
 if(pickerOrigin.protocol!=="https:"&&!(pickerOrigin.protocol==="http:"&&localPickerOrigin))throw new Error("CUSTOM_ROLES_PUBLIC_URL must use HTTPS (HTTP only for loopback development).");
 const pickerPort=positive(env.DASHBOARD_PICKER_PORT,8092,"DASHBOARD_PICKER_PORT");
 if(pickerPort>65535)throw new Error("DASHBOARD_PICKER_PORT must be between 1 and 65535.");
 const developmentMode=(env.ENVIRONMENT?.trim().toLowerCase()??"development")==="development" && env.NODE_ENV?.trim().toLowerCase()!=="production";
 const debugEnabled=(value:string|undefined)=>{const parsed=booleanEnvironmentValueSchema.safeParse(value?.trim().toLowerCase());return parsed.success&&parsed.data;};
 const customRolesDebugPreviewEnhancedColors=developmentMode&&debugEnabled(env.CUSTOM_ROLES_DEBUG_PREVIEW_ENHANCED_COLORS);
 const customRolesDebugPreviewRoleIcons=developmentMode&&debugEnabled(env.CUSTOM_ROLES_DEBUG_PREVIEW_ROLE_ICONS);
 const customRolesReconcileMinutes=positive(env.CUSTOM_ROLES_RECONCILE_MINUTES,30,"CUSTOM_ROLES_RECONCILE_MINUTES");
 const customRolesMassArchiveThreshold=parseCustomRoleMassArchiveThreshold(env.CUSTOM_ROLES_MASS_ARCHIVE_THRESHOLD);
 const pickerIdleTtl=Math.max(60,positive(env.CUSTOM_ROLES_PICKER_IDLE_TTL,3600,"CUSTOM_ROLES_PICKER_IDLE_TTL"));
 const pickerMaxTtl=Math.max(pickerIdleTtl,positive(env.CUSTOM_ROLES_PICKER_MAX_TTL,10800,"CUSTOM_ROLES_PICKER_MAX_TTL"));
 const trustProxy=booleanValue(env.CUSTOM_ROLES_TRUST_PROXY,"CUSTOM_ROLES_TRUST_PROXY",false);
 const parsedLogLevel=logLevelSchema.safeParse(env.LOG_LEVEL?.trim().toLowerCase()||"info");
 if(!parsedLogLevel.success)throw new Error("LOG_LEVEL must be debug, info, warn, or error.");
 const logLevel=parsedLogLevel.data;
 if(Boolean(env.IGDB_CLIENT_ID?.trim())!==Boolean(env.IGDB_CLIENT_SECRET?.trim()))throw new Error("IGDB_CLIENT_ID and IGDB_CLIENT_SECRET must be configured together.");
 const spotifyClientId=env.SPOTIFY_CLIENT_ID?.trim()||undefined;
 const spotifyClientSecret=env.SPOTIFY_CLIENT_SECRET?.trim()||undefined;
 if(Boolean(spotifyClientId)!==Boolean(spotifyClientSecret))throw new Error("SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET must be configured together.");
 const youtubeApiKey=env.YOUTUBE_API_KEY?.trim()||undefined;
 const soundcloudClientId=env.SOUNDCLOUD_CLIENT_ID?.trim()||undefined;
 const soundcloudClientSecret=env.SOUNDCLOUD_CLIENT_SECRET?.trim()||undefined;
 const lastFmApiKey=env.LASTFM_API_KEY?.trim()||undefined;
 const lastFmNonCommercialConfirmed=booleanValue(env.LASTFM_NONCOMMERCIAL_CONFIRMED,"LASTFM_NONCOMMERCIAL_CONFIRMED",false);
 const setlistFmApiKey=env.SETLISTFM_API_KEY?.trim()||undefined;
 const setlistFmNonCommercialConfirmed=booleanValue(env.SETLISTFM_NONCOMMERCIAL_CONFIRMED,"SETLISTFM_NONCOMMERCIAL_CONFIRMED",false);
 const tvdbApiKey=env.TVDB_API_KEY?.trim()||undefined;
 const tvdbSubscriberPin=env.TVDB_SUBSCRIBER_PIN?.trim()||undefined;
 const tvdbAccessEnabled=booleanValue(env.TVDB_ACCESS_ENABLED,"TVDB_ACCESS_ENABLED",false);
 const hardcoverApiToken=env.HARDCOVER_API_TOKEN?.trim()||undefined;
 const comicVineApiKey=env.COMIC_VINE_API_KEY?.trim()||undefined;
 const comicVineNonCommercialConfirmed=booleanValue(env.COMIC_VINE_NONCOMMERCIAL_CONFIRMED,"COMIC_VINE_NONCOMMERCIAL_CONFIRMED",false);
 const redditClientId=env.REDDIT_CLIENT_ID?.trim()||undefined;
 const redditClientSecret=env.REDDIT_CLIENT_SECRET?.trim()||undefined;
 const redditApiAccessConfirmed=booleanValue(env.REDDIT_API_ACCESS_CONFIRMED,"REDDIT_API_ACCESS_CONFIRMED",false);
 const tvMazeAttributionConfirmed=booleanValue(env.TVMAZE_SHAREALIKE_CONFIRMED,"TVMAZE_SHAREALIKE_CONFIRMED",false);
 const comicBookHeraldRssNonCommercialConfirmed=booleanValue(env.COMIC_BOOK_HERALD_RSS_NONCOMMERCIAL_CONFIRMED,"COMIC_BOOK_HERALD_RSS_NONCOMMERCIAL_CONFIRMED",false);
 if(Boolean(redditClientId)!==Boolean(redditClientSecret))throw new Error("REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET must be configured together.");
 if(tvdbAccessEnabled&&!tvdbApiKey)throw new Error("TVDB_ACCESS_ENABLED requires TVDB_API_KEY and an active access plan.");
 if(comicVineNonCommercialConfirmed&&!comicVineApiKey)throw new Error("COMIC_VINE_NONCOMMERCIAL_CONFIRMED requires COMIC_VINE_API_KEY.");
 if(redditApiAccessConfirmed&&(!redditClientId||!redditClientSecret))throw new Error("REDDIT_API_ACCESS_CONFIRMED requires Reddit app credentials.");
 const mediaWikiEnabledSources=sourceList(env.MEDIAWIKI_ENABLED_SOURCES,"MEDIAWIKI_ENABLED_SOURCES",[
  "wookieepedia","memory-alpha","tardis-wiki","marvel-database","dc-database","tolkien-gateway","harry-potter-wiki",
  "a-song-of-ice-and-fire-wiki","witcher-wiki","narutopedia","dragon-ball-wiki","one-piece-wiki","jojos-bizarre-encyclopedia","pokemon-wiki","transformers-wiki",
 ]);
 const mediaSourceScrapeAllowlist=sourceList(env.MEDIA_SOURCE_SCRAPE_ALLOWLIST,"MEDIA_SOURCE_SCRAPE_ALLOWLIST",["comic-book-herald","novel-updates","novelfire","novel-archive","wuxia-click","noveli-to"]);
 const myAnimeListClientId=env.MAL_CLIENT_ID?.trim()||undefined;
 const traktClientId=env.TRAKT_CLIENT_ID?.trim()||undefined;
 const finnhubApiKey=env.FINNHUB_API_KEY?.trim()||undefined;
 const twelveDataApiKey=env.TWELVE_DATA_API_KEY?.trim()||undefined;
 const fmpApiKey=env.FMP_API_KEY?.trim()||undefined;
 const fredApiKey=env.FRED_API_KEY?.trim()||undefined;
 const secContactEmail=env.SEC_CONTACT_EMAIL?.trim()||undefined;
 if(secContactEmail&&!z.string().email().safeParse(secContactEmail).success)throw new Error("SEC_CONTACT_EMAIL must be a valid contact email address.");
 const marketDataWorkerModeRaw=env.MARKET_DATA_WORKER_MODE?.trim().toLowerCase()||"auto";
 if(!["auto","remote","disabled"].includes(marketDataWorkerModeRaw))throw new Error("MARKET_DATA_WORKER_MODE must be auto, remote or disabled.");
 const marketDataWorkerMode=marketDataWorkerModeRaw as "auto"|"remote"|"disabled";
 const marketDataWorkerUrlRaw=env.MARKET_DATA_WORKER_URL?.trim()||"";
 let marketDataWorkerUrl:string|null=null;
 if(marketDataWorkerUrlRaw){
  let workerUrl:URL;
  try{workerUrl=new URL(marketDataWorkerUrlRaw);}catch{throw new Error("MARKET_DATA_WORKER_URL must be a valid URL.");}
  const privateHttp=["localhost","127.0.0.1","::1","[::1]","market-data-worker"].includes(workerUrl.hostname);
  if(!(workerUrl.protocol==="https:"||(workerUrl.protocol==="http:"&&privateHttp))||workerUrl.username||workerUrl.password||workerUrl.search||workerUrl.hash||(workerUrl.pathname!=="/"&&workerUrl.pathname!=="")) {
   throw new Error("MARKET_DATA_WORKER_URL must use HTTPS or a known private HTTP endpoint without credentials or a path.");
  }
  marketDataWorkerUrl=workerUrl.origin;
 }
 const marketDataWorkerToken=optionalSecret(env,"MARKET_DATA_WORKER_TOKEN");
 if(marketDataWorkerUrl&&!marketDataWorkerToken)throw new Error("MARKET_DATA_WORKER_URL requires MARKET_DATA_WORKER_TOKEN.");
 if(marketDataWorkerMode==="remote"&&!marketDataWorkerUrl)throw new Error("MARKET_DATA_WORKER_MODE=remote requires MARKET_DATA_WORKER_URL.");
 const marketDataWorkerTimeoutMs=positive(env.MARKET_DATA_WORKER_TIMEOUT_MS,20000,"MARKET_DATA_WORKER_TIMEOUT_MS");
 const musicPollIntervalMinutes=positive(env.MUSIC_POLL_INTERVAL_MINUTES,10,"MUSIC_POLL_INTERVAL_MINUTES");
 return {discordToken,applicationId,botModeratorGuildId,adminDiscordId,botFeedbackChannelId,archiveGlobalModeratorIds,database,rocksDbPath,cacheRedisUrl,cacheL3Path,cacheL1MaxBytes,cacheL3MaxEntries,cacheL3MaxBytes,cacheMaxEntryBytes,cacheDefaultTtlSeconds,cacheRedisConnectTimeoutMs,providerDnsServers,backupDirectory,backupRetentionDays,backupIntervalHours,backupOffsiteUrl,backupOffsiteToken,dashboardBridgeSecret,dashboardBridgeHost,dashboardBridgePort,dashboardAtlasBridgePort,githubRepository,githubBranch,githubToken,githubPollIntervalMinutes,githubUpdateChannelId,expeditionAnswerSecret,casebookSolutionSecret,anilistApiUrl:parsed.toString(),anilistTimeoutMs:positive(env.ANILIST_API_TIMEOUT,10,"ANILIST_API_TIMEOUT")*1000,providerEgressRoutes,providerEgressRequestsPerMinute,
 ...(env.TMDB_BEARER_TOKEN?.trim()?{tmdbBearerToken:env.TMDB_BEARER_TOKEN.trim()}:{}),
 ...(env.GOOGLE_BOOKS_API_KEY?.trim()?{googleBooksApiKey:env.GOOGLE_BOOKS_API_KEY.trim()}:{}),
 ...(env.IGDB_CLIENT_ID?.trim()?{igdbClientId:env.IGDB_CLIENT_ID.trim()}:{}),
 ...(env.IGDB_CLIENT_SECRET?.trim()?{igdbClientSecret:env.IGDB_CLIENT_SECRET.trim()}:{}),
 ...(env.STEAM_API_KEY?.trim()?{steamApiKey:env.STEAM_API_KEY.trim()}:{}),\n ...(finnhubApiKey?{finnhubApiKey}:{}),...(twelveDataApiKey?{twelveDataApiKey}:{}),...(fmpApiKey?{fmpApiKey}:{}),...(fredApiKey?{fredApiKey}:{}),...(secContactEmail?{secContactEmail}:{}),\n marketDataWorkerMode,marketDataWorkerUrl,marketDataWorkerToken,marketDataWorkerTimeoutMs,
 ...(spotifyClientId?{spotifyClientId}:{}),...(spotifyClientSecret?{spotifyClientSecret}:{}),
 ...(youtubeApiKey?{youtubeApiKey}:{}),...(soundcloudClientId?{soundcloudClientId}:{}),...(soundcloudClientSecret?{soundcloudClientSecret}:{}),...(lastFmApiKey?{lastFmApiKey}:{}),lastFmNonCommercialConfirmed,...(setlistFmApiKey?{setlistFmApiKey}:{}),setlistFmNonCommercialConfirmed,
 ...(myAnimeListClientId?{myAnimeListClientId}:{}),...(traktClientId?{traktClientId}:{}),
 ...(tvdbApiKey?{tvdbApiKey}:{}),...(tvdbSubscriberPin?{tvdbSubscriberPin}:{}),tvdbAccessEnabled,
 ...(hardcoverApiToken?{hardcoverApiToken}:{}),...(comicVineApiKey?{comicVineApiKey}:{}),comicVineNonCommercialConfirmed,
 ...(redditClientId?{redditClientId}:{}),...(redditClientSecret?{redditClientSecret}:{}),redditApiAccessConfirmed,tvMazeAttributionConfirmed,
 mediaWikiEnabledSources,mediaSourceScrapeAllowlist,comicBookHeraldRssNonCommercialConfirmed,musicPollIntervalMinutes,
 archiveUploadMaxBytes:Math.min(positive(env.ARCHIVE_UPLOAD_MAX_BYTES,20*1024*1024,"ARCHIVE_UPLOAD_MAX_BYTES"),20*1024*1024),
 customRolePickerEnabled:pickerEnabled,customRolePickerHost:pickerHost,
 customRolePickerPort:pickerPort,
 customRolesReconcileMinutes,customRolesMassArchiveThreshold,customRolePickerIdleTtl:pickerIdleTtl,customRolePickerMaxTtl:pickerMaxTtl,
 customRolesPublicUrl:pickerOrigin.origin,customRolesTrustProxy:trustProxy,
 customRolesDebugPreviewEnhancedColors,customRolesDebugPreviewRoleIcons,
 customRoleIconSourceMaxBytes:Math.max(256*1024,positive(env.CUSTOM_ROLES_ICON_SOURCE_MAX_BYTES,8*1024*1024,"CUSTOM_ROLES_ICON_SOURCE_MAX_BYTES")),
 logLevel};
}
