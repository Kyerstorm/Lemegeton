import { z } from "zod";
import type { ArchiveSettings } from "../types/dashboard";

const discordSnowflakeSchema = z.string().regex(/^\d{17,20}$/);
const archiveCategorySchema = z.enum([
  "panels",
  "quotes",
  "fanworks",
  "moodboards",
  "soundtracks",
  "scenes",
  "recommendation-board",
  "theories",
]);
const archiveUploadTypeSchema = z.enum(["image", "audio", "video"]);

export const archiveSettingsSchema: z.ZodType<ArchiveSettings> = z.object({
  enabledCategories: z.array(archiveCategorySchema).min(1).max(8),
  uploadTypes: z.array(archiveUploadTypeSchema).max(3),
  uploadChannelId: discordSnowflakeSchema.nullable(),
  legacyStorageChannelId: discordSnowflakeSchema.nullable(),
  moderationChannelId: discordSnowflakeSchema.nullable(),
  moderatorRoleId: discordSnowflakeSchema.nullable(),
}).strict();
