export interface ChannelPermissionSnapshot {
  viewChannel: boolean;
  sendMessages: boolean;
  embedLinks: boolean;
  sendMessagesInThreads?: boolean;
  attachFiles?: boolean;
}

export function missingChannelPermissions(snapshot: ChannelPermissionSnapshot): string[] {
  const missing: string[] = [];
  if (!snapshot.viewChannel) missing.push("View Channel");
  if (snapshot.sendMessagesInThreads === undefined) {
    if (!snapshot.sendMessages) missing.push("Send Messages");
  } else if (!snapshot.sendMessagesInThreads) {
    missing.push("Send Messages in Threads");
  }
  if (!snapshot.embedLinks) missing.push("Embed Links");
  if (snapshot.attachFiles === false) missing.push("Attach Files");
  return missing;
}

export interface JobQueueSnapshot {
  name: string;
  due_count: number;
  failed_count: number;
  stale_count: number;
}

export interface JobQueueCheck {
  name: string;
  status: "Healthy" | "Backlog" | "Needs attention";
  detail: string;
}

function normalizeQueueCount(value: number): { count: number; valid: boolean } {
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 0) return { count: 0, valid: false };
  return { count, valid: true };
}

export function jobQueueChecks(snapshots: readonly JobQueueSnapshot[]): JobQueueCheck[] {
  return snapshots.map(snapshot => {
    const due = normalizeQueueCount(snapshot.due_count);
    const failed = normalizeQueueCount(snapshot.failed_count);
    const stale = normalizeQueueCount(snapshot.stale_count);
    const invalidCounters = !due.valid || !failed.valid || !stale.valid;
    const status = invalidCounters || failed.count > 0 || stale.count > 0
      ? "Needs attention"
      : due.count > 0 ? "Backlog" : "Healthy";

    return {
      name: snapshot.name,
      status,
      detail: [
        due.count + " due",
        failed.count + " failed",
        stale.count + " expired claims",
      ].join(" · ") + "." + (invalidCounters ? " Invalid queue counter values were reported." : ""),
    };
  });
}

export interface ProviderConfigurationSnapshot {
  aniListEndpointConfigured: boolean;
  tmdbCredentialsConfigured: boolean;
  googleBooksKeyConfigured: boolean;
  igdbCredentialsConfigured: boolean;
  steamKeyConfigured: boolean;
  objectStorageConfigured: boolean;
}

export interface ProviderConfigurationCheck {
  name: string;
  configured: boolean;
  detail: string;
}

export function providerConfigurationChecks(snapshot: ProviderConfigurationSnapshot): ProviderConfigurationCheck[] {
  return [
    { name: "AniList", configured: snapshot.aniListEndpointConfigured, detail: snapshot.aniListEndpointConfigured ? "GraphQL endpoint is configured." : "GraphQL endpoint is missing." },
    { name: "TMDB", configured: snapshot.tmdbCredentialsConfigured, detail: snapshot.tmdbCredentialsConfigured ? "Bearer credentials are configured." : "Bearer credentials are not configured." },
    { name: "Google Books", configured: snapshot.googleBooksKeyConfigured, detail: snapshot.googleBooksKeyConfigured ? "API key is configured." : "API key is not configured." },
    { name: "IGDB", configured: snapshot.igdbCredentialsConfigured, detail: snapshot.igdbCredentialsConfigured ? "Client credentials are configured." : "Client credentials are incomplete or missing." },
    { name: "Steam", configured: snapshot.steamKeyConfigured, detail: snapshot.steamKeyConfigured ? "API key is configured." : "API key is not configured." },
    { name: "RocksDB private asset storage", configured: snapshot.objectStorageConfigured, detail: snapshot.objectStorageConfigured ? "The local private object-store path is configured." : "The private object-store path is missing." },
  ];
}

export interface ServerDiagnosticSummary {
  healthy: number;
  backlog: number;
  needsAttention: number;
  notConfigured: number;
}

export function summarizeServerDiagnostics(checks: readonly { status: string }[]): ServerDiagnosticSummary {
  const summary: ServerDiagnosticSummary = {
    healthy: 0,
    backlog: 0,
    needsAttention: 0,
    notConfigured: 0,
  };

  for (const check of checks) {
    switch (check.status) {
      case "Healthy":
        summary.healthy += 1;
        break;
      case "Backlog":
        summary.backlog += 1;
        break;
      case "Needs attention":
        summary.needsAttention += 1;
        break;
      case "Not configured":
        summary.notConfigured += 1;
        break;
    }
  }

  return summary;
}
