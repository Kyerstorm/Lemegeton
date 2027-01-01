/** Static slash-command identifiers and the scope used when deploying them. */
export const COMMAND_METADATA = {
  adminLogin: { name: "adminlogin", scope: "moderator-guild" },
  archive: { name: "archive", scope: "global" },
  capsule: { name: "capsule", scope: "global" },
  casebook: { name: "casebook", scope: "global" },
  community: { name: "community", scope: "global" },
  convertlinks: { name: "convertlinks", scope: "moderator-guild" },
  council: { name: "council", scope: "global" },
  customRole: { name: "custom-role", scope: "global" },
  discover: { name: "discover", scope: "global" },
  exchange: { name: "exchange", scope: "global" },
  expedition: { name: "expedition", scope: "global" },
  feedback: { name: "feedback", scope: "global" },
  github: { name: "github", scope: "moderator-guild" },
  help: { name: "help", scope: "global" },
  identify: { name: "identify", scope: "global" },
  industry: { name: "industry", scope: "global" },
  invite: { name: "invite", scope: "global" },
  log: { name: "log", scope: "moderator-guild" },
  moderators: { name: "moderators", scope: "moderator-guild" },
  market: { name: "market", scope: "global" },
  music: { name: "music", scope: "global" },
  planned: { name: "planned", scope: "moderator-guild" },
  play: { name: "play", scope: "global" },
  privacy: { name: "privacy", scope: "global" },
  profile: { name: "profile", scope: "global" },
  relay: { name: "relay", scope: "global" },
  settings: { name: "settings", scope: "global" },
  timeline: { name: "timeline", scope: "global" },
  timestamp: { name: "timestamp", scope: "global" },
  workshop: { name: "workshop", scope: "global" },
} as const;

export const MODERATOR_COMMAND_IDS: ReadonlySet<string> = new Set(
  Object.values(COMMAND_METADATA)
    .filter((command) => command.scope === "moderator-guild")
    .map((command) => command.name),
);
