const hasAction = (action: string | undefined, values: readonly string[]): boolean =>
  values.includes(action ?? "");

export function componentOpensModal(customId: string): boolean {
  const parts = customId.split(":");
  const [prefix, action, third] = parts;

  switch (prefix) {
    case "archive":
      return (action === "usual" && third === "yes")
        || hasAction(action, ["configure-types", "search", "soundtrack-search", "collection-feature", "report", "report-entry", "submit-category"]);
    case "community":
      return hasAction(action, ["session-nominate", "tournament-create", "season-create", "season-add", "ranking-create", "ranking-candidate", "session-create", "discussion-create", "daily-configure", "daily-submit"]);
    case "custom-role":
      return hasAction(parts[2], ["words", "create", "rename", "color", "gradient", "icon", "move", "cooldown"]);
    case "discover":
      return customId === "discover:airing" || customId === "discover:compare"
        || customId.startsWith("discover:search:") || customId === "discover:creator-map";
    case "music":
      return customId === "music:add-channel";
    case "play":
      return hasAction(action, ["create-pack", "edit-pack", "answer", "question-pack"]);
    case "profile":
      return hasAction(action, ["link-anilist", "link-steam", "affinity"]);
    case "settings":
      return hasAction(customId, ["settings:automation:add", "settings:media-digest:configure", "settings:media-region:open", "settings:media-follows:add", "settings:media-follows:subscriptions"]);
    case "moderators":
      return hasAction(action, ["add", "remove"]);
    case "timeline":
      return hasAction(action, ["correct", "search", "review-select"]);
    case "industry":
      return hasAction(action, ["link", "correct", "search", "review-select"]);
    case "identify":
      return hasAction(action, [
        "external-search", "external-report", "external-report-hide", "external-report-dismiss",
        "report-hide", "report-reviewed", "report-dismissed", "solved-search", "create",
        "attachment", "remove-attachment", "metadata", "channels", "merge", "delete",
        "hide-candidate", "candidate", "provider-search", "evidence", "report",
        "content-list", "provider-list",
      ]);
    case "exchange":
      return hasAction(action, [
        "external-report-hide", "external-report-dismissed", "report-dismissed", "report-remove",
        "create", "external-report", "closing", "candidate", "provider-search", "clarify",
        "provider-list", "report-candidate",
      ]);
    case "relay":
      return hasAction(action, ["create", "contribute", "invite", "branch-parent", "moderate-select"]);
    case "workshop":
      return hasAction(action, [
        "create", "report-hide", "report-dismiss", "section", "invite", "milestone",
        "reviewer", "dependencies", "revision", "report", "reject", "changes",
      ]);
    case "council":
      return hasAction(action, ["settings", "create", "rank", "eligibility", "amend", "discussion", "evidence", "accept-amendment",
        "reject-amendment", "merge", "start-voting", "close-voting", "cancel", "reopen", "verify"]);
    case "capsule":
      return hasAction(action, ["create", "contribute", "edit", "move", "withdraw", "mark-delivered", "retry"]);
    case "expedition":
      return hasAction(action, ["create", "dispute", "add-stage", "answer", "invite", "reorder", "stage-edit", "stage-correction", "dispute-review"]);
    case "casebook":
      return hasAction(action, ["create", "theory", "report", "team-create", "manage", "evidence-edit", "report-review"]);
    default:
      return false;
  }
}
