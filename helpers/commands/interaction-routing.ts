import { match } from "ts-pattern";

const hasAction = (action: string | undefined, values: readonly string[]): boolean =>
  values.includes(action ?? "");

export function componentOpensModal(customId: string): boolean {
  const parts = customId.split(":");
  const [prefix, action, third] = parts;

  return match(prefix)
    .with("archive", () =>
      (action === "usual" && third === "yes")
        || hasAction(action, ["configure-types", "search", "soundtrack-search", "collection-feature", "report", "report-entry", "submit-category"]))
    .with("community", () =>
      hasAction(action, ["session-nominate", "tournament-create", "season-create", "season-add", "ranking-create", "ranking-candidate", "session-create", "discussion-create", "daily-configure", "daily-submit"]))
    .with("custom-role", () =>
      hasAction(parts[2], ["words", "create", "rename", "color", "gradient", "icon", "move", "cooldown"]))
    .with("discover", () =>
      customId === "discover:airing" || customId === "discover:compare"
        || customId.startsWith("discover:search:") || customId === "discover:creator-map")
    .with("music", () => customId === "music:add-channel")
    .with("play", () => hasAction(action, ["create-pack", "edit-pack", "answer", "question-pack"]))
    .with("profile", () => hasAction(action, ["link-anilist", "link-steam", "affinity"]))
    .with("settings", () =>
      hasAction(customId, ["settings:automation:add", "settings:media-digest:configure", "settings:media-region:open", "settings:media-follows:add", "settings:media-follows:subscriptions"]))
    .with("moderators", () => hasAction(action, ["add", "remove"]))
    .with("timeline", () => hasAction(action, ["correct", "search", "review-select"]))
    .with("industry", () => hasAction(action, ["link", "correct", "search", "review-select"]))
    .with("identify", () => hasAction(action, [
      "external-search", "external-report", "external-report-hide", "external-report-dismiss",
      "report-hide", "report-reviewed", "report-dismissed", "solved-search", "create",
      "attachment", "remove-attachment", "metadata", "channels", "merge", "delete",
      "hide-candidate", "candidate", "provider-search", "evidence", "report",
      "content-list", "provider-list",
    ]))
    .with("exchange", () => hasAction(action, [
      "external-report-hide", "external-report-dismissed", "report-dismissed", "report-remove",
      "create", "external-report", "closing", "candidate", "provider-search", "clarify",
      "provider-list", "report-candidate",
    ]))
    .with("relay", () => hasAction(action, ["create", "contribute", "invite", "branch-parent", "moderate-select"]))
    .with("workshop", () => hasAction(action, [
      "create", "report-hide", "report-dismiss", "section", "invite", "milestone",
      "reviewer", "dependencies", "revision", "report", "reject", "changes",
    ]))
    .with("council", () => hasAction(action, [
      "settings", "create", "rank", "eligibility", "amend", "discussion", "evidence",
      "accept-amendment", "reject-amendment", "merge", "start-voting", "close-voting", "cancel", "reopen", "verify",
    ]))
    .with("capsule", () => hasAction(action, ["create", "contribute", "edit", "move", "withdraw", "mark-delivered", "retry"]))
    .with("expedition", () => hasAction(action, [
      "create", "dispute", "add-stage", "answer", "invite", "reorder", "stage-edit", "stage-correction", "dispute-review",
    ]))
    .with("casebook", () => hasAction(action, [
      "create", "theory", "report", "team-create", "manage", "evidence-edit", "report-review",
    ]))
    .otherwise(() => false);
}
