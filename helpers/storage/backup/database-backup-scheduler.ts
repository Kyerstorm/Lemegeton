import { createDatabaseBackup, listDatabaseBackups } from "@/helpers/storage/backup/database-backups.js";
import type { BotConfig } from "@/helpers/runtime/config.js";
import { logger } from "@/helpers/runtime/logger.js";

export interface DatabaseBackupScheduler {
  start(): void;
  stop(): Promise<void>;
}

export function startDatabaseBackupScheduler(config: BotConfig): DatabaseBackupScheduler {
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;
  let stopped = false;

  const createIfDue = async (): Promise<void> => {
    if (running || stopped) return;
    running = (async () => {
      const intervalMs = config.backupIntervalHours * 60 * 60 * 1000;
      const recent = await listDatabaseBackups(20);
      const latestVerified = recent.find(backup => backup.status === "verified");
      const lastCreated = latestVerified ? new Date(latestVerified.created_at).getTime() : 0;
      if (lastCreated && Date.now() - lastCreated < intervalMs) return;
      const record = await createDatabaseBackup(config, config.adminDiscordId ?? "0");
      logger.info("Scheduled encrypted database backup completed", {
        backupId: record.id,
        offsiteStatus: record.offsite_status,
        sizeBytes: record.size_bytes,
      });
    })().catch(error => {
      logger.error("Scheduled database backup failed", {
        reason: error instanceof Error ? error.message : "Unknown error",
      });
    }).finally(() => {
      running = undefined;
    });
    await running;
  };

  return {
    start() {
      if (timer || stopped) return;
      void createIfDue();
      timer = setInterval(() => void createIfDue(), config.backupIntervalHours * 60 * 60 * 1000);
      timer.unref();
    },
    async stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = undefined;
      await running;
    },
  };
}
