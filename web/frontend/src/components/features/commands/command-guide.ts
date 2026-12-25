import type { Command } from "../../../types/dashboard";

export function commandGuideUrl(command: Command): string {
  const name = (command.fullname || command.name || "").trim().toLowerCase().split(/\s+/)[0];
  const mediaGuide = "https://github.com/Kyerstorm/Lemegeton/blob/lemegeton-v3/docs/MEDIA_DISCOVERY.md";
  const readmeGuide = "https://github.com/Kyerstorm/Lemegeton/blob/lemegeton-v3/README.md#command-map";
  const guideAnchors: Record<string, string> = {
    franchise: "#franchise-exploration",
    similar: "#cross-media-similarity",
    "tv-guide": "#tv-season-and-episode-guide",
    "release-calendar": "#release-calendar",
    "reading-club": "#reading-club",
    "media-night": "#media-night",
    compare: "#comparison",
  };
  if (name === "dashboard") {
    return "https://github.com/Kyerstorm/Lemegeton/blob/lemegeton-v3/docs/DASHBOARD.md#capabilities-and-boundaries";
  }
  if (name === "custom-role" || name === "custom-role-admin") {
    return "https://github.com/Kyerstorm/Lemegeton/blob/lemegeton-v3/docs/HANDOFF_NOTES.md";
  }
  if (guideAnchors[name]) return mediaGuide + guideAnchors[name];
  if (["browse", "connections", "reading-order", "where-to-watch", "trailers", "collection-guide", "media-region", "episode-discussion", "chapter-discussion", "author-works", "webnovel-updates"].includes(name)) {
    return mediaGuide;
  }
  return readmeGuide;
}
