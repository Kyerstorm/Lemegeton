import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "@/helpers/runtime/config.js";
import { generatePqcKemKeyPair } from "@/helpers/security/pqc.js";

const testPqcKeyPair = generatePqcKemKeyPair();

function environment(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    DISCORD_TOKEN: "test-discord-token",
    BOT_ID: "123456789012345678",
    DATABASE_ENCRYPTION_KEYS: "primary:" + "ab".repeat(32),
    DATABASE_ENCRYPTION_ACTIVE_KEY_ID: "primary",
    DATABASE_PQC_KEM_KEYS: "primary:" + testPqcKeyPair.privateKey + ":" + testPqcKeyPair.publicKey,
    DATABASE_PQC_ACTIVE_KEY_ID: "primary",
    ...overrides,
  };
}

test("accepts the legacy CLIENT_ID application setting and prefers DISCORD_CLIENT_ID", () => {
  assert.equal(loadConfig(environment({ CLIENT_ID: "123456789012345679" })).applicationId, "123456789012345679");
  assert.equal(
    loadConfig(environment({ CLIENT_ID: "123456789012345679", DISCORD_CLIENT_ID: "123456789012345680" })).applicationId,
    "123456789012345680",
  );
});

test("loads independent community feature secrets and validates minimum key length", () => {
  const defaults = loadConfig(environment());
  assert.equal(defaults.expeditionAnswerSecret, null);
  assert.equal(defaults.casebookSolutionSecret, null);

  const configured = loadConfig(environment({
    EXPEDITION_ANSWER_SECRET: "e".repeat(32),
    CASEBOOK_SOLUTION_SECRET: "c".repeat(32),
  }));
  assert.equal(configured.expeditionAnswerSecret, "e".repeat(32));
  assert.equal(configured.casebookSolutionSecret, "c".repeat(32));

  assert.throws(
    () => loadConfig(environment({ EXPEDITION_ANSWER_SECRET: "too-short" })),
    /EXPEDITION_ANSWER_SECRET must contain at least 32 UTF-8 bytes/,
  );
  assert.throws(
    () => loadConfig(environment({ CASEBOOK_SOLUTION_SECRET: "too-short" })),
    /CASEBOOK_SOLUTION_SECRET must contain at least 32 UTF-8 bytes/,
  );
});

test("loads and validates shared provider DNS resolver addresses", () => {
  assert.deepEqual(loadConfig(environment()).providerDnsServers, []);

  const configured = loadConfig(environment({
    PROVIDER_DNS_SERVERS: "1.1.1.1,2606:4700:4700::1111,1.1.1.1",
  }));
  assert.deepEqual(configured.providerDnsServers, ["1.1.1.1", "2606:4700:4700::1111"]);

  assert.throws(
    () => loadConfig(environment({ PROVIDER_DNS_SERVERS: "10.0.0.1" })),
    /public unicast IP addresses/,
  );
  assert.throws(
    () => loadConfig(environment({ PROVIDER_DNS_SERVERS: "resolver.example" })),
    /public unicast IP addresses/,
  );
  assert.throws(
    () => loadConfig(environment({
      PROVIDER_DNS_SERVERS: "1.1.1.1,8.8.8.8,9.9.9.9,1.0.0.1,8.8.4.4,149.112.112.112,76.76.2.0,76.76.10.0,208.67.222.222",
    })),
    /public unicast IP addresses/,
  );
});

test("loads safe defaults for a local TypeScript bot", () => {
  const config = loadConfig(environment());

  assert.equal(config.applicationId, "123456789012345678");
  assert.equal(config.anilistApiUrl, "https://graphql.anilist.co/");
  assert.equal(config.anilistTimeoutMs, 10_000);
  assert.equal(config.customRolesReconcileMinutes, 30);
  assert.equal(config.archiveUploadMaxBytes, 20 * 1024 * 1024);
  assert.equal(config.customRolePickerEnabled, true);
  assert.equal(config.customRolesTrustProxy, false);
  assert.equal(config.botModeratorGuildId, null);
});

test("Custom Roles preview switches are development-only", () => {
  const enabled = loadConfig(environment({
    ENVIRONMENT: "development",
    CUSTOM_ROLES_DEBUG_PREVIEW_ENHANCED_COLORS: "true",
    CUSTOM_ROLES_DEBUG_PREVIEW_ROLE_ICONS: "yes",
  }));
  assert.equal(enabled.customRolesDebugPreviewEnhancedColors, true);
  assert.equal(enabled.customRolesDebugPreviewRoleIcons, true);

  const production = loadConfig(environment({
    ENVIRONMENT: "production",
    CUSTOM_ROLES_DEBUG_PREVIEW_ENHANCED_COLORS: "true",
    CUSTOM_ROLES_DEBUG_PREVIEW_ROLE_ICONS: "true",
  }));
  assert.equal(production.customRolesDebugPreviewEnhancedColors, false);
  assert.equal(production.customRolesDebugPreviewRoleIcons, false);

  const nodeProduction = loadConfig(environment({
    NODE_ENV: "production",
    CUSTOM_ROLES_PICKER_ENABLED: "false",
    CUSTOM_ROLES_DEBUG_PREVIEW_ENHANCED_COLORS: "true",
    CUSTOM_ROLES_DEBUG_PREVIEW_ROLE_ICONS: "true",
  }));
  assert.equal(nodeProduction.customRolesDebugPreviewEnhancedColors, false);
  assert.equal(nodeProduction.customRolesDebugPreviewRoleIcons, false);
});

test("loads and validates the configured Custom Roles reconciliation interval", () => {
  const config = loadConfig(environment({ CUSTOM_ROLES_RECONCILE_MINUTES: "7" }));
  assert.equal(config.customRolesReconcileMinutes, 7);
  assert.throws(
    () => loadConfig(environment({ CUSTOM_ROLES_RECONCILE_MINUTES: "0" })),
    /CUSTOM_ROLES_RECONCILE_MINUTES must be a positive integer/,
  );
});
test("loads the Custom Roles mass-archive threshold from typed configuration", () => {
  assert.equal(loadConfig(environment()).customRolesMassArchiveThreshold, 10);
  assert.equal(loadConfig(environment({ CUSTOM_ROLES_MASS_ARCHIVE_THRESHOLD: "4" })).customRolesMassArchiveThreshold, 4);
  assert.equal(loadConfig(environment({ CUSTOM_ROLES_MASS_ARCHIVE_THRESHOLD: "0" })).customRolesMassArchiveThreshold, 0);
  assert.equal(loadConfig(environment({ CUSTOM_ROLES_MASS_ARCHIVE_THRESHOLD: "-3" })).customRolesMassArchiveThreshold, 0);
  assert.equal(loadConfig(environment({ CUSTOM_ROLES_MASS_ARCHIVE_THRESHOLD: "invalid" })).customRolesMassArchiveThreshold, 10);
  assert.equal(loadConfig(environment({ CUSTOM_ROLES_MASS_ARCHIVE_THRESHOLD: "" })).customRolesMassArchiveThreshold, 10);
});

test("loads and bounds the Custom Roles original icon size", () => {
  assert.equal(loadConfig(environment()).customRoleIconSourceMaxBytes, 8 * 1024 * 1024);
  assert.equal(
    loadConfig(environment({ CUSTOM_ROLES_ICON_SOURCE_MAX_BYTES: String(4 * 1024 * 1024) })).customRoleIconSourceMaxBytes,
    4 * 1024 * 1024,
  );
  assert.equal(
    loadConfig(environment({ CUSTOM_ROLES_ICON_SOURCE_MAX_BYTES: "1024" })).customRoleIconSourceMaxBytes,
    256 * 1024,
  );
  assert.throws(
    () => loadConfig(environment({ CUSTOM_ROLES_ICON_SOURCE_MAX_BYTES: "invalid" })),
    /CUSTOM_ROLES_ICON_SOURCE_MAX_BYTES must be a positive integer/,
  );
});

test("accepts a valid dedicated bot-moderator guild and paired IGDB credentials", () => {
  const config = loadConfig(environment({
    BOT_MODERATOR_GUILD_ID: "987654321098765432",
    IGDB_CLIENT_ID: "client-id",
    IGDB_CLIENT_SECRET: "client-secret",
  }));

  assert.equal(config.botModeratorGuildId, "987654321098765432");
  assert.equal(config.igdbClientId, "client-id");
  assert.equal(config.igdbClientSecret, "client-secret");
});

test("rejects an invalid Discord application or moderator-guild ID", () => {
  assert.throws(() => loadConfig(environment({ BOT_ID: "not-an-id" })), /application ID/);
  assert.throws(() => loadConfig(environment({ BOT_MODERATOR_GUILD_ID: "1234" })), /server ID/);
});

test("rejects non-HTTPS provider and public picker origins", () => {
  assert.throws(() => loadConfig(environment({ ANILIST_API_URL: "http://anilist.example/graphql" })), /ANILIST_API_URL must use HTTPS/);
  assert.throws(() => loadConfig(environment({ CUSTOM_ROLES_PUBLIC_URL: "http://roles.example" })), /CUSTOM_ROLES_PUBLIC_URL must use HTTPS/);
});

test("rejects partial provider credentials and unsafe picker binding", () => {
  assert.throws(() => loadConfig(environment({ IGDB_CLIENT_ID: "client-id" })), /configured together/);
  const soundcloud = loadConfig(environment({ SOUNDCLOUD_CLIENT_ID: "client-id", SOUNDCLOUD_CLIENT_SECRET: "client-secret" }));
  assert.equal(soundcloud.soundcloudClientId, "client-id");
  assert.equal(soundcloud.soundcloudClientSecret, "client-secret");
  assert.throws(() => loadConfig(environment({ DASHBOARD_PICKER_HOST: "0.0.0.0" })), /loopback/);
});



test("loads the unified libSQL, RocksDB and local backup paths", () => {
  const defaults = loadConfig(environment());
  assert.equal(defaults.database.path, "./data/bot/lemegeton.db");
  assert.equal(defaults.database.primaryGuildId, null);
  assert.equal(defaults.rocksDbPath, "./data/objects");
  assert.equal(defaults.backupDirectory, "./data/backups");

  const configured = loadConfig(environment({
    LIBSQL_PATH: "./data/test.db",
    ROCKSDB_PATH: "./data/test-objects",
    BACKUP_DIRECTORY: "./data/snapshots",
    PRIMARY_GUILD_ID: "987654321098765432",
  }));
  assert.equal(configured.database.path, "./data/test.db");
  assert.equal(configured.database.primaryGuildId, "987654321098765432");
  assert.equal(configured.rocksDbPath, "./data/test-objects");
  assert.equal(configured.backupDirectory, "./data/snapshots");

  assert.throws(() => loadConfig(environment({ LIBSQL_PATH: "libsql://remote.example" })), /local file path/);
  assert.throws(() => loadConfig(environment({ PRIMARY_GUILD_ID: "invalid" })), /GUILD_ID \/ PRIMARY_GUILD_ID/);
});

test("loads operator and Atlas bridge settings into typed configuration", () => {
  const config = loadConfig(environment({
    ADMIN_DISCORD_ID: "123456789012345679",
    DASHBOARD_BRIDGE_SECRET: "a".repeat(40),
    DASHBOARD_BRIDGE_HOST: "127.0.0.2",
    DASHBOARD_BRIDGE_PORT: "8094",
    DASHBOARD_ATLAS_BRIDGE_PORT: "9000",
  }));
  assert.equal(config.adminDiscordId, "123456789012345679");
  assert.equal(config.dashboardBridgeSecret, "a".repeat(40));
  assert.equal(config.dashboardBridgeHost, "127.0.0.2");
  assert.equal(config.dashboardBridgePort, 8094);
  assert.equal(config.dashboardAtlasBridgePort, 9000);
  assert.throws(() => loadConfig(environment({ ADMIN_DISCORD_ID: "bad" })), /ADMIN_DISCORD_ID/);
});


test("keeps the dashboard bridge on loopback with RocksDB storage paths", () => {
  const defaults = loadConfig(environment());
  assert.equal(defaults.dashboardBridgeHost, "127.0.0.1");
  assert.equal(defaults.dashboardBridgePort, 8091);
  assert.equal(defaults.rocksDbPath, "./data/objects");

  const configured = loadConfig(environment({
    DASHBOARD_BRIDGE_HOST: "localhost",
    ROCKSDB_PATH: "./data/private-objects",
  }));
  assert.equal(configured.dashboardBridgeHost, "localhost");
  assert.equal(configured.rocksDbPath, "./data/private-objects");

  assert.throws(() => loadConfig(environment({ DASHBOARD_BRIDGE_HOST: "0.0.0.0" })), /loopback/);
  assert.throws(() => loadConfig(environment({ DASHBOARD_BRIDGE_PORT: "70000" })), /DASHBOARD_BRIDGE_PORT/);
});






test("loads and validates GitHub tracker configuration", () => {
  const configured = loadConfig(environment({
    GITHUB_REPO: "example/project",
    GITHUB_BRANCH: "release/v3",
    GITHUB_TOKEN: "github-token",
    GITHUB_POLL_MINUTES: "5",
    GITHUB_UPDATE_CHANNEL_ID: "123456789012345678",
  }));
  assert.equal(configured.githubRepository, "example/project");
  assert.equal(configured.githubBranch, "release/v3");
  assert.equal(configured.githubToken, "github-token");
  assert.equal(configured.githubPollIntervalMinutes, 5);
  assert.equal(configured.githubUpdateChannelId, "123456789012345678");

  assert.throws(() => loadConfig(environment({ GITHUB_REPO: "../project" })), /GITHUB_REPO/);
  assert.throws(() => loadConfig(environment({ GITHUB_BRANCH: "bad branch" })), /GITHUB_BRANCH/);
  assert.throws(() => loadConfig(environment({ GITHUB_POLL_MINUTES: "0" })), /GITHUB_POLL_MINUTES/);
  assert.throws(() => loadConfig(environment({ GITHUB_UPDATE_CHANNEL_ID: "not-a-channel" })), /GITHUB_UPDATE_CHANNEL_ID/);
});

test("defaults media source access to explicit opt-in and validates source IDs", () => {
  const defaults = loadConfig(environment());
  assert.deepEqual(defaults.mediaWikiEnabledSources, []);
  assert.deepEqual(defaults.mediaSourceScrapeAllowlist, []);
  assert.equal(defaults.tvdbAccessEnabled, false);
  assert.equal(defaults.tvMazeAttributionConfirmed, false);
  assert.equal(defaults.comicVineNonCommercialConfirmed, false);
  assert.equal(defaults.redditApiAccessConfirmed, false);
  assert.equal(defaults.setlistFmNonCommercialConfirmed, false);
  assert.equal(defaults.comicBookHeraldRssNonCommercialConfirmed, false);

  const configured = loadConfig(environment({
    MEDIAWIKI_ENABLED_SOURCES: "wookieepedia,tolkien-gateway",
    MEDIA_SOURCE_SCRAPE_ALLOWLIST: "comic-book-herald,novel-updates",
    COMIC_BOOK_HERALD_RSS_NONCOMMERCIAL_CONFIRMED: "true",
    TVMAZE_SHAREALIKE_CONFIRMED: "true",
    SETLISTFM_NONCOMMERCIAL_CONFIRMED: "true",
  }));
  assert.deepEqual(configured.mediaWikiEnabledSources, ["wookieepedia", "tolkien-gateway"]);
  assert.deepEqual(configured.mediaSourceScrapeAllowlist, ["comic-book-herald", "novel-updates"]);
  assert.equal(configured.comicBookHeraldRssNonCommercialConfirmed, true);
  assert.equal(configured.tvMazeAttributionConfirmed, true);
  assert.equal(configured.setlistFmNonCommercialConfirmed, true);

  assert.throws(() => loadConfig(environment({ MEDIAWIKI_ENABLED_SOURCES: "unknown-wiki" })), /unsupported source ID/);
  assert.throws(() => loadConfig(environment({ MEDIA_SOURCE_SCRAPE_ALLOWLIST: "unknown-source" })), /unsupported source ID/);
  assert.throws(() => loadConfig(environment({ MEDIA_SOURCE_SCRAPE_ALLOWLIST: "the-canonicle" })), /unsupported source ID/);
});

test("requires explicit access prerequisites for restricted media providers", () => {
  assert.throws(
    () => loadConfig(environment({ TVDB_ACCESS_ENABLED: "true" })),
    /TVDB_ACCESS_ENABLED requires TVDB_API_KEY/,
  );
  assert.throws(
    () => loadConfig(environment({ COMIC_VINE_NONCOMMERCIAL_CONFIRMED: "true" })),
    /COMIC_VINE_NONCOMMERCIAL_CONFIRMED requires COMIC_VINE_API_KEY/,
  );
  assert.throws(
    () => loadConfig(environment({ REDDIT_API_ACCESS_CONFIRMED: "true" })),
    /REDDIT_API_ACCESS_CONFIRMED requires Reddit app credentials/,
  );
  assert.throws(
    () => loadConfig(environment({ REDDIT_CLIENT_ID: "one-sided" })),
    /REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET must be configured together/,
  );
});


test("requires a valid active database encryption key ring", () => {
  assert.doesNotThrow(() => loadConfig(environment()));
  assert.throws(
    () => loadConfig(environment({ DATABASE_ENCRYPTION_KEYS: "" })),
    /active database encryption key/,
  );
  assert.throws(
    () => loadConfig(environment({ DATABASE_ENCRYPTION_ACTIVE_KEY_ID: "missing" })),
    /active database encryption key/,
  );
  assert.throws(
    () => loadConfig(environment({ DATABASE_ENCRYPTION_KEYS: "primary:short" })),
    /32-byte hexadecimal keys/,
  );
  assert.doesNotThrow(() => loadConfig(environment({
    DATABASE_ENCRYPTION_KEYS: "old:" + "cd".repeat(32) + ",primary:" + "ab".repeat(32),
    DATABASE_ENCRYPTION_ACTIVE_KEY_ID: "primary",
  })));
});

test("requires a structurally valid active ML-KEM-768 key ring", () => {
  assert.doesNotThrow(() => loadConfig(environment()));
  assert.throws(
    () => loadConfig(environment({ DATABASE_PQC_KEM_KEYS: "" })),
    /DATABASE_PQC_KEM_KEYS and DATABASE_PQC_ACTIVE_KEY_ID are required/,
  );
  assert.throws(
    () => loadConfig(environment({ DATABASE_PQC_ACTIVE_KEY_ID: "missing" })),
    /must identify a key/,
  );
  assert.throws(
    () => loadConfig(environment({ DATABASE_PQC_KEM_KEYS: "primary:private:public" })),
    /canonical base64url|2400-byte private key/,
  );
});


test("loads market provider credentials and the isolated market worker configuration", () => {
  const defaults = loadConfig(environment());
  assert.equal(defaults.marketDataWorkerMode, "auto");
  assert.equal(defaults.marketDataWorkerUrl, null);
  assert.equal(defaults.marketDataWorkerToken, null);
  assert.equal(defaults.marketDataWorkerTimeoutMs, 20_000);

  const configured = loadConfig(environment({
    FINNHUB_API_KEY: "finnhub-key",
    TWELVE_DATA_API_KEY: "twelve-key",
    FMP_API_KEY: "fmp-key",
    FRED_API_KEY: "fred-key",
    SEC_CONTACT_EMAIL: "market-ops@example.org",
    MARKET_DATA_WORKER_MODE: "remote",
    MARKET_DATA_WORKER_URL: "http://market-data-worker:8766",
    MARKET_DATA_WORKER_TOKEN: "m".repeat(32),
    MARKET_DATA_WORKER_TIMEOUT_MS: "25000",
  }));
  assert.equal(configured.finnhubApiKey, "finnhub-key");
  assert.equal(configured.twelveDataApiKey, "twelve-key");
  assert.equal(configured.fmpApiKey, "fmp-key");
  assert.equal(configured.fredApiKey, "fred-key");
  assert.equal(configured.secContactEmail, "market-ops@example.org");
  assert.equal(configured.marketDataWorkerMode, "remote");
  assert.equal(configured.marketDataWorkerUrl, "http://market-data-worker:8766");
  assert.equal(configured.marketDataWorkerToken, "m".repeat(32));
  assert.equal(configured.marketDataWorkerTimeoutMs, 25_000);

  assert.throws(() => loadConfig(environment({
    MARKET_DATA_WORKER_URL: "http://public.example.org:8766",
  })), /known private HTTP endpoint/);
  assert.throws(() => loadConfig(environment({
    MARKET_DATA_WORKER_URL: "http://market-data-worker:8766",
    MARKET_DATA_WORKER_TOKEN: "short",
  })), /MARKET_DATA_WORKER_TOKEN must contain at least 32 UTF-8 bytes/);
  assert.throws(() => loadConfig(environment({
    MARKET_DATA_WORKER_MODE: "remote",
  })), /requires MARKET_DATA_WORKER_URL/);
  assert.throws(() => loadConfig(environment({
    SEC_CONTACT_EMAIL: "not-an-email",
  })), /SEC_CONTACT_EMAIL must be a valid contact email address/);
});
