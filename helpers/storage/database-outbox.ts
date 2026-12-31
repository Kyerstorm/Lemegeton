import { randomUUID } from "node:crypto";
import { query, transaction } from "@/src/utility/database/libsql/database.js";
import { logger } from "@/helpers/runtime/logger.js";
import { recordSecurityEvent } from "@/helpers/runtime/security-audit.js";

export interface DashboardOutboxEvent {
  id: string;
  guild_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  attempts: number;
}

export interface DashboardOutboxStats {
  pending: number;
  processing: number;
  delivered: number;
  dead: number;
  failed_last_hour: number;
}

export interface DashboardOutboxWorker {
  start(): void;
  stop(): Promise<void>;
}

const MAX_ATTEMPTS = 12;
const CLAIM_SECONDS = 60;
const MAX_BACKOFF_SECONDS = 60 * 60;
const BATCH_SIZE = 25;
const MAX_CONCURRENT_GUILDS = 4;
type ClaimedOutboxEvent = DashboardOutboxEvent & { claim_token: string };

export async function databaseOutboxStats(): Promise<DashboardOutboxStats> {
  const rows = await query<{ status: string; count: number; failed_last_hour: number }>(
    "SELECT status,COUNT(*) AS count," +
    " SUM(CASE WHEN status='dead' AND created_at >= CAST(strftime('%s','now') AS INTEGER)-3600 THEN 1 ELSE 0 END) AS failed_last_hour" +
    " FROM database_event_outbox GROUP BY status",
  );
  const stats: DashboardOutboxStats = { pending: 0, processing: 0, delivered: 0, dead: 0, failed_last_hour: 0 };
  for (const row of rows) {
    if (row.status === "pending" || row.status === "processing" || row.status === "delivered" || row.status === "dead") {
      stats[row.status] = Math.max(0, Number(row.count) || 0);
    }
    stats.failed_last_hour += Math.max(0, Number(row.failed_last_hour) || 0);
  }
  return stats;
}

async function claimOutboxBatch(): Promise<ClaimedOutboxEvent[]> {
  const now = Math.floor(Date.now() / 1000);
  return transaction(async client => {
    const due = await client.query<{
      id: string; guild_id: string; event_type: string; payload: string; attempts: number;
    }>(
      "SELECT id,guild_id,event_type,payload,attempts FROM database_event_outbox" +
      " WHERE (status='pending' AND next_attempt_at <= $1)" +
      " OR (status='processing' AND claimed_until <= $1)" +
      " ORDER BY next_attempt_at,created_at LIMIT $2",
      [now, BATCH_SIZE],
    );
    if (due.rows.length === 0) return [];

    const claimToken = randomUUID();
    const ids = due.rows.map(row => row.id);
    const idParameters = ids.map((_, index) => "$" + (index + 3)).join(",");
    const dueParameter = "$" + (ids.length + 3);
    await client.query(
      "UPDATE database_event_outbox SET status='processing',attempts=attempts+1," +
      " claimed_until=$1,claim_token=$2,last_error=NULL" +
      " WHERE id IN (" + idParameters + ")" +
      " AND ((status='pending' AND next_attempt_at <= " + dueParameter + ")" +
      " OR (status='processing' AND claimed_until <= " + dueParameter + "))",
      [now + CLAIM_SECONDS, claimToken, ...ids, now],
    );

    const claimedRows = await client.query<{ id: string }>(
      "SELECT id FROM database_event_outbox WHERE status='processing' AND claim_token=$1",
      [claimToken],
    );
    const claimedIds = new Set(claimedRows.rows.map(row => row.id));
    const claimed: ClaimedOutboxEvent[] = [];
    const invalidIds: string[] = [];

    for (const row of due.rows) {
      if (!claimedIds.has(row.id)) continue;
      try {
        const decoded = JSON.parse(row.payload) as unknown;
        if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) throw new Error("invalid payload");
        claimed.push({
          id: row.id,
          guild_id: row.guild_id,
          event_type: row.event_type,
          payload: decoded as Record<string, unknown>,
          attempts: Number(row.attempts) + 1,
          claim_token: claimToken,
        });
      } catch {
        invalidIds.push(row.id);
      }
    }

    if (invalidIds.length > 0) {
      const invalidParameters = invalidIds.map((_, index) => "$" + (index + 2)).join(",");
      await client.query(
        "UPDATE database_event_outbox SET status='dead',claimed_until=NULL,claim_token=NULL," +
        " last_error='Invalid event payload' WHERE claim_token=$1 AND id IN (" + invalidParameters + ")",
        [claimToken, ...invalidIds],
      );
    }
    return claimed;
  });
}

async function completeOutboxEvent(id: string, claimToken: string): Promise<void> {
  const result = await query(
    "UPDATE database_event_outbox SET status='delivered',delivered_at=CAST(strftime('%s','now') AS INTEGER)," +
    " claimed_until=NULL,claim_token=NULL,last_error=NULL WHERE id=$1 AND status='processing' AND claim_token=$2",
    [id, claimToken],
  );
  if (!result.length) {
    const changed = await query(
      "SELECT id FROM database_event_outbox WHERE id=$1 AND status='delivered'",
      [id],
    );
    if (!changed.length) throw new Error("The outbox event claim was lost before acknowledgement.");
  }
}

async function retryOutboxEvent(
  event: DashboardOutboxEvent,
  claimToken: string,
  error: unknown,
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const terminal = event.attempts >= MAX_ATTEMPTS;
  const delay = Math.min(MAX_BACKOFF_SECONDS, 2 ** Math.min(event.attempts, 12));
  const message = (error instanceof Error ? error.message : "Unknown worker failure")
    .replace(/[\r\n\t]/g, " ").slice(0, 500);
  await query(
    "UPDATE database_event_outbox SET status=$1,next_attempt_at=$2,claimed_until=NULL,claim_token=NULL,last_error=$3" +
    " WHERE id=$4 AND status='processing' AND claim_token=$5",
    [terminal ? "dead" : "pending", terminal ? now : now + delay, message, event.id, claimToken],
  );
}

async function processOutboxEvent(
  event: ClaimedOutboxEvent,
  handle: (event: DashboardOutboxEvent) => Promise<void>,
): Promise<void> {
  try {
    await handle(event);
    await completeOutboxEvent(event.id, event.claim_token);
  } catch (error) {
    await retryOutboxEvent(event, event.claim_token, error).catch(retryError => {
      logger.error("Could not reschedule a failed dashboard outbox event", {
        eventId: event.id,
        guildId: event.guild_id,
        reason: retryError instanceof Error ? retryError.message : "Unknown error",
      });
    });
    logger.error("Dashboard outbox event failed", {
      eventId: event.id,
      guildId: event.guild_id,
      eventType: event.event_type,
      attempts: event.attempts,
      terminal: event.attempts >= MAX_ATTEMPTS,
      reason: error instanceof Error ? error.message : "Unknown error",
    });
    void recordSecurityEvent({
      event_type: "worker.job.failed", severity: "error", actor_id: null,
      guild_id: event.guild_id, resource_type: "dashboard-outbox-event",
      resource_id: event.id, outcome: "failure", correlation_id: event.id, attributes: {},
    }).catch(auditError => logger.error("Could not persist a worker failure security event", {
      eventId: event.id, reason: auditError instanceof Error ? auditError.message : "Unknown error",
    }));
  }
}

async function processOutboxBatch(
  events: ClaimedOutboxEvent[],
  handle: (event: DashboardOutboxEvent) => Promise<void>,
): Promise<void> {
  const guildGroups = new Map<string, ClaimedOutboxEvent[]>();
  for (const event of events) {
    const group = guildGroups.get(event.guild_id);
    if (group) group.push(event);
    else guildGroups.set(event.guild_id, [event]);
  }

  const groups = [...guildGroups.values()];
  let nextGroup = 0;
  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_GUILDS, groups.length) }, async () => {
    while (nextGroup < groups.length) {
      const group = groups[nextGroup++];
      if (!group) return;
      for (const event of group) await processOutboxEvent(event, handle);
    }
  }));
}

export function startDatabaseOutboxWorker(
  handle: (event: DashboardOutboxEvent) => Promise<void>,
  intervalMs = 2_000,
): DashboardOutboxWorker {
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let stopped = false;
  const poll = async () => {
    if (running || stopped) return;
    running = true;
    try {
      const events = await claimOutboxBatch();
      await processOutboxBatch(events, handle);
    } catch (error) {
      logger.error("Dashboard outbox poll failed", {
        reason: error instanceof Error ? error.message : "Unknown error",
      });
    } finally {
      running = false;
    }
  };
  return {
    start() {
      if (timer || stopped) return;
      void poll();
      timer = setInterval(() => void poll(), Math.max(500, intervalMs));
      timer.unref();
    },
    async stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = undefined;
      while (running) await new Promise(resolve => setTimeout(resolve, 25));
    },
  };
}
