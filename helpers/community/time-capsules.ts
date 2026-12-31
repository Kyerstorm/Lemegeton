import { query, queryOne, transaction } from "@/src/utility/database/libsql/database.js";
import { randomUUID } from "node:crypto";
import { logger } from "@/helpers/runtime/logger.js";
import { cleanText, isValidHttpsUrl, safeDisplay } from "@/helpers/security/security.js";
import { isGuildSetupComplete } from "@/helpers/runtime/guild-retention.js";
import type { Client } from "discord.js";
import { AttachmentBuilder, ChannelType, EmbedBuilder as DiscordEmbedBuilder, PermissionFlagsBits } from "discord.js";
import {
  queueTimeCapsuleAttachmentCleanup,
  readTimeCapsuleAttachment,
  type StoredTimeCapsuleAttachment,
} from "@/helpers/storage/media-storage.js";

export type CapsuleAudience = "owner" | "contributors" | "guild";
export type CapsuleStatus = "collecting" | "sealed" | "revealing" | "revealed" | "cancelled" | "failed";

export interface TimeCapsule {
  id: string;
  guild_id: string;
  owner_id: string;
  channel_id: string;
  title: string;
  description: string;
  release_at: string;
  time_zone: string;
  audience: CapsuleAudience;
  status: CapsuleStatus;
  delivery_error: string | null;
  revealed_message_id: string | null;
  created_at: string;
  contribution_count: number;
}

export interface TimeCapsuleContribution {
  id: string;
  contributor_id: string;
  content: string;
  attachment_name: string | null;
  attachment_content_type: string | null;
  attachment_size_bytes: number | null;
  source_url: string | null;
  created_at: string;
}

interface DueCapsule {
  id: string;
  guild_id: string;
  owner_id: string;
  channel_id: string;
  title: string;
  description: string;
  audience: CapsuleAudience;
  release_at: string;
  time_zone: string;
  claim_token: string;
}

interface DeliverableTimeCapsuleContribution extends TimeCapsuleContribution {
  object_key: string | null;
}

const USER_ID_PATTERN = /^\d{17,20}$/;
const MAX_CAPSULE_FILE_ATTACHMENTS = 9;
const MAX_CAPSULE_TOTAL_FILE_BYTES = 18 * 1024 * 1024;
let workerTimer: NodeJS.Timeout | undefined;
let workerPromise: Promise<void> | undefined;
let workerRunning = false;

function requiredText(value: string, maximum: number, label: string): string {
  const clean = cleanText(value, maximum);
  if (!clean) throw new Error(label + " is required.");
  return clean;
}

function parseFutureDate(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.getTime() < Date.now() + 60_000) {
    throw new Error("Choose a valid release time at least one minute in the future.");
  }
  return date.toISOString();
}

function normalizeTimeZone(value: string): string {
  const timeZone = value.trim();
  if (!timeZone) throw new Error("Choose an IANA time zone, for example Europe/Copenhagen.");
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone }).resolvedOptions().timeZone;
  } catch {
    throw new Error("Choose a valid IANA time zone, for example Europe/Copenhagen.");
  }
}

export function zonedDateTimeToIso(value: string, timeZoneInput: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) throw new Error("Use a local date and time in YYYY-MM-DD HH:mm format.");
  const [, yearText, monthText, dayText, hourText, minuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const wallTime = Date.UTC(year, month - 1, day, hour, minute);
  const wallDate = new Date(wallTime);
  if (year < 100 || wallDate.getUTCFullYear() !== year || wallDate.getUTCMonth() !== month - 1
    || wallDate.getUTCDate() !== day || wallDate.getUTCHours() !== hour || wallDate.getUTCMinutes() !== minute) {
    throw new Error("Choose a real calendar date and time.");
  }

  const timeZone = normalizeTimeZone(timeZoneInput);
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const readParts = (instant: number): number[] => {
    const parts = formatter.formatToParts(new Date(instant));
    const valueFor = (type: Intl.DateTimeFormatPartTypes): number =>
      Number(parts.find(part => part.type === type)?.value ?? NaN);
    return [
      valueFor("year"),
      valueFor("month"),
      valueFor("day"),
      valueFor("hour"),
      valueFor("minute"),
    ];
  };
  const expected = [year, month, day, hour, minute];
  const offsets = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 3) {
    const instant = wallTime + hours * 3_600_000;
    const [localYear, localMonth, localDay, localHour, localMinute] = readParts(instant);
    const localAsUtc = Date.UTC(localYear!, localMonth! - 1, localDay!, localHour!, localMinute!);
    offsets.add(localAsUtc - instant);
  }

  const matches = [...offsets]
    .map(offset => wallTime - offset)
    .filter(instant => readParts(instant).every((part, index) => part === expected[index]));
  const uniqueMatches = [...new Set(matches)];
  if (uniqueMatches.length === 0) {
    throw new Error("That local time does not exist in " + timeZone + " because of a daylight-saving transition.");
  }
  if (uniqueMatches.length > 1) {
    throw new Error("That local time occurs twice in " + timeZone + " because of a daylight-saving transition. Choose a different time.");
  }
  return new Date(uniqueMatches[0]!).toISOString();
}

export async function createTimeCapsule(input: {
  guildId: string;
  ownerId: string;
  channelId: string;
  title: string;
  description?: string;
  releaseAt: string;
  timeZone?: string;
  audience?: CapsuleAudience;
}): Promise<string> {
  if (!USER_ID_PATTERN.test(input.guildId) || !USER_ID_PATTERN.test(input.ownerId) || !USER_ID_PATTERN.test(input.channelId)) {
    throw new Error("A valid server, owner and destination channel are required.");
  }
  const title = requiredText(input.title, 180, "Capsule title");
  const description = cleanText(input.description, 800);
  const timeZone = normalizeTimeZone(input.timeZone ?? "UTC");
  const releaseAt = parseFutureDate(input.timeZone
    ? zonedDateTimeToIso(input.releaseAt, timeZone)
    : input.releaseAt);
  const audience = input.audience ?? "guild";
  if (!["owner", "contributors", "guild"].includes(audience)) throw new Error("Choose a valid capsule audience.");
  return transaction(async client => {
    const created = await client.query<{ id: string }>(
      `INSERT INTO time_capsules (guild_id,owner_id,channel_id,title,description,release_at,audience)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id::text AS id`,
      [input.guildId,input.ownerId,input.channelId,title,description,releaseAt,audience],
    );
    const id = created.rows[0]?.id;
    if (!id) throw new Error("The time capsule could not be created.");
    await client.query(
      "INSERT INTO time_capsule_time_zones (capsule_id,guild_id,time_zone) VALUES ($1,$2,$3)",
      [id,input.guildId,timeZone],
    );
    return id;
  });
}

export async function listTimeCapsules(guildId: string, limit = 15, viewerId?: string): Promise<Array<{
  id: string; owner_id: string; title: string; release_at: string; time_zone: string; audience: CapsuleAudience; status: CapsuleStatus; contribution_count: number;
}>> {
  return query(
    `SELECT c.id::text,
      CASE WHEN c.audience='guild' OR c.owner_id=$3 THEN c.owner_id::text ELSE '' END AS owner_id,
      c.title,c.release_at,
      COALESCE((SELECT z.time_zone FROM time_capsule_time_zones z WHERE z.capsule_id=c.id AND z.guild_id=c.guild_id),'UTC') AS time_zone,
      c.audience,c.status,
      (SELECT COUNT(*) FROM time_capsule_contributions x WHERE x.capsule_id=c.id AND x.guild_id=c.guild_id)::INT AS contribution_count
     FROM time_capsules c WHERE c.guild_id=$1
       AND (
         c.status IN ('collecting','sealed')
         OR (c.status='failed' AND c.owner_id=$3)
         OR (c.status='revealed' AND (
           c.audience='guild' OR c.owner_id=$3
           OR (c.audience='contributors' AND EXISTS (
             SELECT 1 FROM time_capsule_contributions v
             WHERE v.capsule_id=c.id AND v.guild_id=c.guild_id AND v.contributor_id=$3
           ))
         ))
       )
       AND (c.audience<>'owner' OR c.owner_id=$3)
     ORDER BY CASE WHEN c.status='failed' THEN 0 WHEN c.status='revealed' THEN 2 ELSE 1 END,
       CASE WHEN c.status IN ('collecting','sealed') THEN c.release_at END ASC,
       CASE WHEN c.status='revealed' THEN c.release_at END DESC LIMIT $2`,
    [guildId,Math.max(1,Math.min(25,Math.floor(limit))),viewerId??""],
  );
}

export async function getTimeCapsule(guildId: string, capsuleId: string, viewerId?: string): Promise<{
  capsule: TimeCapsule;
  contributions: TimeCapsuleContribution[];
} | null> {
  const viewer = viewerId ?? "";
  const capsule = await queryOne<TimeCapsule>(
    `SELECT c.id::text,c.guild_id::text,
      CASE WHEN c.audience='guild' OR c.owner_id=$3 THEN c.owner_id::text ELSE '' END AS owner_id,
      CASE WHEN c.audience='guild' OR c.owner_id=$3 THEN c.channel_id::text ELSE '' END AS channel_id,
      c.title,
      CASE
        WHEN c.status='collecting' AND c.owner_id=$3 THEN c.description
        WHEN c.status='revealed' AND (c.audience='guild' OR c.owner_id=$3 OR
          (c.audience='contributors' AND EXISTS (SELECT 1 FROM time_capsule_contributions v WHERE v.capsule_id=c.id AND v.guild_id=c.guild_id AND v.contributor_id=$3))) THEN c.description
        ELSE ''
      END AS description,
      c.release_at,
      COALESCE((SELECT z.time_zone FROM time_capsule_time_zones z WHERE z.capsule_id=c.id AND z.guild_id=c.guild_id),'UTC') AS time_zone,
      c.audience,c.status,
      CASE WHEN c.owner_id=$3 THEN c.delivery_error ELSE NULL END AS delivery_error,
      CASE WHEN c.owner_id=$3 THEN c.revealed_message_id::text ELSE NULL END AS revealed_message_id,
      c.created_at,
      (SELECT COUNT(*) FROM time_capsule_contributions x WHERE x.capsule_id=c.id AND x.guild_id=c.guild_id)::INT AS contribution_count
     FROM time_capsules c WHERE c.id=$1 AND c.guild_id=$2
       AND (c.audience<>'owner' OR c.owner_id=$3)
       AND (c.status NOT IN ('failed','cancelled') OR c.owner_id=$3)
       AND (c.status<>'revealed' OR c.audience<>'contributors' OR c.owner_id=$3 OR EXISTS (
         SELECT 1 FROM time_capsule_contributions v
         WHERE v.capsule_id=c.id AND v.guild_id=c.guild_id AND v.contributor_id=$3
       ))`,
    [capsuleId,guildId,viewer],
  );
  if (!capsule) return null;
  const contributions = await query<TimeCapsuleContribution>(
    `SELECT
      CASE
        WHEN c.audience='guild' OR c.owner_id=$3 OR x.contributor_id=$3
          OR (c.status='revealed' AND c.audience='contributors' AND EXISTS (
            SELECT 1 FROM time_capsule_contributions v
            WHERE v.capsule_id=c.id AND v.guild_id=c.guild_id AND v.contributor_id=$3
          )) THEN x.id::text
        ELSE ''
      END AS id,
      CASE
        WHEN c.audience='guild' OR c.owner_id=$3 OR x.contributor_id=$3
          OR (c.status='revealed' AND c.audience='contributors' AND EXISTS (
            SELECT 1 FROM time_capsule_contributions v
            WHERE v.capsule_id=c.id AND v.guild_id=c.guild_id AND v.contributor_id=$3
          )) THEN x.contributor_id::text
        ELSE ''
      END AS contributor_id,
      CASE
        WHEN c.status='collecting' AND (c.owner_id=$3 OR x.contributor_id=$3) THEN x.content
        WHEN c.status='revealed' AND (c.audience='guild' OR c.owner_id=$3 OR
          (c.audience='contributors' AND EXISTS (SELECT 1 FROM time_capsule_contributions v WHERE v.capsule_id=c.id AND v.guild_id=c.guild_id AND v.contributor_id=$3))) THEN x.content
        ELSE ''
      END AS content,
      CASE
        WHEN c.status='collecting' AND (c.owner_id=$3 OR x.contributor_id=$3) THEN x.attachment_name
        WHEN c.status='revealed' AND (c.audience='guild' OR c.owner_id=$3 OR
          (c.audience='contributors' AND EXISTS (SELECT 1 FROM time_capsule_contributions v WHERE v.capsule_id=c.id AND v.guild_id=c.guild_id AND v.contributor_id=$3))) THEN x.attachment_name
        ELSE NULL
      END AS attachment_name,
      CASE
        WHEN c.status='collecting' AND (c.owner_id=$3 OR x.contributor_id=$3) THEN x.attachment_content_type
        WHEN c.status='revealed' AND (c.audience='guild' OR c.owner_id=$3 OR
          (c.audience='contributors' AND EXISTS (SELECT 1 FROM time_capsule_contributions v WHERE v.capsule_id=c.id AND v.guild_id=c.guild_id AND v.contributor_id=$3))) THEN x.attachment_content_type
        ELSE NULL
      END AS attachment_content_type,
      CASE
        WHEN c.status='collecting' AND (c.owner_id=$3 OR x.contributor_id=$3) THEN x.attachment_size_bytes
        WHEN c.status='revealed' AND (c.audience='guild' OR c.owner_id=$3 OR
          (c.audience='contributors' AND EXISTS (SELECT 1 FROM time_capsule_contributions v WHERE v.capsule_id=c.id AND v.guild_id=c.guild_id AND v.contributor_id=$3))) THEN x.attachment_size_bytes
        ELSE NULL
      END AS attachment_size_bytes,
      CASE
        WHEN c.status='collecting' AND (c.owner_id=$3 OR x.contributor_id=$3) THEN x.source_url
        WHEN c.status='revealed' AND (c.audience='guild' OR c.owner_id=$3 OR
          (c.audience='contributors' AND EXISTS (SELECT 1 FROM time_capsule_contributions v WHERE v.capsule_id=c.id AND v.guild_id=c.guild_id AND v.contributor_id=$3))) THEN x.source_url
        ELSE NULL
      END AS source_url,
      CASE
        WHEN c.audience='guild' OR c.owner_id=$3 OR x.contributor_id=$3
          OR (c.status='revealed' AND c.audience='contributors' AND EXISTS (
            SELECT 1 FROM time_capsule_contributions v
            WHERE v.capsule_id=c.id AND v.guild_id=c.guild_id AND v.contributor_id=$3
          )) THEN x.created_at
        ELSE ''
      END AS created_at
     FROM time_capsule_contributions x JOIN time_capsules c ON c.id=x.capsule_id AND c.guild_id=x.guild_id
     WHERE x.capsule_id=$1 AND x.guild_id=$2 ORDER BY x.created_at ASC LIMIT 100`,
    [capsuleId,guildId,viewer],
  );
  return { capsule, contributions };
}

export async function contributeToTimeCapsule(input: {
  guildId: string; capsuleId: string; contributorId: string; content: string;
  attachment?: StoredTimeCapsuleAttachment; sourceUrl?: string; removeAttachment?: boolean;
}): Promise<boolean> {
  if (!USER_ID_PATTERN.test(input.guildId) || !USER_ID_PATTERN.test(input.contributorId)) {
    throw new Error("A valid server and Discord contributor ID are required.");
  }
  const content = cleanText(input.content, 2_500);
  const sourceValue = input.sourceUrl?.trim() ?? "";
  if (sourceValue.length > 500) throw new Error("Capsule source links are limited to 500 characters.");
  const sourceUrl = isValidHttpsUrl(sourceValue);

  const attachment = input.attachment ?? null;
  if (attachment && input.removeAttachment) {
    throw new Error("Upload a replacement file or remove the current file, not both.");
  }
  if (attachment) {
    const prefix = `time-capsules/${input.guildId}/`;
    if (!attachment.objectKey.startsWith(prefix)
      || attachment.objectKey.slice(prefix.length).includes("/")
      || attachment.objectKey.includes("..")
      || !attachment.name || attachment.name.length > 120
      || attachment.sizeBytes < 1 || attachment.sizeBytes > 8 * 1024 * 1024
      || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(attachment.contentType)) {
      throw new Error("The capsule attachment metadata is invalid.");
    }
  }

  const previousObjectKey = await transaction(async client => {
    const selected = await client.query(
      "SELECT owner_id::text,status,audience FROM time_capsules WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.capsuleId,input.guildId],
    );
    const capsule = selected.rows[0] as { owner_id: string; status: string; audience: string } | undefined;
    if (!capsule || capsule.status !== "collecting" || (capsule.audience === "owner" && capsule.owner_id !== input.contributorId)) {
      throw new Error("That capsule is not accepting contributions.");
    }

    const existing = await client.query(
      "SELECT object_key,attachment_name,attachment_size_bytes FROM time_capsule_contributions WHERE capsule_id=$1 AND guild_id=$2 AND contributor_id=$3",
      [input.capsuleId,input.guildId,input.contributorId],
    );
    const previousKey = (existing.rows[0] as { object_key: string | null } | undefined)?.object_key ?? null;
    if (!content && !attachment && !sourceUrl && (!previousKey || input.removeAttachment)) {
      throw new Error("Add a message, one supported file or an HTTPS source link.");
    }
    if (input.removeAttachment && !previousKey) {
      throw new Error("Your contribution does not have an attachment to remove.");
    }

    const countResult = await client.query(
      "SELECT COUNT(*) AS count FROM time_capsule_contributions WHERE capsule_id=$1 AND guild_id=$2",
      [input.capsuleId,input.guildId],
    );
    if (Number((countResult.rows[0] as { count: number | string } | undefined)?.count ?? 0) >= 50 && !existing.rowCount) {
      throw new Error("This capsule has reached its 50-contributor limit.");
    }

    if (attachment) {
      const mediaAsset = await client.query(
        "SELECT content_type,size_bytes FROM media_assets " +
        "WHERE provider='rocksdb' AND is_private=TRUE AND guild_id=$1 AND namespace=$2 AND object_key=$3 AND uploaded_by=$4 FOR SHARE",
        [input.guildId,`time-capsules/${input.guildId}`,attachment.objectKey,input.contributorId],
      );
      const registeredAsset = mediaAsset.rows[0] as { content_type: string; size_bytes: string | number } | undefined;
      if (!registeredAsset) throw new Error("That attachment is not registered to this contributor and server.");
      if (registeredAsset.content_type !== attachment.contentType || Number(registeredAsset.size_bytes) !== attachment.sizeBytes) {
        throw new Error("The capsule attachment metadata does not match its stored file.");
      }
      const attachmentCount = await client.query(
        "SELECT COUNT(*) AS count,COALESCE(SUM(attachment_size_bytes),0) AS size_bytes " +
        "FROM time_capsule_contributions WHERE capsule_id=$1 AND guild_id=$2 AND object_key IS NOT NULL AND contributor_id<>$3",
        [input.capsuleId,input.guildId,input.contributorId],
      );
      const stored = attachmentCount.rows[0] as { count: number | string; size_bytes: number | string } | undefined;
      if (Number(stored?.count ?? 0) >= MAX_CAPSULE_FILE_ATTACHMENTS) {
        throw new Error("A capsule can contain at most 9 uploaded files; one of Discord's 10 attachment slots is reserved for its complete transcript.");
      }
      if (Number(stored?.size_bytes ?? 0) + attachment.sizeBytes > MAX_CAPSULE_TOTAL_FILE_BYTES) {
        throw new Error("A capsule's uploaded files must total 18 MB or less so the reveal fits Discord's message-size limit.");
      }
    }

    const result = await client.query(
      `INSERT INTO time_capsule_contributions
       (capsule_id,guild_id,contributor_id,content,object_key,source_url,attachment_name,attachment_content_type,attachment_size_bytes)
       SELECT c.id,c.guild_id,$3,$4,$5,$6,$7,$8,$9 FROM time_capsules c
       WHERE c.id=$1 AND c.guild_id=$2 AND c.status='collecting'
         AND (c.audience<>'owner' OR c.owner_id=$3)
       ON CONFLICT (capsule_id,contributor_id) DO UPDATE SET
         content=excluded.content,
         object_key=CASE WHEN $10 THEN NULL ELSE COALESCE(excluded.object_key,time_capsule_contributions.object_key) END,
         source_url=excluded.source_url,
         attachment_name=CASE WHEN $10 THEN NULL ELSE COALESCE(excluded.attachment_name,time_capsule_contributions.attachment_name) END,
         attachment_content_type=CASE WHEN $10 THEN NULL ELSE COALESCE(excluded.attachment_content_type,time_capsule_contributions.attachment_content_type) END,
         attachment_size_bytes=CASE WHEN $10 THEN NULL ELSE COALESCE(excluded.attachment_size_bytes,time_capsule_contributions.attachment_size_bytes) END,
         created_at=CURRENT_TIMESTAMP
       RETURNING id::text AS id`,
      [
        input.capsuleId,input.guildId,input.contributorId,content,attachment?.objectKey??null,sourceUrl,
        attachment?.name??null,attachment?.contentType??null,attachment?.sizeBytes??null,input.removeAttachment===true,
      ],
    );
    if (!result.rowCount) throw new Error("That capsule is not accepting contributions.");
    return previousKey;
  });

  if (previousObjectKey && (input.removeAttachment === true
    || (attachment !== null && previousObjectKey !== attachment.objectKey))) {
    await queueTimeCapsuleAttachmentCleanup(input.guildId,previousObjectKey);
  }
  return true;
}

export async function updateTimeCapsuleDetails(input: {
  guildId: string; capsuleId: string; ownerId: string; title: string; description?: string;
  releaseAt: string; timeZone: string;
}): Promise<void> {
  const title = requiredText(input.title, 180, "Capsule title");
  const description = cleanText(input.description, 800);
  const timeZone = normalizeTimeZone(input.timeZone);
  const releaseAt = parseFutureDate(zonedDateTimeToIso(input.releaseAt, timeZone));
  await transaction(async client => {
    const result = await client.query(
      "SELECT owner_id::text,status FROM time_capsules WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.capsuleId,input.guildId],
    );
    const capsule = result.rows[0] as { owner_id: string; status: string } | undefined;
    if (!capsule || capsule.owner_id !== input.ownerId) throw new Error("Only the capsule owner can edit it.");
    if (capsule.status !== "collecting") throw new Error("Capsule details can only be edited while it is collecting.");
    await client.query(
      "UPDATE time_capsules SET title=$1,description=$2,release_at=$3 WHERE id=$4 AND guild_id=$5 AND status='collecting'",
      [title,description,releaseAt,input.capsuleId,input.guildId],
    );
    await client.query(
      "INSERT INTO time_capsule_time_zones (capsule_id,guild_id,time_zone) VALUES ($1,$2,$3) " +
      "ON CONFLICT (capsule_id,guild_id) DO UPDATE SET time_zone=excluded.time_zone",
      [input.capsuleId,input.guildId,timeZone],
    );
  });
}

export async function withdrawTimeCapsuleContribution(input: {
  guildId: string; capsuleId: string; contributorId: string;
}): Promise<boolean> {
  const result = await transaction(async client => {
    const capsule = await client.query<{ status: string }>(
      "SELECT status FROM time_capsules WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.capsuleId,input.guildId],
    );
    if (capsule.rows[0]?.status !== "collecting") return { removed: false, objectKey: null };
    const rows = await client.query<{ object_key: string | null }>(
      "DELETE FROM time_capsule_contributions WHERE capsule_id=$1 AND guild_id=$2 AND contributor_id=$3 RETURNING object_key",
      [input.capsuleId,input.guildId,input.contributorId],
    );
    return {
      removed: rows.rowCount > 0,
      objectKey: rows.rows[0]?.object_key ?? null,
    };
  });
  if (result.objectKey) await queueTimeCapsuleAttachmentCleanup(input.guildId,result.objectKey);
  return result.removed;
}

export async function moveTimeCapsuleDestination(input: {
  guildId: string; capsuleId: string; ownerId: string; channelId: string; confirmation?: string;
}): Promise<void> {
  if (!USER_ID_PATTERN.test(input.channelId)) throw new Error("Enter a valid Discord channel ID.");
  await transaction(async client => {
    const result = await client.query(
      "SELECT owner_id::text,status,audience,revealed_message_id::text FROM time_capsules WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.capsuleId,input.guildId],
    );
    const capsule = result.rows[0] as {
      owner_id: string; status: string; audience: string; revealed_message_id: string | null;
    } | undefined;
    if (!capsule || capsule.owner_id !== input.ownerId) throw new Error("Only the capsule owner can change its destination.");
    if (capsule.audience !== "guild") throw new Error("Only guild-audience capsules have a destination channel.");
    if (capsule.status === "failed") {
      if (capsule.revealed_message_id) throw new Error("A recorded reveal already exists; reconcile it instead of moving the capsule.");
      if (input.confirmation?.trim() !== "NO MESSAGE WAS POSTED") {
        throw new Error("Check the original channel and type NO MESSAGE WAS POSTED before moving this failed reveal.");
      }
      await client.query(
        "UPDATE time_capsules SET channel_id=$1,status='sealed',delivery_error=NULL,claim_token=NULL,claimed_at=NULL " +
        "WHERE id=$2 AND guild_id=$3 AND owner_id=$4 AND status='failed' AND revealed_message_id IS NULL",
        [input.channelId,input.capsuleId,input.guildId,input.ownerId],
      );
      return;
    }
    if (!["collecting","sealed"].includes(capsule.status)) throw new Error("The destination can only change before delivery begins.");
    await client.query(
      "UPDATE time_capsules SET channel_id=$1 WHERE id=$2 AND guild_id=$3 AND status IN ('collecting','sealed')",
      [input.channelId,input.capsuleId,input.guildId],
    );
  });
}

export async function markFailedTimeCapsuleDelivered(input: {
  guildId: string; capsuleId: string; ownerId: string; confirmation: string; messageId?: string;
}): Promise<boolean> {
  return transaction(async client => {
    const result = await client.query(
      "SELECT owner_id::text,status,audience FROM time_capsules WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.capsuleId,input.guildId],
    );
    const capsule = result.rows[0] as { owner_id: string; status: string; audience: string } | undefined;
    if (!capsule || capsule.owner_id !== input.ownerId) throw new Error("Only the capsule owner can reconcile delivery.");
    if (capsule.status !== "failed") throw new Error("Only a failed delivery can be reconciled.");
    const expected = capsule.audience === "contributors" ? "ALL RECIPIENTS RECEIVED IT" : "DELIVERED";
    if (input.confirmation.trim() !== expected) {
      throw new Error("Confirm the actual delivery outcome by typing: " + expected);
    }
    if (capsule.audience === "guild" && !USER_ID_PATTERN.test(input.messageId ?? "")) {
      throw new Error("Provide the Discord message ID of the reveal in the configured channel.");
    }
    const updated = await client.query(
      "UPDATE time_capsules SET status='revealed',revealed_message_id=$1,revealed_at=CURRENT_TIMESTAMP," +
      "delivery_error=NULL,claim_token=NULL,claimed_at=NULL WHERE id=$2 AND guild_id=$3 AND owner_id=$4 AND status='failed' RETURNING id",
      [input.messageId ?? null,input.capsuleId,input.guildId,input.ownerId],
    );
    return updated.rowCount > 0;
  });
}

export async function retryFailedTimeCapsule(input: {
  guildId: string; capsuleId: string; ownerId: string; confirmation: string;
}): Promise<boolean> {
  return transaction(async client => {
    const result = await client.query(
      "SELECT owner_id::text,status,audience,revealed_message_id::text FROM time_capsules WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.capsuleId,input.guildId],
    );
    const capsule = result.rows[0] as {
      owner_id: string; status: string; audience: string; revealed_message_id: string | null;
    } | undefined;
    if (!capsule || capsule.owner_id !== input.ownerId) throw new Error("Only the capsule owner can retry delivery.");
    if (capsule.status !== "failed") throw new Error("Only a failed delivery can be retried.");
    if (capsule.revealed_message_id) throw new Error("A recorded reveal message already exists; do not retry it.");
    const expected = capsule.audience === "guild" ? "NO MESSAGE WAS POSTED"
      : capsule.audience === "owner" ? "NO DM WAS RECEIVED" : "RETRY MAY DUPLICATE RECEIVED DMS";
    if (input.confirmation.trim() !== expected) {
      throw new Error("Delivery is never retried automatically. Confirm the destination was checked by typing: " + expected);
    }
    const updated = await client.query(
      "UPDATE time_capsules SET status='sealed',delivery_error=NULL,claim_token=NULL,claimed_at=NULL " +
      "WHERE id=$1 AND guild_id=$2 AND owner_id=$3 AND status='failed' AND revealed_message_id IS NULL RETURNING id",
      [input.capsuleId,input.guildId,input.ownerId],
    );
    return updated.rowCount > 0;
  });
}

export async function sealTimeCapsule(input: {
  guildId: string; capsuleId: string; ownerId: string;
}): Promise<void> {
  await transaction(async client => {
    const result = await client.query(
      "SELECT owner_id::text,status,release_at FROM time_capsules WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.capsuleId,input.guildId],
    );
    const capsule = result.rows[0] as { owner_id: string; status: string; release_at: string } | undefined;
    if (!capsule || capsule.owner_id !== input.ownerId) throw new Error("Only the capsule owner can seal it.");
    if (capsule.status !== "collecting") throw new Error("This capsule is no longer collecting contributions.");
    if (new Date(capsule.release_at).getTime() <= Date.now()) throw new Error("The scheduled release time has passed.");
    const contributions = await client.query(
      "SELECT id FROM time_capsule_contributions WHERE capsule_id=$1 AND guild_id=$2 LIMIT 1",
      [input.capsuleId,input.guildId],
    );
    if (!contributions.rowCount) throw new Error("Add at least one contribution before sealing the capsule.");
    await client.query(
      "UPDATE time_capsules SET status='sealed',sealed_at=CURRENT_TIMESTAMP WHERE id=$1 AND guild_id=$2 AND status='collecting'",
      [input.capsuleId,input.guildId],
    );
  });
}

export async function cancelTimeCapsule(input: {
  guildId: string; capsuleId: string; ownerId: string;
}): Promise<void> {
  const objectKeys = await transaction(async client => {
    const selected = await client.query(
      "SELECT owner_id::text,status FROM time_capsules WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.capsuleId,input.guildId],
    );
    const capsule = selected.rows[0] as { owner_id: string; status: string } | undefined;
    if (!capsule || capsule.owner_id !== input.ownerId) throw new Error("Only the capsule owner can cancel it.");
    if (!["collecting","sealed"].includes(capsule.status)) throw new Error("This capsule can no longer be cancelled.");

    const attachments = await client.query(
      "SELECT object_key FROM time_capsule_contributions WHERE capsule_id=$1 AND guild_id=$2 AND object_key IS NOT NULL",
      [input.capsuleId,input.guildId],
    );
    const keys = attachments.rows.map(row => (row as { object_key: string }).object_key);
    await client.query(
      "UPDATE time_capsule_contributions SET content='',source_url=NULL,object_key=NULL,attachment_name=NULL," +
      "attachment_content_type=NULL,attachment_size_bytes=NULL WHERE capsule_id=$1 AND guild_id=$2",
      [input.capsuleId,input.guildId],
    );
    await client.query(
      "UPDATE time_capsules SET status='cancelled',description='' WHERE id=$1 AND guild_id=$2 AND status IN ('collecting','sealed')",
      [input.capsuleId,input.guildId],
    );
    return keys;
  });
  for (const objectKey of objectKeys) {
    await queueTimeCapsuleAttachmentCleanup(input.guildId,objectKey);
  }
}

export interface StaleTimeCapsuleDelivery {
  id: string;
  guild_id: string;
  owner_id: string;
  audience: CapsuleAudience;
}

export async function markStaleTimeCapsuleClaimsFailed(): Promise<StaleTimeCapsuleDelivery[]> {
  return query<StaleTimeCapsuleDelivery>(
    `UPDATE time_capsules
     SET status='failed',delivery_error='Delivery status unknown after the worker claim expired. Check the destination before retrying.',
       claim_token=NULL,claimed_at=NULL
     WHERE status='revealing' AND claimed_at<=datetime('now','-5 minutes')
     RETURNING id::text,guild_id::text,owner_id::text,audience`,
    [],
  );
}

export async function claimDueTimeCapsules(limit = 10): Promise<DueCapsule[]> {
  const safeLimit = Math.max(1,Math.min(25,Math.floor(limit)));
  const claimToken = randomUUID();
  return transaction(async client => {
    const result = await client.query<Omit<DueCapsule,"time_zone">>(
      `UPDATE time_capsules SET status='revealing',claim_token=$1,claimed_at=CURRENT_TIMESTAMP
       WHERE id IN (
         SELECT id FROM time_capsules WHERE status='sealed' AND datetime(release_at)<=datetime('now')
         ORDER BY release_at ASC LIMIT $2
       ) AND status='sealed'
       RETURNING id::text,guild_id::text,owner_id::text,channel_id::text,title,description,audience,release_at,claim_token`,
      [claimToken,safeLimit],
    );
    const claimed: DueCapsule[] = [];
    for (const capsule of result.rows) {
      const zone = await client.query<{ time_zone: string }>(
        "SELECT time_zone FROM time_capsule_time_zones WHERE capsule_id=$1 AND guild_id=$2",
        [capsule.id,capsule.guild_id],
      );
      claimed.push({...capsule,time_zone:zone.rows[0]?.time_zone??"UTC"});
    }
    return claimed;
  });
}

async function getTimeCapsuleContributions(guildId: string, capsuleId: string, claimToken: string): Promise<DeliverableTimeCapsuleContribution[]> {
  return query<DeliverableTimeCapsuleContribution>(
    `SELECT x.id::text,x.contributor_id::text,x.content,x.object_key,x.attachment_name,x.attachment_content_type,
        x.attachment_size_bytes,x.source_url,x.created_at
     FROM time_capsule_contributions x JOIN time_capsules c ON c.id=x.capsule_id AND c.guild_id=x.guild_id
     WHERE x.guild_id=$1 AND x.capsule_id=$2 AND c.status='revealing' AND c.claim_token=$3
     ORDER BY x.created_at ASC LIMIT 50`,
    [guildId,capsuleId,claimToken],
  );
}

export async function finishTimeCapsuleReveal(input: {
  guildId: string; capsuleId: string; claimToken: string; messageId?: string;
  failedReason?: string;
}): Promise<boolean> {
  const nextStatus = input.failedReason ? "failed" : "revealed";
  const result = await query(
    `UPDATE time_capsules SET status=$1,revealed_message_id=$2,delivery_error=$3,revealed_at=CASE WHEN $1='revealed' THEN CURRENT_TIMESTAMP ELSE NULL END,
      claim_token=NULL,claimed_at=NULL
     WHERE id=$4 AND guild_id=$5 AND status='revealing' AND claim_token=$6 RETURNING id`,
    [nextStatus,input.messageId??null,input.failedReason?.slice(0,500)??null,input.capsuleId,input.guildId,input.claimToken],
  );
  return result.length > 0;
}

function capsuleTranscript(capsule: DueCapsule, contributions: TimeCapsuleContribution[]): Buffer {
  const lines = [
    "TIME CAPSULE: " + cleanText(capsule.title,180),
    "SCHEDULED REVEAL: " + new Date(capsule.release_at).toISOString(),
    "TIME ZONE: " + capsule.time_zone,
    "AUDIENCE: " + capsule.audience,
    "",
    "REVEAL MESSAGE:",
    cleanText(capsule.description,800) || "No reveal message was added.",
    "",
    "CONTRIBUTIONS",
    "=============",
  ];
  for (const contribution of contributions) {
    lines.push(
      "",
      "CONTRIBUTOR: " + contribution.contributor_id,
      "MESSAGE: " + (cleanText(contribution.content,2_500) || "No written message."),
    );
    if (contribution.source_url) lines.push("SOURCE: " + contribution.source_url);
    if (contribution.attachment_name) {
      lines.push(
        "ATTACHMENT: " + cleanText(contribution.attachment_name,120),
        "ATTACHMENT SIZE: " + Number(contribution.attachment_size_bytes ?? 0) + " bytes",
      );
    }
    lines.push("---");
  }
  return Buffer.from(lines.join("\n"),"utf8");
}

function revealEmbeds(capsule: DueCapsule, contributions: TimeCapsuleContribution[]): DiscordEmbedBuilder[] {
  const attachmentCount = contributions.filter(item => item.attachment_name).length;
  return [
    new DiscordEmbedBuilder()
      .setTitle("Time capsule · " + safeDisplay(capsule.title,180))
      .setDescription(safeDisplay(capsule.description,800) || "The complete capsule transcript is attached.")
      .addFields(
        {name:"Contributions",value:String(contributions.length),inline:true},
        {name:"Uploaded files",value:String(attachmentCount),inline:true},
        {name:"Complete transcript",value:"All contribution text, source links and attachment details are included in the attached transcript.",inline:false},
      )
      .setFooter({text:"Time Capsule #"+capsule.id+" · Lemegeton reveal"}),
  ];
}

async function deliverCapsule(client: Client, capsule: DueCapsule): Promise<string | undefined> {
  const guild = client.guilds.cache.get(capsule.guild_id)
    ?? await client.guilds.fetch(capsule.guild_id).catch(() => null);
  if (!guild) throw new Error("The bot is no longer a member of this server; scheduled capsule delivery is paused.");
  if (!await isGuildSetupComplete(capsule.guild_id)) {
    throw new Error("This server's required data-retention setup is not complete; scheduled capsule delivery is paused.");
  }

  const contributions = await getTimeCapsuleContributions(capsule.guild_id,capsule.id,capsule.claim_token);
  if (!contributions.length) throw new Error("The sealed capsule has no stored contributions.");
  const embeds = revealEmbeds(capsule,contributions);
  const attachmentBytes: Array<{name:string;bytes:Buffer}> = [];
  let totalAttachmentBytes = 0;
  for (const contribution of contributions) {
    if (!contribution.attachment_name) continue;
    if (!contribution.object_key) throw new Error("A capsule attachment was removed before its reveal.");
    const bytes = await readTimeCapsuleAttachment(contribution.object_key,capsule.guild_id);
    if (!bytes) throw new Error("A stored capsule attachment is missing or belongs to a different server.");
    totalAttachmentBytes += bytes.byteLength;
    attachmentBytes.push({name:contribution.attachment_name,bytes});
  }
  if (attachmentBytes.length > MAX_CAPSULE_FILE_ATTACHMENTS
    || totalAttachmentBytes > MAX_CAPSULE_TOTAL_FILE_BYTES) {
    throw new Error("The capsule attachments exceed the supported count or combined upload limit.");
  }
  const transcript = capsuleTranscript(capsule,contributions);
  const files = () => [
    new AttachmentBuilder(transcript,{name:"time-capsule-" + capsule.id + "-transcript.txt"}),
    ...attachmentBytes.map(file => new AttachmentBuilder(file.bytes,{name:file.name})),
  ];

  if (capsule.audience === "guild") {
    const channel = await client.channels.fetch(capsule.channel_id);
    if (!channel
      || (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement)
      || channel.guildId !== capsule.guild_id) {
      throw new Error("The configured capsule channel is unavailable in its server.");
    }
    const botMember = guild.members.me ?? await guild.members.fetchMe();
    const permissions = channel.permissionsFor(botMember);
    if (!permissions || !permissions.has(PermissionFlagsBits.ViewChannel)
      || !permissions.has(PermissionFlagsBits.SendMessages)
      || !permissions.has(PermissionFlagsBits.AttachFiles)
      || !permissions.has(PermissionFlagsBits.EmbedLinks)
      || !permissions.has(PermissionFlagsBits.ReadMessageHistory)) {
      throw new Error("The bot needs View Channel, Send Messages, Attach Files, Embed Links and Read Message History in the reveal channel.");
    }
    const message = await channel.send({ embeds, files: files(), allowedMentions: { parse: [] } });
    return message.id;
  }
  const recipientIds = capsule.audience === "owner"
    ? [capsule.owner_id]
    : [...new Set([capsule.owner_id,...contributions.map(item => item.contributor_id)])];
  for (const userId of recipientIds) {
    const user = await client.users.fetch(userId);
    await user.send({ embeds, files: files(), allowedMentions: { parse: [] } });
  }
  return undefined;
}

async function runCapsuleWorker(client: Client): Promise<void> {
  if (workerRunning) return;
  workerRunning = true;
  try {
    const stale = await markStaleTimeCapsuleClaimsFailed();
    for (const capsule of stale) {
      const deliveryWarning = capsule.audience === "contributors"
        ? " Some recipients may already have received the transcript and files; retrying can duplicate those DMs."
        : " Check the original destination before retrying or reconciling delivery.";
      await client.users.fetch(capsule.owner_id)
        .then(owner => owner.send({
          content: "Time capsule #" + capsule.id + " has an expired delivery claim. Its delivery outcome is unknown." +
            deliveryWarning + " Open /capsule in its server to recover it.",
          allowedMentions: { parse: [] },
        }))
        .catch(() => logger.warn("Time capsule owner could not be notified about an expired delivery claim",{
          guildId:capsule.guild_id,capsuleId:capsule.id,
        }));
    }
    const due = await claimDueTimeCapsules();
    for (const capsule of due) {
      try {
        const messageId = await deliverCapsule(client,capsule);
        await finishTimeCapsuleReveal({
          guildId:capsule.guild_id,capsuleId:capsule.id,claimToken:capsule.claim_token,messageId,
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Unknown capsule delivery error";
        const recorded = await finishTimeCapsuleReveal({
          guildId:capsule.guild_id,capsuleId:capsule.id,claimToken:capsule.claim_token,failedReason:reason,
        }).catch(() => false);
        logger.warn("Time capsule reveal failed and was marked for owner review",{
          guildId:capsule.guild_id,capsuleId:capsule.id,reason,
        });
        if (recorded) {
          await client.users.fetch(capsule.owner_id)
            .then(owner => owner.send({
              content: "Time capsule #" + capsule.id + " could not be fully revealed. Open /capsule in its server to review the failed delivery. " +
                (capsule.audience === "contributors"
                  ? "Some contributors may already have received the transcript and files; a retry can duplicate those DMs. "
                  : "Check the destination or recipient before using a retry or reconciliation action."),
              allowedMentions: { parse: [] },
            }))
            .catch(() => logger.warn("Time capsule owner could not be notified about a failed reveal",{
              guildId:capsule.guild_id,capsuleId:capsule.id,
            }));
        }
      }
    }
  } catch (error) {
    logger.error("Time capsule worker failed",{
      reason:error instanceof Error?error.message:"Unknown error",
    });
  } finally {
    workerRunning = false;
  }
}

export function startTimeCapsuleWorker(client: Client): void {
  if (workerTimer) return;
  workerPromise = runCapsuleWorker(client);
  workerTimer = setInterval(() => {
    workerPromise = runCapsuleWorker(client);
    void workerPromise;
  },60_000);
  workerTimer.unref();
}

export async function stopTimeCapsuleWorker(): Promise<void> {
  if (workerTimer) clearInterval(workerTimer);
  workerTimer = undefined;
  await workerPromise?.catch(() => undefined);
}
