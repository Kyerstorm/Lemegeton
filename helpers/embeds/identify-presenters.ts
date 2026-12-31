import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
} from "discord.js";
import type { MediaSourceSearchRecord } from "@/helpers/integration/metadata/media-source-clients.js";
import type {
  IdentifyExternalCase,
  IdentifyExternalCaseReport,
  getIdentifyCase,
  getIdentifyCaseReport,
  listIdentifyCases,
  listIdentifyCaseReports,
  searchSolvedIdentifyCases,
} from "@/helpers/community/identify.js";
import { EMBED_COLOURS } from "@/helpers/embeds/core.js";

export function identifyHomePayload(canModerate = false, canManage = false, externalEnabled = false) {
  const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
    .setTitle("Media identification")
    .setDescription("Identify anime, manga, novels, books, games, films, TV and music from remembered clues. Members can submit evidence-backed candidates; only the case owner or a moderator can confirm the result. This system is for creative works, not identifying real people, private identities or whereabouts. Solved cases can be shared across servers only with two-sided server opt-in and explicit owner consent.");
  return { embeds: [embed], components: [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("identify:create").setLabel("Create case").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId("identify:browse").setLabel("Browse open cases").setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId("identify:solved-search").setLabel("Search solved").setStyle(ButtonStyle.Secondary),
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("identify:external-search").setLabel("Search shared cases").setStyle(ButtonStyle.Secondary),
      ...(canManage ? [new ButtonBuilder().setCustomId("identify:external-toggle").setLabel(externalEnabled ? "Disable server sharing" : "Enable server sharing").setStyle(externalEnabled ? ButtonStyle.Danger : ButtonStyle.Success)] : []),
    ),
    ...(canModerate ? [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("identify:reports").setLabel("Review reports").setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId("identify:external-reports").setLabel("Review shared reports").setStyle(ButtonStyle.Secondary),
    )] : []),
  ] };
}



export function identifyBrowsePayload(
  cases: Awaited<ReturnType<typeof listIdentifyCases>>,
) {
  const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Open identification cases")
    .setDescription(cases.map(item =>
      "**#" + item.id + " · " + item.title + "**\n" + (item.media_category ?? "Media type unknown")
        + " · " + item.candidate_count + " candidate(s)",
    ).join("\n\n").slice(0, 3_900) || "There are no open identification cases in this server.");
  if (!cases.length) {
    return { embeds: [embed], components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("identify:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    )] };
  }
  const select = new StringSelectMenuBuilder().setCustomId("identify:case-list").setPlaceholder("Open a case")
    .addOptions(cases.map(item => ({ label: ("#" + item.id + " · " + item.title).slice(0, 100), value: item.id })));
  return { embeds: [embed], components: [
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("identify:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    ),
  ] };
}

export function identifyCasePayload(item: NonNullable<Awaited<ReturnType<typeof getIdentifyCase>>>) {
  const current = item.case;
  const embed = new EmbedBuilder().setColor(current.status === "solved" ? EMBED_COLOURS.success : EMBED_COLOURS.primary)
    .setTitle("#" + current.id + " · " + current.title)
    .setDescription(current.description.slice(0, 3_300))
    .addFields(
      { name: "Status", value: current.status, inline: true },
      { name: "Media type", value: current.media_category ?? "Unknown", inline: true },
      { name: "Era", value: current.year_hint ?? "Unknown", inline: true },
      ...(current.language ? [{ name: "Language", value: current.language, inline: true }] : []),
      ...(current.region ? [{ name: "Region", value: current.region, inline: true }] : []),
      ...(current.platform ? [{ name: "Platform", value: current.platform, inline: true }] : []),
    );
  if (current.solved_candidate_id) {
    const answer = item.candidates.find(candidate => candidate.id === current.solved_candidate_id);
    if (answer) embed.addFields({ name: "Confirmed result", value: answer.source_url ? "[" + answer.title + "](" + answer.source_url + ")" : answer.title });
    embed.setFooter({ text: "Continue with /discover for the work's metadata or /timeline for its chronology." });
  }
  if (current.visibility === "restricted") {
    embed.addFields({ name: "Access", value: "Restricted to the case owner, moderators and approved channels/threads." });
    if (item.accessChannels.length) embed.addFields({ name: "Approved channels / threads", value: item.accessChannels.map(id => "<#" + id + ">").join(", ").slice(0, 900) });
  }
  if (current.share_externally) embed.addFields({ name: "Cross-server discovery", value: "Explicitly shared with participating servers." });
  if (item.candidates.length) {
    embed.addFields({ name: "Candidates", value: item.candidates.slice(0, 10).map(candidate =>
      "**#" + candidate.id + " " + candidate.title + "** · +" + candidate.support_count + " / −" + candidate.challenge_count
        + (candidate.status === "accepted" ? " · Confirmed" : ""),
    ).join("\n").slice(0, 1_000) });
  }
  if (item.evidence.length) {
    embed.addFields({ name: "Evidence", value: item.evidence.slice(0, 8).map(evidence =>
      "• " + evidence.description.slice(0, 130) + (evidence.source_url ? " ([source](" + evidence.source_url + "))" : ""),
    ).join("\n").slice(0, 1_000) });
  }
  if (item.attachments.length) {
    embed.addFields({ name: "Private attachments", value: item.attachments.map(file =>
      "• " + file.name + " · " + Math.ceil(file.size_bytes / 1024) + " KB",
    ).join("\n").slice(0, 900) + "\nSelect an attachment below to view it privately." });
  }
  const actionButtons: ButtonBuilder[] = [];
  if (current.status === "open") {
    actionButtons.push(
      new ButtonBuilder().setCustomId("identify:candidate:" + current.id).setLabel("Add candidate").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId("identify:provider-search:" + current.id).setLabel("Search providers").setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId("identify:evidence:" + current.id).setLabel("Add evidence").setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId("identify:attachment:" + current.id).setLabel("Add attachment").setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId("identify:close:" + current.id).setLabel("Close unresolved").setStyle(ButtonStyle.Danger),
    );
  } else {
    actionButtons.push(new ButtonBuilder().setCustomId("identify:reopen:" + current.id).setLabel("Reopen").setStyle(ButtonStyle.Secondary));
  }
  if (current.status === "solved" && current.visibility === "guild") {
    actionButtons.push(
      new ButtonBuilder().setCustomId("identify:share:" + current.id)
        .setLabel(current.share_externally ? "Withdraw sharing" : "Share across servers").setStyle(ButtonStyle.Success),
    );
  }
  const managementButtons: ButtonBuilder[] = [
    new ButtonBuilder().setCustomId("identify:report:" + current.id).setLabel("Report").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("identify:metadata:" + current.id).setLabel("Edit metadata").setStyle(ButtonStyle.Secondary),
    ...(current.visibility === "restricted" ? [new ButtonBuilder().setCustomId("identify:channels:" + current.id).setLabel("Manage channels").setStyle(ButtonStyle.Secondary)] : []),
    new ButtonBuilder().setCustomId("identify:delete:" + current.id).setLabel("Remove case").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId("identify:merge:" + current.id).setLabel("Merge duplicate").setStyle(ButtonStyle.Secondary),
  ];
  const components: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> = [
    new ActionRowBuilder<ButtonBuilder>().addComponents(actionButtons),
    new ActionRowBuilder<ButtonBuilder>().addComponents(managementButtons),
  ];
  const active = item.candidates.filter(candidate => candidate.status === "active");
  if (active.length) {
    const select = new StringSelectMenuBuilder().setCustomId("identify:candidate-list:" + current.id).setPlaceholder("Inspect candidate")
      .addOptions(active.slice(0, 25).map(candidate => ({
        label: ("#" + candidate.id + " · " + candidate.title).slice(0, 100),
        description: ("+" + candidate.support_count + " support · " + candidate.challenge_count + " challenge").slice(0, 100),
        value: candidate.id,
      })));
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select));
  }
  const contentOptions = [
    ...item.evidence.slice(0, 12).map(evidence => ({ label: ("Evidence · " + evidence.description).slice(0,100), value: "e:" + evidence.id })),
    ...item.attachments.slice(0, 5).map(file => ({ label: ("Attachment · " + file.name).slice(0,100), value: "a:" + file.id })),
  ];
  if (contentOptions.length) {
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId("identify:content-list:" + current.id)
        .setPlaceholder("View evidence or download an attachment").addOptions(contentOptions.slice(0,25)),
    ));
  }
  components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("identify:browse").setLabel("Browse").setStyle(ButtonStyle.Secondary),
  ));
  return { embeds: [embed], components };
}


export function identifyReportQueuePayload(
  reports: Awaited<ReturnType<typeof listIdentifyCaseReports>>,
  notice?: string,
) {
  const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
    .setTitle("Pending identification reports")
    .setDescription([
      ...(notice ? [notice, ""] : []),
      reports.map(report =>
        "**#" + report.id + " · Case #" + report.case_id + " · " + report.case_title + "**\n"
          + report.reason.slice(0, 250) + " · reported by <@" + report.reported_by + ">",
      ).join("\n\n") || "There are no pending identification reports in this server.",
    ].join("\n").slice(0, 3_800));
  const components: Array<ActionRowBuilder<StringSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>> = [];
  if (reports.length) {
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId("identify:report-list").setPlaceholder("Inspect a report")
        .addOptions(reports.slice(0, 25).map(report => ({
          label: ("#" + report.id + " · " + report.case_title).slice(0, 100),
          description: report.reason.slice(0, 100),
          value: report.id,
        }))),
    ));
  }
  components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("identify:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
  ));
  return { embeds: [embed], components };
}

export function identifyReportDetailPayload(report: NonNullable<Awaited<ReturnType<typeof getIdentifyCaseReport>>>) {
  const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
    .setTitle("Report #" + report.id + " · Case #" + report.case_id)
    .setDescription("**" + report.case_title + "**\n" + report.reason + "\nReported by <@" + report.reported_by + ">")
    .addFields({ name:"Status",value:report.status,inline:true });
  return { embeds:[embed],components:[
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("identify:report-reviewed:" + report.id).setLabel("Mark reviewed").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId("identify:report-dismissed:" + report.id).setLabel("Dismiss").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId("identify:report-hide:" + report.id).setLabel("Hide case").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId("identify:reports").setLabel("Back to queue").setStyle(ButtonStyle.Secondary),
    ),
  ] };
}



export function identifyProviderSearchPayload(token: string, records: MediaSourceSearchRecord[]) {
  const options = records.slice(0,25).map((record,index) => ({
    label: record.title.slice(0,100),
    description: (record.sourceName + " · " + (record.date ?? "Date not supplied")).slice(0,100),
    value: String(index),
  }));
  const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Provider candidate search")
    .setDescription(records.slice(0,10).map((record,index) =>
      (index+1) + ". **[" + record.title.slice(0,120) + "](" + record.url + ")**\n"
        + record.sourceName + " · " + (record.summary ?? "No provider summary supplied").slice(0,180),
    ).join("\n\n").slice(0,3_800) || "No provider records were returned.");
  return { embeds:[embed],components:[
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId("identify:provider-list:" + token)
        .setPlaceholder("Choose a provider-backed candidate").addOptions(options),
    ),
  ] };
}



export function identifySolvedSearchPayload(records: Array<{id:string;title:string;description:string;media_category:string|null;confirmed_title:string|null}>) {
  const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Solved identification cases")
    .setDescription(records.map(item => "**#" + item.id + " · " + item.title + "**\n"
      + (item.media_category ?? "Media type unknown")
      + (item.confirmed_title ? " · Confirmed: " + item.confirmed_title : "")
      + "\n" + item.description.slice(0,150),
    ).join("\n\n").slice(0,3_800) || "No solved cases matched that search.");
  if (!records.length) return { embeds:[embed],components:[
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("identify:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    ),
  ] };
  return { embeds:[embed],components:[
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId("identify:solved-list").setPlaceholder("Open a solved case")
        .addOptions(records.slice(0,25).map(item=>({label:("#"+item.id+" · "+item.title).slice(0,100),value:item.id}))),
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("identify:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    ),
  ] };
}





export function identifyCandidatePayload(caseId: string, candidate: {
  id: string; title: string; source_url: string | null; provider: string | null; provider_id: string | null;
  explanation: string; support_count: number; challenge_count: number; status: string;
}, canModerate = false) {
  const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
    .setTitle(candidate.title.slice(0, 256))
    .setDescription(candidate.explanation)
    .addFields(
      { name: "Source", value: candidate.source_url ? "[Open source](" + candidate.source_url + ")" : candidate.provider + " · " + candidate.provider_id, inline: true },
      { name: "Community feedback", value: candidate.support_count + " support · " + candidate.challenge_count + " challenge", inline: true },
    );
  const controls = [
    new ButtonBuilder().setCustomId("identify:vote:" + caseId + ":" + candidate.id + ":support").setLabel("Support").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId("identify:vote:" + caseId + ":" + candidate.id + ":challenge").setLabel("Challenge").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("identify:solve:" + caseId + ":" + candidate.id).setLabel("Confirm result").setStyle(ButtonStyle.Primary),
    ...(canModerate ? [new ButtonBuilder().setCustomId("identify:hide-candidate:" + caseId + ":" + candidate.id).setLabel("Remove content").setStyle(ButtonStyle.Danger)] : []),
    new ButtonBuilder().setCustomId("identify:view:" + caseId).setLabel("Back to case").setStyle(ButtonStyle.Secondary),
  ];
  return { embeds: [embed], components: [new ActionRowBuilder<ButtonBuilder>().addComponents(controls)] };
}

export function identifyExternalSearchPayload(records: IdentifyExternalCase[]) {
  const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Shared solved cases")
    .setDescription(records.map(item => "**#" + item.id + " · " + item.title + "**\n"
      + (item.media_category ?? "Media type unknown") + " · " + (item.confirmed_title ?? "Confirmed result unavailable")
      + "\n" + item.description.slice(0,120),
    ).join("\n\n").slice(0,3_800) || "No participating servers have shared a matching solved case.");
  if (!records.length) return { embeds:[embed],components:[] };
  return { embeds:[embed],components:[
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId("identify:external-list").setPlaceholder("Open a shared case")
        .addOptions(records.slice(0,25).map(item=>({label:("#"+item.id+" · "+item.title).slice(0,100),value:item.id}))),
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("identify:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    ),
  ] };
}

export function identifyExternalCasePayload(item: IdentifyExternalCase) {
  const embed = new EmbedBuilder().setColor(EMBED_COLOURS.success)
    .setTitle(item.title.slice(0,256))
    .setDescription(item.description.slice(0,3_500))
    .addFields(
      {name:"Confirmed result",value:item.confirmed_title ?? "The original server did not share a public result title."},
      {name:"Media type",value:item.media_category ?? "Unknown",inline:true},
      {name:"Era",value:item.year_hint ?? "Unknown",inline:true},
    )
    .setFooter({text:"Shared by another server with explicit owner consent. Use /discover or /timeline to continue exploring."});
  if(item.source_url)embed.addFields({name:"Provider source",value:"[Open source]("+item.source_url+")"});
  return {embeds:[embed],components:[
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("identify:external-report:"+item.id).setLabel("Report to this server").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId("identify:external-search").setLabel("Back to search").setStyle(ButtonStyle.Secondary),
    ),
  ]};
}

export function identifyExternalReportsPayload(reports: IdentifyExternalCaseReport[]) {
  const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Shared-case reports")
    .setDescription(reports.map(item=>"**#"+item.id+" · "+item.case_title+"**\n"+item.reason.slice(0,180))
      .join("\n\n").slice(0,3_800) || "There are no pending shared-case reports.");
  if(!reports.length)return {embeds:[embed],components:[
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("identify:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    ),
  ]};
  return {embeds:[embed],components:[
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId("identify:external-report-list").setPlaceholder("Inspect a report")
        .addOptions(reports.slice(0,25).map(item=>({label:("#"+item.id+" · "+item.case_title).slice(0,100),value:item.id,description:item.reason.slice(0,100)}))),
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("identify:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    ),
  ]};
}

export function identifyExternalReportDetailPayload(report: IdentifyExternalCaseReport) {
  const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
    .setTitle("Shared-case report #"+report.id)
    .setDescription("**"+report.case_title+"**\n"+report.reason+"\nReported by <@"+report.reported_by+">");
  return {embeds:[embed],components:[
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("identify:external-report-hide:"+report.id).setLabel("Hide in this server").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId("identify:external-report-dismiss:"+report.id).setLabel("Dismiss").setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId("identify:external-reports").setLabel("Back").setStyle(ButtonStyle.Secondary),
    ),
  ]};
}
