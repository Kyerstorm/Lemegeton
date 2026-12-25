"use client";

import { createElement, useState } from "react";
import type { Command } from "../../../types/dashboard";
import { Badge, Button, Card, Tabs } from "../../ui";

type GuideTab = "overview" | "workflow" | "access";

interface CommandGuideDefinition {
  summary: string;
  steps: readonly string[];
  notes: readonly string[];
}

const DISCOVERY_GUIDE: CommandGuideDefinition = {
  summary: "Search, browse and compare supported media while keeping each provider's record, metadata and relationship evidence distinct.",
  steps: [
    "Run /discover with a title and category, then narrow the results with the filters supported by that provider: genre, year, status, format or anime season.",
    "Use the view selector for trending or random results, franchises, adaptations, metadata and release details, book editions, similarity, the Knowledge Atlas, creator records, availability, videos, movie collections or TV seasons.",
    "Open a result to inspect its provider, source link and available fields. Missing metadata stays unavailable rather than being filled with guesses.",
    "For similarity, read provider-generated recommendations separately from local matches based on provider-reported genres, tags, subjects or categories.",
    "Use the relationship suggestion flow to submit a source, target and supporting evidence. A server-approved suggestion is labelled community-verified, not provider-confirmed.",
  ],
  notes: [
    "Coverage depends on the selected media category and provider credentials. Not every provider supports every view or field.",
    "A title match, recommendation or shared genre does not prove that two works belong to the same franchise or adaptation chain.",
    "Provider relationships retain their source labels; release order is not presented as story chronology.",
  ],
};

const COMMUNITY_GUIDE: CommandGuideDefinition = {
  summary: "One server-scoped workspace for recurring activities, rankings, meetups, discussions, reading events, Media Night and the release calendar.",
  steps: [
    "Choose an action in /community: Daily Drop, rankings, sessions, discussions, Media Night, release calendar, reading nominations or community history and events.",
    "Create a ranking or session with a title and the requested details. Members can submit candidates, vote or RSVP while the activity is open.",
    "Use the reading actions to nominate a title, view nominations and vote, select the next community read, or schedule a spoiler-aware discussion.",
    "Start a discussion with its media title and explicit spoiler boundary. Keep plot spoilers inside Discord's spoiler formatting and close the thread when it is finished.",
    "Use the calendar preview to inspect provider-dated anime airings and film or TV events. Managers configure the destination, timezone, local send time and cadence.",
  ],
  notes: [
    "Community records and votes belong to the current server. Cross-server discovery is consent-gated where available.",
    "The calendar uses AniList and TMDB dates; it does not invent manga chapter or novel volume schedules.",
    "Reading events coordinate a shared activity. They are not a personal reading-progress tracker.",
  ],
};

const READING_GUIDE: CommandGuideDefinition = {
  summary: "Coordinate a shared community read, from nominations and voting to a scheduled discussion with an explicit spoiler boundary.",
  steps: [
    "Use /community action:reading-nominate to submit a title and its category, optionally adding an HTTPS publisher or metadata link.",
    "Open the nomination list and vote. Votes are scoped to this server and can be changed while nominations remain open.",
    "A moderator selects the next read, either by the current vote or by supplying a nomination ID.",
    "Schedule the discussion for a future ISO-8601 time that includes its timezone offset. The bot creates the discussion thread and reminder.",
    "Use the available provider relationship details to explore reading order; do not treat release order as story chronology.",
  ],
  notes: [
    "Supported categories include manga, manhwa, manhua, webtoon, light novels, webnovels and general books.",
    "Discussion threads ask members to mark plot spoilers. No personal reading progress is stored.",
  ],
};

const MEDIA_NIGHT_GUIDE: CommandGuideDefinition = {
  summary: "Run a short, server-scoped vote to choose something to watch or read together using the supported media filters.",
  steps: [
    "Choose /community action:media-night and select the supported category: anime, manga, movies or television.",
    "Narrow the candidate pool with available genre, mood, year, runtime and content-suitability filters.",
    "Start the vote and let members choose while it is open. The result is posted according to the server's configured flow.",
  ],
  notes: [
    "AniList supplies anime and manga candidates; TMDB discovery requires its configured bearer token for film and TV.",
    "Family-friendly filtering is best-effort metadata filtering, not a guarantee of suitability or a substitute for ratings.",
    "If the requested filters leave too few candidates, the command does not create an under-filled vote.",
  ],
};

const CUSTOM_ROLE_GUIDE: CommandGuideDefinition = {
  summary: "Let eligible members create and customise a server role while giving managers control over eligibility, placement, limits and moderation.",
  steps: [
    "Open /custom-role to view the member panel. Eligibility is based on the server's configured booster or allowlisted-role rules.",
    "Create or restore a role, change its name and supported colour style, choose an emoji or image icon, or extract a palette from the current avatar.",
    "Adjust the role's position around the configured anchor, put it on or take it off, and open the browser Color Picker when a crop or more detailed colour edit is needed.",
    "Managers configure the feature, anchor role, member channel, audit channel, cooldown, allowlisted roles and protected or blocked names.",
    "Use the manager panel to inspect records, review pending bulk removals and handle legacy booster-role imports.",
  ],
  notes: [
    "The bot checks current eligibility, guild ownership, role hierarchy and Discord feature support on each operation.",
    "Image and advanced colour options depend on the server's enabled Discord capabilities. Unsupported styles are reported as unavailable.",
    "The browser picker is a private presentation layer; role changes still pass through the bot's authorization and validation service.",
  ],
};

const DASHBOARD_GUIDE: CommandGuideDefinition = {
  summary: "Configure a server through the authenticated web dashboard. Bot membership and current Discord permissions are checked again on protected requests.",
  steps: [
    "Choose Open dashboard from the public site and sign in through Discord OAuth.",
    "After returning from OAuth, select a server where the bot is present and your account has Manage Server or Administrator access.",
    "Use the server's section routes to manage commands, feature settings and the supported server configuration.",
    "Save changes from the relevant section. A failed save keeps the local draft; the server remains authoritative and checks its revision and permissions.",
  ],
  notes: [
    "The dashboard does not grant access based on a URL or a browser-supplied server ID.",
    "Runtime diagnostics and bot-wide integration details are restricted to bot moderators.",
    "The dashboard is optional; the bot's Discord commands remain the primary feature interface.",
  ],
};

const COMMAND_GUIDES: Record<string, CommandGuideDefinition> = {
  discover: DISCOVERY_GUIDE,
  browse: DISCOVERY_GUIDE,
  compare: {
    summary: "Compare two supported media records using the fields their own providers supply.",
    steps: [
      "Open /discover and enter the first title with its media category.",
      "Set compare_to to the second title. Choose the matching category where the records use different media types.",
      "Review the side-by-side source fields. Each provider keeps its own rating scale, metadata and missing fields.",
      "Open the source links to inspect details that the comparison does not expose.",
    ],
    notes: [
      "The comparison does not convert ratings from different providers into one shared score.",
      "Unavailable metadata stays unavailable; title similarity does not verify a relationship between the records.",
    ],
  },
  franchise: {
    summary: "Explore provider-declared franchise and collection relationships for a supported title.",
    steps: [
      "Open /discover and choose the Franchise Explorer view with a title and media category.",
      "Inspect the provider's relation labels and any release-order list. TMDB collections and AniList relations are identified by their source.",
      "Follow the source links to verify the underlying records.",
    ],
    notes: DISCOVERY_GUIDE.notes,
  },
  similar: {
    summary: "Find related works across media categories without confusing provider recommendations with locally calculated metadata overlap.",
    steps: [
      "Open /discover and choose Cross-media similarity with a supported seed title.",
      "Read provider-generated recommendations in their own section.",
      "Review local matches with the source-labelled genres, tags, subjects or categories that overlap.",
    ],
    notes: [
      "Local similarity uses the available provider metadata; providers without comparable fields may return no local matches.",
      "A similarity match is not proof of shared continuity, adaptation or franchise membership.",
    ],
  },
  "tv-guide": {
    summary: "Inspect TMDB series, seasons and episode records, using only the dates and fields the provider returns.",
    steps: [
      "Open /discover with the TV season and episode guide view and search for a series.",
      "Review the series summary, seasons, creators, cast, networks, status and next-episode information when available.",
      "Choose a season to inspect its episode records. Episode synopsis text is spoiler-marked by default.",
    ],
    notes: ["TMDB is shown as the source. The guide does not invent streaming availability, air dates or runtimes."],
  },
  connections: {
    summary: "Explore source-backed media relationships in the Knowledge Atlas.",
    steps: [
      "Open /discover and choose Knowledge Atlas for a supported title.",
      "Explore connected works, creators and provider relationships, then filter by source, category, relationship or evidence.",
      "Use the shortest-path and export controls when available. Each graph hop respects its source and visibility rules.",
    ],
    notes: [
      "Provider-confirmed edges, recommendations and community-submitted links are kept distinct.",
      "Guild community links are visible only within their permitted scope; a community approval is not a provider assertion.",
    ],
  },
  "where-to-watch": {
    summary: "Look up movie and television watch-provider information for a selected region.",
    steps: [
      "Set the server's default availability region through /settings action:media-region, or provide a region for the individual discovery lookup.",
      "Open /discover's Availability Explorer for a supported movie or TV title.",
      "Check the region label and use the provider details link supplied by TMDB when one is available.",
    ],
    notes: ["Provider availability changes. Results are regional listings, not guaranteed subscriptions or direct streaming links."],
  },
  trailers: {
    summary: "Find trailers and videos linked by the supported movie and TV metadata provider.",
    steps: [
      "Open /discover and choose the Trailers and videos view for a movie or series.",
      "Review the provider-returned video type and official flag when supplied.",
      "Open a returned YouTube or Vimeo link from its source record.",
    ],
    notes: ["Only returned video keys are linked. The command does not fabricate a trailer URL or provide playback."],
  },
  "collection-guide": {
    summary: "Browse the movies that a provider records as members of a TMDB collection.",
    steps: [
      "Open /discover and choose the Movie collection guide view for a supported movie.",
      "Open the linked collection and inspect its members in release-date order.",
      "Use the TMDB source links to verify the collection records.",
    ],
    notes: ["A collection's release order is not presented as in-universe chronology."],
  },
  "media-region": {
    summary: "Set the default two-letter region used by regional media-availability and release lookups.",
    steps: [
      "Run /settings with the Change media region action.",
      "Enter the two-letter region code for this server.",
      "Use the Availability Explorer or release calendar and check the region label on returned entries.",
    ],
    notes: ["The setting is guild-scoped. Individual supported lookups may accept their own region override."],
  },
  "author-works": {
    summary: "Search Google Books for books credited to an author and inspect the edition records returned.",
    steps: [
      "Open /discover and choose the Creator Explorer or author-works lookup for a supported author.",
      "Review returned titles and their publisher, language, edition or publication metadata when available.",
      "Open the Google Books source record for the edition details.",
    ],
    notes: ["Results can include co-authored works and different editions; they are not a universal bibliography."],
  },
  "webnovel-updates": {
    summary: "Inspect the public story-specific RSS feed for a supported Royal Road webnovel.",
    steps: [
      "Open /discover, choose Webnovels and enter a Royal Road fiction ID or supported HTTPS story URL.",
      "Review the story title, author when supplied, and the recent chapter titles, links and publication timestamps.",
      "Open the official feed or chapter link when you need the source record.",
    ],
    notes: [
      "The feed is story-specific, not a global search or trending catalogue.",
      "The integration reads feed metadata only; it does not retrieve chapter bodies or scrape site search pages.",
    ],
  },
  community: COMMUNITY_GUIDE,
  "release-calendar": {
    summary: "Preview upcoming provider-dated releases and configure the server's calendar digest.",
    steps: [
      "Use /community action:calendar to preview the Media and Community Calendar.",
      "Choose the 7, 14 or 30 day view and check each entry's named provider source.",
      "Managers use /community action:calendar-configure to set the destination, timezone, local time, cadence and supported filters.",
    ],
    notes: COMMUNITY_GUIDE.notes,
  },
  "reading-club": READING_GUIDE,
  "reading-order": READING_GUIDE,
  "reading-club": READING_GUIDE,
  "media-night": MEDIA_NIGHT_GUIDE,
  "episode-discussion": {
    summary: "Start a spoiler-aware discussion for a TV episode or season in the current server.",
    steps: [
      "Use /community and choose Start discussion.",
      "Select the episode or season scope, enter the media title and set an explicit spoiler boundary.",
      "Submit the discussion to create its thread, then close it when the conversation is finished.",
    ],
    notes: ["The command does not infer episode-to-chapter or other cross-medium mappings."],
  },
  "chapter-discussion": {
    summary: "Start a spoiler-aware discussion for a manga chapter, book volume or other supported reading point.",
    steps: [
      "Use /community and choose Start discussion.",
      "Enter the work title, specify the chapter or volume spoiler boundary and provide an optional metadata link.",
      "Use the created thread for the discussion, then close it when it is finished.",
    ],
    notes: ["A spoiler cutoff is supplied explicitly; the bot does not guess cross-medium chapter-to-episode equivalents."],
  },
  archive: {
    summary: "Browse, contribute to and curate the shared Community Archive, including collections and Trails.",
    steps: [
      "Open /archive and choose a category such as Manga Panels, Quotes, Fanworks, Moodboards, Soundtracks, Scenes, Recommendations or Theories.",
      "Search existing entries or submit a title, description, source and supported attachment. Set its spoiler and visibility options where applicable.",
      "Use collections and Trails to organise approved entries. Contributors can edit supported entries and submit changes for review.",
      "Managers configure visible categories, upload types, intake and moderation channels, storage fallback and moderator role.",
    ],
    notes: [
      "New community submissions enter pending moderation. Global publication and moderation follow the configured permissions.",
      "Images are enabled by default for the existing Panels workflow; audio and video uploads are opt-in. Individual uploads are bounded.",
      "Only submit material you own or have permission to share. Do not submit song lyrics or long copyrighted passages.",
    ],
  },
  play: {
    summary: "Create source-backed media question packs and run multiplayer trivia, guessing, mystery, challenge and puzzle sessions.",
    steps: [
      "Use /play to open the Challenge Centre, Puzzle Room or game catalogue, or create a question pack.",
      "Add questions with their accepted answers, choices, clues and HTTPS source links, then submit the pack or question for review.",
      "Start or join a game session, submit answers and continue through the rounds. Individual, competitive-team and cooperative-team scoring modes are supported.",
      "Use the leaderboard, active sessions, resume and question history actions to review supported game state.",
    ],
    notes: [
      "Question packs and review decisions follow the command's server permissions.",
      "Rounds are bounded and the question content remains linked to its source where supplied.",
    ],
  },
  profile: {
    summary: "Manage supported provider connections, profile visibility, shared interests and server taste views.",
    steps: [
      "Use /profile to connect or disconnect AniList and Steam, or view your profile or another member's public profile.",
      "Open Privacy settings to control profile visibility and shared information.",
      "Use Compare interests or Server Taste to inspect the available overlap and server-level summaries.",
      "Choose the relevant leaderboard action to view the supported anime, manga or combined activity rankings.",
    ],
    notes: [
      "The current provider connections are AniList and Steam. Other services are not implied by this panel.",
      "Public profiles and shared-interest views follow the member's saved privacy settings.",
    ],
  },
  "custom-role": CUSTOM_ROLE_GUIDE,
  "custom-role-admin": CUSTOM_ROLE_GUIDE,
  dashboard: DASHBOARD_GUIDE,
  settings: {
    summary: "Configure this server's features, data retention, notifications, media follows, regional settings and operational tools.",
    steps: [
      "Run /settings inside the server and choose the settings area you need.",
      "Manage feature availability, media notifications, follow targets, digest delivery and the server's media region.",
      "Review the data-retention choice and save it before using the features that require a configured retention decision.",
      "Use supported automation, backup and diagnostic panels to inspect or manage server operations.",
    ],
    notes: [
      "Server configuration actions require the relevant Discord permissions and are checked by the bot.",
      "The feature settings are guild-scoped. Disabling a feature also blocks its interactive actions and supported worker activity.",
    ],
  },
  timeline: {
    summary: "Build source-backed chronology views for media works, franchises, creators, studios, companies and networks.",
    steps: [
      "Open /timeline and search for a supported title, creator or organisation.",
      "Review the paginated events and follow the provider links to inspect each source record.",
      "Use the guild correction workflow to submit a suggested date correction for manager review.",
    ],
    notes: [
      "Dates retain the precision supplied by the source. A year is not converted into an invented month or day.",
      "Release order, story chronology and adaptation relationships remain distinct; the command does not infer canon from title similarity.",
    ],
  },
  industry: {
    summary: "Browse sourced profiles and relationships for studios, developers, publishers, labels, production companies and networks.",
    steps: [
      "Open /industry and search by organisation category or name.",
      "Inspect the provider-backed profile, source links, credited works and available relationship evidence.",
      "Use server pins to keep relevant organisations accessible, or submit a correction or provider-identity suggestion for review.",
    ],
    notes: [
      "Sources include AniList, IGDB, TMDB, MusicBrainz, BookBrainz, Google Books and supplementary Wikidata claims where available.",
      "A Wikidata relationship is not treated as conclusive legal ownership evidence.",
    ],
  },
  identify: {
    summary: "Open a community case for media you cannot identify, collect clues and evidence, and let members propose candidate works.",
    steps: [
      "Create a case in /identify with the known details and the evidence you can safely share.",
      "Add clues and candidate titles as the community helps narrow the result.",
      "The case owner or an authorised moderator confirms the solved result; candidates do not become confirmed automatically from votes.",
      "Use reports, moderation and content-removal controls when a submission needs review.",
    ],
    notes: [
      "Cases and normal discussions are scoped to the current server.",
      "Cross-server discovery is disabled by default and requires separate source and destination consent.",
    ],
  },
  exchange: {
    summary: "Create a media recommendation request and let other members submit works with an explanation of why they fit.",
    steps: [
      "Open /exchange and create a request with the category, preferences, exclusions and any length or complexity constraints.",
      "Other members submit provider-backed or explicitly unverified manual recommendations with a reason.",
      "Shortlist candidates, ask for clarification, rate a match, or solve, close and reopen the request.",
    ],
    notes: [
      "Requests can be restricted and may include a deadline. Report review and moderation remain available.",
      "Cross-server discovery is opt-in and requires the relevant server settings and request-owner consent.",
      "This is a community recommendation workflow, not a marketplace or personal media library.",
    ],
  },
  relay: {
    summary: "Create a turn-based collaborative text work with alternate branches, controlled participation and review.",
    steps: [
      "Create a chain in /relay with its premise and contribution rules.",
      "Invite contributors or open participation, then let members add the next turn in sequence.",
      "Fork an alternate branch from an accepted contribution when the group wants another direction.",
      "Review contributions using the selected automatic, owner or community mode; request revisions or moderate content.",
      "Export a completed branch or submit it to Community Archive's normal moderation flow.",
    ],
    notes: ["Contributions are text-only. Each branch has its own turn sequence and status."],
  },
  workshop: {
    summary: "Organise a guild project into sections, prerequisites, milestones and reviewed submissions.",
    steps: [
      "Create a project in /workshop and invite editors, contributors and reviewers.",
      "Add sections, assign responsibility and define prerequisites or milestones.",
      "Contributors submit revisions independently. Reviewers approve a version or request changes.",
      "Track dependencies and project completion, then export the approved compilation.",
    ],
    notes: [
      "Projects preserve revision history and validate prerequisite dependencies.",
      "This is a structured project workflow, not a live collaborative document editor.",
    ],
  },
  capsule: {
    summary: "Create a guild time capsule, gather contributions from its chosen audience and reveal it at a scheduled local time.",
    steps: [
      "Create a capsule and choose its reveal date, IANA timezone and audience.",
      "Invite or allow the selected contributors to add supported text, source links and attachments.",
      "Review the saved contents and scheduled reveal details. Cancel or remove contributions through the available controls.",
      "At the selected time, the bot publishes the capsule to its configured destination.",
    ],
    notes: [
      "The feature validates timezone and daylight-saving transitions.",
      "Capsules are not end-to-end encrypted. A Discord send followed by a database acknowledgement cannot guarantee exactly-once delivery.",
    ],
  },
  council: {
    summary: "Run a structured server decision through proposal review, deliberation, amendments and a controlled voting phase.",
    steps: [
      "Create a proposal in /council and configure its discussion and voting rules.",
      "Add evidence and amendments during the permitted review or deliberation phases.",
      "Freeze the proposal when it is ready, then open the supported single-choice, multiple-choice or ranked ballot.",
      "Review the result against the configured quorum and moderation rules, then close or reopen when authorised.",
    ],
    notes: [
      "Ranked ballots use instant-runoff counting when selected.",
      "Encrypted secret ballots are not anonymous or end-to-end encrypted; they are not suitable for legally secret elections.",
    ],
  },
  expedition: {
    summary: "Build a stage-based guild challenge with individual or team participation, scheduled unlocks, hints and forward-only routes.",
    steps: [
      "Create an expedition and choose individual, shared-team or team-versus-team participation.",
      "Add stages with text answers or keyed choices and define valid forward routes.",
      "Invite participants or teams, then release stages immediately or on the configured schedule.",
      "Use hints and the saved status post to follow progress, disputes and stage releases.",
    ],
    notes: [
      "The current stage types are text and keyed-choice challenges.",
      "Answer keys are stored as keyed hashes. Attachments and cross-guild expeditions are not supported.",
    ],
  },
  casebook: {
    summary: "Author a fictional mystery case with evidence, suspects, locations, theories and investigation teams.",
    steps: [
      "Create a fictional case in /casebook and establish its setting and investigation roles.",
      "Add evidence and supporting entities, then define when each item becomes available.",
      "Let teams build theories and use staged hints as the investigation progresses.",
      "Release the solution through the authorised workflow and review reports or moderation actions.",
    ],
    notes: [
      "Use invented characters and events only. Casebook is not for identifying real people or investigating real crimes or whereabouts.",
      "Solution keys are encrypted and released through the case workflow.",
    ],
  },
};

const TAB_OPTIONS = [
  { value: "overview", label: "Overview" },
  { value: "workflow", label: "How to use it" },
  { value: "access", label: "Access" },
] as const;

export function CommandGuide({ command }: { command: Command }) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<GuideTab>("overview");
  const fullName = (command.fullname || command.name || "command").trim().replace(/^\/+/, "");
  const rootName = fullName.split(/\s+/)[0]?.toLowerCase() || "command";
  const invocation = "/" + fullName;
  const panelId = "command-guide-" + fullName.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  const guide = COMMAND_GUIDES[rootName];
  const summary = guide?.summary || command.description || "Use this command to access the feature described by its registered command details.";
  const steps = guide?.steps ?? [
    "Run " + invocation + " from Discord and provide the options requested by the command.",
    "Use the buttons, menus or dialogs returned by the command to continue. Each control explains the next available action.",
    "Review the returned information before confirming any action that changes server settings or shared content.",
  ];
  const notes = guide?.notes ?? [
    "The command's registered description is shown in the overview.",
    "Provider-backed results may be limited by external service availability and configured credentials.",
  ];

  const activeContent = activeTab === "overview"
    ? createElement("div", { className: "grid gap-3" },
      createElement("p", { className: "text-[13px] leading-7 text-[var(--text-secondary)]" }, summary),
      createElement("div", { className: "flex flex-wrap items-center gap-2" },
        createElement(Badge, { tone: "neutral", children: command.section || "Other" }),
        createElement(Badge, { tone: "neutral", children: command.scope || "Scope not declared" }),
        command.protected ? createElement(Badge, { tone: "good", children: "Protected" }) : null,
      ),
      createElement("div", { className: "rounded-[9px] border border-[var(--line)] bg-[var(--surface-1)] px-3 py-3" },
        createElement("p", { className: "eyebrow mb-2" }, "INVOCATION"),
        createElement("code", { className: "font-mono text-[12px] text-[var(--text)]" }, invocation),
      ),
    )
    : activeTab === "workflow"
      ? createElement("div", { className: "grid gap-4" },
        createElement("ol", { className: "grid gap-3" },
          ...steps.map((step, index) => createElement("li", {
            key: index,
            className: "grid grid-cols-[28px_minmax(0,1fr)] items-start gap-3 text-[13px] leading-6 text-[var(--text-secondary)]",
          },
          createElement("span", { className: "font-mono text-[10px] text-[var(--text-muted)]" }, String(index + 1).padStart(2, "0")),
          createElement("span", null, step))),
        ),
        notes.length ? createElement("div", { className: "grid gap-2 border-t border-[var(--line)] pt-3" },
          createElement("p", { className: "eyebrow" }, "NOTES"),
          ...notes.map((note, index) => createElement("p", {
            key: index,
            className: "text-[12px] leading-6 text-[var(--text-muted)]",
          }, note)),
        ) : null,
      )
      : createElement("div", { className: "grid gap-3 text-[13px] leading-6 text-[var(--text-secondary)]" },
        createElement("p", null, "Command scope: ", createElement("strong", { className: "font-mono text-[var(--text)]" }, command.scope || "Not declared in the registry")),
        createElement("p", null, "Required permissions: ", createElement("strong", { className: "font-mono text-[var(--text)]" },
          command.required_permissions ? String(command.required_permissions) : "No specific permission is declared in the registry")),
        createElement("p", null, command.protected
          ? "This command is protected and cannot be disabled from server command settings."
          : command.configurable
            ? "This command can be enabled or disabled in the server command settings."
            : "This command is not marked as configurable in the server command settings."),
        createElement("p", null, "Discord permissions and ownership checks are enforced by the bot when the relevant interaction is submitted."),
      );

  return createElement("section", { className: "mt-3 min-w-0" },
    createElement(Button, {
      type: "button",
      tone: "quiet",
      className: "w-full !min-h-11 !justify-between !rounded-[8px] !border !border-[var(--line)] !px-3 !text-[11px]",
      onClick: () => setOpen(value => !value),
      "aria-expanded": open,
      "aria-controls": open ? panelId : undefined,
    },
    createElement("span", { className: "font-mono tracking-[.02em]" }, "Command guide"),
    createElement("span", { className: "text-[var(--text-muted)]" }, open ? "Close guide" : "View usage"),
    ),
    open ? createElement(Card, {
      eyebrow: "IN-APP REFERENCE",
      title: invocation,
      className: "mt-2 !gap-4",
      children: createElement("div", { className: "grid gap-4" },
        createElement(Tabs, {
          value: activeTab,
          options: TAB_OPTIONS,
          onChange: value => setActiveTab(value as GuideTab),
          label: "Command guide sections",
        }),
        createElement("div", {
          id: panelId,
          className: "min-w-0 pt-1",
        }, activeContent),
      ),
    }) : null,
  );
}
