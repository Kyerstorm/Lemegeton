import { isDiscordSnowflake } from "@/lib/validation";

function guildPath(guildId: string): string {
  if (!isDiscordSnowflake(guildId)) throw new TypeError("A valid Discord server ID is required.");
  return "/api/guilds/" + encodeURIComponent(guildId);
}

const dashboardPages = new Set([
  "overview", "commands", "archive", "settings", "atlas", "registry",
  "audit", "diagnostics", "logs", "integrations", "database",
]);

export function dashboardPagePath(userId: string, guildId: string, page: string): string {
  if (!isDiscordSnowflake(userId) || !isDiscordSnowflake(guildId) || !dashboardPages.has(page)) {
    throw new TypeError("A valid Discord user, server, and dashboard page are required.");
  }
  return "/dashboard/" + encodeURIComponent(userId) + "/" + encodeURIComponent(guildId) + "/" + page;
}

export function parseDashboardPath(pathname: string) {
  const segments = pathname.split("/").filter(Boolean);
  const offset = segments[0] === "dashboard" ? 1 : 0;
  return {
    userId: segments[offset] || "",
    guildId: segments[offset + 1] || "",
    page: segments[offset + 2] || "",
  };
}

export function updateDashboardPath(userId: string, guildId: string, page: string, replace = false): void {
  if (typeof window === "undefined" || !userId || !guildId) return;
  const path = dashboardPagePath(userId, guildId, page);
  if (window.location.pathname === path) return;
  const destination = path + (page === "atlas" ? window.location.search : "");
  if (replace) window.history.replaceState(window.history.state, "", destination);
  else window.history.pushState(window.history.state, "", destination);
}

export const dashboardRoutes = {
  bootstrap: "/api/bootstrap",
  consent: "/api/consent",
  cookies: "/api/cookies",
  logout: "/api/logout",
  guildOverview: (guildId: string) => guildPath(guildId) + "/overview",
  guildSettings: (guildId: string) => guildPath(guildId) + "/settings",
  archiveSettings: (guildId: string) => guildPath(guildId) + "/archive-settings",
  guildCommands: (guildId: string) => guildPath(guildId) + "/commands",
  commandAccess: (guildId: string) => guildPath(guildId) + "/command-access",
  command: (guildId: string, name: string) => {
    if (!name.trim() || name.length > 100) throw new TypeError("A valid command name is required.");
    return guildPath(guildId) + "/commands/" + encodeURIComponent(name);
  },
  commandAccessFor: (guildId: string, name: string) => {
    if (!name.trim() || name.length > 100) throw new TypeError("A valid command name is required.");
    return guildPath(guildId) + "/command-access/" + encodeURIComponent(name);
  },
  guildAudit: (guildId: string) => guildPath(guildId) + "/audit",
  guildDatabase: (guildId: string) => guildPath(guildId) + "/database",
  guildAtlas: (guildId: string) => guildPath(guildId) + "/atlas",
  guildSync: (guildId: string) => guildPath(guildId) + "/sync",
  guildReset: (guildId: string) => guildPath(guildId) + "/reset",
} as const;
