import { COMMAND_METADATA } from "../../helpers/commands/metadata.js";
import { z } from "zod";
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, type ModalBuilder,
  SlashCommandBuilder, StringSelectMenuBuilder, type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction,
  type StringSelectMenuInteraction, type TextChannel
} from "discord.js";
import type { FeatureCommand } from "../../helpers/commands/command.js";
import { canModerateGuild } from "../../helpers/commands/permissions.js";
import { buildTextInputModal, type TextInputModalField } from "../../helpers/commands/modal.js";
import type { BotConfig } from "../../helpers/runtime/config.js";
import { EMBED_COLOURS } from "../../helpers/embeds/core.js";
import {
  addExpeditionStage, createExpedition, createExpeditionDispute, createExpeditionInvitation,
  editExpeditionStage, getExpedition, joinExpedition, listExpeditionInvitations, listExpeditions, listExpeditionStageRevisions, publishExpedition, updateExpeditionStageContent,
  reorderExpeditionStages, respondExpeditionInvitation, reviewExpeditionDispute,
  setExpeditionAnnouncement, setExpeditionStatus, submitExpeditionAnswer,
  type ExpeditionDetails, type ExpeditionStage, type ExpeditionStageOptionInput, type ExpeditionStageType,
} from "../../helpers/community/expedition.js";

function expeditionModal(
  customId: string,
  title: string,
  fields: readonly TextInputModalField[],
): ModalBuilder {
  return buildTextInputModal(customId, title, fields.map(field => ({
    ...field,
    value: field.value?.slice(0, field.max ?? 200),
  })));
}

function parseStageMetadata(value: string): {
  stageType: ExpeditionStageType; options: ExpeditionStageOptionInput[]; opensAt?: string;
} {
  let stageType: ExpeditionStageType = "text";
  let opensAt: string | undefined;
  const options: ExpeditionStageOptionInput[] = [];
  for (const rawLine of value.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("type=")) {
      const type = line.slice(5).trim();
      if (type !== "text" && type !== "choice") throw new Error("Stage type must be text or choice.");
      stageType = type;
    } else if (line.startsWith("opens_at=")) {
      opensAt = line.slice(9).trim();
    } else {
      const parts = line.split("|").map(part => part.trim());
      if (parts.length !== 3 || !parts[0] || !parts[1]) {
        throw new Error("Each choice route must use key | label | target stage ID, or key | label | finish.");
      }
      options.push({
        key: parts[0]!,
        label: parts[1]!,
        targetStageId: parts[2] && parts[2] !== "finish" ? parts[2] : null,
        finish: parts[2] === "finish",
      });
    }
  }
  if (stageType === "choice" && options.length < 2) throw new Error("Add at least two choice routes in the stage metadata.");
  if (stageType === "text" && options.length) throw new Error("Choice routes require type=choice.");
  return { stageType, options, ...(opensAt ? { opensAt } : {}) };
}
function splitTeamNames(value: string): string[] {
  return value.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
}
function modalAnswer(interaction: ModalSubmitInteraction, id: string): string {
  return interaction.fields.getTextInputValue(id).trim();
}

const EXPEDITION_PREVIEW_PAGE_SIZE = 1;
const expeditionRevisionOptionsJsonSchema = z.string().transform((value, context) => {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    context.addIssue({ code: "custom", message: "Invalid stored expedition revision JSON." });
    return z.NEVER;
  }
}).pipe(z.array(z.object({
  option_key: z.string().min(1).max(24),
  label: z.string().min(1).max(80),
  target_stage_id: z.string().nullable(),
  finish_route: z.union([z.boolean(), z.number().int()]),
})));

export function getExpeditionPreviewPage(
  stages: readonly ExpeditionStage[],
  requestedPage: number,
): { page: number; pageCount: number; stages: ExpeditionStage[] } {
  const pageCount = Math.max(1, Math.ceil(stages.length / EXPEDITION_PREVIEW_PAGE_SIZE));
  const page = Number.isSafeInteger(requestedPage)
    ? Math.max(0, Math.min(requestedPage, pageCount - 1))
    : 0;
  const start = page * EXPEDITION_PREVIEW_PAGE_SIZE;
  return { page, pageCount, stages: stages.slice(start, start + EXPEDITION_PREVIEW_PAGE_SIZE) };
}

export class ExpeditionCommand implements FeatureCommand {
  readonly data = new SlashCommandBuilder().setName(COMMAND_METADATA.expedition.name)
    .setDescription("Create, manage and play persistent community expeditions.");
  private readonly answerSecret: string | null;

  constructor(config: BotConfig) {
    this.answerSecret = config.expeditionAnswerSecret;
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guildId) {
      await interaction.reply({ content: "Expeditions are available inside a server.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.reply({ ...this.homePayload(), flags: MessageFlags.Ephemeral });
  }

  async handleButton(interaction: ButtonInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("expedition:")) return false;
    const parts = interaction.customId.split(":");
    const action = parts[1];
    if (!interaction.guildId) {
      await interaction.reply({ content: "Open this expedition action in its server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    if (action === "home") {
      await interaction.update(this.homePayload());
      return true;
    }
    if (action === "create") {
      if (!this.answerSecret) {
        await interaction.reply({ content: "Creation is disabled until EXPEDITION_ANSWER_SECRET is configured (32+ bytes).", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(expeditionModal("expedition:create-submit", "Create an expedition", [
        { id: "title", label: "Expedition title", required: true, max: 180 },
        { id: "description", label: "Theme and expedition briefing", required: true, paragraph: true, max: 1_000 },
        { id: "limit", label: "Participant limit (2–200)", max: 3, value: "20" },
        { id: "team_mode", label: "Progress mode: individual, shared or versus", required: true, max: 12, value: "individual" },
        { id: "team_names", label: "Versus team names (one per line)", paragraph: true, max: 300 },
      ]));
      return true;
    }
    if (action === "browse") {
      await interaction.deferUpdate();
      await interaction.editReply(await this.browsePayload(interaction.guildId, interaction.user.id));
      return true;
    }
    if (action === "invites") {
      const invitations = await listExpeditionInvitations(interaction.guildId, interaction.user.id);
      if (!invitations.length) {
        await interaction.update({ embeds: [new EmbedBuilder().setColor(EMBED_COLOURS.primary)
          .setTitle("Expedition invitations").setDescription("There are no pending invitations for you in this server.")],
          components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("expedition:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
          )] });
        return true;
      }
      const select = new StringSelectMenuBuilder().setCustomId("expedition:invitation-open")
        .setPlaceholder("Choose an invitation").addOptions(invitations.map(invitation => ({
          label: ("#" + invitation.expedition_id + " · " + invitation.title).slice(0, 100),
          value: invitation.id,
          description: (invitation.team_name ? invitation.team_name + " · " : "") + "Expires " +
            new Date(String(invitation.expires_at)).toLocaleString(),
        })));
      await interaction.update({
        embeds: [new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Expedition invitations")
          .setDescription(invitations.map(invitation =>
            "**" + invitation.title + "** · #" + invitation.expedition_id + "\n" +
            (invitation.team_name ? "Team: " + invitation.team_name + " · " : "") +
            "Invited by <@" + invitation.inviter_id + ">",
          ).join("\n\n").slice(0, 3_900))],
        components: [
          new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("expedition:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
          ),
        ],
      });
      return true;
    }
    if (action === "accept-invite" || action === "decline-invite") {
      const invitationId = parts[2];
      if (!invitationId) return false;
      const expeditionId = await respondExpeditionInvitation({
        guildId: interaction.guildId, invitationId, userId: interaction.user.id, accept: action === "accept-invite",
      });
      if (action === "decline-invite") {
        await interaction.update({ content: "The expedition invitation was declined.", embeds: [], components: [] });
        return true;
      }
      const updated = await getExpedition(interaction.guildId, expeditionId, interaction.user.id,
        canModerateGuild(interaction));
      await interaction.update({
        content: "You joined the expedition. Your progress is saved in this server.",
        ...(updated ? this.detailPayload(updated, interaction.user.id) : this.homePayload()),
      });
      return true;
    }
    if (action === "dispute") {
      const expeditionId = parts[2], submissionId = parts[3];
      if (!expeditionId || !submissionId) return false;
      await interaction.showModal(expeditionModal("expedition:dispute-submit:" + expeditionId + ":" + submissionId, "Dispute an answer", [
        { id: "reason", label: "Why should this answer be reviewed?", required: true, paragraph: true, max: 700 },
      ]));
      return true;
    }
    const expeditionId = parts[2];
    if (!expeditionId) return false;
    const item = await getExpedition(interaction.guildId, expeditionId, interaction.user.id,
        canModerateGuild(interaction));
    if (!item) {
      await interaction.reply({ content: "That expedition was not found in this server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    if (action === "view") {
      await interaction.update(this.detailPayload(item, interaction.user.id));
      return true;
    }
    if (action === "preview") {
      if (item.expedition.owner_id !== interaction.user.id || item.expedition.status !== "draft") {
        await interaction.reply({ content: "Only the owner can preview an unpublished expedition draft.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(this.previewPayload(item, Number(parts[3] ?? "0")));
      return true;
    }
    if (action === "join") {
      const joined = await joinExpedition(interaction.guildId, expeditionId, interaction.user.id);
      if (!joined) {
        await interaction.reply({ content: "You may already be a participant, or this expedition is full or closed.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const updated = await getExpedition(interaction.guildId, expeditionId, interaction.user.id,
        canModerateGuild(interaction));
      await interaction.update(updated ? this.detailPayload(updated, interaction.user.id) : this.homePayload());
      return true;
    }
    if (action === "add-stage") {
      if (!this.answerSecret) {
        await interaction.reply({ content: "Stage creation is unavailable until EXPEDITION_ANSWER_SECRET is configured.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(expeditionModal("expedition:stage-add-submit:" + expeditionId, "Add an expedition stage", [
        { id: "title", label: "Stage title", required: true, max: 180 },
        { id: "prompt", label: "Stage prompt", required: true, paragraph: true, max: 1_000 },
        { id: "answer", label: "Expected answer or correct option key", required: true, max: 180 },
        { id: "hint", label: "Optional hint", max: 300 },
        { id: "metadata", label: "type=choice · options · opens_at=ISO", paragraph: true, max: 1_000,
          placeholder: "type=text OR type=choice\nkey | label | target stage ID or finish\nopens_at=2027-01-01T18:00:00Z" },
      ]));
      return true;
    }
    if (action === "publish") {
      await publishExpedition({ guildId: interaction.guildId, expeditionId, ownerId: interaction.user.id });
      let announcementFailure = false;
      const updated = await getExpedition(interaction.guildId, expeditionId, interaction.user.id,
        canModerateGuild(interaction));
      if (updated) announcementFailure = !(await this.createAnnouncement(interaction, updated));
      await interaction.update(updated ? this.detailPayload(updated, interaction.user.id) : this.homePayload());
      if (announcementFailure) {
        await interaction.followUp({ content: "The expedition is published, but I could not post its public status message. Use Announce from the expedition panel in a text channel.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    if (action === "hint") {
      const currentStage = item.stages.find(stage => stage.position === item.viewerProgress?.current_stage);
      await interaction.reply({
        content: currentStage?.hint ? "Hint: " + currentStage.hint : "There is no hint for your current stage.",
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    if (action === "answer") {
      const stage = item.stages.find(value => value.position === item.viewerProgress?.current_stage);
      if (!this.answerSecret || item.expedition.status !== "open" || item.viewerProgress?.status !== "active" || stage?.stage_type === "choice") {
        await interaction.reply({ content: "You cannot submit a text answer for this expedition stage.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(expeditionModal("expedition:answer-submit:" + expeditionId, "Submit your answer", [
        { id: "answer", label: "Your answer", required: true, max: 180 },
      ]));
      return true;
    }
    if (action === "invite") {
      await interaction.showModal(expeditionModal("expedition:invite-submit:" + expeditionId, "Invite a member", [
        { id: "user_id", label: "Discord user ID", required: true, max: 20 },
        { id: "team_id", label: "Team ID (required for versus mode)", max: 20 },
      ]));
      return true;
    }
    if (action === "announce") {
      const success = await this.createAnnouncement(interaction, item);
      await interaction.reply({
        content: success ? "The public expedition status message is connected. It will stay synchronized with progress." : "I could not post in this channel. Choose a server text channel where the bot can send messages.",
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    if (action === "reorder") {
      if (item.expedition.status !== "draft" || item.expedition.owner_id !== interaction.user.id) {
        await interaction.reply({ content: "Only the owner can reorder a draft.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(expeditionModal("expedition:reorder-submit:" + expeditionId, "Reorder expedition stages", [
        { id: "stage_ids", label: "Stage IDs in the new order, comma-separated", required: true, paragraph: true, max: 1_000,
          value: item.stages.map(stage => stage.id).join(",") },
      ]));
      return true;
    }
    if (action === "pause" || action === "resume" || action === "cancel") {
      const status = action === "pause" ? "paused" : action === "resume" ? "open" : "cancelled";
      await setExpeditionStatus({ guildId: interaction.guildId, expeditionId, ownerId: interaction.user.id, status });
      const updated = await getExpedition(interaction.guildId, expeditionId, interaction.user.id,
        canModerateGuild(interaction));
      await interaction.update(updated ? this.detailPayload(updated, interaction.user.id) : this.homePayload());
      return true;
    }
    return false;
  }

  async handleSelect(interaction: StringSelectMenuInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("expedition:")) return false;
    if (!interaction.guildId) {
      await interaction.reply({ content: "Expeditions are available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    const parts = interaction.customId.split(":");
    const action = parts[1];
    if (action === "invitation-open") {
      const invitationId = interaction.values[0];
      const invitation = invitationId
        ? (await listExpeditionInvitations(interaction.guildId, interaction.user.id)).find(value => value.id === invitationId)
        : undefined;
      if (!invitation) {
        await interaction.reply({ content: "That invitation is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update({
        embeds: [new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle(invitation.title)
          .setDescription([
            invitation.description,
            "",
            "Invited by <@" + invitation.inviter_id + ">",
            invitation.team_name ? "Assigned team: " + invitation.team_name : "Progress: individual",
            "Expires: " + new Date(String(invitation.expires_at)).toLocaleString(),
          ].join("\n"))],
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("expedition:accept-invite:" + invitation.id).setLabel("Accept").setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId("expedition:decline-invite:" + invitation.id).setLabel("Decline").setStyle(ButtonStyle.Secondary),
          ),
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("expedition:invites").setLabel("Back to invitations").setStyle(ButtonStyle.Secondary),
          ),
        ],
      });
      return true;
    }
    const expeditionId = parts[2];
    if (action === "list") {
      const id = interaction.values[0];
      const item = id ? await getExpedition(interaction.guildId, id, interaction.user.id,
        canModerateGuild(interaction)) : null;
      if (!item) {
        await interaction.reply({ content: "That expedition is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(this.detailPayload(item, interaction.user.id));
      return true;
    }
    if (!expeditionId) return false;
    const item = await getExpedition(interaction.guildId, expeditionId, interaction.user.id,
        canModerateGuild(interaction));
    if (!item) {
      await interaction.reply({ content: "That expedition was not found in this server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    if (action === "preview-stage") {
      if (item.expedition.owner_id !== interaction.user.id || item.expedition.status !== "draft") {
        await interaction.reply({ content: "Only the owner can preview an unpublished expedition draft.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(this.previewPayload(item, Number(interaction.values[0] ?? "0")));
      return true;
    }
    if (action === "team-join") {
      const teamId = interaction.values[0];
      const joined = teamId ? await joinExpedition(interaction.guildId, expeditionId, interaction.user.id, teamId) : false;
      if (!joined) {
        await interaction.reply({ content: "That team is unavailable, or this expedition is full or closed.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const updated = await getExpedition(interaction.guildId, expeditionId, interaction.user.id,
        canModerateGuild(interaction));
      await interaction.update(updated ? this.detailPayload(updated, interaction.user.id) : this.homePayload());
      return true;
    }
    if (action === "answer-choice") {
      const answer = interaction.values[0];
      if (!answer || !this.answerSecret || item.viewerProgress?.status !== "active") {
        await interaction.reply({ content: "You cannot answer this stage right now.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const result = await submitExpeditionAnswer({
        guildId: interaction.guildId, expeditionId, userId: interaction.user.id, answer, answerSecret: this.answerSecret,
      });
      await this.respondToAnswer(interaction, expeditionId, result, interaction.user.id);
      return true;
    }
    if (action === "stage-edit") {
      if (item.expedition.status !== "draft" || item.expedition.owner_id !== interaction.user.id || !this.answerSecret) {
        await interaction.reply({ content: "Only the owner can edit stages while this expedition is a draft.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const stageId = interaction.values[0];
      const stage = item.stages.find(value => value.id === stageId);
      if (!stage) {
        await interaction.reply({ content: "That stage is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const metadata = [
        "type=" + stage.stage_type,
        ...stage.options.map(option => option.key + " | " + option.label + " | " + (option.finish_route ? "finish" : option.target_stage_id ?? "")),
        ...(stage.opens_at ? ["opens_at=" + stage.opens_at] : []),
      ].join("\n");
      await interaction.showModal(expeditionModal("expedition:stage-edit-submit:" + expeditionId + ":" + stage.id, "Edit expedition stage", [
        { id: "title", label: "Stage title", required: true, max: 180, value: stage.title },
        { id: "prompt", label: "Stage prompt", required: true, paragraph: true, max: 1_000, value: stage.prompt },
        { id: "answer", label: "Expected answer or correct option key", required: true, max: 180 },
        { id: "hint", label: "Optional hint", max: 300, value: stage.hint ?? "" },
        { id: "metadata", label: "type=choice · options · opens_at=ISO", paragraph: true, max: 1_000, value: metadata,
          placeholder: "type=text OR type=choice\nkey | label | target stage ID or finish\nopens_at=2027-01-01T18:00:00Z" },
      ]));
      return true;
    }
    if (action === "stage-correction") {
      if (item.expedition.owner_id !== interaction.user.id || !["open", "paused"].includes(item.expedition.status)) {
        await interaction.reply({ content: "Only the owner can correct clues while an expedition is open or paused.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const stageId = interaction.values[0];
      const stage = item.stages.find(value => value.id === stageId);
      if (!stage) {
        await interaction.reply({ content: "That stage is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(expeditionModal(
        "expedition:stage-correction-submit:" + expeditionId + ":" + stage.id,
        "Correct a published clue",
        [
          { id: "title", label: "Stage title", required: true, max: 180, value: stage.title },
          { id: "prompt", label: "Corrected clue", required: true, paragraph: true, max: 1_000, value: stage.prompt },
          { id: "hint", label: "Optional hint", max: 300, value: stage.hint ?? "" },
        ],
      ));
      return true;
    }
    if (action === "stage-history") {
      if (item.expedition.owner_id !== interaction.user.id) {
        await interaction.reply({ content: "Only the expedition owner can view revision history.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const stageId = interaction.values[0];
      if (!stageId || !item.stages.some(stage => stage.id === stageId)) {
        await interaction.reply({ content: "That stage is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const revisions = await listExpeditionStageRevisions({
        guildId: interaction.guildId, expeditionId, stageId, ownerId: interaction.user.id,
      });
      const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Stage revision history")
        .setDescription(revisions.map(revision => {
          const parsedOptions = expeditionRevisionOptionsJsonSchema.safeParse(revision.options_json);
          if (!parsedOptions.success) {
            throw new Error("A saved expedition revision contains invalid choice options.");
          }
          const options = parsedOptions.data;
          return [
            "**Revision " + revision.revision_number + " · " + revision.title + "**",
            revision.prompt.slice(0, 420),
            "Order: " + revision.stage_order + " · Type: " + revision.stage_type,
            ...(revision.hint ? ["Hint: " + revision.hint] : []),
            ...(revision.opens_at ? ["Opens: " + revision.opens_at] : []),
            ...options.map(option =>
              option.option_key + " · " + option.label + " → " +
              (option.finish_route ? "finish" : option.target_stage_id ? "stage #" + option.target_stage_id : "next stage"),
            ),
            String(revision.created_at),
          ].join("\n");
        }).join("\n\n").slice(0, 3_900) || "This stage has not been edited yet.");
      await interaction.update({ embeds: [embed], components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId("expedition:view:" + expeditionId).setLabel("Back to expedition").setStyle(ButtonStyle.Secondary),
        ),
      ] });
      return true;
    }
    if (action === "dispute-review") {
      const canModerate = canModerateGuild(interaction);
      if (item.expedition.owner_id !== interaction.user.id && !canModerate) {
        await interaction.reply({ content: "Only the expedition owner or a server moderator can review answer disputes.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const disputeId = interaction.values[0];
      if (!disputeId || !item.pendingDisputes.some(dispute => dispute.id === disputeId)) {
        await interaction.reply({ content: "That dispute is no longer pending.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(expeditionModal("expedition:dispute-review-submit:" + expeditionId + ":" + disputeId, "Review disputed answer", [
        { id: "decision", label: "Decision: accept or reject", required: true, max: 6 },
        { id: "reason", label: "Review explanation", required: true, paragraph: true, max: 500 },
      ]));
      return true;
    }
    return false;
  }

  async handleModal(interaction: ModalSubmitInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("expedition:")) return false;
    if (!interaction.guildId && !interaction.customId.startsWith("expedition:")) return false;
    if (!interaction.guildId) {
      await interaction.reply({ content: "Open this expedition action in its server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    const parts = interaction.customId.split(":");
    const action = parts[1];
    const expeditionId = parts[2];
    if (action === "create-submit") {
      if (!this.answerSecret) {
        await interaction.reply({ content: "Expedition creation is disabled until the answer secret is configured.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const rawLimit = modalAnswer(interaction, "limit");
      const limit = rawLimit ? Number(rawLimit) : 20;
      const mode = modalAnswer(interaction, "team_mode").toLocaleLowerCase("en-US") || "individual";
      if (!Number.isInteger(limit) || limit < 2 || limit > 200) {
        await interaction.reply({ content: "Participant limit must be a whole number between 2 and 200.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (!["individual", "shared", "versus"].includes(mode)) {
        await interaction.reply({ content: "Progress mode must be individual, shared or versus.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const id = await createExpedition({
        guildId: interaction.guildId, ownerId: interaction.user.id,
        title: modalAnswer(interaction, "title"), description: modalAnswer(interaction, "description"),
        participantLimit: limit, teamMode: mode as "individual" | "shared" | "versus",
        teamNames: splitTeamNames(modalAnswer(interaction, "team_names")),
      });
      await interaction.reply({
        content: "Expedition draft **#" + id + "** created. Add stages, configure routes and publish when ready.",
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId("expedition:view:" + id).setLabel("Open expedition").setStyle(ButtonStyle.Primary),
        )],
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    if (!expeditionId) return false;
    if (action === "dispute-submit") {
      const submissionId = parts[3];
      if (!submissionId) return false;
      await createExpeditionDispute({
        guildId: interaction.guildId, expeditionId, submissionId, userId: interaction.user.id,
        reason: modalAnswer(interaction, "reason"),
      });
      await interaction.reply({ content: "Your answer dispute was sent to the expedition owner for review.", flags: MessageFlags.Ephemeral });
      return true;
    }
    if (action === "dispute-review-submit") {
      const disputeId = parts[3];
      const decision = modalAnswer(interaction, "decision").toLocaleLowerCase("en-US");
      if (!disputeId || (decision !== "accept" && decision !== "reject")) {
        await interaction.reply({ content: "Decision must be accept or reject.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const canModerate = canModerateGuild(interaction);
      await reviewExpeditionDispute({
        guildId: interaction.guildId, expeditionId, disputeId, reviewerId: interaction.user.id,
        decision, reason: modalAnswer(interaction, "reason"), canModerate,
      });
      const updated = await getExpedition(interaction.guildId, expeditionId, interaction.user.id,
        canModerateGuild(interaction));
      await interaction.reply({
        content: "The disputed answer was " + decision + "ed. " + (decision === "accept" ? "The participant's progress was advanced." : "Their progress was left unchanged."),
        ...(updated ? { embeds: this.detailPayload(updated, interaction.user.id).embeds } : {}),
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    if (action === "invite-submit") {
      const inviteeId = modalAnswer(interaction, "user_id");
      const teamId = modalAnswer(interaction, "team_id") || null;
      const inviteGuild = await interaction.client.guilds.fetch(interaction.guildId);
      await inviteGuild.members.fetch(inviteeId);
      await createExpeditionInvitation({
        guildId: interaction.guildId, expeditionId, inviterId: interaction.user.id, inviteeId, teamId,
      });
      try {
        const invitee = await interaction.client.users.fetch(inviteeId);
        await invitee.send({
          content: "You have been invited to expedition #" + expeditionId + " in server " + inviteGuild.name +
            ". Open /expedition in that server and select **Invitations** to accept or decline. This invitation expires in seven days.",
          allowedMentions: { parse: [] },
        });
        await interaction.reply({ content: "Invitation sent by direct message. The recipient can accept it from /expedition → Invitations in this server.", flags: MessageFlags.Ephemeral });
      } catch {
        await interaction.reply({ content: "The invitation is saved, but I could not deliver a direct message. The member can still open /expedition → Invitations in this server to respond.", flags: MessageFlags.Ephemeral });
      }
      return true;
    }
    if (action === "reorder-submit") {
      const stageIds = modalAnswer(interaction, "stage_ids").split(",").map(value => value.trim()).filter(Boolean);
      await reorderExpeditionStages({ guildId: interaction.guildId, expeditionId, ownerId: interaction.user.id, stageIds });
      const updated = await getExpedition(interaction.guildId, expeditionId, interaction.user.id,
        canModerateGuild(interaction));
      await interaction.reply({
        content: "Stage order updated. Previous versions remain available in the revision history.",
        ...(updated ? { embeds: this.detailPayload(updated, interaction.user.id).embeds, components: this.detailPayload(updated, interaction.user.id).components } : {}),
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    if (action === "stage-correction-submit") {
      const stageId = parts[3];
      if (!stageId) return false;
      await updateExpeditionStageContent({
        guildId: interaction.guildId, expeditionId, stageId, ownerId: interaction.user.id,
        title: modalAnswer(interaction, "title"), prompt: modalAnswer(interaction, "prompt"),
        hint: modalAnswer(interaction, "hint"),
      });
      const updated = await getExpedition(interaction.guildId, expeditionId, interaction.user.id,
        canModerateGuild(interaction));
      await interaction.reply({
        content: "The clue was corrected. Its previous version and answer configuration remain in the revision history.",
        ...(updated ? { embeds: this.detailPayload(updated, interaction.user.id).embeds, components: this.detailPayload(updated, interaction.user.id).components } : {}),
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    if (action === "stage-add-submit" || action === "stage-edit-submit") {
      if (!this.answerSecret) {
        await interaction.reply({ content: "Stage editing is unavailable until the answer secret is configured.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const metadata = parseStageMetadata(modalAnswer(interaction, "metadata"));
      const input = {
        guildId: interaction.guildId, expeditionId, ownerId: interaction.user.id,
        title: modalAnswer(interaction, "title"), prompt: modalAnswer(interaction, "prompt"),
        answer: modalAnswer(interaction, "answer"), hint: modalAnswer(interaction, "hint"),
        answerSecret: this.answerSecret, ...metadata,
      };
      if (action === "stage-add-submit") {
        await addExpeditionStage(input);
      } else {
        const stageId = parts[3];
        if (!stageId) return false;
        await editExpeditionStage({ ...input, stageId });
      }
      const updated = await getExpedition(interaction.guildId, expeditionId, interaction.user.id,
        canModerateGuild(interaction));
      await interaction.reply({
        content: action === "stage-add-submit" ? "Stage added to the draft." : "Stage updated. Its previous version is retained.",
        ...(updated ? { embeds: this.detailPayload(updated, interaction.user.id).embeds, components: this.detailPayload(updated, interaction.user.id).components } : {}),
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    if (action === "answer-submit") {
      if (!this.answerSecret) {
        await interaction.reply({ content: "Answer checking is unavailable until the answer secret is configured.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const result = await submitExpeditionAnswer({
        guildId: interaction.guildId, expeditionId, userId: interaction.user.id,
        answer: modalAnswer(interaction, "answer"), answerSecret: this.answerSecret,
      });
      await this.respondToAnswer(interaction, expeditionId, result, interaction.user.id);
      return true;
    }
    return false;
  }

  private async respondToAnswer(
    interaction: ButtonInteraction | StringSelectMenuInteraction | ModalSubmitInteraction,
    expeditionId: string,
    result: { correct: boolean; completed: boolean; nextStage: number; submissionId: string },
    viewerId: string,
  ): Promise<void> {
    const updated = interaction.guildId ? await getExpedition(interaction.guildId, expeditionId, viewerId) : null;
    const content = !result.correct
      ? "That answer does not match the current stage. You can try again or request a review."
      : result.completed
        ? updated?.expedition.status === "completed"
          ? "The expedition is complete. Your result has been saved."
          : updated?.expedition.team_mode === "versus"
            ? "Your team completed its route. Your result has been saved."
            : "You completed your route. Your result has been saved."
        : "Correct. Stage " + result.nextStage + " is now unlocked.";
    const payload = {
      content,
      ...(updated ? { embeds: this.detailPayload(updated, viewerId).embeds, components: this.detailPayload(updated, viewerId).components } : {}),
      ...(!result.correct ? { components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("expedition:dispute:" + expeditionId + ":" + result.submissionId).setLabel("Dispute answer").setStyle(ButtonStyle.Secondary),
      )] } : {}),
      flags: MessageFlags.Ephemeral as const,
    };
    if (interaction.isModalSubmit() || interaction.isButton() || interaction.isStringSelectMenu()) {
      if (interaction.isModalSubmit() || interaction.isStringSelectMenu()) await interaction.reply(payload);
      else if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
      else await interaction.reply(payload);
    }
  }

  private async createAnnouncement(
    interaction: ButtonInteraction,
    item: ExpeditionDetails,
  ): Promise<boolean> {
    const channel = interaction.channel;
    if (!channel || !("send" in channel)) return false;
    try {
      const message = await (channel as TextChannel).send({
        embeds: [this.announcementEmbed(item)],
        allowedMentions: { parse: [] },
      });
      await setExpeditionAnnouncement({
        guildId: interaction.guildId!,
        expeditionId: item.expedition.id,
        ownerId: interaction.user.id,
        channelId: channel.id,
        messageId: message.id,
      });
      return true;
    } catch {
      return false;
    }
  }

  private announcementEmbed(item: ExpeditionDetails): EmbedBuilder {
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle("Expedition · " + item.expedition.title)
      .setDescription([
        item.expedition.description,
        "",
        "**Status:** " + item.expedition.status,
        "**Progress:** " + item.stages.length + " stage(s) · " + item.participantCount + " participant(s)",
        "**Mode:** " + item.expedition.team_mode,
        "",
        "Use /expedition in this server to join or review your progress.",
      ].join("\n").slice(0, 4_000));
    if (item.teams.length) {
      embed.addFields({
        name: "Team progress",
        value: item.teams.map(team =>
          team.name + " · " + team.member_count + " member(s) · " +
          (team.status === "completed" ? "complete" : "stage " + team.current_stage),
        ).join("\n").slice(0, 700),
      });
    }
    return embed;
  }

  private homePayload() {
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Expeditions")
      .setDescription("Create persistent campaigns with individual or shared progress, branching choices, scheduled stages and community review. Stage answers stay private.");
    if (!this.answerSecret) embed.addFields({
      name: "Creation unavailable",
      value: "Configure EXPEDITION_ANSWER_SECRET (32+ bytes) to enable new expeditions.",
    });
    return { embeds: [embed], components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("expedition:create").setLabel("Create expedition").setStyle(ButtonStyle.Primary).setDisabled(!this.answerSecret),
      new ButtonBuilder().setCustomId("expedition:browse").setLabel("Browse expeditions").setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId("expedition:invites").setLabel("Invitations").setStyle(ButtonStyle.Secondary),
    )] };
  }

  private async browsePayload(guildId: string, viewerId: string) {
    const items = await listExpeditions(guildId, viewerId);
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Server expeditions")
      .setDescription(items.map(item =>
        "**#" + item.id + " · " + item.title + "**\n" + item.status + " · " + item.stage_count + " stage(s) · " +
        item.participant_count + " participant(s) · " + item.team_mode,
      ).join("\n\n").slice(0, 3_900) || "There are no expeditions to show in this server.");
    if (!items.length) return { embeds: [embed], components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("expedition:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    )] };
    const select = new StringSelectMenuBuilder().setCustomId("expedition:list").setPlaceholder("Open an expedition")
      .addOptions(items.map(item => ({
        label: ("#" + item.id + " · " + item.title).slice(0, 100),
        value: item.id,
        description: item.status + " · " + item.stage_count + " stage(s)",
      })));
    return { embeds: [embed], components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),
      new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("expedition:home").setLabel("Back").setStyle(ButtonStyle.Secondary)),
    ] };
  }

  private previewPayload(item: ExpeditionDetails, requestedPage: number) {
    const preview = getExpeditionPreviewPage(item.stages, requestedPage);
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary)
      .setTitle("Draft preview · #" + item.expedition.id + " · " + item.expedition.title)
      .setDescription("Participant-facing content only. Expected answers remain private. Page " +
        (preview.page + 1) + " of " + preview.pageCount + ".");

    if (!preview.stages.length) {
      embed.addFields({ name: "No stages yet", value: "Add the first stage to build this expedition's route." });
    }

    for (const stage of preview.stages) {
      embed.addFields(
        { name: "Stage " + stage.order + " · " + stage.title, value: stage.prompt },
        {
          name: "Stage " + stage.order + " · details",
          value: [
            "Format: " + (stage.stage_type === "choice" ? "Keyed choice" : "Text answer"),
            "Opens: " + (stage.opens_at ?? "When the expedition is published"),
            "Hint: " + (stage.hint ?? "None"),
          ].join("\n"),
        },
      );
      const routes = stage.options.map(option => {
        const target = item.stages.find(candidate => candidate.id === option.target_stage_id);
        const destination = option.finish_route
          ? "Finish"
          : target
            ? "Stage " + target.order
            : "Next stage";
        return "`" + option.key + "` — " + option.label + " → " + destination;
      });
      for (let offset = 0; offset < routes.length; offset += 5) {
        embed.addFields({
          name: "Stage " + stage.order + " · choice routes " + (Math.floor(offset / 5) + 1),
          value: routes.slice(offset, offset + 5).join("\n"),
        });
      }
    }

    embed.setFooter({
      text: "Page " + (preview.page + 1) + " of " + preview.pageCount + " · " + item.stageCount + " stages",
    });
    const components: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> = [];
    if (item.stages.length) {
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("expedition:preview-stage:" + item.expedition.id)
          .setPlaceholder("Jump to a stage")
          .addOptions(item.stages.map((stage, index) => ({
            label: (stage.order + ". " + stage.title).slice(0, 100),
            value: String(index),
          }))),
      ));
    }
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("expedition:preview:" + item.expedition.id + ":" + (preview.page - 1))
        .setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(preview.page === 0),
      new ButtonBuilder().setCustomId("expedition:view:" + item.expedition.id)
        .setLabel("Back to draft").setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId("expedition:preview:" + item.expedition.id + ":" + (preview.page + 1))
        .setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled(preview.page >= preview.pageCount - 1),
    ));
    return { embeds: [embed], components };
  }

  private detailPayload(item: ExpeditionDetails, viewerId: string) {
    const expedition = item.expedition;
    const isOwner = expedition.owner_id === viewerId;
    const progress = item.viewerProgress;
    const embed = new EmbedBuilder().setColor(expedition.status === "completed" ? EMBED_COLOURS.success : EMBED_COLOURS.primary)
      .setTitle("#" + expedition.id + " · " + expedition.title)
      .setDescription(expedition.description.slice(0, 1_500))
      .addFields(
        { name: "Status", value: expedition.status, inline: true },
        { name: "Stages", value: String(item.stageCount), inline: true },
        { name: "Participants", value: String(item.participantCount), inline: true },
      );
    if (expedition.team_mode !== "individual") {
      embed.addFields({ name: "Teams", value: item.teams.map(team =>
        team.name + " (#" + team.id + ") · " + team.member_count + " member(s) · " + team.status,
      ).join("\n").slice(0, 700) || "Teams will appear after publishing." });
    }
    for (const stage of item.stages.slice(0, isOwner ? 4 : 1)) {
      embed.addFields({
        name: "Stage " + stage.order + " · " + stage.title + (isOwner ? " (#" + stage.id + ")" : ""),
        value: stage.prompt.slice(0, 300) + (stage.opens_at ? "\nOpens: " + stage.opens_at : ""),
      });
    }
    if (progress?.status === "active") {
      embed.addFields({ name: "Your progress", value: "Stage " + progress.current_stage + " is unlocked.", inline: false });
    } else if (progress?.status === "completed") {
      embed.addFields({ name: "Your progress", value: "You have completed this expedition.", inline: false });
    }
    if (item.pendingDisputes.length) {
      embed.addFields({
        name: "Pending answer disputes",
        value: item.pendingDisputes.map(dispute => "#" + dispute.id + " · " + dispute.stage_title + " — " + dispute.reason).join("\n").slice(0, 700),
      });
    }
    const rows: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> = [];
    const buttons: ButtonBuilder[] = [];
    if (expedition.status === "draft" && isOwner) {
      buttons.push(
        new ButtonBuilder().setCustomId("expedition:add-stage:" + expedition.id).setLabel("Add stage").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("expedition:preview:" + expedition.id + ":0").setLabel("Preview").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("expedition:reorder:" + expedition.id).setLabel("Reorder").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("expedition:publish:" + expedition.id).setLabel("Publish").setStyle(ButtonStyle.Success),
      );
      if (item.stages.length) {
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder().setCustomId("expedition:stage-edit:" + expedition.id).setPlaceholder("Select a stage to edit")
            .addOptions(item.stages.slice(0, 25).map(stage => ({
              label: (stage.order + ". " + stage.title).slice(0, 100), value: stage.id,
            }))),
        ));
      }
    } else if (expedition.status === "open" && !progress) {
      if (expedition.team_mode === "versus" && item.teams.length) {
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder().setCustomId("expedition:team-join:" + expedition.id).setPlaceholder("Choose your team")
            .addOptions(item.teams.map(team => ({
              label: team.name.slice(0, 100), value: team.id,
              description: team.member_count + " member(s) · " + team.status,
            }))),
        ));
      } else {
        buttons.push(new ButtonBuilder().setCustomId("expedition:join:" + expedition.id).setLabel("Join expedition").setStyle(ButtonStyle.Primary));
      }
    } else if (expedition.status === "open" && progress?.status === "active") {
      const currentStage = item.stages.find(stage => stage.position === progress.current_stage);
      if (currentStage?.stage_type === "choice") {
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder().setCustomId("expedition:answer-choice:" + expedition.id).setPlaceholder("Choose your answer")
            .addOptions(currentStage.options.map(option => ({ label: option.label.slice(0, 100), value: option.key }))),
        ));
      } else {
        buttons.push(new ButtonBuilder().setCustomId("expedition:answer:" + expedition.id).setLabel("Submit answer").setStyle(ButtonStyle.Primary));
      }
      if (currentStage?.hint) buttons.push(new ButtonBuilder().setCustomId("expedition:hint:" + expedition.id).setLabel("Show hint").setStyle(ButtonStyle.Secondary));
      if (progress.last_incorrect_submission_id) {
        buttons.push(new ButtonBuilder().setCustomId("expedition:dispute:" + expedition.id + ":" + progress.last_incorrect_submission_id).setLabel("Dispute answer").setStyle(ButtonStyle.Secondary));
      }
    }
    if (isOwner && expedition.status === "open") {
      buttons.push(
        new ButtonBuilder().setCustomId("expedition:pause:" + expedition.id).setLabel("Pause").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("expedition:invite:" + expedition.id).setLabel("Invite").setStyle(ButtonStyle.Secondary),
      );
    } else if (isOwner && expedition.status === "paused") {
      buttons.push(new ButtonBuilder().setCustomId("expedition:resume:" + expedition.id).setLabel("Resume").setStyle(ButtonStyle.Secondary));
    }
    if (isOwner && !["completed", "cancelled"].includes(expedition.status)) {
      buttons.push(new ButtonBuilder().setCustomId("expedition:cancel:" + expedition.id).setLabel("Cancel").setStyle(ButtonStyle.Danger));
    }
    if (isOwner && expedition.status !== "draft" && !expedition.announcement_message_id) {
      buttons.push(new ButtonBuilder().setCustomId("expedition:announce:" + expedition.id).setLabel("Announce").setStyle(ButtonStyle.Secondary));
    }
    if (isOwner && item.stages.length && ["open", "paused"].includes(expedition.status)) {
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("expedition:stage-correction:" + expedition.id).setPlaceholder("Correct a published clue")
          .addOptions(item.stages.slice(0, 25).map(stage => ({
            label: (stage.order + ". " + stage.title).slice(0, 100), value: stage.id,
          }))),
      ));
    }
    if (isOwner && item.stages.length) {
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("expedition:stage-history:" + expedition.id).setPlaceholder("View a stage's revision history")
          .addOptions(item.stages.slice(0, 25).map(stage => ({
            label: (stage.order + ". " + stage.title).slice(0, 100), value: stage.id,
          }))),
      ));
    }
    if (buttons.length) rows.unshift(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(0, 5)));
    if (isOwner && item.pendingDisputes.length) {
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("expedition:dispute-review:" + expedition.id).setPlaceholder("Review an answer dispute")
          .addOptions(item.pendingDisputes.map(dispute => ({
            label: (dispute.stage_title + " · #" + dispute.id).slice(0, 100), value: dispute.id,
          }))),
      ));
    }
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("expedition:browse").setLabel("Back to list").setStyle(ButtonStyle.Secondary),
    ));
    return { embeds: [embed], components: rows.slice(0, 5) };
  }
}
