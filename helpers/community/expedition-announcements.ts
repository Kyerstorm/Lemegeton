import { EmbedBuilder, type Client } from "discord.js";
import { EMBED_COLOURS } from "@/helpers/embeds/core.js";
import { logger } from "@/helpers/runtime/logger.js";
import { isFeatureEnabled } from "@/helpers/runtime/settings.js";
import { isGuildSetupComplete } from "@/helpers/runtime/guild-retention.js";
import {
  listExpeditionAnnouncements,
  markExpeditionAnnouncementSynced,
  releaseDueExpeditionStages,
} from "@/helpers/community/expedition.js";

let workerTimer: NodeJS.Timeout | undefined;
let workerPromise: Promise<void> | undefined;

async function syncExpeditionAnnouncements(client: Client): Promise<void> {
  try {
    await releaseDueExpeditionStages();
    const announcements = await listExpeditionAnnouncements();
    for (const expedition of announcements) {
      try {
        if (!await isGuildSetupComplete(expedition.guild_id)
          || !await isFeatureEnabled(expedition.guild_id, "expedition")) continue;
        const guild = await client.guilds.fetch(expedition.guild_id);
        const channel = await guild.channels.fetch(expedition.announcement_channel_id);
        if (!channel || !channel.isTextBased() || !("messages" in channel)) {
          throw new Error("The expedition announcement channel is unavailable.");
        }
        const message = await channel.messages.fetch(expedition.announcement_message_id);
        const description = [
          expedition.description,
          "",
          "**Status:** " + expedition.status,
          "**Progress:** " + expedition.stage_count + " stage(s) · " + expedition.participant_count + " participant(s)",
          "**Mode:** " + expedition.team_mode,
          ...(expedition.team_summary ? ["**Teams:** " + expedition.team_summary] : []),
          ...(expedition.released_stage_summary ? ["**Stages unlocked:** " + expedition.released_stage_summary] : []),
          ...(expedition.status === "completed" ? ["", "The expedition is complete. Final team standings are shown above."] : []),
          "",
          "Use /expedition in this server to join or review your progress.",
        ].join("\n").slice(0, 4_000);
        await message.edit({
          embeds: [new EmbedBuilder()
            .setColor(expedition.status === "completed" ? EMBED_COLOURS.success : EMBED_COLOURS.primary)
            .setTitle("Expedition · " + expedition.title)
            .setDescription(description)],
          allowedMentions: { parse: [] },
        });
        await markExpeditionAnnouncementSynced({
          guildId: expedition.guild_id,
          expeditionId: expedition.id,
          version: expedition.announcement_version,
        });
      } catch (error) {
        logger.warn("Expedition announcement could not be synchronized; the saved expedition remains unchanged", {
          guildId: expedition.guild_id,
          expeditionId: expedition.id,
          reason: error instanceof Error ? error.message : "Unknown announcement error",
        });
      }
    }
  } catch (error) {
    logger.error("Expedition announcement worker failed", {
      reason: error instanceof Error ? error.message : "Unknown worker error",
    });
  }
}

function runExpeditionWorker(client: Client): void {
  if (workerPromise) return;
  const running = syncExpeditionAnnouncements(client);
  workerPromise = running;
  void running.finally(() => {
    if (workerPromise === running) workerPromise = undefined;
  });
}

export function startExpeditionWorker(client: Client): void {
  if (workerTimer) return;
  runExpeditionWorker(client);
  workerTimer = setInterval(() => runExpeditionWorker(client), 60_000);
  workerTimer.unref();
}

export async function stopExpeditionWorker(): Promise<void> {
  if (workerTimer) clearInterval(workerTimer);
  workerTimer = undefined;
  await workerPromise?.catch(() => undefined);
}
