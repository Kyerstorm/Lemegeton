import {
  ActionRowBuilder, ThreadAutoArchiveDuration, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, FileUploadBuilder, LabelBuilder,
  MessageFlags, ModalBuilder, PermissionFlagsBits, SlashCommandBuilder, StringSelectMenuBuilder,
  TextInputBuilder, TextInputStyle, type ButtonInteraction, type ChatInputCommandInteraction, type Client,
  type ModalSubmitInteraction, type StringSelectMenuInteraction,
} from "discord.js";
import type { FeatureCommand } from "../../helpers/commands/command.js";
import { EMBED_COLOURS } from "../../helpers/embeds/core.js";
import { logger } from "../../helpers/runtime/logger.js";
import {
  addCouncilEvidence, advanceCouncilProposal, closeCouncilVoting, createCouncilProposal, getCouncilGuildSettings,
  getCouncilProposal, listCouncilProposals, mergeCouncilAmendments, reopenCouncilProposal,
  reviewCouncilAmendment, setCouncilAnnouncementMessage, setCouncilDiscussionThread, setCouncilEligibleRole, setCouncilGuildSettings,
  submitCouncilAmendment, submitCouncilDiscussion, submitCouncilVote, verifyCouncilReceipt,
} from "../../helpers/community/council.js";

function councilModal(
  customId: string,
  title: string,
  fields: Array<{ id: string; label: string; paragraph?: boolean; required?: boolean; max?: number; value?: string }>,
): ModalBuilder {
  const result = new ModalBuilder().setCustomId(customId).setTitle(title.slice(0, 45));
  for (const field of fields.slice(0, 5)) {
    const input = new TextInputBuilder().setCustomId(field.id).setLabel(field.label.slice(0, 45))
      .setStyle(field.paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setMaxLength(field.max ?? 200).setRequired(field.required ?? false)
      .setPlaceholder(field.required ? "Required" : "Optional");
    if (field.value) input.setValue(field.value.slice(0, field.max ?? 200));
    result.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));
  }
  return result;
}

function memberRoleIds(
  interaction: ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction,
): string[] {
  const roles = interaction.member?.roles;
  return !roles ? [] : Array.isArray(roles) ? roles : [...roles.cache.keys()];
}

function isManager(
  interaction: ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction | ChatInputCommandInteraction,
): boolean {
  return Boolean(
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
    || interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)
    || interaction.memberPermissions?.has(PermissionFlagsBits.Administrator),
  );
}

function parseProposalSettings(raw: string): {
  method: "single" | "multiple" | "ranked"; quorum: number; maxChoices?: number; secretBallot: boolean;
} {
  const value = raw.trim().toLowerCase();
  const methodMatch = value.match(/\b(single|multiple|ranked)\b/);
  const quorumMatch = value.match(/\bquorum\s*[:=]\s*(\d+)\b/);
  const maxMatch = value.match(/\bmax(?:_choices)?\s*[:=]\s*(\d+)\b/);
  const method = (methodMatch?.[1] ?? "single") as "single" | "multiple" | "ranked";
  const quorum = quorumMatch ? Number(quorumMatch[1]) : 0;
  const maxChoices = maxMatch ? Number(maxMatch[1]) : undefined;
  if (!Number.isSafeInteger(quorum) || quorum < 0 || quorum > 10_000) {
    throw new Error("Quorum must be a whole number between 0 and 10000.");
  }
  if (maxChoices !== undefined && (!Number.isSafeInteger(maxChoices) || maxChoices < 1 || maxChoices > 10)) {
    throw new Error("Maximum choices must be a whole number between 1 and 10.");
  }
  return { method, quorum, ...(maxChoices === undefined ? {} : { maxChoices }), secretBallot: /\b(secret|private)\b/.test(value) };
}

type CouncilAnnouncementChannel = Extract<
  Awaited<ReturnType<Client["channels"]["fetch"]>>,
  { type: ChannelType.GuildText | ChannelType.GuildAnnouncement }
>;

function isCouncilAnnouncementChannel(channel: unknown): channel is CouncilAnnouncementChannel {
  return Boolean(channel && typeof channel === "object" && "type" in channel
    && (channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement));
}

function councilAnnouncementPayload(item: NonNullable<Awaited<ReturnType<typeof getCouncilProposal>>>) {
  const proposal = item.proposal;
  const embed = new EmbedBuilder()
    .setColor(proposal.status === "passed" ? EMBED_COLOURS.success : EMBED_COLOURS.primary)
    .setTitle("#" + proposal.id + " · " + proposal.title.slice(0, 220))
    .setDescription(proposal.description.slice(0, 3_500))
    .addFields(
      { name: "Status", value: proposal.status, inline: true },
      { name: "Voting method", value: proposal.voting_method === "ranked" ? "Ranked choice · instant runoff" : proposal.voting_method, inline: true },
      { name: "Quorum", value: String(proposal.quorum), inline: true },
      { name: "Eligible voters", value: proposal.eligible_role_id ? "Members with <@&" + proposal.eligible_role_id + ">" : "All server members", inline: true },
      {
        name: "Ballot privacy",
        value: proposal.secret_ballot === 1
          ? "Choices are encrypted at rest. The operator holding the key can decrypt them; this is not end-to-end anonymity."
          : "Public ballot: voter identity is linked to the stored choice.",
        inline: false,
      },
      {
        name: "Ballot options",
        value: item.ballots.map((option, index) => (index + 1) + ". " + option.option_label).join("\n").slice(0, 1_000),
        inline: false,
      },
    );

  if (proposal.status === "voting" && proposal.ends_at) {
    const end = new Date(proposal.ends_at).getTime();
    embed.addFields({
      name: "Voting deadline",
      value: Number.isFinite(end) ? "<t:" + Math.floor(end / 1_000) + ":F> (<t:" + Math.floor(end / 1_000) + ":R>)" : "Deadline unavailable",
      inline: false,
    });
  }
  if (proposal.discussion_thread_id) {
    embed.addFields({
      name: "Public discussion",
      value: "[Open deliberation thread](https://discord.com/channels/" + proposal.guild_id + "/" + proposal.discussion_thread_id + ")",
    });
  }

  if (proposal.status === "passed" || proposal.status === "failed") {
    if (proposal.voting_method === "ranked") {
      const optionNumbers = new Map(item.ballots.map((option, index) => [option.option_key, index + 1]));
      if (item.rounds.length) {
        for (const round of item.rounds) {
          const counts = round.counts.map(option => "#" + (optionNumbers.get(option.option_key) ?? "?") + ": " + option.votes).join(" · ");
          const outcome = round.winner_option_key
            ? "Winner: option #" + (optionNumbers.get(round.winner_option_key) ?? "?")
            : round.eliminated_option_key
              ? "Eliminated: option #" + (optionNumbers.get(round.eliminated_option_key) ?? "?")
              : round.tied_option_keys.length
                ? "Tie for elimination: " + round.tied_option_keys.map(key => "#" + (optionNumbers.get(key) ?? "?")).join(", ")
                : "No active preferences remain";
          embed.addFields({
            name: "Instant runoff · Round " + round.round,
            value: (round.active_votes + " active · " + round.exhausted_votes + " exhausted\n" + counts + "\n" + outcome).slice(0, 1_024),
          });
        }
      } else {
        embed.addFields({ name: "Instant-runoff result", value: "No ranked ballots were recorded." });
      }
    } else {
      embed.addFields({
        name: "Final tally",
        value: item.tally.map(entry => "**" + entry.option_label + "** · " + entry.votes).join("\n").slice(0, 1_000)
          || "No ballots recorded.",
      });
    }
    embed.addFields({
      name: "Outcome",
      value: (proposal.status === "passed" ? "Passed" : "Failed")
        + " · " + proposal.vote_count + " ballot(s) submitted against a quorum of " + proposal.quorum + ".",
    });
  } else if (proposal.status === "cancelled") {
    embed.addFields({ name: "Outcome", value: "Cancelled by a server moderator. The reason is available in the proposal audit history." });
  }

  embed.setFooter({
    text: proposal.status === "passed" || proposal.status === "failed"
      ? "Final aggregate results · Individual voter identities are not published"
      : "Proposal details and controls are available through the button below",
  });
  return {
    embeds: [embed],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("council:public-view:" + proposal.id)
        .setLabel("Open proposal").setStyle(ButtonStyle.Primary),
    )],
    allowedMentions: { parse: [] },
  };
}

export async function updateCouncilAnnouncement(
  client: Client,
  guildId: string,
  proposalId: string,
  targetChannelId?: string,
  actorId?: string,
  canModerate = false,
): Promise<boolean> {
  const item = await getCouncilProposal(guildId, proposalId);
  if (!item) return false;
  const publisherId = actorId ?? client.user?.id;
  if (!publisherId) throw new Error("The current publisher identity is unavailable.");
  const announcementChannelId = item.proposal.announcement_channel_id;
  const channelIds = [...new Set([announcementChannelId, targetChannelId].filter((value): value is string => Boolean(value)))];
  let channel: Extract<Awaited<ReturnType<Client["channels"]["fetch"]>>, { type: ChannelType.GuildText | ChannelType.GuildAnnouncement }> | null = null;
  for (const channelId of channelIds) {
    const candidate = await client.channels.fetch(channelId).catch(() => null);
    if (candidate?.type === ChannelType.GuildText || candidate?.type === ChannelType.GuildAnnouncement) {
      channel = candidate;
      break;
    }
  }
  if (!channel) return false;

  const payload = councilAnnouncementPayload(item);
  if (announcementChannelId === channel.id && item.proposal.announcement_message_id) {
    const existing = await channel.messages.fetch(item.proposal.announcement_message_id).catch(() => null);
    if (existing) {
      await existing.edit(payload);
      return true;
    }
  }

  const message = await channel.send(payload);
  await setCouncilAnnouncementMessage({
    guildId,
    proposalId,
    actorId: publisherId,
    canModerate: actorId === undefined || canModerate,
    channelId: channel.id,
    messageId: message.id,
  });
  return true;
}

async function refreshCouncilAnnouncement(
  client: Client,
  guildId: string,
  proposalId: string,
  actorId: string,
  canModerate: boolean,
): Promise<void> {
  try {
    await updateCouncilAnnouncement(client, guildId, proposalId, undefined, actorId, canModerate);
  } catch (error) {
    logger.warn("Council public announcement could not be synchronized", {
      guildId,
      proposalId,
      reason: error instanceof Error ? error.message : "Unknown announcement synchronization error",
    });
  }
}

export class CouncilCommand implements FeatureCommand {
  readonly data = new SlashCommandBuilder()
    .setName("council")
    .setDescription("Create guild proposals, deliberate on amendments and hold accountable votes.");

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guildId) {
      await interaction.reply({ content: "Council proposals are available inside a server.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.reply({ ...this.homePayload(isManager(interaction)), flags: MessageFlags.Ephemeral });
  }

  async handleButton(interaction: ButtonInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("council:")) return false;
    const [, action, proposalId, argument] = interaction.customId.split(":");
    if (!interaction.guildId) {
      await interaction.reply({ content: "Council proposals are available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    const canModerate = isManager(interaction);

    if (action === "home") {
      await interaction.update(this.homePayload(canModerate));
      return true;
    }
    if (action === "settings") {
      if (!canModerate) {
        await interaction.reply({ content: "Only a server manager can configure Council role gates.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const settings = await getCouncilGuildSettings(interaction.guildId);
      await interaction.showModal(councilModal("council:settings-submit", "Council role gates", [
        { id: "proposer", label: "Proposer role ID (blank = everyone)", value: settings.proposer_role_id ?? "", max: 20 },
        { id: "deliberator", label: "Deliberator role ID (blank = everyone)", value: settings.deliberator_role_id ?? "", max: 20 },
        { id: "amender", label: "Amender role ID (blank = everyone)", value: settings.amender_role_id ?? "", max: 20 },
        { id: "voter", label: "Default voter role ID (blank = everyone)", value: settings.voter_role_id ?? "", max: 20 },
      ]));
      return true;
    }
    if (action === "create") {
      const modal = councilModal("council:create-submit", "Create a proposal", [
        { id: "title", label: "Proposal title", required: true, max: 180 },
        { id: "description", label: "Context and proposal details", required: true, paragraph: true, max: 2_000 },
        { id: "options", label: "Ballot options, one per line (2–10)", required: true, paragraph: true, max: 700 },
        { id: "settings", label: "single/multiple/ranked; quorum=3; max=2; secret", max: 100 },
      ]);
      modal.addLabelComponents(new LabelBuilder()
        .setLabel("Evidence attachments (optional)")
        .setDescription("Up to five public PNG, JPEG, WebP, PDF or text files; uploaded files are published to the current channel.")
        .setFileUploadComponent(new FileUploadBuilder().setCustomId("attachments").setMinValues(0).setMaxValues(5).setRequired(false)));
      await interaction.showModal(modal);
      return true;
    }
    if (action === "browse") {
      await interaction.deferUpdate();
      await interaction.editReply(await this.browsePayload(interaction.guildId));
      return true;
    }
    if (!proposalId) return false;
    const item = await getCouncilProposal(interaction.guildId, proposalId);
    if (!item) {
      await interaction.reply({ content: "That proposal was not found in this server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    const owner = item.proposal.owner_id === interaction.user.id;

    if (action === "public-view") {
      await interaction.reply({ ...this.proposalPayload(item, interaction.user.id, canModerate), flags: MessageFlags.Ephemeral });
      return true;
    }
    if (action === "publish") {
      if (!owner && !canModerate) {
        await interaction.reply({ content: "Only the proposal owner or a server moderator can publish its public announcement.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const published = await updateCouncilAnnouncement(interaction.client, interaction.guildId, proposalId, interaction.channelId ?? undefined, interaction.user.id, canModerate);
      await interaction.reply({
        content: published ? "The public proposal announcement has been published or refreshed." : "Open this proposal from a server text or announcement channel where Lemegeton can send messages, then try again.",
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    if (action === "view") {
      await interaction.update(this.proposalPayload(item, interaction.user.id, canModerate));
      return true;
    }
    if (action === "verify") {
      await interaction.showModal(councilModal("council:verify-submit:" + proposalId, "Verify ballot receipt", [
        { id: "receipt", label: "32-character ballot receipt", required: true, max: 32 },
      ]));
      return true;
    }
    if (action === "rank") {
      if (item.proposal.status !== "voting" || item.proposal.voting_method !== "ranked") {
        await interaction.reply({ content: "This proposal is not accepting a ranked ballot.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(councilModal("council:rank-submit:" + proposalId, "Rank your preferences", [
        { id: "ranking", label: "Option numbers, best first", required: true, max: 60 },
      ]));
      return true;
    }
    if (action === "eligibility") {
      if (!owner || item.proposal.status !== "review") {
        await interaction.reply({ content: "Only the proposal owner can configure voter eligibility during review.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(councilModal("council:eligibility-submit:" + proposalId, "Configure voter eligibility", [
        { id: "role", label: "Eligible role ID (blank allows all members)", max: 20 },
      ]));
      return true;
    }
    if (action === "amend") {
      if (item.proposal.status !== "deliberation") {
        await interaction.reply({ content: "Amendments are accepted only during deliberation.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(councilModal("council:amend-submit:" + proposalId, "Suggest an amendment", [
        { id: "amendment", label: "Proposed amendment", required: true, paragraph: true, max: 1_000 },
      ]));
      return true;
    }
    if (action === "discussion") {
      if (item.proposal.status !== "deliberation") {
        await interaction.reply({ content: "Discussion notes are accepted only during deliberation.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(councilModal("council:discussion-submit:" + proposalId, "Add a discussion note", [
        { id: "message", label: "Discussion note", required: true, paragraph: true, max: 1_000 },
      ]));
      return true;
    }
    if (action === "evidence") {
      if ((!owner && !canModerate) || !["review", "deliberation"].includes(item.proposal.status)) {
        await interaction.reply({ content: "Only the proposal owner or a server moderator can add evidence during review or deliberation.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const modal = councilModal("council:evidence-submit:" + proposalId, "Add proposal evidence", [
        { id: "links", label: "HTTPS evidence links, one per line", paragraph: true, max: 2_500 },
      ]);
      modal.addLabelComponents(new LabelBuilder()
        .setLabel("Evidence attachments (optional)")
        .setDescription("Up to five public PNG, JPEG, WebP, PDF or text files; uploaded files are published to the current channel.")
        .setFileUploadComponent(new FileUploadBuilder().setCustomId("attachments").setMinValues(0).setMaxValues(5).setRequired(false)));
      await interaction.showModal(modal);
      return true;
    }

    if (action === "create-thread") {
      if (!owner || item.proposal.status !== "deliberation") {
        await interaction.reply({ content: "Only the proposal owner can create its thread during deliberation.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.deferUpdate();
      try {
        await this.createDiscussionThread(interaction, proposalId, item.proposal.title);
        await refreshCouncilAnnouncement(interaction.client, interaction.guildId, proposalId, interaction.user.id, isManager(interaction));
        const refreshed = await getCouncilProposal(interaction.guildId, proposalId);
        await interaction.editReply(this.proposalPayload(refreshed ?? item, interaction.user.id, canModerate));
      } catch (error) {
        await interaction.editReply(this.proposalPayload(item, interaction.user.id, canModerate));
        await interaction.followUp({
          content: error instanceof Error ? error.message : "The public discussion thread could not be created.",
          flags: MessageFlags.Ephemeral,
        });
      }
      return true;
    }
    if (action === "accept-amendment" || action === "reject-amendment") {
      if ((!owner && !canModerate) || !argument) {
        await interaction.reply({ content: "Only the proposal owner or a server moderator can review amendments.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(councilModal(
        "council:review-submit:" + proposalId + ":" + argument + ":" + (action === "accept-amendment" ? "accept" : "reject"),
        action === "accept-amendment" ? "Accept amendment" : "Reject amendment",
        [{ id: "reason", label: "Review reason (required)", required: true, paragraph: true, max: 500 }],
      ));
      return true;
    }
    if (action === "merge") {
      if ((!owner && !canModerate) || item.proposal.status !== "deliberation") {
        await interaction.reply({ content: "Only the proposal owner or a server moderator can merge amendments during deliberation.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(councilModal("council:merge-submit:" + proposalId, "Merge amendments", [
        { id: "ids", label: "Pending amendment IDs (comma-separated)", required: true, max: 100 },
        { id: "text", label: "Complete merged proposal text", required: true, paragraph: true, max: 2_000 },
        { id: "reason", label: "Merge reason (required)", required: true, paragraph: true, max: 500 },
      ]));
      return true;
    }
    if (action === "deliberation" || action === "freeze") {
      if (!owner) {
        await interaction.reply({ content: "Only the proposal owner can change its phase.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.deferUpdate();
      try {
        await advanceCouncilProposal({
          guildId: interaction.guildId, proposalId, ownerId: interaction.user.id,
          action: action === "deliberation" ? "deliberation" : "freeze",
        });
        if (action === "deliberation") {
          try {
            await this.createDiscussionThread(interaction, proposalId, item.proposal.title);
          } catch {
            // The phase change is durable; the owner can retry thread creation from the proposal view.
          }
        } else if (item.proposal.discussion_thread_id) {
          const thread = await interaction.client.channels.fetch(item.proposal.discussion_thread_id).catch(() => null);
          if (thread?.isThread()) {
            await thread.setLocked(true).catch(() => undefined);
            await thread.setArchived(true).catch(() => undefined);
          }
        }
        await refreshCouncilAnnouncement(interaction.client, interaction.guildId, proposalId, interaction.user.id, isManager(interaction));
        const refreshed = await getCouncilProposal(interaction.guildId, proposalId);
        await interaction.editReply(this.proposalPayload(refreshed ?? item, interaction.user.id, canModerate));
      } catch (error) {
        await interaction.editReply(this.proposalPayload(item, interaction.user.id, canModerate));
        await interaction.followUp({
          content: error instanceof Error ? error.message : "The proposal phase could not be changed.",
          flags: MessageFlags.Ephemeral,
        });
      }
      return true;
    }
    if (action === "start-voting") {
      if (!owner) {
        await interaction.reply({ content: "Only the proposal owner can start voting.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(councilModal("council:start-submit:" + proposalId, "Start the voting period", [
        { id: "duration", label: "Duration in minutes (1–10080)", required: true, max: 5 },
      ]));
      return true;
    }
    if (action === "close-voting") {
      if (!owner && !canModerate) {
        await interaction.reply({ content: "Only the proposal owner or a moderator can close voting.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(councilModal("council:close-submit:" + proposalId, "Close voting", [
        { id: "reason", label: "Reason for closing (required)", required: true, paragraph: true, max: 500 },
      ]));
      return true;
    }
    if (action === "cancel") {
      if (!canModerate) {
        await interaction.reply({ content: "Only a server moderator can cancel a proposal.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(councilModal("council:cancel-submit:" + proposalId, "Cancel proposal", [
        { id: "reason", label: "Cancellation reason (required)", required: true, paragraph: true, max: 500 },
      ]));
      return true;
    }
    if (action === "reopen") {
      if (!canModerate) {
        await interaction.reply({ content: "Only a server moderator can reopen a proposal.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(councilModal("council:reopen-submit:" + proposalId, "Reopen proposal", [
        { id: "reason", label: "Reopening reason (required)", required: true, paragraph: true, max: 500 },
      ]));
      return true;
    }
    return false;
  }

  async handleSelect(interaction: StringSelectMenuInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("council:")) return false;
    if (!interaction.guildId) {
      await interaction.reply({ content: "Council proposals are available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    if (interaction.customId.startsWith("council:amendment-list:")) {
      const proposalId = interaction.customId.slice("council:amendment-list:".length);
      const amendmentId = interaction.values[0];
      const item = await getCouncilProposal(interaction.guildId, proposalId);
      const amendment = item?.amendments.find(entry => entry.id === amendmentId);
      if (!item || !amendment || amendment.status !== "pending") {
        await interaction.reply({ content: "That amendment is no longer pending.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (item.proposal.owner_id !== interaction.user.id && !isManager(interaction)) {
        await interaction.reply({ content: "Only the proposal owner or a server moderator can review amendments.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.reply({
        content: "Review amendment **#" + amendment.id + "** by <@" + amendment.author_id + ">:\n" + amendment.amendment,
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId("council:accept-amendment:" + proposalId + ":" + amendmentId)
            .setLabel("Accept amendment").setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId("council:reject-amendment:" + proposalId + ":" + amendmentId)
            .setLabel("Reject amendment").setStyle(ButtonStyle.Danger),
        )],
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    if (interaction.customId === "council:proposal-list") {
      const id = interaction.values[0];
      const item = id ? await getCouncilProposal(interaction.guildId, id) : null;
      if (!item) {
        await interaction.reply({ content: "That proposal is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(this.proposalPayload(item, interaction.user.id, isManager(interaction)));
      return true;
    }
    if (interaction.customId.startsWith("council:vote:")) {
      if (interaction.user.bot) {
        await interaction.reply({ content: "Bot accounts cannot vote.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const proposalId = interaction.customId.slice("council:vote:".length);
      try {
        const receipt = await submitCouncilVote({
          guildId: interaction.guildId,
          proposalId,
          voterId: interaction.user.id,
          choices: interaction.values,
          memberRoleIds: memberRoleIds(interaction),
        });
        const item = await getCouncilProposal(interaction.guildId, proposalId);
        const privacyNotice = item?.proposal.secret_ballot === 1
          ? " Your identity ledger is separate from the encrypted ballot choices. The operator holding the key can decrypt the tally; this is not end-to-end anonymity."
          : " Your voter ID is associated with the ballot to prevent duplicate voting.";
        await interaction.reply({
          content: "Your ballot was recorded. Receipt: " + receipt + ". Keep it for reference." + privacyNotice,
          flags: MessageFlags.Ephemeral,
        });
      } catch (error) {
        await interaction.reply({
          content: error instanceof Error ? error.message : "Your ballot could not be recorded.",
          flags: MessageFlags.Ephemeral,
        });
      }
      return true;
    }
    return false;
  }

  async handleModal(interaction: ModalSubmitInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("council:")) return false;
    if (!interaction.guildId) {
      await interaction.reply({ content: "Council proposals are available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }

    try {
      if (interaction.customId === "council:settings-submit") {
        if (!isManager(interaction) || !interaction.guild) {
          throw new Error("Only a server manager can configure Council role gates.");
        }
        const roles = {
          proposerRoleId: interaction.fields.getTextInputValue("proposer").trim() || null,
          deliberatorRoleId: interaction.fields.getTextInputValue("deliberator").trim() || null,
          amenderRoleId: interaction.fields.getTextInputValue("amender").trim() || null,
          voterRoleId: interaction.fields.getTextInputValue("voter").trim() || null,
        };
        for (const roleId of Object.values(roles)) {
          if (!roleId) continue;
          if (!/^\d{17,20}$/.test(roleId)) throw new Error("Every configured role must use a valid Discord role ID.");
          const role = await interaction.guild.roles.fetch(roleId).catch(() => null);
          if (!role || role.guild.id !== interaction.guildId) throw new Error("A configured role could not be found in this server.");
        }
        await setCouncilGuildSettings({
          guildId: interaction.guildId,
          actorId: interaction.user.id,
          canModerate: true,
          ...roles,
        });
        await interaction.reply({ content: "Council role gates have been saved for this server.", flags: MessageFlags.Ephemeral });
        return true;
      }

      const [, action, proposalId, amendmentId, decision] = interaction.customId.split(":");
      if (action === "create-submit") {
        const rawOptions = interaction.fields.getTextInputValue("options")
          .split(/\r?\n/).map(value => value.trim()).filter(Boolean);
        const settings = parseProposalSettings(interaction.fields.getTextInputValue("settings"));
        const attachments = [...(interaction.fields.getUploadedFiles("attachments")?.values() ?? [])];
        if (attachments.length > 5) throw new Error("A proposal can include up to five evidence attachments.");
        const allowedTypes = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf", "text/plain"]);
        let totalBytes = 0;
        for (const attachment of attachments) {
          const contentType = attachment.contentType?.split(";")[0] ?? "";
          if (!allowedTypes.has(contentType)) {
            throw new Error("Evidence files must be PNG, JPEG, WebP, PDF or plain text.");
          }
          if (attachment.size < 1 || attachment.size > 10 * 1024 * 1024) {
            throw new Error("Each evidence attachment must be 10 MB or smaller.");
          }
          totalBytes += attachment.size;
        }
        if (totalBytes > 25 * 1024 * 1024) throw new Error("Evidence attachments must total 25 MB or less.");
        const evidenceChannel = isCouncilAnnouncementChannel(interaction.channel) ? interaction.channel : null;
        if (attachments.length && !evidenceChannel) {
          throw new Error("Open /council in a server text or announcement channel to publish evidence attachments.");
        }

        const id = await createCouncilProposal({
          guildId: interaction.guildId,
          ownerId: interaction.user.id,
          title: interaction.fields.getTextInputValue("title"),
          description: interaction.fields.getTextInputValue("description"),
          options: rawOptions,
          votingMethod: settings.method,
          quorum: settings.quorum,
          maxChoices: settings.maxChoices,
          secretBallot: settings.secretBallot,
          memberRoleIds: memberRoleIds(interaction),
        });
        let attachmentNotice = "";
        if (attachments.length && evidenceChannel) {
          try {
            const published = await evidenceChannel.send({
              content: "Public evidence attachments for Council proposal #" + id + ".",
              files: attachments.map(file => ({ attachment: file.url, name: file.name })),
              allowedMentions: { parse: [] },
            });
            const evidenceUrls = [...published.attachments.values()].map(file => file.url);
            await addCouncilEvidence({
              guildId: interaction.guildId,
              proposalId: id,
              addedBy: interaction.user.id,
              sources: evidenceUrls,
            });
            attachmentNotice = " " + evidenceUrls.length + " evidence attachment(s) were published in this channel.";
          } catch {
            attachmentNotice = " The proposal was created, but the evidence files could not be published. Open it and use Add evidence to retry.";
          }
        }
        let announcementNotice = "";
        if (evidenceChannel
          && (evidenceChannel.type === ChannelType.GuildText || evidenceChannel.type === ChannelType.GuildAnnouncement)) {
          try {
            const published = await updateCouncilAnnouncement(interaction.client, interaction.guildId, id, evidenceChannel.id, interaction.user.id, isManager(interaction));
            announcementNotice = published
              ? " A public proposal announcement is live in this channel."
              : " The public announcement could not be published in this channel.";
          } catch (error) {
            logger.warn("Council proposal was created but its public announcement failed", {
              guildId: interaction.guildId,
              proposalId: id,
              reason: error instanceof Error ? error.message : "Unknown announcement error",
            });
            announcementNotice = " The proposal was created, but its public announcement could not be published. Open it from a server text channel and use Publish / refresh public post.";
          }
        } else {
          announcementNotice = " The proposal was created, but this channel cannot host a public announcement. Open it from a server text or announcement channel and publish it there.";
        }
        await interaction.reply({
          content: "Proposal **#" + id + "** created in review." + attachmentNotice + announcementNotice
            + " Its public discussion thread becomes available when deliberation begins.",
          components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("council:view:" + id).setLabel("Open proposal").setStyle(ButtonStyle.Primary),
          )],
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (!proposalId) return false;

      if (action === "eligibility-submit") {
        const rawRoleId = interaction.fields.getTextInputValue("role").trim();
        if (rawRoleId) {
          if (!/^\d{17,20}$/.test(rawRoleId)) throw new Error("Enter a valid Discord role ID, or leave the field blank for all members.");
          const role = await interaction.guild?.roles.fetch(rawRoleId).catch(() => null);
          if (!role || role.guild.id !== interaction.guildId) throw new Error("That role could not be found in this server.");
        }
        await setCouncilEligibleRole({
          guildId: interaction.guildId,
          proposalId,
          ownerId: interaction.user.id,
          roleId: rawRoleId || null,
        });
        await refreshCouncilAnnouncement(interaction.client, interaction.guildId, proposalId, interaction.user.id, isManager(interaction));
        await interaction.reply({
          content: rawRoleId
            ? "Voter eligibility is now limited to <@&" + rawRoleId + "> and is rechecked when each ballot is submitted."
            : "Voter eligibility is open to all server members.",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (action === "verify-submit") {
        const receipt = interaction.fields.getTextInputValue("receipt").trim();
        const valid = await verifyCouncilReceipt({
          guildId: interaction.guildId,
          proposalId,
          voterId: interaction.user.id,
          receipt,
        });
        await interaction.reply({
          content: valid
            ? "Receipt verified. A ballot was recorded for your account in this proposal."
            : "Receipt not verified. Check that you entered the receipt for this proposal and your current server account.",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (action === "rank-submit") {
        const item = await getCouncilProposal(interaction.guildId, proposalId);
        if (!item || item.proposal.voting_method !== "ranked") {
          throw new Error("This proposal is not using ranked-choice voting.");
        }
        const entries = interaction.fields.getTextInputValue("ranking").split(/[,\s]+/).filter(Boolean);
        const positions = entries.map(value => Number(value));
        if (!entries.length || entries.some(value => !/^\d{1,2}$/.test(value))
          || new Set(positions).size !== positions.length
          || positions.some(value => value < 1 || value > item.ballots.length)) {
          throw new Error("Enter distinct option numbers from 1 to " + item.ballots.length + ", separated by commas.");
        }
        const receipt = await submitCouncilVote({
          guildId: interaction.guildId,
          proposalId,
          voterId: interaction.user.id,
          choices: positions.map(position => item.ballots[position - 1]!.option_key),
          memberRoleIds: memberRoleIds(interaction),
        });
        await interaction.reply({
          content: "Your ranked ballot was recorded. Receipt: " + receipt
            + ". Voter identity checks are separate from ballot preferences only when secret ballot mode is enabled.",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (action === "evidence-submit") {
        const links = interaction.fields.getTextInputValue("links")
          .split(/\r?\n/).map(value => value.trim()).filter(Boolean);
        const attachments = [...(interaction.fields.getUploadedFiles("attachments")?.values() ?? [])];
        if (!links.length && !attachments.length) throw new Error("Add at least one HTTPS link or evidence attachment.");
        if (attachments.length > 5) throw new Error("A proposal can include up to five evidence attachments.");
        const item = await getCouncilProposal(interaction.guildId, proposalId);
        if (!item || !["review", "deliberation"].includes(item.proposal.status)) {
          throw new Error("Evidence can only be added during review or deliberation.");
        }
        if (item.proposal.owner_id !== interaction.user.id && !isManager(interaction)) {
          throw new Error("Only the proposal owner or a server moderator can add evidence.");
        }
        if (item.evidence.length + links.length + attachments.length > 5) {
          throw new Error("A proposal can contain at most five evidence links or attachments.");
        }
        const allowedTypes = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf", "text/plain"]);
        let totalBytes = 0;
        for (const attachment of attachments) {
          const contentType = attachment.contentType?.split(";")[0] ?? "";
          if (!allowedTypes.has(contentType)) throw new Error("Evidence files must be PNG, JPEG, WebP, PDF or plain text.");
          if (attachment.size < 1 || attachment.size > 10 * 1024 * 1024) throw new Error("Each evidence attachment must be 10 MB or smaller.");
          totalBytes += attachment.size;
        }
        if (totalBytes > 25 * 1024 * 1024) throw new Error("Evidence attachments must total 25 MB or less.");
        const evidenceChannel = isCouncilAnnouncementChannel(interaction.channel) ? interaction.channel : null;
        if (attachments.length && !evidenceChannel) {
          throw new Error("Open /council in a server text or announcement channel to publish evidence attachments.");
        }
        let attachmentUrls: string[] = [];
        if (attachments.length && evidenceChannel) {
          const published = await evidenceChannel.send({
            content: "Additional public evidence for Council proposal #" + proposalId + ".",
            files: attachments.map(file => ({ attachment: file.url, name: file.name })),
            allowedMentions: { parse: [] },
          });
          attachmentUrls = [...published.attachments.values()].map(file => file.url);
        }
        const added = await addCouncilEvidence({
          guildId: interaction.guildId,
          proposalId,
          addedBy: interaction.user.id,
          sources: [...links, ...attachmentUrls],
          canModerate: isManager(interaction),
        });
        await interaction.reply({
          content: added + " evidence item(s) added to proposal #" + proposalId + ".",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (action === "discussion-submit") {
        const note = interaction.fields.getTextInputValue("message");
        const id = await submitCouncilDiscussion({
          guildId: interaction.guildId,
          proposalId,
          authorId: interaction.user.id,
          message: note,
          memberRoleIds: memberRoleIds(interaction),
        });
        const item = await getCouncilProposal(interaction.guildId, proposalId);
        if (item?.proposal.discussion_thread_id) {
          const thread = await interaction.client.channels.fetch(item.proposal.discussion_thread_id).catch(() => null);
          if (thread?.isThread()) {
            await thread.send({
              content: "Discussion note by <@" + interaction.user.id + ">:\n" + note,
              allowedMentions: { parse: [] },
            }).catch(() => undefined);
          }
        }
        await interaction.reply({ content: "Discussion note #" + id + " was recorded.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (action === "amend-submit") {
        const id = await submitCouncilAmendment({
          guildId: interaction.guildId,
          proposalId,
          authorId: interaction.user.id,
          amendment: interaction.fields.getTextInputValue("amendment"),
          memberRoleIds: memberRoleIds(interaction),
        });
        await interaction.reply({
          content: "Amendment #" + id + " submitted for review. The proposal owner or a server moderator must accept, reject or merge it with a reason.",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (action === "review-submit" && amendmentId && (decision === "accept" || decision === "reject")) {
        await reviewCouncilAmendment({
          guildId: interaction.guildId,
          proposalId,
          amendmentId,
          reviewerId: interaction.user.id,
          accept: decision === "accept",
          note: interaction.fields.getTextInputValue("reason"),
          canModerate: isManager(interaction),
        });
        await refreshCouncilAnnouncement(interaction.client, interaction.guildId, proposalId, interaction.user.id, isManager(interaction));
        await interaction.reply({
          content: "Amendment #" + amendmentId + " was " + (decision === "accept" ? "accepted." : "rejected."),
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (action === "merge-submit") {
        const ids = interaction.fields.getTextInputValue("ids").split(/[,\s]+/).filter(Boolean);
        const mergeId = await mergeCouncilAmendments({
          guildId: interaction.guildId,
          proposalId,
          reviewerId: interaction.user.id,
          amendmentIds: ids,
          mergedText: interaction.fields.getTextInputValue("text"),
          reason: interaction.fields.getTextInputValue("reason"),
          canModerate: isManager(interaction),
        });
        await refreshCouncilAnnouncement(interaction.client, interaction.guildId, proposalId, interaction.user.id, isManager(interaction));
        await interaction.reply({
          content: "Amendments were merged into proposal revision #" + mergeId + ". The full replacement text and reason are in the audit history.",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (action === "start-submit") {
        const rawDuration = interaction.fields.getTextInputValue("duration").trim();
        if (!/^\d{1,5}$/.test(rawDuration)) throw new Error("Enter a whole number of minutes between 1 and 10080.");
        const duration = Number(rawDuration);
        await advanceCouncilProposal({
          guildId: interaction.guildId,
          proposalId,
          ownerId: interaction.user.id,
          action: "start-voting",
          durationMinutes: duration,
        });
        await refreshCouncilAnnouncement(interaction.client, interaction.guildId, proposalId, interaction.user.id, isManager(interaction));
        await interaction.reply({
          content: "Voting is open for " + duration + " minute(s). Each server account may cast one ballot.",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (action === "close-submit") {
        const result = await closeCouncilVoting({
          guildId: interaction.guildId,
          proposalId,
          actorId: interaction.user.id,
          canModerate: isManager(interaction),
          reason: interaction.fields.getTextInputValue("reason"),
        });
        await refreshCouncilAnnouncement(interaction.client, interaction.guildId, proposalId, interaction.user.id, isManager(interaction));
        const closed = await getCouncilProposal(interaction.guildId, proposalId);
        if (closed?.proposal.discussion_thread_id) {
          const thread = await interaction.client.channels.fetch(closed.proposal.discussion_thread_id).catch(() => null);
          if (thread?.isThread()) {
            await thread.setLocked(true).catch(() => undefined);
            await thread.setArchived(true).catch(() => undefined);
          }
        }
        await interaction.reply({
          content: "Voting closed: **" + result.status.toUpperCase() + "** · " + result.votes
            + " vote(s) · quorum " + result.quorum + ". The result is now available in the proposal.",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (action === "cancel-submit") {
        await advanceCouncilProposal({
          guildId: interaction.guildId,
          proposalId,
          ownerId: interaction.user.id,
          action: "cancel",
          canModerate: isManager(interaction),
          reason: interaction.fields.getTextInputValue("reason"),
        });
        await refreshCouncilAnnouncement(interaction.client, interaction.guildId, proposalId, interaction.user.id, isManager(interaction));
        const cancelled = await getCouncilProposal(interaction.guildId, proposalId);
        if (cancelled?.proposal.discussion_thread_id) {
          const thread = await interaction.client.channels.fetch(cancelled.proposal.discussion_thread_id).catch(() => null);
          if (thread?.isThread()) {
            await thread.setLocked(true).catch(() => undefined);
            await thread.setArchived(true).catch(() => undefined);
          }
        }
        await interaction.reply({ content: "The proposal was cancelled and the reason recorded in its audit history.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (action === "reopen-submit") {
        const previous = await getCouncilProposal(interaction.guildId, proposalId);
        await reopenCouncilProposal({
          guildId: interaction.guildId,
          proposalId,
          actorId: interaction.user.id,
          canModerate: isManager(interaction),
          reason: interaction.fields.getTextInputValue("reason"),
        });
        await refreshCouncilAnnouncement(interaction.client, interaction.guildId, proposalId, interaction.user.id, isManager(interaction));
        if (previous?.proposal.discussion_thread_id) {
          const thread = await interaction.client.channels.fetch(previous.proposal.discussion_thread_id).catch(() => null);
          if (thread?.isThread()) {
            await thread.setArchived(false).catch(() => undefined);
            await thread.setLocked(false).catch(() => undefined);
            await thread.send({
              content: "This Council proposal has been reopened for a new review round.",
              allowedMentions: { parse: [] },
            }).catch(() => undefined);
          }
        }
        await interaction.reply({
          content: "The proposal has returned to review. Its previous outcome is preserved in the audit history and all old ballot receipts have been invalidated.",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
    } catch (error) {
      await interaction.reply({
        content: error instanceof Error ? error.message : "The Council action could not be completed.",
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    return false;
  }

  private async createDiscussionThread(interaction: ButtonInteraction, proposalId: string, title: string): Promise<void> {
    const parent = isCouncilAnnouncementChannel(interaction.channel) ? interaction.channel : null;
    if (!parent) {
      throw new Error("The current channel cannot host a Council discussion thread. Open the proposal from a server text or announcement channel.");
    }
    const anchor = await parent.send({
      embeds: [new EmbedBuilder().setColor(EMBED_COLOURS.primary)
        .setTitle("Council discussion · " + title.slice(0, 180))
        .setDescription("Public deliberation for proposal #" + proposalId + ". Keep discussion relevant to the proposal and its evidence.")
        .setFooter({ text: "Lemegeton Council · Guild-scoped discussion" })],
      allowedMentions: { parse: [] },
    });
    let createdThreadId: string | null = null;
    try {
      const thread = await anchor.startThread({
        name: ("Council #" + proposalId + " · " + title).slice(0, 100),
        autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
      });
      createdThreadId = thread.id;
      await setCouncilDiscussionThread({
        guildId: interaction.guildId!,
        proposalId,
        ownerId: interaction.user.id,
        channelId: parent.id,
        threadId: thread.id,
      });
    } catch (error) {
      if (createdThreadId) {
        const createdThread = await interaction.client.channels.fetch(createdThreadId).catch(() => null);
        if (createdThread?.isThread()) await createdThread.delete().catch(() => undefined);
      }
      await anchor.delete().catch(() => undefined);
      throw error;
    }
  }

  private homePayload(canModerate: boolean) {
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Council")
      .setDescription(
        "Run structured server proposals with review, public deliberation, reasoned amendments, a freeze before voting, " +
        "quorum rules and an auditable outcome. Secret ballots encrypt choices at rest but are not end-to-end anonymous.",
      );
    const controls = [
      new ButtonBuilder().setCustomId("council:create").setLabel("Create proposal").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId("council:browse").setLabel("Browse proposals").setStyle(ButtonStyle.Secondary),
    ];
    if (canModerate) {
      controls.push(new ButtonBuilder().setCustomId("council:settings").setLabel("Guild role gates").setStyle(ButtonStyle.Secondary));
    }
    return { embeds: [embed], components: [new ActionRowBuilder<ButtonBuilder>().addComponents(controls)] };
  }

  private async browsePayload(guildId: string) {
    const proposals = await listCouncilProposals(guildId);
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Server proposals")
      .setDescription(
        proposals.map(item => "**#" + item.id + " · " + item.title + "**\n" + item.status + " · " + item.vote_count + " vote(s)")
          .join("\n\n").slice(0, 3_900)
        || "There are no proposals in this server.",
      );
    if (!proposals.length) {
      return {
        embeds: [embed],
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId("council:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
        )],
      };
    }
    const select = new StringSelectMenuBuilder().setCustomId("council:proposal-list").setPlaceholder("Open a proposal")
      .addOptions(proposals.map(item => ({
        label: ("#" + item.id + " · " + item.title).slice(0, 100),
        value: item.id,
        description: item.status + " · " + item.vote_count + " votes",
      })));
    return {
      embeds: [embed],
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId("council:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
        ),
      ],
    };
  }

  private proposalPayload(
    item: NonNullable<Awaited<ReturnType<typeof getCouncilProposal>>>,
    viewerId: string,
    canModerate: boolean,
  ) {
    const proposal = item.proposal;
    const owner = proposal.owner_id === viewerId;
    const embed = new EmbedBuilder()
      .setColor(proposal.status === "passed" ? EMBED_COLOURS.success : EMBED_COLOURS.primary)
      .setTitle("#" + proposal.id + " · " + proposal.title)
      .setDescription(proposal.description.slice(0, 2_500))
      .addFields(
        { name: "Phase", value: proposal.status, inline: true },
        { name: "Method", value: proposal.voting_method === "ranked" ? "ranked choice (instant-runoff)" : proposal.voting_method, inline: true },
        { name: "Quorum", value: String(proposal.quorum), inline: true },
        { name: "Eligible voters", value: proposal.eligible_role_id ? "Members with <@&" + proposal.eligible_role_id + ">" : "All server members", inline: true },
        { name: "Ballot privacy", value: proposal.secret_ballot === 1
          ? "Encrypted at rest; identity ledger is separate. Operator key can decrypt; not E2EE."
          : "Public mode: voter identity is linked to the stored ballot.", inline: false },
      );

    if (proposal.status === "voting" && proposal.ends_at) {
      const end = new Date(proposal.ends_at).getTime();
      embed.addFields({
        name: "Voting ends",
        value: Number.isFinite(end) ? "<t:" + Math.floor(end / 1_000) + ":R>" : "Deadline unavailable",
        inline: true,
      });
    }
    if (proposal.announcement_channel_id && proposal.announcement_message_id) {
      embed.addFields({
        name: "Public announcement",
        value: "[Open public proposal post](https://discord.com/channels/" + proposal.guild_id + "/" + proposal.announcement_channel_id + "/" + proposal.announcement_message_id + ")",
      });
    }
    if (proposal.discussion_thread_id) {
      embed.addFields({
        name: "Public discussion",
        value: "[Open deliberation thread](https://discord.com/channels/" + proposal.guild_id + "/" + proposal.discussion_thread_id + ")",
      });
    }
    if (item.evidence.length) {
      embed.addFields({
        name: "Evidence",
        value: item.evidence.map((entry, index) => (index + 1) + ". [Source " + (index + 1) + "](" + entry.source_url + ")")
          .join("\n").slice(0, 1_024),
      });
    }
    if (item.discussion.length) {
      embed.addFields({
        name: "Discussion notes",
        value: item.discussion.slice(0, 3).map(entry => "<@" + entry.author_id + ">: " + entry.message.slice(0, 220))
          .join("\n\n").slice(0, 1_024),
      });
    }
    if (item.amendments.length) {
      embed.addFields({
        name: "Amendments",
        value: item.amendments.slice(0, 6).map(entry =>
          "**#" + entry.id + " · " + entry.status + "** by <@" + entry.author_id + ">\n"
          + entry.amendment.slice(0, 140)
          + (entry.review_note ? "\nReason: " + entry.review_note.slice(0, 140) : ""),
        ).join("\n\n").slice(0, 1_024),
      });
    }
    if (item.merges.length) {
      embed.addFields({
        name: "Merged revisions",
        value: item.merges.slice(0, 2).map(merge =>
          "**#" + merge.id + "** · amendments " + merge.amendment_ids.join(", ")
          + "\n" + merge.merge_reason.slice(0, 200),
        ).join("\n\n").slice(0, 1_024),
      });
    }
    if (item.audit.length) {
      embed.addFields({
        name: "Recent audit",
        value: item.audit.slice(0, 4).map(entry =>
          "**" + entry.action + "** by <@" + entry.actor_id + ">"
          + (entry.reason ? "\n" + entry.reason.slice(0, 180) : ""),
        ).join("\n\n").slice(0, 1_024),
      });
    }

    if (proposal.status === "passed" || proposal.status === "failed") {
      if (proposal.voting_method === "ranked") {
        const optionNumbers = new Map(item.ballots.map((option, index) => [option.option_key, index + 1]));
        embed.addFields({
          name: "Ranked options",
          value: item.ballots.map((option, index) => (index + 1) + ". " + option.option_label).join("\n").slice(0, 1_024),
        });
        if (!item.rounds.length) embed.addFields({ name: "Instant-runoff", value: "No ranked ballots recorded." });
        for (const round of item.rounds) {
          const counts = round.counts.map(option => "#" + (optionNumbers.get(option.option_key) ?? "?") + ": " + option.votes).join(" · ");
          const outcome = round.winner_option_key
            ? (proposal.status === "passed" ? "Winner: " : "Majority leader (quorum not met): ")
              + "option #" + (optionNumbers.get(round.winner_option_key) ?? "?")
            : round.eliminated_option_key
              ? "Eliminated: option #" + (optionNumbers.get(round.eliminated_option_key) ?? "?")
              : round.tied_option_keys.length
                ? "Tie for elimination: " + round.tied_option_keys.map(key => "#" + (optionNumbers.get(key) ?? "?")).join(", ")
                : "No active preferences remain";
          embed.addFields({
            name: "Instant-runoff · Round " + round.round,
            value: (round.active_votes + " active · " + round.exhausted_votes + " exhausted\n" + counts + "\n" + outcome).slice(0, 1_024),
          });
        }
      } else {
        embed.addFields({
          name: "Final tally",
          value: item.tally.map(entry => "**" + entry.option_label + "** · " + entry.votes).join("\n").slice(0, 1_000)
            || "No ballots recorded.",
        });
      }
      embed.setFooter({ text: proposal.vote_count + " vote(s) · Final outcome: " + proposal.status });
    } else {
      embed.addFields({
        name: "Ballot options",
        value: item.ballots.map((option, index) => (index + 1) + ". " + option.option_label).join("\n").slice(0, 1_000),
      });
      embed.setFooter({ text: proposal.vote_count + " vote(s) · Individual results stay hidden until voting closes." });
    }

    const rows: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> = [];
    if (owner) {
      const controls: ButtonBuilder[] = [];
      if (proposal.status === "review") {
        controls.push(
          new ButtonBuilder().setCustomId("council:eligibility:" + proposal.id).setLabel("Voter role").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId("council:deliberation:" + proposal.id).setLabel("Begin deliberation").setStyle(ButtonStyle.Primary),
        );
      }
      if (proposal.status === "deliberation") {
        controls.push(new ButtonBuilder().setCustomId("council:freeze:" + proposal.id).setLabel("Freeze proposal").setStyle(ButtonStyle.Primary));
      }
      if (proposal.status === "frozen") {
        controls.push(new ButtonBuilder().setCustomId("council:start-voting:" + proposal.id).setLabel("Start voting").setStyle(ButtonStyle.Success));
      }
      controls.push(new ButtonBuilder().setCustomId("council:publish:" + proposal.id).setLabel("Publish / refresh public post").setStyle(ButtonStyle.Secondary));
      if (controls.length) rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(controls));
    }
    if (canModerate && ["review", "deliberation", "frozen", "voting"].includes(proposal.status)) {
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("council:cancel:" + proposal.id).setLabel("Cancel with reason").setStyle(ButtonStyle.Danger),
        ...(proposal.status === "voting"
          ? [new ButtonBuilder().setCustomId("council:close-voting:" + proposal.id).setLabel("Close voting").setStyle(ButtonStyle.Secondary)]
          : []),
        ...(!owner ? [new ButtonBuilder().setCustomId("council:publish:" + proposal.id).setLabel("Publish / refresh public post").setStyle(ButtonStyle.Secondary)] : []),
      ));
    }
    if (canModerate && !owner && !["review", "deliberation", "frozen", "voting"].includes(proposal.status)) {
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("council:publish:" + proposal.id).setLabel("Publish / refresh public post").setStyle(ButtonStyle.Secondary),
      ));
    }
    if ((proposal.status === "review" || proposal.status === "deliberation") && (owner || canModerate)) {
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("council:evidence:" + proposal.id).setLabel("Add evidence").setStyle(ButtonStyle.Secondary),
      ));
    }
    if (proposal.status === "deliberation") {
      const actions = [
        new ButtonBuilder().setCustomId("council:discussion:" + proposal.id).setLabel("Add discussion note").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("council:amend:" + proposal.id).setLabel("Suggest amendment").setStyle(ButtonStyle.Secondary),
      ];
      if (owner || canModerate) {
        actions.push(new ButtonBuilder().setCustomId("council:merge:" + proposal.id).setLabel("Merge amendments").setStyle(ButtonStyle.Primary));
      }
      if (!proposal.discussion_thread_id && owner) {
        actions.push(new ButtonBuilder().setCustomId("council:create-thread:" + proposal.id).setLabel("Create public thread").setStyle(ButtonStyle.Secondary));
      }
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(actions));
      const pending = item.amendments.filter(entry => entry.status === "pending");
      if ((owner || canModerate) && pending.length) {
        const select = new StringSelectMenuBuilder().setCustomId("council:amendment-list:" + proposal.id)
          .setPlaceholder("Choose an amendment to review")
          .addOptions(pending.slice(0, 25).map(entry => ({
            label: ("#" + entry.id + " · " + entry.amendment).slice(0, 100),
            value: entry.id,
          })));
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select));
      }
    }
    if (proposal.status === "voting") {
      if (proposal.voting_method === "ranked") {
        embed.addFields({
          name: "Ranking guide",
          value: "Enter option numbers from most to least preferred, separated by commas. Omitted options may cause a ballot to exhaust after eliminations.",
        });
      }
      if (new Date(proposal.ends_at ?? "").getTime() > Date.now()) {
        if (proposal.voting_method === "ranked") {
          rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("council:rank:" + proposal.id).setLabel("Rank preferences").setStyle(ButtonStyle.Primary),
          ));
        } else {
          const vote = new StringSelectMenuBuilder().setCustomId("council:vote:" + proposal.id)
            .setPlaceholder("Select your ballot option")
            .setMinValues(1).setMaxValues(proposal.max_choices)
            .addOptions(item.ballots.map(option => ({
              label: option.option_label.slice(0, 100),
              value: option.option_key,
            })));
          rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(vote));
        }
      }
      if (owner && !canModerate) {
        rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId("council:close-voting:" + proposal.id).setLabel("Close voting").setStyle(ButtonStyle.Secondary),
        ));
      }
    }
    if (canModerate && ["passed", "failed", "cancelled"].includes(proposal.status)) {
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("council:reopen:" + proposal.id).setLabel("Reopen with reason").setStyle(ButtonStyle.Primary),
      ));
    }
    const footerButtons: ButtonBuilder[] = [];
    if (proposal.discussion_thread_id) {
      footerButtons.push(new ButtonBuilder().setStyle(ButtonStyle.Link)
        .setURL("https://discord.com/channels/" + proposal.guild_id + "/" + proposal.discussion_thread_id)
        .setLabel("Public discussion"));
    }
    footerButtons.push(new ButtonBuilder().setCustomId("council:verify:" + proposal.id)
      .setLabel("Verify receipt").setStyle(ButtonStyle.Secondary));
    footerButtons.push(new ButtonBuilder().setCustomId("council:browse").setLabel("Browse").setStyle(ButtonStyle.Secondary));
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(footerButtons));
    return { embeds: [embed], components: rows.slice(0, 5) };
  }
}
