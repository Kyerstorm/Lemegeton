import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, type ModalBuilder,
  PermissionFlagsBits, SlashCommandBuilder, StringSelectMenuBuilder, type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction,
  type StringSelectMenuInteraction
} from "discord.js";
import type { FeatureCommand } from "../../helpers/commands/command.js";
import { buildTextInputModal, type TextInputModalField } from "../../helpers/commands/modal.js";
import type { BotConfig } from "../../helpers/runtime/config.js";
import { EMBED_COLOURS } from "../../helpers/embeds/core.js";
import {
  addCasebookEntity, addCasebookEvent, addCasebookEvidence, addCasebookHint, addCasebookRelationship,
  addCasebookSolutionPath, closeCasebookCase, createCasebookCase, createCasebookReport,
  createCasebookTeam, discoverCasebookEvidence, editCasebookEvidence, getCasebookCase, getRevealedCasebookSolution,
  joinCasebookTeam, listCasebookCases, listCasebookEvidenceRevisions, previewCasebookCase,
  publishCasebookCase, requestNextCasebookHint, revealCasebookSolution, reviewCasebookReport,
  rollbackCasebookEvidence, setCasebookStatus, submitCasebookTheory, unlockNextCasebookEvidence,
} from "../../helpers/community/casebook.js";
import type { CasebookDetails, CasebookReportTarget, CasebookUnlockMode } from "../../helpers/community/casebook.js";

function casebookModal(
  customId: string,
  title: string,
  fields: readonly TextInputModalField[],
): ModalBuilder {
  return buildTextInputModal(customId, title, fields.map(field => ({
    ...field,
    value: field.value?.slice(0, field.max ?? 200),
  })));
}

function canModerate(interaction: { memberPermissions: { has(permission: bigint): boolean } | null }): boolean {
  return Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)
    || interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild));
}
function modalValue(interaction: ModalSubmitInteraction, id: string): string {
  return interaction.fields.getTextInputValue(id).trim();
}
function parseIds(value: string): string[] {
  return [...new Set(value.split(",").map(entry => entry.trim()).filter(Boolean))];
}
function safeExcerpt(value: string, maximum = 220): string {
  return value.length > maximum ? value.slice(0, maximum - 1) + "…" : value;
}
function spoilerChunks(value: string, maximum = 1_800): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const rawLine of value.split("\n")) {
    let line = rawLine;
    while (line.length > maximum) {
      const piece = line.slice(0, maximum);
      if (current) chunks.push("||" + current + "||");
      chunks.push("||" + piece + "||");
      current = "";
      line = line.slice(maximum);
    }
    const candidate = current ? current + "\n" + line : line;
    if (candidate.length > maximum && current) {
      chunks.push("||" + current + "||");
      current = line;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push("||" + current + "||");
  return chunks.length ? chunks : ["||No solution text is available.||"];
}

export class CasebookCommand implements FeatureCommand {
  readonly data = new SlashCommandBuilder().setName("casebook")
    .setDescription("Create, investigate and solve fictional community mysteries.");
  private readonly solutionSecret: string | null;

  constructor(config: BotConfig) {
    this.solutionSecret = config.casebookSolutionSecret;
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guildId) {
      await interaction.reply({ content: "Casebooks are available inside a server.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.reply({ ...this.homePayload(), flags: MessageFlags.Ephemeral });
  }

  async handleButton(interaction: ButtonInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("casebook:")) return false;
    const [, action, caseId] = interaction.customId.split(":");
    if (!interaction.guildId) {
      await interaction.reply({ content: "Casebooks are available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    if (action === "home") {
      await interaction.update(this.homePayload());
      return true;
    }
    if (action === "create") {
      if (!this.solutionSecret) {
        await interaction.reply({ content: "Case creation is disabled until CASEBOOK_SOLUTION_SECRET is configured (32+ bytes).", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(casebookModal("casebook:create-submit", "Create a fictional case", [
        { id: "title", label: "Case title", required: true, max: 180 },
        { id: "premise", label: "Fictional premise", required: true, paragraph: true, max: 2_000 },
        { id: "solution", label: "Private primary solution", required: true, paragraph: true, max: 1_500 },
        { id: "fictional", label: "Type FICTIONAL to confirm invented people/events", required: true, max: 9 },
      ]));
      return true;
    }
    if (action === "browse") {
      await interaction.deferUpdate();
      await interaction.editReply(await this.browsePayload(
        interaction.guildId, interaction.user.id, canModerate(interaction),
      ));
      return true;
    }
    if (action === "team-create") {
      if (!caseId) return false;
      await interaction.showModal(casebookModal("casebook:team-create-submit:" + caseId, "Create an investigation team", [
        { id: "name", label: "Team name", required: true, max: 40 },
      ]));
      return true;
    }
    if (action === "theory" || action === "report") {
      if (!caseId) return false;
      if (action === "theory") {
        await interaction.showModal(casebookModal("casebook:theory-submit:" + caseId, "Submit a case theory", [
          { id: "theory", label: "Your theory", required: true, paragraph: true, max: 1_500 },
          { id: "evidence_ids", label: "Cited evidence IDs, comma-separated", max: 300 },
        ]));
      } else {
        await interaction.showModal(casebookModal("casebook:report-submit:" + caseId, "Report case content", [
          { id: "target_type", label: "Target type", required: true, max: 16, placeholder: "case, evidence, theory, entity, relationship or event" },
          { id: "target_id", label: "Case item ID", required: true, max: 20 },
          { id: "reason", label: "What should moderators review?", required: true, paragraph: true, max: 700 },
        ]));
      }
      return true;
    }
    if (!caseId) return false;
    const moderator = canModerate(interaction);
    const item = await getCasebookCase(interaction.guildId, caseId, interaction.user.id, moderator);
    if (!item) {
      await interaction.reply({ content: "That case was not found in this server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    if (action === "view") {
      await interaction.update(this.detailPayload(item, interaction.user.id, moderator));
      return true;
    }
    if (action === "unlock") {
      const clue = await unlockNextCasebookEvidence({ guildId: interaction.guildId, caseId, authorId: interaction.user.id });
      const updated = await getCasebookCase(interaction.guildId, caseId, interaction.user.id, moderator);
      const payload = updated ? this.detailPayload(updated, interaction.user.id, moderator) : this.homePayload();
      if (clue) payload.embeds[0]?.addFields({ name: "Evidence unlocked", value: "**" + clue.title + "**\n" + clue.description });
      else payload.embeds[0]?.addFields({ name: "No eligible evidence", value: "No remaining clue is currently eligible for release. Check its prerequisite evidence." });
      await interaction.update(payload);
      return true;
    }
    if (action === "hint") {
      const hint = await requestNextCasebookHint({ guildId: interaction.guildId, caseId, userId: interaction.user.id });
      const updated = await getCasebookCase(interaction.guildId, caseId, interaction.user.id, moderator);
      const payload = updated ? this.detailPayload(updated, interaction.user.id, moderator) : this.homePayload();
      if (hint) payload.embeds[0]?.addFields({ name: "Hint revealed · " + hint.title, value: hint.content });
      else payload.embeds[0]?.addFields({ name: "No more hints", value: "Every staged hint has already been revealed." });
      await interaction.update(payload);
      return true;
    }
    if (action === "close") {
      await closeCasebookCase({
        guildId: interaction.guildId, caseId, actorId: interaction.user.id, canModerate: moderator,
      });
      const updated = await getCasebookCase(interaction.guildId, caseId, interaction.user.id, moderator);
      await interaction.update(updated ? this.detailPayload(updated, interaction.user.id, moderator) : this.homePayload());
      return true;
    }
    if (action === "pause" || action === "resume" || action === "cancel") {
      const status = action === "pause" ? "paused" : action === "resume" ? "published" : "cancelled";
      await setCasebookStatus({ guildId: interaction.guildId, caseId, authorId: interaction.user.id, status });
      const updated = await getCasebookCase(interaction.guildId, caseId, interaction.user.id, moderator);
      await interaction.update(updated ? this.detailPayload(updated, interaction.user.id, moderator) : this.homePayload());
      return true;
    }
    if (action === "solution-view") {
      if (!this.solutionSecret) {
        await interaction.reply({ content: "The solution key is unavailable until CASEBOOK_SOLUTION_SECRET is configured.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const solution = await getRevealedCasebookSolution({
        guildId: interaction.guildId, caseId, solutionSecret: this.solutionSecret,
      });
      if (!solution) {
        await interaction.reply({ content: "The author has not published the case solution yet.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const chunks = spoilerChunks(solution);
      for (const [index, chunk] of chunks.entries()) {
        const payload = {
          content: (index === 0 ? "Published solution paths:\n" : "") + chunk,
          flags: MessageFlags.Ephemeral as const,
        };
        if (index === 0) await interaction.reply(payload);
        else await interaction.followUp(payload);
      }
      return true;
    }
    if (action === "reveal") {
      if (!this.solutionSecret) {
        await interaction.reply({ content: "The solution key is unavailable until CASEBOOK_SOLUTION_SECRET is configured.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await revealCasebookSolution({
        guildId: interaction.guildId, caseId, actorId: interaction.user.id, solutionSecret: this.solutionSecret,
      });
      const updated = await getCasebookCase(interaction.guildId, caseId, interaction.user.id, moderator);
      await interaction.update(updated
        ? this.detailPayload(updated, interaction.user.id, moderator)
        : this.homePayload());
      return true;
    }
    return false;
  }

  async handleSelect(interaction: StringSelectMenuInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("casebook:")) return false;
    if (!interaction.guildId) {
      await interaction.reply({ content: "Casebooks are available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    const parts = interaction.customId.split(":");
    const action = parts[1];
    const caseId = parts[2];
    const moderator = canModerate(interaction);
    if (action === "list") {
      const id = interaction.values[0];
      const item = id ? await getCasebookCase(interaction.guildId, id, interaction.user.id, moderator) : null;
      if (!item) {
        await interaction.reply({ content: "That case is no longer available.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.update(this.detailPayload(item, interaction.user.id, moderator));
      return true;
    }
    if (!caseId) return false;
    const item = await getCasebookCase(interaction.guildId, caseId, interaction.user.id, moderator);
    if (!item) {
      await interaction.reply({ content: "That case was not found in this server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    if (action === "manage") {
      const choice = interaction.values[0];
      if (choice === "publish") {
        await publishCasebookCase({ guildId: interaction.guildId, caseId, authorId: interaction.user.id });
        const updated = await getCasebookCase(interaction.guildId, caseId, interaction.user.id, moderator);
        await interaction.update(updated ? this.detailPayload(updated, interaction.user.id, moderator) : this.homePayload());
        return true;
      }
      if (choice === "preview") {
        const preview = await previewCasebookCase({ guildId: interaction.guildId, caseId, authorId: interaction.user.id });
        const embed = new EmbedBuilder().setColor(preview.issues.length ? EMBED_COLOURS.warning : EMBED_COLOURS.success)
          .setTitle("Private case preview · #" + caseId)
          .setDescription(preview.issues.length
            ? preview.issues.map(issue => "• " + issue).join("\n").slice(0, 3_800)
            : "The case structure passed validation. Evidence conditions, relationships, timeline references and solution paths are internally consistent.")
          .addFields(
            { name: "Evidence", value: String(preview.evidence.length), inline: true },
            { name: "Entities", value: String(preview.entities.length), inline: true },
            { name: "Relationships", value: String(preview.relationships.length), inline: true },
            { name: "Timeline events", value: String(preview.events.length), inline: true },
          );
        await interaction.update({ embeds: [embed], components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("casebook:view:" + caseId).setLabel("Back to case").setStyle(ButtonStyle.Secondary),
          ),
        ] });
        return true;
      }
      const modal = this.manageModal(choice ?? "", caseId);
      if (!modal) {
        await interaction.reply({ content: "That case management action is unavailable.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(modal);
      return true;
    }
    if (action === "discover-evidence") {
      const evidenceId = interaction.values[0];
      if (!evidenceId) return false;
      await discoverCasebookEvidence({ guildId: interaction.guildId, caseId, evidenceId, userId: interaction.user.id });
      const updated = await getCasebookCase(interaction.guildId, caseId, interaction.user.id, moderator);
      await interaction.update(updated ? this.detailPayload(updated, interaction.user.id, moderator) : this.homePayload());
      return true;
    }
    if (action === "team-join") {
      const teamId = interaction.values[0];
      if (!teamId) return false;
      await joinCasebookTeam({ guildId: interaction.guildId, caseId, teamId, userId: interaction.user.id });
      const updated = await getCasebookCase(interaction.guildId, caseId, interaction.user.id, moderator);
      await interaction.update(updated ? this.detailPayload(updated, interaction.user.id, moderator) : this.homePayload());
      return true;
    }
    if (action === "evidence-edit") {
      const evidenceId = interaction.values[0];
      const evidence = item.evidence.find(entry => entry.id === evidenceId);
      if (!evidence || item.case.author_id !== interaction.user.id) {
        await interaction.reply({ content: "That evidence item cannot be edited by this account.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(casebookModal("casebook:evidence-edit-submit:" + caseId + ":" + evidence.id, "Edit case evidence", [
        { id: "title", label: "Evidence title", required: true, max: 180, value: evidence.title },
        { id: "description", label: "Evidence description", required: true, paragraph: true, max: 1_000, value: evidence.description },
        { id: "red_herring", label: "Red herring? yes or no", max: 3, value: evidence.is_red_herring ? "yes" : "no" },
      ]));
      return true;
    }
    if (action === "evidence-history") {
      const evidenceId = interaction.values[0];
      if (!evidenceId) return false;
      const revisions = await listCasebookEvidenceRevisions({
        guildId: interaction.guildId, caseId, evidenceId, authorId: interaction.user.id,
      });
      const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Evidence revision history")
        .setDescription(revisions.map(revision =>
          "**Revision " + revision.revision_number + " · " + revision.title + "**\n" + revision.description.slice(0, 350) +
          "\n" + revision.created_at,
        ).join("\n\n").slice(0, 3_800) || "This evidence item has not been edited.");
      const components = revisions.length ? [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder().setCustomId("casebook:evidence-rollback:" + caseId + ":" + evidenceId)
            .setPlaceholder("Restore a previous revision")
            .addOptions(revisions.map(revision => ({
              label: ("Revision " + revision.revision_number + " · " + revision.title).slice(0, 100),
              value: revision.id,
            }))),
        ),
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId("casebook:view:" + caseId).setLabel("Back to case").setStyle(ButtonStyle.Secondary),
        ),
      ] : [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId("casebook:view:" + caseId).setLabel("Back to case").setStyle(ButtonStyle.Secondary),
        ),
      ];
      await interaction.update({ embeds: [embed], components });
      return true;
    }
    if (action === "evidence-rollback") {
      const revisionId = interaction.values[0];
      const evidenceId = parts[3];
      if (!revisionId || !evidenceId) return false;
      await rollbackCasebookEvidence({
        guildId: interaction.guildId, caseId, evidenceId, revisionId, authorId: interaction.user.id,
      });
      const updated = await getCasebookCase(interaction.guildId, caseId, interaction.user.id, moderator);
      await interaction.update(updated ? this.detailPayload(updated, interaction.user.id, moderator) : this.homePayload());
      return true;
    }
    if (action === "report-review") {
      const reportId = interaction.values[0];
      if (!reportId || !moderator || !item.pendingReports.some(report => report.id === reportId)) {
        await interaction.reply({ content: "That report is unavailable or your server permissions do not allow review.", flags: MessageFlags.Ephemeral });
        return true;
      }
      await interaction.showModal(casebookModal("casebook:report-review-submit:" + caseId + ":" + reportId, "Review case report", [
        { id: "decision", label: "Decision: hide or dismiss", required: true, max: 6 },
        { id: "reason", label: "Moderator review note", required: true, paragraph: true, max: 500 },
      ]));
      return true;
    }
    return false;
  }

  async handleModal(interaction: ModalSubmitInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("casebook:")) return false;
    if (!interaction.guildId) {
      await interaction.reply({ content: "Casebooks are available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    const parts = interaction.customId.split(":");
    const action = parts[1];
    const caseId = parts[2];
    const moderator = canModerate(interaction);
    try {
      if (action === "create-submit") {
        if (!this.solutionSecret) {
          await interaction.reply({ content: "Case creation is disabled until the solution secret is configured.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const confirmation = modalValue(interaction, "fictional").toUpperCase();
        if (confirmation !== "FICTIONAL") {
          await interaction.reply({ content: "Casebook supports invented characters and events only. Enter FICTIONAL to confirm.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const id = await createCasebookCase({
          guildId: interaction.guildId,
          authorId: interaction.user.id,
          title: modalValue(interaction, "title"),
          premise: modalValue(interaction, "premise"),
          solution: modalValue(interaction, "solution"),
          solutionSecret: this.solutionSecret,
          fictionalConfirmed: true,
        });
        await interaction.reply({
          content: "Private case draft **#" + id + "** created. Add evidence and investigation material, preview it, then publish.",
          components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("casebook:view:" + id).setLabel("Open case builder").setStyle(ButtonStyle.Primary),
          )],
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (!caseId) return false;
      if (action === "team-create-submit") {
        const teamId = await createCasebookTeam({
          guildId: interaction.guildId, caseId, userId: interaction.user.id, name: modalValue(interaction, "name"),
        });
        const updated = await getCasebookCase(interaction.guildId, caseId, interaction.user.id, moderator);
        await interaction.reply({
          content: "Team **#" + teamId + "** created. Other members can join from the case panel.",
          ...(updated ? { embeds: this.detailPayload(updated, interaction.user.id, moderator).embeds } : {}),
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (action === "evidence-submit") {
        const redHerring = modalValue(interaction, "red_herring").toLowerCase();
        if (redHerring && redHerring !== "yes" && redHerring !== "no") {
          await interaction.reply({ content: "Red herring must be yes or no.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const unlockMode = modalValue(interaction, "unlock_mode").toLowerCase() || "manual";
        if (!["manual", "all", "any"].includes(unlockMode)) {
          await interaction.reply({ content: "Unlock mode must be manual, all or any.", flags: MessageFlags.Ephemeral });
          return true;
        }
        await addCasebookEvidence({
          guildId: interaction.guildId, caseId, authorId: interaction.user.id,
          title: modalValue(interaction, "title"), description: modalValue(interaction, "description"),
          redHerring: redHerring === "yes", unlockMode: unlockMode as CasebookUnlockMode,
          requiredEvidenceIds: parseIds(modalValue(interaction, "required_ids")),
        });
        const updated = await getCasebookCase(interaction.guildId, caseId, interaction.user.id, moderator);
        await interaction.reply({
          content: "Evidence added to the draft. Prerequisite rules are saved and will be validated before publication.",
          ...(updated ? { embeds: this.detailPayload(updated, interaction.user.id, moderator).embeds } : {}),
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (action === "entity-submit") {
        const type = modalValue(interaction, "entity_type").toLowerCase();
        if (!["suspect", "location", "object", "organization"].includes(type)) {
          await interaction.reply({ content: "Entity type must be suspect, location, object or organization.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const id = await addCasebookEntity({
          guildId: interaction.guildId, caseId, authorId: interaction.user.id,
          entityType: type as "suspect" | "location" | "object" | "organization",
          name: modalValue(interaction, "name"), description: modalValue(interaction, "description"),
        });
        await interaction.reply({ content: "Fictional case entity **#" + id + "** added.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (action === "relationship-submit") {
        const id = await addCasebookRelationship({
          guildId: interaction.guildId, caseId, authorId: interaction.user.id,
          sourceEntityId: modalValue(interaction, "source_id"), targetEntityId: modalValue(interaction, "target_id"),
          relationshipType: modalValue(interaction, "relationship"), description: modalValue(interaction, "description"),
          evidenceIds: parseIds(modalValue(interaction, "evidence_ids")),
        });
        await interaction.reply({ content: "Entity relationship **#" + id + "** added to the case graph.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (action === "event-submit") {
        const id = await addCasebookEvent({
          guildId: interaction.guildId, caseId, authorId: interaction.user.id,
          occurredAt: modalValue(interaction, "occurred_at"), title: modalValue(interaction, "title"),
          description: modalValue(interaction, "description"),
          requiredEvidenceIds: parseIds(modalValue(interaction, "evidence_ids")),
        });
        await interaction.reply({ content: "Timeline event **#" + id + "** added. It appears when its cited evidence is unlocked.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (action === "hint-submit") {
        const id = await addCasebookHint({
          guildId: interaction.guildId, caseId, authorId: interaction.user.id,
          title: modalValue(interaction, "title"), content: modalValue(interaction, "content"),
        });
        await interaction.reply({ content: "Staged hint **#" + id + "** saved privately.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (action === "solution-submit") {
        if (!this.solutionSecret) throw new Error("CASEBOOK_SOLUTION_SECRET is unavailable.");
        const id = await addCasebookSolutionPath({
          guildId: interaction.guildId, caseId, authorId: interaction.user.id,
          pathName: modalValue(interaction, "name"), solution: modalValue(interaction, "solution"),
          solutionSecret: this.solutionSecret, evidenceIds: parseIds(modalValue(interaction, "evidence_ids")),
        });
        await interaction.reply({ content: "Alternative solution path **#" + id + "** saved encrypted.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (action === "theory-submit") {
        const memberCase = await getCasebookCase(interaction.guildId, caseId, interaction.user.id);
        const id = await submitCasebookTheory({
          guildId: interaction.guildId, caseId, userId: interaction.user.id,
          teamId: memberCase?.viewerTeamId,
          theory: modalValue(interaction, "theory"),
          citedEvidenceIds: parseIds(modalValue(interaction, "evidence_ids")),
        });
        await interaction.reply({
          content: "Your theory was submitted to " + (memberCase?.viewerTeamId ? "your shared team board" : "your personal board") + " as **#" + id + "**.",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (action === "evidence-edit-submit") {
        const evidenceId = parts[3];
        if (!evidenceId) return false;
        const redHerring = modalValue(interaction, "red_herring").toLowerCase();
        if (redHerring && redHerring !== "yes" && redHerring !== "no") {
          await interaction.reply({ content: "Red herring must be yes or no.", flags: MessageFlags.Ephemeral });
          return true;
        }
        await editCasebookEvidence({
          guildId: interaction.guildId, caseId, evidenceId, authorId: interaction.user.id,
          title: modalValue(interaction, "title"), description: modalValue(interaction, "description"),
          redHerring: redHerring === "yes",
        });
        const updated = await getCasebookCase(interaction.guildId, caseId, interaction.user.id, moderator);
        await interaction.reply({
          content: "Evidence updated. Its previous version remains available for rollback.",
          ...(updated ? { embeds: this.detailPayload(updated, interaction.user.id, moderator).embeds } : {}),
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
      if (action === "report-submit") {
        const targetType = modalValue(interaction, "target_type").toLowerCase();
        if (!["case", "evidence", "theory", "entity", "relationship", "event"].includes(targetType)) {
          await interaction.reply({ content: "Choose case, evidence, theory, entity, relationship or event.", flags: MessageFlags.Ephemeral });
          return true;
        }
        const reportId = await createCasebookReport({
          guildId: interaction.guildId, caseId, targetType: targetType as CasebookReportTarget,
          targetId: modalValue(interaction, "target_id"), reporterId: interaction.user.id,
          reason: modalValue(interaction, "reason"),
        });
        await interaction.reply({ content: "Report **#" + reportId + "** submitted to server moderators.", flags: MessageFlags.Ephemeral });
        return true;
      }
      if (action === "report-review-submit") {
        const reportId = parts[3];
        const decision = modalValue(interaction, "decision").toLowerCase();
        if (!moderator || !reportId || (decision !== "hide" && decision !== "dismiss")) {
          await interaction.reply({ content: "Only a server moderator can hide or dismiss a report.", flags: MessageFlags.Ephemeral });
          return true;
        }
        await reviewCasebookReport({
          guildId: interaction.guildId, caseId, reportId, reviewerId: interaction.user.id,
          decision, reason: modalValue(interaction, "reason"), canModerate: moderator,
        });
        await interaction.reply({
          content: decision === "hide" ? "Reported content is now hidden from normal case views." : "The report was dismissed; the case content remains visible.",
          flags: MessageFlags.Ephemeral,
        });
        return true;
      }
    } catch (error) {
      throw error;
    }
    return false;
  }

  private manageModal(action: string, caseId: string): ModalBuilder | null {
    if (action === "add-evidence") return casebookModal("casebook:evidence-submit:" + caseId, "Add conditional evidence", [
      { id: "title", label: "Evidence title", required: true, max: 180 },
      { id: "description", label: "Evidence description", required: true, paragraph: true, max: 1_000 },
      { id: "red_herring", label: "Red herring? yes or no", max: 3 },
      { id: "unlock_mode", label: "Unlock mode: manual, all or any", required: true, max: 6, placeholder: "manual" },
      { id: "required_ids", label: "Prerequisite evidence IDs, comma-separated", max: 300 },
    ]);
    if (action === "add-entity") return casebookModal("casebook:entity-submit:" + caseId, "Add fictional suspect or entity", [
      { id: "entity_type", label: "Type: suspect/location/object/organization", required: true, max: 12 },
      { id: "name", label: "Fictional name", required: true, max: 100 },
      { id: "description", label: "Public description", required: true, paragraph: true, max: 700 },
    ]);
    if (action === "add-relationship") return casebookModal("casebook:relationship-submit:" + caseId, "Connect case entities", [
      { id: "source_id", label: "Source entity ID", required: true, max: 20 },
      { id: "target_id", label: "Target entity ID", required: true, max: 20 },
      { id: "relationship", label: "Relationship type", required: true, max: 60 },
      { id: "description", label: "Relationship detail", required: true, paragraph: true, max: 500 },
      { id: "evidence_ids", label: "Evidence IDs supporting this link", max: 300 },
    ]);
    if (action === "add-event") return casebookModal("casebook:event-submit:" + caseId, "Add timeline event", [
      { id: "occurred_at", label: "Fictional date/time or chronology label", required: true, max: 80 },
      { id: "title", label: "Event title", required: true, max: 120 },
      { id: "description", label: "Event details", required: true, paragraph: true, max: 700 },
      { id: "evidence_ids", label: "Evidence required to reveal this event", max: 300 },
    ]);
    if (action === "add-hint") return casebookModal("casebook:hint-submit:" + caseId, "Add staged hint", [
      { id: "title", label: "Hint title", required: true, max: 100 },
      { id: "content", label: "Hint text", required: true, paragraph: true, max: 500 },
    ]);
    if (action === "add-solution") return casebookModal("casebook:solution-submit:" + caseId, "Add alternative solution path", [
      { id: "name", label: "Solution path name", required: true, max: 100 },
      { id: "solution", label: "Private explanation", required: true, paragraph: true, max: 1_500 },
      { id: "evidence_ids", label: "Evidence IDs supporting this solution", max: 300 },
    ]);
    return null;
  }

  private homePayload() {
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Casebook")
      .setDescription("Build and solve fictional mysteries with unlockable evidence, shared team theories, suspects, relationship graphs and a chronological event board. Only invented characters and events are allowed; never investigate real people, crimes or private information.");
    if (!this.solutionSecret) embed.addFields({
      name: "Creation unavailable",
      value: "Configure CASEBOOK_SOLUTION_SECRET (32+ bytes) to enable new cases.",
    });
    return { embeds: [embed], components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("casebook:create").setLabel("Create case").setStyle(ButtonStyle.Primary).setDisabled(!this.solutionSecret),
      new ButtonBuilder().setCustomId("casebook:browse").setLabel("Browse cases").setStyle(ButtonStyle.Secondary),
    )] };
  }

  private async browsePayload(guildId: string, viewerId: string, moderator: boolean) {
    const items = await listCasebookCases(guildId, viewerId, moderator);
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Server casebooks")
      .setDescription(items.map(item =>
        "**#" + item.id + " · " + item.title + "**\n" + item.status + (item.is_hidden ? " · hidden from members" : "") +
        " · " + item.evidence_count + " revealed evidence · " + item.theory_count + " theories · " + item.team_count + " teams",
      ).join("\n\n").slice(0, 3_900) || "There are no published cases in this server.");
    if (!items.length) return { embeds: [embed], components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("casebook:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
    )] };
    const select = new StringSelectMenuBuilder().setCustomId("casebook:list").setPlaceholder("Open a case")
      .addOptions(items.map(item => ({
        label: ("#" + item.id + " · " + item.title).slice(0, 100),
        value: item.id,
        description: item.status + (item.is_hidden ? " · hidden from members" : "") + " · " + item.evidence_count + " revealed clues",
      })));
    return { embeds: [embed], components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("casebook:home").setLabel("Back").setStyle(ButtonStyle.Secondary),
      ),
    ] };
  }

  private detailPayload(item: CasebookDetails, viewerId: string, moderator: boolean) {
    const currentCase = item.case;
    const isAuthor = currentCase.author_id === viewerId;
    const embed = new EmbedBuilder().setColor(currentCase.status === "closed" ? EMBED_COLOURS.success : EMBED_COLOURS.primary)
      .setTitle("#" + currentCase.id + " · " + currentCase.title)
      .setDescription(currentCase.premise.slice(0, 1_500))
      .addFields(
        { name: "Status", value: currentCase.status, inline: true },
        { name: "Evidence", value: String(item.evidence.filter(entry => !entry.is_hidden).length), inline: true },
        { name: "Theories", value: String(item.theories.length), inline: true },
      );
    if (item.teams.length) {
      embed.addFields({ name: "Investigation teams", value: item.teams.map(team =>
        team.name + (team.is_mine ? " · your team" : "") + " · " + team.member_count + " member(s)",
      ).join("\n").slice(0, 850) });
    } else if (currentCase.status === "published") {
      embed.addFields({ name: "Team theory boards", value: "No teams yet. Create a team or investigate individually." });
    }
    for (const evidence of item.evidence.filter(entry => !entry.is_hidden).slice(0, 5)) {
      embed.addFields({
        name: "Evidence " + evidence.unlock_order + " · #" + evidence.id + " · " + evidence.title,
        value: evidence.description.slice(0, 350) + (evidence.is_red_herring === null ? "" : evidence.is_red_herring ? "\nClassification: red herring" : "\nClassification: confirmed clue"),
      });
    }
    if (item.entities.length) {
      embed.addFields({
        name: "Suspects and entities",
        value: item.entities.slice(0, 5).map(entity =>
          "#" + entity.id + " · " + entity.entity_type + " · **" + entity.name + "** — " + safeExcerpt(entity.description, 120),
        ).join("\n").slice(0, 900),
      });
    }
    if (item.relationships.length) {
      embed.addFields({
        name: "Relationship graph",
        value: item.relationships.slice(0, 5).map(link =>
          "#" + link.id + " · " + link.source_entity_id + " — " + link.relationship_type + " → " +
          link.target_entity_id + " · " + safeExcerpt(link.description, 90),
        ).join("\n").slice(0, 850),
      });
    }
    if (item.events.length) {
      embed.addFields({
        name: "Event timeline",
        value: item.events.slice(0, 5).map(event =>
          event.chronology_order + ". #" + event.id + " · " + event.occurred_at + " · **" + event.title + "** — " + safeExcerpt(event.description, 100),
        ).join("\n").slice(0, 850),
      });
    }
    if (item.hints.length) {
      embed.addFields({
        name: "Revealed hints",
        value: item.hints.map(hint => hint.hint_order + ". " + hint.title + " — " + hint.content).join("\n").slice(0, 700),
      });
    }
    if (currentCase.is_hidden && (isAuthor || moderator)) {
      embed.addFields({
        name: "Moderation",
        value: "This case is hidden from normal members following a moderator review.",
      });
    }
    if (currentCase.status === "closed" && currentCase.solution_revealed_at && !currentCase.is_hidden) {
      embed.addFields({
        name: "Solution",
        value: this.solutionSecret
          ? "The author has published the encrypted solution. Use the spoiler-hidden solution control below."
          : "The solution was published, but CASEBOOK_SOLUTION_SECRET is unavailable on this deployment.",
      });
    }
    if (item.theories.length) {
      const teamNames = new Map(item.teams.map(team => ["team:" + team.id, team.name] as const));
      embed.addFields({
        name: "Visible theory boards",
        value: item.theories.slice(0, 5).map(theory =>
          "#" + theory.id + " · " + (teamNames.get(theory.team_key) ?? "Personal board") + " · " + safeExcerpt(theory.theory, 180) +
          (theory.cited_evidence_ids ? "\nCites: " + theory.cited_evidence_ids : ""),
        ).join("\n\n").slice(0, 900),
      });
    }
    if (isAuthor && currentCase.status === "draft") {
      embed.addFields({
        name: "Builder status",
        value: item.evidence.length + " evidence · " + item.entities.length + " entities · " +
          item.relationships.length + " relationships · " + item.events.length + " timeline events",
      });
    }
    const rows: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> = [];
    const buttons: ButtonBuilder[] = [];
    if (currentCase.status === "published" && !isAuthor) {
      buttons.push(
        new ButtonBuilder().setCustomId("casebook:theory:" + currentCase.id).setLabel("Submit theory").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("casebook:hint:" + currentCase.id).setLabel("Request hint").setStyle(ButtonStyle.Secondary),
      );
      if (!item.viewerTeamId && item.teams.length < 12) {
        buttons.push(new ButtonBuilder().setCustomId("casebook:team-create:" + currentCase.id).setLabel("Create team").setStyle(ButtonStyle.Secondary));
      }
    }
    if (!isAuthor && ["published", "paused"].includes(currentCase.status)) {
      buttons.push(new ButtonBuilder().setCustomId("casebook:report:" + currentCase.id).setLabel("Report content").setStyle(ButtonStyle.Secondary));
    }
    if (isAuthor && ["draft", "published", "paused"].includes(currentCase.status)) {
      if (currentCase.status === "published") {
        buttons.push(
          new ButtonBuilder().setCustomId("casebook:unlock:" + currentCase.id).setLabel("Unlock next clue").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId("casebook:hint:" + currentCase.id).setLabel("Reveal hint").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId("casebook:pause:" + currentCase.id).setLabel("Pause").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId("casebook:close:" + currentCase.id).setLabel("Close case").setStyle(ButtonStyle.Danger),
        );
      } else if (currentCase.status === "paused") {
        buttons.push(new ButtonBuilder().setCustomId("casebook:resume:" + currentCase.id).setLabel("Resume").setStyle(ButtonStyle.Secondary));
      }
      buttons.push(new ButtonBuilder().setCustomId("casebook:cancel:" + currentCase.id).setLabel("Cancel").setStyle(ButtonStyle.Danger));
    }
    if (moderator && !isAuthor && currentCase.status === "published") {
      buttons.push(new ButtonBuilder().setCustomId("casebook:close:" + currentCase.id).setLabel("Close case").setStyle(ButtonStyle.Danger));
    }
    if (currentCase.status === "closed" && currentCase.solution_revealed_at && !currentCase.is_hidden && this.solutionSecret) {
      buttons.push(new ButtonBuilder().setCustomId("casebook:solution-view:" + currentCase.id).setLabel("View spoiler-hidden solution").setStyle(ButtonStyle.Success));
    } else if (currentCase.status === "closed" && !currentCase.is_hidden && isAuthor && this.solutionSecret) {
      buttons.push(new ButtonBuilder().setCustomId("casebook:reveal:" + currentCase.id).setLabel("Publish solution").setStyle(ButtonStyle.Success));
    }
    if (buttons.length) rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(0, 5)));
    if (isAuthor && currentCase.status === "draft") {
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("casebook:manage:" + currentCase.id).setPlaceholder("Build, preview or publish the case")
          .addOptions(
            { label: "Add evidence", value: "add-evidence", description: "Add a clue and its unlock condition." },
            { label: "Add suspect or entity", value: "add-entity", description: "Add fictional people, places or objects." },
            { label: "Connect entities", value: "add-relationship", description: "Create a relationship graph." },
            { label: "Add timeline event", value: "add-event", description: "Add a chronological event." },
            { label: "Add staged hint", value: "add-hint", description: "Prepare a hint for later release." },
            { label: "Add alternate solution", value: "add-solution", description: "Store another encrypted valid solution." },
            { label: "Preview and test", value: "preview", description: "Validate references and reveal paths." },
            { label: "Publish case", value: "publish", description: "Validate and release the starting evidence." },
          ),
      ));
    }
    if (isAuthor && ["draft", "published", "paused"].includes(currentCase.status) && item.evidence.length) {
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("casebook:evidence-edit:" + currentCase.id).setPlaceholder("Edit or correct evidence")
          .addOptions(item.evidence.slice(0, 25).map(entry => ({
            label: (entry.unlock_order + ". " + entry.title).slice(0, 100), value: entry.id,
          }))),
      ));
    }
    if (isAuthor && currentCase.status !== "closed" && currentCase.status !== "cancelled" && item.evidence.length) {
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("casebook:evidence-history:" + currentCase.id).setPlaceholder("View evidence revision history")
          .addOptions(item.evidence.slice(0, 25).map(entry => ({
            label: (entry.unlock_order + ". " + entry.title).slice(0, 100), value: entry.id,
          }))),
      ));
    }
    if (!isAuthor && currentCase.status === "published" && item.discoverableEvidence.length) {
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("casebook:discover-evidence:" + currentCase.id).setPlaceholder("Discover an eligible branch clue")
          .addOptions(item.discoverableEvidence.slice(0, 25).map(entry => ({
            label: (entry.unlock_order + ". " + entry.title).slice(0, 100), value: entry.id,
          }))),
      ));
    }
    if (!isAuthor && !item.viewerTeamId && currentCase.status === "published" && item.teams.length > 0) {
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("casebook:team-join:" + currentCase.id).setPlaceholder("Join an investigation team")
          .addOptions(item.teams.filter(team => !team.is_mine).slice(0, 25).map(team => ({
            label: team.name.slice(0, 100), value: team.id,
            description: team.member_count + " member(s)",
          }))),
      ));
    }
    if (moderator && currentCase.status !== "closed" && currentCase.status !== "cancelled" && item.pendingReports.length) {
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("casebook:report-review:" + currentCase.id).setPlaceholder("Review reported case content")
          .addOptions(item.pendingReports.map(report => ({
            label: (report.target_type + " #" + report.target_id).slice(0, 100), value: report.id,
            description: safeExcerpt(report.reason, 90),
          }))),
      ));
    }
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("casebook:browse").setLabel("Back to cases").setStyle(ButtonStyle.Secondary),
    ));
    return { embeds: [embed], components: rows.slice(0, 5) };
  }
}
